drop function if exists public.keepalive();
create function public.keepalive()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$ select pg_catalog.now(); $$;
revoke all on function public.keepalive() from public, authenticated;
grant execute on function public.keepalive() to anon;
comment on function public.keepalive() is 'Keep-alive-Ping fuer Hermes-Cron (alle 3 Tage), verhindert Free-Tier-Pause. Kein Tabellenzugriff. Nicht loeschen.';
drop table if exists public.zee_heartbeat;