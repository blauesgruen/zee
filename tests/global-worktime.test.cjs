/* Independent UTC calendar oracle: global settings, whole periods and boundaries. */
const assert = require('node:assert/strict');
const W = require('../worktime.js');
const { createBackendHarness } = require('./helpers/backend-harness.cjs');
const minutes = entry => entry.minutes;
const weekdays = {0:0,1:480,2:450,3:480,4:450,5:360,6:0};
const overrides = {'2024-02-29':0,'2026-01-01':0};
const iso = date => date.toISOString().slice(0,10);
const monday = date => {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() - (result.getUTCDay()+6)%7);
  return iso(result);
};
let assertions = 0;
for (const mode of ['overtime','daily','weekly','month']) {
  const rule = {from:'0001-01',mode:mode==='overtime'?'overtime':'work',targetMode:mode==='overtime'?'daily':mode,
    target:mode==='weekly'?2250:mode==='month'?9375:null,weekdays,dayTargets:overrides};
  const settings = {rules:[rule]}, entries = {}, expected = {};
  const today = '2026-12-03';
  // Include adjacent-year records to exercise Monday ownership at both ends.
  for (let d = new Date('2023-12-25T12:00:00Z'); iso(d) <= '2027-01-10'; d.setUTCDate(d.getUTCDate()+1)) {
    const date=iso(d), calendarMonth=date.slice(0,7);
    const value=(d.getUTCDate()%4)*135+25;
    entries[date]={minutes:value};
    const owner=mode==='weekly'?monday(d).slice(0,7):calendarMonth;
    expected[owner] ||= {actual:0,target:mode==='month'?9375:0};
    if(date<=today) expected[owner].actual+=value;
    if(mode==='weekly' && d.getUTCDay()===1) expected[owner].target+=2250;
    if(mode==='daily') expected[owner].target+=Object.hasOwn(overrides,date)?overrides[date]:weekdays[d.getUTCDay()];
  }
  let total=0;
  for(let year=2024;year<=2026;year++) for(let m=1;m<=12;m++) {
    const key=year+'-'+String(m).padStart(2,'0'), want=expected[key];
    const result=W.month(entries,settings,key,minutes,today);
    assert.equal(result.actual,want.actual,mode+' '+key+' actual');
    assert.equal(result.target,mode==='overtime'?null:want.target,mode+' '+key+' target');
    assert.equal(result.balance,want.actual-want.target,mode+' '+key+' balance');
    total+=want.actual-want.target; assertions+=3;
  }
  assert.equal(W.period(entries,settings,'2024-01-01','2026-12-31',minutes,today).balance,total,mode+' period');
  assert.equal(W.month({},settings,'2022-01',minutes,today).balance===null,false,'Rule also covers earlier backdated months');
}
const allZero={rules:[{from:'0001-01',mode:'work',targetMode:'daily',weekdays:{0:0,1:0,2:0,3:0,4:0,5:0,6:0}}]};
assert.equal(W.month({},allZero,'2026-01',minutes).balance,0);
delete allZero.rules[0].weekdays[1];
assert.equal(W.month({},allZero,'2026-01',minutes).balance,null,'Missing differs from zero');

(async()=>{
  const h=createBackendHarness(),displayName='Beispiel A';
  await h.call('saveEntries',{displayName,entries:[
    {work_date:'2024-02-29',unit_two_count:9,unit_two_minutes:60},
    {work_date:'2026-04-02',unit_two_count:10,unit_two_minutes:60}
  ]});
  const before=JSON.stringify(h.state.entries);
  await h.call('saveWorktime',{displayName,expectedRevision:0,rules:[
    {from:'2024-02',mode:'work',targetMode:'month',target:9600},
    {from:'2026-04',mode:'overtime',targetMode:'daily',target:null}
  ]});
  for(const [index,mode] of ['overtime','work','overtime'].entries()) {
    const rule={from:'0001-01',mode,targetMode:'month',target:mode==='work'?9600:null,weekdays:{},dayTargets:{}};
    const saved=await h.call('saveWorktime',{displayName,expectedRevision:index+1,rules:[rule]});
    assert.equal(saved.status,200,'Global rule accepted by existing backend');
    const loaded=(await h.call('loadPerson',{displayName})).body;
    assert.deepEqual(loaded.worktime.rules,[rule],'Only one global setting survives reload');
    const overview=(await h.call('chefOverview',{from:'2024-02-01',to:'2024-02-29'},'simulation-chef')).body;
    assert.equal(overview.people[0].balanceMinutes,mode==='work'?540-9600:540,'Earlier records use new global mode');
    assert.equal(JSON.stringify(h.state.entries),before,'Settings never rewrite entries');
  }
  console.log(`Global settings: ${assertions} independent monthly checks, leap/year/week boundaries, future cutoff, missing/zero and backend replacement passed.`);
})().catch(error=>{console.error(error);process.exitCode=1;});
