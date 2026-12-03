import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const migrationPath = path.join(root, 'supabase/migrations/20261202135421_add_worktime_settings.sql')
const pg = new PGlite()
const migration = await fs.readFile(migrationPath, 'utf8')
const expectSqlError = async (promise, code, message) => {
  let caught
  try { await promise } catch (error) { caught = error }
  assert.ok(caught, `${message}: expected SQLSTATE ${code}`)
  assert.equal(caught.code, code, message)
}

try {
  // Synthetic baseline only: production table shapes/data are never connected.
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.people (id uuid primary key, display_name text not null);
    create table public.time_entries (
      id integer primary key, person_id uuid not null references public.people(id),
      work_date date not null, minutes integer not null
    );
    insert into public.people values
      ('00000000-0000-4000-8000-000000000001', 'Synthetic A'),
      ('00000000-0000-4000-8000-000000000002', 'Synthetic B'),
      ('00000000-0000-4000-8000-000000000003', 'Synthetic C');
    insert into public.time_entries values
      (1, '00000000-0000-4000-8000-000000000001', '2026-04-21', 6025);
  `)
  const before = await pg.query('select * from public.time_entries order by id')
  await pg.exec(migration)

  const table = await pg.query(`
    select c.relrowsecurity,
           (select count(*) from pg_policies p where p.schemaname='public' and p.tablename=c.relname) as policies,
           has_table_privilege('anon', 'public.zee_worktime_settings', 'select') as anon_select,
           has_table_privilege('authenticated', 'public.zee_worktime_settings', 'select') as auth_select,
           has_table_privilege('service_role', 'public.zee_worktime_settings', 'select') as service_select,
           has_function_privilege('anon', 'public.save_worktime_settings(uuid,jsonb,integer)', 'execute') as anon_execute,
           has_function_privilege('authenticated', 'public.save_worktime_settings(uuid,jsonb,integer)', 'execute') as auth_execute,
           has_function_privilege('service_role', 'public.save_worktime_settings(uuid,jsonb,integer)', 'execute') as service_execute
      from pg_class c where c.oid='public.zee_worktime_settings'::regclass
  `)
  assert.equal(table.rows[0].relrowsecurity, true, 'RLS is enabled')
  assert.equal(Number(table.rows[0].policies), 0, 'there are no browser policies')
  assert.equal(table.rows[0].anon_select, false)
  assert.equal(table.rows[0].auth_select, false)
  assert.equal(table.rows[0].service_select, true)
  assert.equal(table.rows[0].anon_execute, false)
  assert.equal(table.rows[0].auth_execute, false)
  assert.equal(table.rows[0].service_execute, true)
  await pg.exec('set role anon')
  await expectSqlError(pg.query('select * from public.zee_worktime_settings'), '42501', 'anon cannot read settings')
  await expectSqlError(pg.query(`select * from public.save_worktime_settings(
    '00000000-0000-4000-8000-000000000001', '[]'::jsonb, 0)`), '42501', 'anon cannot call the save RPC')
  await pg.exec('reset role')

  const personA = '00000000-0000-4000-8000-000000000001'
  const personB = '00000000-0000-4000-8000-000000000002'
  const valid = [{ from: '2026-12', mode: 'work', targetMode: 'daily', target: null,
    weekdays: { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 0 },
    dayTargets: { '2026-12-25': 0 } }]
  const save = (id, rules, revision) => pg.query(
    'select * from public.save_worktime_settings($1::uuid, $2::jsonb, $3::integer)',
    [id, JSON.stringify(rules), revision]
  )
  const first = await save(personA, valid, 0)
  assert.equal(Number(first.rows[0].revision), 1, 'first save starts at revision 1')
  assert.deepEqual(first.rows[0].rules, valid)
  await save(personA, [{ from: '2027-01', mode: 'work', targetMode: 'month', target: 0 }], 1)
  assert.equal((await pg.query('select revision from public.zee_worktime_settings where person_id=$1', [personA])).rows[0].revision, 2)
  await pg.exec('set role service_role')
  const serviceSave = await save(personA, [{ from: '2027-01', mode: 'work', targetMode: 'month', target: 0 }], 2)
  assert.equal(Number(serviceSave.rows[0].revision), 3, 'service_role can execute the RPC')
  await pg.exec('reset role')

  const globalRule = [{ from: '0001-01', mode: 'overtime', targetMode: 'daily', target: null, weekdays: {}, dayTargets: {} }]
  const globalSaved = await save(personA, globalRule, 3)
  assert.deepEqual(globalSaved.rows[0].rules, globalRule, 'Existing SQL accepts one rule for the entire timeline')
  assert.equal(Number(globalSaved.rows[0].revision), 4)

  await expectSqlError(save(personA, valid, 1), 'PT409', 'stale revision conflicts')
  await expectSqlError(save(personA, valid, 0), 'PT409', 'first-save duplicate conflicts')
  await expectSqlError(save(personB, [{ from: '2026-12', mode: 'work', targetMode: 'weekly', target: null }], 0),
    '22023', 'missing weekly target is rejected')
  await expectSqlError(save(personB, [{ from: '2026-12', mode: 'work', targetMode: 'daily', target: null,
    weekdays: { 7: 450 } }], 0), '22023', 'invalid weekday is rejected')
  await expectSqlError(save(personB, [{ from: '2026-12', mode: 'work', targetMode: 'daily', target: null,
    weekdays: { 0: 0 } }], 0), '22023', 'daily work requires seven weekday targets')
  await expectSqlError(save(personB, [{ from: '2026-02', mode: 'work', targetMode: 'daily', target: null,
    weekdays: { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 0 },
    dayTargets: { '2026-02-31': 30 } }], 0), '22023', 'invalid calendar date is rejected')
  await expectSqlError(save(personB, [{ from: '2026-12', mode: 'work', targetMode: 'month', target: 1 },
    { from: '2026-12', mode: 'overtime', targetMode: 'month', target: null }], 0),
    '22023', 'duplicate start month is rejected')
  assert.equal((await pg.query('select count(*) as n from public.zee_worktime_settings where person_id=$1', [personB])).rows[0].n, 0,
    'invalid settings attempts do not create rows')

  // SQL NULL (not configured) and numeric zero remain distinct JSON values.
  const nullAndZero = [{ from: '2026-12', mode: 'work', targetMode: 'daily', target: null,
    weekdays: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 } }]
  await save(personB, nullAndZero, 0)
  const json = (await pg.query('select rules from public.zee_worktime_settings where person_id=$1', [personB])).rows[0].rules
  assert.equal(json[0].target, null)
  assert.equal(json[0].weekdays['1'], 0)
  const overtime = [{ from: '2026-12', mode: 'overtime', targetMode: 'weekly', target: null }]
  const concurrentFirst = await Promise.allSettled([
    save('00000000-0000-4000-8000-000000000003', overtime, 0),
    save('00000000-0000-4000-8000-000000000003', overtime, 0)
  ])
  assert.equal(concurrentFirst.filter(x => x.status === 'fulfilled').length, 1,
    'one concurrent first save succeeds')
  assert.equal(concurrentFirst.filter(x => x.status === 'rejected' && x.reason.code === 'PT409').length, 1,
    'the competing first save conflicts')
  assert.deepEqual(concurrentFirst.find(x => x.status === 'fulfilled').value.rows[0].rules, overtime,
    'overtime mode accepts a selected period without a target')
  const concurrentUpdate = await Promise.allSettled([
    save(personA, [{ from: '2027-01', mode: 'work', targetMode: 'month', target: 1 }], 4),
    save(personA, [{ from: '2027-02', mode: 'work', targetMode: 'month', target: 2 }], 4)
  ])
  assert.equal(concurrentUpdate.filter(x => x.status === 'fulfilled').length, 1,
    'only one update using the same expected revision succeeds')
  assert.equal(concurrentUpdate.filter(x => x.status === 'rejected' && x.reason.code === 'PT409').length, 1)
  assert.equal((await pg.query('select revision from public.zee_worktime_settings where person_id=$1', [personA])).rows[0].revision, 5)
  assert.equal((await pg.query('select count(*) as n from public.zee_worktime_settings')).rows[0].n, 3,
    'settings are scoped by person UUID')

  const after = await pg.query('select * from public.time_entries order by id')
  assert.deepEqual(after.rows, before.rows, 'pre-existing time entry data remains byte-for-byte equivalent at row level')
  assert.equal((await pg.query(`select count(*) as n from public.zee_worktime_settings s
    left join public.people p on p.id=s.person_id where p.id is null`)).rows[0].n, 0, 'settings FK points to people')
  console.log('SQL settings migration: all isolated PGlite checks passed.')
} finally {
  await pg.close()
}
