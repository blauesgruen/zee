create table if not exists public.zee_heartbeat (
  id smallint primary key default 1 check (id = 1),
  last_ping timestamptz not null default now(),
  ping_count bigint not null default 0
);
alter table public.zee_heartbeat enable row level security;
revoke all on table public.zee_heartbeat from anon, authenticated;
comment on table public.zee_heartbeat is 'Keep-alive: wird alle 3 Tage per Hermes-Cron ueber rpc/keepalive aktualisiert, damit das Free-Tier-Projekt nicht pausiert. Nicht loeschen.';

create or replace function public.keepalive()
returns timestamptz
language sql
security definer
set search_path = ''
as $$
  insert into public.zee_heartbeat (id, last_ping, ping_count)
  values (1, now(), 1)
  on conflict (id) do update
    set last_ping = excluded.last_ping,
        ping_count = public.zee_heartbeat.ping_count + 1
  returning last_ping;
$$;
revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
comment on function public.keepalive() is 'Keep-alive-Ping fuer Hermes-Cron. Schreibt nur in zee_heartbeat.';