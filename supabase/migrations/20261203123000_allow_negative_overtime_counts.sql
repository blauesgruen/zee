-- Permit signed unit counts for overtime entries. Application rules enforce
-- that negative values are submitted only for overtime-mode dates.
alter table public.time_entries
  drop constraint if exists time_entries_unit_one_count_check,
  drop constraint if exists time_entries_unit_two_count_check;

alter table public.time_entries
  add constraint time_entries_unit_one_count_check check (unit_one_count >= -999),
  add constraint time_entries_unit_two_count_check check (unit_two_count >= -999);
