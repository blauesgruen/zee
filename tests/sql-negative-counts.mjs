import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const migrationPath = path.join(root, 'supabase/migrations/20261203123000_allow_negative_overtime_counts.sql')
const pg = new PGlite()
try {
  await pg.exec(`create table public.time_entries (
    id integer primary key,
    unit_one_count integer not null,
    unit_two_count integer not null,
    constraint time_entries_unit_one_count_check check (unit_one_count >= 0),
    constraint time_entries_unit_two_count_check check (unit_two_count >= 0)
  );
  insert into public.time_entries values (1, 1500, 0);`)
  const before = await pg.query('select * from public.time_entries order by id')
  await pg.exec(await fs.readFile(migrationPath, 'utf8'))
  assert.deepEqual((await pg.query('select * from public.time_entries order by id')).rows, before.rows,
    'existing positive data remains unchanged')
  await pg.exec('insert into public.time_entries values (2, -999, -7), (3, 250000, 0)')
  let error
  try { await pg.exec('insert into public.time_entries values (4, -1000, 0)') } catch (caught) { error = caught }
  assert.ok(error, 'values below -999 remain rejected')
  assert.equal(error.code, '23514')
  const constraints = await pg.query(`select conname, pg_get_constraintdef(oid) as def
    from pg_constraint where conrelid='public.time_entries'::regclass order by conname`)
  assert.match(constraints.rows.find(row => row.conname === 'time_entries_unit_one_count_check').def, />=.*-999/)
  assert.match(constraints.rows.find(row => row.conname === 'time_entries_unit_two_count_check').def, />=.*-999/)
  console.log('SQL negative count migration: isolated PGlite checks passed.')
} finally {
  await pg.close()
}
