const assert = require('node:assert/strict');
const { createBackendHarness } = require('./helpers/backend-harness.cjs');

(async () => {
  const h = createBackendHarness();
  const displayName = 'Beispiel A';
  const daily = { from: '2026-01', mode: 'work', targetMode: 'daily', target: null,
    weekdays: { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 0 }, dayTargets: {} };
  const initial = await h.call('loadPerson', { displayName });
  assert.deepEqual(initial.body.worktime, { rules: [], revision: 0 });
  const save = await h.call('saveWorktime', { displayName, rules: [daily], expectedRevision: 0 });
  assert.equal(save.status, 200);
  assert.equal(save.body.worktime.revision, 1);
  assert.equal((await h.call('saveWorktime', { displayName, rules: [daily], expectedRevision: 0 })).status, 409);
  assert.equal((await h.call('saveWorktime', { displayName, expectedRevision: 1, rules: [{ ...daily, from: '2026-13' }] })).status, 400);
  assert.equal((await h.call('saveWorktime', { displayName, expectedRevision: 1, rules: [{ ...daily, mode: 'bad' }] })).status, 400);
  assert.equal((await h.call('saveWorktime', { displayName, expectedRevision: 1, rules: [{ from: '2026-01', mode: 'work', targetMode: 'month', target: 1.5 }] })).status, 400);
  assert.equal((await h.call('saveEntries', { displayName, entries: [{ work_date: '2026-02-31' }] })).status, 400);
  assert.equal((await h.call('saveEntries', { displayName, entries: [{ work_date: '2099-01-01' }] })).status, 400);
  const saved = await h.call('saveEntries', { displayName, entries: [{ work_date: '2026-01-05', unit_one_count: 1, unit_one_minutes: 480 }] });
  assert.equal(saved.status, 200);
  const chef = await h.call('chefOverview', { from: '2026-01-01', to: '2026-01-31' }, 'simulation-chef');
  const person = chef.body.people.find(p => p.displayName === displayName);
  assert.equal(person.totalMinutes, 480);
  assert.equal(person.balanceMinutes, -10080);
  const details = await h.call('chefPersonDetails', { personId: person.id, from: '2026-01-01', to: '2026-01-31' }, 'simulation-chef');
  assert.equal(details.body.summary.balanceMinutes, -10080);
  assert.equal(details.body.worktime.revision, 1);

  const h2 = createBackendHarness();
  await h2.call('saveWorktime', { displayName, expectedRevision: 0, rules: [{ from: '2026-04', mode: 'work', targetMode: 'month', target: 480, weekdays: {}, dayTargets: {} }] });
  await h2.call('saveEntries', { displayName, entries: [
    { work_date: '2026-04-01', unit_one_count: 1, unit_one_minutes: 30 },
    { work_date: '2026-04-29', unit_one_count: 1, unit_one_minutes: 60 }
  ] });
  const partialOverview = await h2.call('chefOverview', { from: '2026-04-10', to: '2026-04-20' }, 'simulation-chef');
  const april = partialOverview.body.people.find(p => p.displayName === displayName);
  assert.equal(partialOverview.body.from, '2026-04-01');
  assert.equal(partialOverview.body.to, '2026-04-30');
  assert.equal(april.totalMinutes, 90);
  const partialDetails = await h2.call('chefPersonDetails', { personId: april.id, from: '2026-04-10', to: '2026-04-20' }, 'simulation-chef');
  assert.equal(partialDetails.body.entries.length, 2);
  assert.equal(partialDetails.body.summary.actualMinutes, april.actualMinutes);
  assert.equal(partialDetails.body.summary.balanceMinutes, april.balanceMinutes);
  const h3 = createBackendHarness();
  await h3.call('saveWorktime', { displayName, expectedRevision:0, rules:[{from:'2026-03',mode:'work',targetMode:'weekly',target:2400,weekdays:{},dayTargets:{}}] });
  await h3.call('saveEntries', {displayName,entries:[
    {work_date:'2026-03-30',unit_two_count:8,unit_two_minutes:60},
    {work_date:'2026-04-01',unit_two_count:8,unit_two_minutes:60}
  ]});
  const marchOverview=await h3.call('chefOverview',{from:'2026-03-01',to:'2026-03-31'},'simulation-chef');
  const march=marchOverview.body.people.find(p=>p.displayName===displayName);
  assert.equal(march.actualMinutes,960,'Monday ownership includes following month work');
  assert.equal(march.targetMinutes,12000,'Five full weekly targets in March');
  const marchDetails=await h3.call('chefPersonDetails',{personId:march.id,from:'2026-03-01',to:'2026-03-31'},'simulation-chef');
  assert.equal(marchDetails.body.summary.balanceMinutes,march.balanceMinutes);
  assert.equal(marchDetails.body.summary.actualMinutes,960);
  console.log('Backend extension assertions passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
