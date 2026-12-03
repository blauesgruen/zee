import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const migrationPath = path.join(root, 'supabase/migrations/20261203120000_add_offline_entry_sync.sql')
const negativeMigrationPath = path.join(root, 'supabase/migrations/20261203123000_allow_negative_overtime_counts.sql')
const pg = new PGlite()
const expectSqlError = async (promise, code, message) => {
  let caught
  try { await promise } catch (error) { caught = error }
  assert.ok(caught, `${message}: expected SQLSTATE ${code}`)
  assert.equal(caught.code, code, message)
}
const person = '00000000-0000-4000-8000-000000000001'
const mutation = 'a0f4e299-03eb-49cb-8b84-e3f9609f13c1'
const entry = { work_date: '2026-02-11', unit_one_count: 2, unit_two_count: 0,
  unit_one_name: 'Unit', unit_one_minutes: 30, unit_two_name: 'Unit 2', unit_two_minutes: 0, note: 'offline' }
const change = (e, baseVersion, mutationId) => ({ entry: e, baseVersion, mutationId })
const call = (changes) => pg.query('select public.sync_time_entries($1::uuid, $2::jsonb) as result', [person, JSON.stringify(changes)])

try {
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.people (id uuid primary key, display_name text not null);
    create table public.time_entries (
      id bigserial primary key, person_id uuid not null references public.people(id), work_date date not null,
      unit_one_count integer not null default 0, unit_two_count integer not null default 0,
      unit_one_name text not null, unit_one_minutes integer not null default 0,
      unit_two_name text not null, unit_two_minutes integer not null default 0,
      note text not null default '', updated_at timestamptz not null default now(), version integer not null default 1,
      unique(person_id, work_date)
    );
    create function public.increment_time_entry_version() returns trigger language plpgsql as $$
      begin new.updated_at = now(); new.version = old.version + 1; return new; end $$;
    create trigger time_entries_increment_version before update on public.time_entries
      for each row execute function public.increment_time_entry_version();
    insert into public.people values ('${person}', 'Synthetic A');
  `)
  await pg.exec(await fs.readFile(migrationPath, 'utf8'))
  await pg.exec(await fs.readFile(negativeMigrationPath, 'utf8'))
  await pg.exec('grant select, insert, update on public.people, public.time_entries to service_role; grant usage, select on sequence public.time_entries_id_seq to service_role')
  const privileges = await pg.query(`select
    has_table_privilege('anon','public.zee_entry_sync_receipts','select') as anon_read,
    has_function_privilege('anon','public.sync_time_entries(uuid,jsonb)','execute') as anon_call,
    has_function_privilege('service_role','public.sync_time_entries(uuid,jsonb)','execute') as service_call`)
  assert.equal(privileges.rows[0].anon_read, false)
  assert.equal(privileges.rows[0].anon_call, false)
  assert.equal(privileges.rows[0].service_call, true)
  await pg.exec('set role service_role')

  const first = await call([change(entry, 0, mutation)])
  assert.equal(first.rows[0].result.status, 'saved')
  assert.equal(first.rows[0].result.entries[0].version, 1)
  const retry = await call([change(entry, 0, mutation)])
  assert.deepEqual(retry.rows[0].result, first.rows[0].result, 'retry returns original acknowledgement')
  assert.equal((await pg.query('select count(*) as n from public.time_entries')).rows[0].n, 1)

  const negativeEntry = { ...entry, work_date: '2026-02-13', unit_one_count: -7 }
  const negativeId = 'a1f4e299-03eb-49cb-8b84-e3f9609f13c1'
  const negative = await call([change(negativeEntry, 0, negativeId)])
  assert.equal(negative.rows[0].result.entries[0].unit_one_count, -7, 'sync RPC persists negative overtime values')
  const negativeRetry = await call([change(negativeEntry, 0, negativeId)])
  assert.equal(negativeRetry.rows[0].result.entries[0].unit_one_count, -7, 'negative receipt retry stays idempotent')

  const updateId = 'b0f4e299-03eb-49cb-8b84-e3f9609f13c1'
  const update = await call([change({ ...entry, note: 'newer' }, 1, updateId)])
  assert.equal(update.rows[0].result.entries[0].version, 2, 'existing version trigger remains authoritative')
  const stale = await call([change({ ...entry, note: 'stale' }, 1, 'c0f4e299-03eb-49cb-8b84-e3f9609f13c1')])
  assert.equal(stale.rows[0].result.status, 'conflict')
  assert.equal(stale.rows[0].result.conflicts[0].remote.note, 'newer')
  assert.equal(stale.rows[0].result.conflicts[0].remote.version, 2)

  const atomic = await call([
    change({ ...entry, work_date: '2026-02-12' }, 0, 'd0f4e299-03eb-49cb-8b84-e3f9609f13c1'),
    change({ ...entry, note: 'stale' }, 1, 'e0f4e299-03eb-49cb-8b84-e3f9609f13c1')
  ])
  assert.equal(atomic.rows[0].result.status, 'conflict')
  assert.equal((await pg.query('select count(*) as n from public.time_entries')).rows[0].n, 2, 'conflict writes no batch rows')
  await expectSqlError(call([change(entry, 0, mutation)]).then(() => call([change({ ...entry, note: 'payload changed' }, 0, mutation)])), '22023', 'changed replay payload rejected')
  await expectSqlError(call([change(entry, 0, mutation), change(entry, 0, 'f0f4e299-03eb-49cb-8b84-e3f9609f13c1')]), '22023', 'duplicate date rejected')
  await expectSqlError(call([change({ ...entry, work_date: '9999-12-31' }, 0, 'f1f4e299-03eb-49cb-8b84-e3f9609f13c1')]), '22023', 'future date rejected')
  console.log('SQL offline sync migration: isolated PGlite checks passed.')
} finally {
  await pg.close()
}
