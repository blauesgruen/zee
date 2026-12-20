create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  access_id text not null unique,
  display_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.time_entries (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  work_date date not null,
  unit_one_count integer not null default 0 check (unit_one_count >= 0),
  unit_two_count integer not null default 0 check (unit_two_count >= 0),
  unit_one_name text not null,
  unit_one_minutes integer not null check (unit_one_minutes >= 0),
  unit_two_name text not null,
  unit_two_minutes integer not null check (unit_two_minutes >= 0),
  note text not null default '',
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (person_id, work_date)
);

create index if not exists time_entries_person_date_idx
on public.time_entries (person_id, work_date);

alter table public.people enable row level security;
alter table public.time_entries enable row level security;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.increment_time_entry_version()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  new.version = old.version + 1;
  return new;
end;
$$;

drop trigger if exists people_set_updated_at on public.people;
create trigger people_set_updated_at
before update on public.people
for each row
execute function public.set_updated_at();

drop trigger if exists time_entries_increment_version on public.time_entries;
create trigger time_entries_increment_version
before update on public.time_entries
for each row
execute function public.increment_time_entry_version();