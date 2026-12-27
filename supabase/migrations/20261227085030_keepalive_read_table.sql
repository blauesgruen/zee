create table if not exists public.zee_keepalive (
  id smallint primary key default 1 check (id = 1),
  note text not null default 'Keep-alive fuer Hermes-Cron. Nicht loeschen.'
);
insert into public.zee_keepalive (id) values (1) on conflict do nothing;
alter table public.zee_keepalive enable row level security;
revoke all on table public.zee_keepalive from anon, authenticated;
grant select on table public.zee_keepalive to anon;
create policy zee_keepalive_read on public.zee_keepalive for select to anon using (true);
comment on table public.zee_keepalive is 'Keep-alive: taeglich per Hermes-Cron gelesen, verhindert Free-Tier-Pause. Enthaelt keine Daten. Nicht loeschen.';
