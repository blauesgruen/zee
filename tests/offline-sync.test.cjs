const assert = require('node:assert/strict');
const { createBackendHarness } = require('./helpers/backend-harness.cjs');

(async () => {
  const h = createBackendHarness();
  const displayName = 'Beispiel A';
  const person = h.state.people[0];
  const id = 'a0f4e299-03eb-49cb-8b84-e3f9609f13c1';
  const first = { work_date: '2026-02-11', unit_one_count: 2, unit_two_count: 0,
    unit_one_name: 'Einheit 1', unit_one_minutes: 30, unit_two_name: 'Einheit 2', unit_two_minutes: 0, note: 'offline' };
  const saved = await h.call('syncEntries', { displayName, changes: [{ entry: first, baseVersion: 0, mutationId: id }] });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.status, 'saved');
  assert.equal(saved.body.person.id, person.id);
  assert.equal(saved.body.entries[0].version, 1);
  assert.equal(h.state.entries.length, 1);

  const retry = await h.call('syncEntries', { displayName, changes: [{ entry: first, baseVersion: 0, mutationId: id }] });
  assert.equal(retry.status, 200, 'lost response retry is idempotent');
  assert.equal(retry.body.entries[0].version, 1);
  assert.equal(h.state.entries.length, 1);

  const competing = { ...first, note: 'newer edit' };
  const conflict = await h.call('syncEntries', { displayName, changes: [
    { entry: competing, baseVersion: 1, mutationId: 'b0f4e299-03eb-49cb-8b84-e3f9609f13c1' }
  ] });
  assert.equal(conflict.status, 200);
  assert.equal(conflict.body.entries[0].version, 2);

  const stale = await h.call('syncEntries', { displayName, changes: [
    { entry: { ...first, note: 'stale offline edit' }, baseVersion: 1, mutationId: 'c0f4e299-03eb-49cb-8b84-e3f9609f13c1' }
  ] });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.conflicts[0].remote.version, 2);
  assert.equal(stale.body.conflicts[0].remote.note, 'newer edit');

  const rowCount = h.state.entries.length;
  const atomicConflict = await h.call('syncEntries', { displayName, changes: [
    { entry: { ...first, work_date: '2026-02-12' }, baseVersion: 0, mutationId: 'd0f4e299-03eb-49cb-8b84-e3f9609f13c1' },
    { entry: { ...first, note: 'stale' }, baseVersion: 1, mutationId: 'e0f4e299-03eb-49cb-8b84-e3f9609f13c1' }
  ] });
  assert.equal(atomicConflict.status, 409);
  assert.equal(h.state.entries.length, rowCount, 'conflicting batch writes no rows');

  const overtimeRules = [{ from: '0001-01', mode: 'overtime', targetMode: 'daily', target: null, weekdays: {}, dayTargets: {} }];
  assert.equal((await h.call('saveWorktime', { displayName, expectedRevision: 0, rules: overtimeRules })).status, 200);
  const negative = { ...first, work_date: '2026-02-13', unit_one_count: -3, note: 'overtime offset' };
  const negativeId = 'f0f4e299-03eb-49cb-8b84-e3f9609f13c1';
  const negativeSaved = await h.call('syncEntries', { displayName, changes: [{ entry: negative, baseVersion: 0, mutationId: negativeId }] });
  assert.equal(negativeSaved.status, 200, 'overtime negative units save offline');
  assert.equal(negativeSaved.body.entries[0].unit_one_count, -3);
  const negativeRetry = await h.call('syncEntries', { displayName, changes: [{ entry: negative, baseVersion: 0, mutationId: negativeId }] });
  assert.equal(negativeRetry.status, 200, 'negative mutation retry is idempotent');
  assert.equal(negativeRetry.body.entries[0].unit_one_count, -3);
  const loaded = await h.call('loadPerson', { displayName });
  assert.equal(loaded.body.entries.find(e => e.work_date === negative.work_date).unit_one_count, -3, 'negative quantity reloads');
  const chef = await h.call('chefOverview', { from: '2026-02-01', to: '2026-02-28' }, 'simulation-chef');
  const chefPerson = chef.body.people.find(p => p.displayName === displayName);
  assert.equal(chefPerson.totalUnits, -1, 'chef unit export includes signed net counts');
  assert.equal(chefPerson.totalMinutes, -30, 'chef minute totals include signed counts');

  const legacyOvertime = createBackendHarness();
  await legacyOvertime.call('saveWorktime', { displayName, expectedRevision: 0, rules: overtimeRules });
  const legacySaved = await legacyOvertime.call('saveEntries', { displayName, entries: [{ ...negative, work_date: '2026-02-14' }] });
  assert.equal(legacySaved.status, 200, 'legacy save path still supports overtime negatives');
  assert.equal(legacySaved.body.entries[0].unit_one_count, -3);

  assert.equal((await h.call('syncEntries', { displayName, changes: [{ entry: first, baseVersion: -1, mutationId: id }] })).status, 400);
  assert.equal((await h.call('syncEntries', { displayName, changes: [{ entry: { ...first, work_date: '2099-01-01' }, baseVersion: 0, mutationId: id }] })).status, 400);

  const workMode = createBackendHarness();
  const workRule = [{ from: '0001-01', mode: 'work', targetMode: 'month', target: 480, weekdays: {}, dayTargets: {} }];
  assert.equal((await workMode.call('saveWorktime', { displayName, expectedRevision: 0, rules: workRule })).status, 200);
  assert.equal((await workMode.call('saveEntries', { displayName, entries: [{ ...first, unit_one_count: -1 }] })).status, 400,
    'legacy save path rejects new negatives during work mode');
  assert.equal((await workMode.call('syncEntries', { displayName, changes: [{ entry: first, baseVersion: 0,
    mutationId: '01234567-03eb-49cb-8b84-e3f9609f13c1' }] })).status, 200);
  assert.equal((await workMode.call('syncEntries', { displayName, changes: [{ entry: { ...first, unit_one_count: -1 }, baseVersion: 0,
    mutationId: '11234567-03eb-49cb-8b84-e3f9609f13c1' }] })).status, 400,
    'offline sync rejects new negatives during work mode');
  const oldIndex = workMode.state.entries.findIndex(e => e.person_id === workMode.state.people[0].id && e.work_date === first.work_date);
  workMode.state.entries[oldIndex] = { ...workMode.state.entries[oldIndex], unit_one_count: -2 };
  const oldNegative = await workMode.call('loadPerson', { displayName });
  assert.equal(oldNegative.body.entries.find(e => e.work_date === first.work_date).unit_one_count, -2,
    'existing negative records remain readable in work mode');
  const oldNegativeChef = await workMode.call('chefOverview', { from: '2026-02-01', to: '2026-02-28' }, 'simulation-chef');
  assert.equal(oldNegativeChef.body.people.find(p => p.displayName === displayName).totalMinutes, -60,
    'chef totals preserve historical negative rows in work mode');
  console.log('Offline sync endpoint assertions passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
