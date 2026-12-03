-- Idempotency receipts for the offline sync RPC. Entries and legacy save behavior
-- remain unchanged; this table only records new-client mutation acknowledgements.
create table public.zee_entry_sync_receipts (
  person_id uuid not null references public.people(id) on delete cascade,
  mutation_id uuid not null,
  work_date date not null,
  payload jsonb not null,
  saved_entry jsonb not null,
  created_at timestamptz not null default now(),
  primary key (person_id, mutation_id)
);

alter table public.zee_entry_sync_receipts enable row level security;
revoke all on public.zee_entry_sync_receipts from public, anon, authenticated;
grant select, insert on public.zee_entry_sync_receipts to service_role;

create function public.sync_time_entries(p_person_id uuid, p_changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_change jsonb;
  v_entry jsonb;
  v_existing public.time_entries;
  v_saved public.time_entries;
  v_receipt public.zee_entry_sync_receipts;
  v_conflicts jsonb := '[]'::jsonb;
  v_entries jsonb := '[]'::jsonb;
  v_date date;
  v_base integer;
  v_mutation uuid;
begin
  if p_person_id is null or p_changes is null or jsonb_typeof(p_changes) <> 'array'
     or jsonb_array_length(p_changes) > 370 then
    raise exception 'invalid sync batch' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_changes) x
    group by x.value->'entry'->>'work_date' having count(*) > 1
  ) then raise exception 'duplicate work date in batch' using errcode = '22023'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_changes) x
    group by x.value->>'mutationId' having count(*) > 1
  ) then raise exception 'duplicate mutation id in batch' using errcode = '22023'; end if;

  -- Serialize all sync batches for a person, including inserts for absent dates.
  perform 1 from public.people p where p.id = p_person_id for update;
  if not found then raise exception 'person not found' using errcode = '22023'; end if;

  -- Validate the complete batch before writing any entry.
  for v_change in select value from jsonb_array_elements(p_changes)
  loop
    if jsonb_typeof(v_change) <> 'object'
       or jsonb_typeof(v_change->'entry') <> 'object'
       or coalesce(v_change->>'baseVersion', '') !~ '^\d+$'
       or coalesce(v_change->>'mutationId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'invalid sync change' using errcode = '22023';
    end if;
    v_entry := v_change->'entry';
    v_date := (v_entry->>'work_date')::date;
    v_base := (v_change->>'baseVersion')::integer;
    v_mutation := (v_change->>'mutationId')::uuid;
    if v_date > (now() at time zone 'Europe/Berlin')::date then
      raise exception 'future work entries are not allowed' using errcode = '22023';
    end if;
    select * into v_receipt from public.zee_entry_sync_receipts r
      where r.person_id = p_person_id and r.mutation_id = v_mutation;
    if found then
      if v_receipt.work_date <> v_date or v_receipt.payload <> v_entry then
        raise exception 'mutation id reused with different payload' using errcode = '22023';
      end if;
      continue;
    end if;
    select * into v_existing from public.time_entries t
      where t.person_id = p_person_id and t.work_date = v_date for update;
    if (not found and v_base <> 0) or (found and v_existing.version <> v_base) then
      v_conflicts := v_conflicts || jsonb_build_array(jsonb_build_object(
        'work_date', v_date,
        'remote', case when found then to_jsonb(v_existing) else null end,
        'baseVersion', v_base,
        'mutationId', v_mutation
      ));
    end if;
  end loop;
  if jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object('status', 'conflict', 'conflicts', v_conflicts);
  end if;

  for v_change in select value from jsonb_array_elements(p_changes)
  loop
    v_entry := v_change->'entry';
    v_date := (v_entry->>'work_date')::date;
    v_mutation := (v_change->>'mutationId')::uuid;
    v_base := (v_change->>'baseVersion')::integer;
    select * into v_receipt from public.zee_entry_sync_receipts r
      where r.person_id = p_person_id and r.mutation_id = v_mutation;
    if found then
      v_entries := v_entries || jsonb_build_array(v_receipt.saved_entry);
      continue;
    end if;

    insert into public.time_entries as t (
      person_id, work_date, unit_one_count, unit_two_count, unit_one_name,
      unit_one_minutes, unit_two_name, unit_two_minutes, note
    ) values (
      p_person_id, v_date,
      greatest(-999, least(999, coalesce((v_entry->>'unit_one_count')::integer, 0))),
      greatest(-999, least(999, coalesce((v_entry->>'unit_two_count')::integer, 0))),
      left(coalesce(v_entry->>'unit_one_name', 'Einheit 1'), 80),
      greatest(0, least(1440, coalesce((v_entry->>'unit_one_minutes')::integer, 0))),
      left(coalesce(v_entry->>'unit_two_name', 'Einheit 2'), 80),
      greatest(0, least(1440, coalesce((v_entry->>'unit_two_minutes')::integer, 0))),
      left(coalesce(v_entry->>'note', ''), 500)
    ) on conflict (person_id, work_date) do update set
      unit_one_count = excluded.unit_one_count,
      unit_two_count = excluded.unit_two_count,
      unit_one_name = excluded.unit_one_name,
      unit_one_minutes = excluded.unit_one_minutes,
      unit_two_name = excluded.unit_two_name,
      unit_two_minutes = excluded.unit_two_minutes,
      note = excluded.note
      where t.version = v_base
    returning t.* into v_saved;
    if not found then
      -- A legacy saveEntries request may race this RPC without participating in
      -- its person lock. Abort the whole RPC transaction instead of overwriting it.
      raise exception 'entry conflict' using errcode = 'PT409';
    end if;

    insert into public.zee_entry_sync_receipts(person_id, mutation_id, work_date, payload, saved_entry)
      values (p_person_id, v_mutation, v_date, v_entry, to_jsonb(v_saved));
    v_entries := v_entries || jsonb_build_array(to_jsonb(v_saved));
  end loop;
  return jsonb_build_object('status', 'saved', 'entries', v_entries);
end;
$function$;

revoke all on function public.sync_time_entries(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.sync_time_entries(uuid, jsonb) to service_role;
