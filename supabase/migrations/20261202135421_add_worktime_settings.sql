-- Additive settings storage. Existing people and time_entries rows are untouched.
create table public.zee_worktime_settings (
  person_id uuid primary key references public.people(id) on delete cascade,
  rules jsonb not null default '[]'::jsonb,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  constraint zee_worktime_settings_rules_array check (jsonb_typeof(rules) = 'array')
);

alter table public.zee_worktime_settings enable row level security;
revoke all on public.zee_worktime_settings from public, anon, authenticated;
grant select, insert, update on public.zee_worktime_settings to service_role;

create or replace function public.save_worktime_settings(
  p_person_id uuid,
  p_rules jsonb,
  p_expected_revision integer
)
returns public.zee_worktime_settings
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_rule jsonb;
  v_pair record;
  v_from text;
  v_mode text;
  v_target_mode text;
  v_target jsonb;
  v_weekdays jsonb;
  v_day_targets jsonb;
  v_result public.zee_worktime_settings;
begin
  if p_person_id is null or p_expected_revision is null or p_expected_revision < 0 then
    raise exception 'invalid person or expected revision' using errcode = '22023';
  end if;
  if p_rules is null or jsonb_typeof(p_rules) <> 'array' then
    raise exception 'rules must be a JSON array' using errcode = '22023';
  end if;

  for v_rule in select value from jsonb_array_elements(p_rules)
  loop
    if jsonb_typeof(v_rule) <> 'object' then
      raise exception 'each rule must be a JSON object' using errcode = '22023';
    end if;
    v_from := v_rule->>'from';
    v_mode := v_rule->>'mode';
    v_target_mode := v_rule->>'targetMode';
    v_target := v_rule->'target';
    v_weekdays := coalesce(v_rule->'weekdays', '{}'::jsonb);
    v_day_targets := coalesce(v_rule->'dayTargets', '{}'::jsonb);
    if v_from is null or v_from !~ '^\d{4}-(0[1-9]|1[0-2])$'
       or v_mode is null or v_mode not in ('work', 'overtime')
       or v_target_mode is null or v_target_mode not in ('daily', 'weekly', 'month') then
      raise exception 'rule has invalid from, mode, or targetMode' using errcode = '22023';
    end if;
    if v_mode = 'work' and v_target_mode in ('weekly', 'month') then
      if v_target is null or jsonb_typeof(v_target) <> 'number'
         or (v_target #>> '{}') !~ '^\d+$' then
        raise exception 'weekly and monthly rules require a nonnegative integer target' using errcode = '22023';
      end if;
    elsif v_mode = 'work' and v_target_mode = 'daily'
          and v_target is not null and jsonb_typeof(v_target) <> 'null'
          and (jsonb_typeof(v_target) <> 'number' or (v_target #>> '{}') !~ '^\d+$') then
      raise exception 'daily target must be null or a nonnegative integer' using errcode = '22023';
    end if;
    if jsonb_typeof(v_weekdays) <> 'object' then
      raise exception 'weekdays must be an object' using errcode = '22023';
    end if;
    if jsonb_typeof(v_day_targets) <> 'object' then
      raise exception 'dayTargets must be an object' using errcode = '22023';
    end if;
    if v_mode = 'work' and v_target_mode = 'daily' and (
      (select count(*) from jsonb_each(v_weekdays)) <> 7
      or exists (select 1 from jsonb_object_keys(v_weekdays) k where k !~ '^[0-6]$')
    ) then
      raise exception 'daily work rules require all seven weekday targets' using errcode = '22023';
    end if;
    if v_mode = 'overtime' and (v_target is not null and jsonb_typeof(v_target) <> 'null'
      or v_weekdays <> '{}'::jsonb or v_day_targets <> '{}'::jsonb) then
      raise exception 'overtime rules must not contain targets or day configuration' using errcode = '22023';
    end if;
    for v_pair in select key, value from jsonb_each(v_weekdays)
    loop
      if v_pair.key !~ '^[0-6]$' or jsonb_typeof(v_pair.value) <> 'number'
         or (v_pair.value #>> '{}') !~ '^\d+$' then
        raise exception 'weekdays must map keys 0 through 6 to nonnegative integer minutes' using errcode = '22023';
      end if;
    end loop;
    for v_pair in select key, value from jsonb_each(v_day_targets)
    loop
      begin
        if v_pair.key !~ '^\d{4}-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])$'
           or to_char(to_date(v_pair.key, 'YYYY-MM-DD'), 'YYYY-MM-DD') <> v_pair.key
           or jsonb_typeof(v_pair.value) <> 'number'
           or (v_pair.value #>> '{}') !~ '^\d+$' then
          raise exception 'dayTargets must map valid dates to nonnegative integer minutes' using errcode = '22023';
        end if;
      exception when others then
        raise exception 'dayTargets must map valid dates to nonnegative integer minutes' using errcode = '22023';
      end;
    end loop;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(p_rules) with ordinality a(value, ordinality)
    join jsonb_array_elements(p_rules) with ordinality b(value, ordinality) on a.ordinality < b.ordinality
    where a.value->>'from' = b.value->>'from'
  ) then
    raise exception 'rule start months must be unique' using errcode = '22023';
  end if;

  if p_expected_revision = 0 then
    begin
      insert into public.zee_worktime_settings as s (person_id, rules, revision)
      values (p_person_id, p_rules, 1)
      returning s.* into v_result;
    exception when unique_violation then
      raise exception 'settings revision conflict' using errcode = 'PT409';
    end;
  else
    update public.zee_worktime_settings as s
       set rules = p_rules, revision = s.revision + 1, updated_at = now()
     where s.person_id = p_person_id and s.revision = p_expected_revision
     returning s.* into v_result;
    if not found then
      raise exception 'settings revision conflict' using errcode = 'PT409';
    end if;
  end if;
  return v_result;
end;
$function$;

revoke all on function public.save_worktime_settings(uuid, jsonb, integer) from public, anon, authenticated;
grant execute on function public.save_worktime_settings(uuid, jsonb, integer) to service_role;
