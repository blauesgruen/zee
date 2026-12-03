const assert = require('node:assert/strict');
const W = require('../worktime.js');
const entries = {'2026-01-02':{minutes:170*60}, '2026-02-02':{minutes:165*60}};
const minutes = e => e.minutes;
const fixed = {rules:[{from:'2026-01',mode:'work',targetMode:'fixed',target:160*60}]};
const month = (settings, m='2026-01', data=entries) => W.month(data,settings,m,minutes,'2026-12-02');
assert.equal(month({rules:[]}).balance, null);
assert.equal(month(fixed).balance, 600);
assert.equal(month(fixed,'2026-01',{}).balance, -9600);
assert.equal(month({rules:[{...fixed.rules[0],target:null}]}).balance,null);
assert.equal(month({rules:[{...fixed.rules[0],target:0}]}).balance,10200);
const overtime={rules:[{from:'2026-01',mode:'overtime',targetMode:'fixed',target:9600}]};
assert.equal(month(overtime).balance,10200);
const changed={rules:[...fixed.rules,{from:'2026-02',mode:'work',targetMode:'fixed',target:150*60}]};
assert.equal(month(changed).balance,600);
assert.equal(month(changed,'2026-02').balance,900);
assert.equal(W.period(entries,changed,'2026-01-01','2026-02-28',minutes).balance,1500);
const correction={rules:[{...fixed.rules[0],target:155*60}]};
assert.equal(month(correction).balance,900);
const variable={rules:[{from:'2026-01',mode:'work',targetMode:'monthly',targets:{'2026-01':180*60,'2026-02':160*60}}]};
assert.equal(month(variable).balance,-600);
assert.equal(W.period(entries,variable,'2026-01-01','2026-02-28',minutes).balance,-300);
assert.equal(month(variable,'2026-03').balance,null);
assert.equal(W.period(entries,variable,'2026-01-01','2026-03-31',minutes).balance,null);
const mixedData={'2026-01-02':{minutes:600},'2026-02-02':{minutes:9900},'2027-01-01':{minutes:600}};
const mixed={rules:[...overtime.rules,{...fixed.rules[0],from:'2026-02'}]};
assert.equal(W.period(mixedData,mixed,'2026-01-01','2026-02-28',minutes).balance,900);
assert.equal(month(mixed,'2027-01',mixedData).actual,0);
assert.deepEqual(W.months('2026-12','2027-02'),['2026-12','2027-01','2027-02']);
assert.equal(entries['2026-01-02'].minutes,10200);
console.log('18 worktime assertions passed.');
const daily = {rules:[{from:'2026-01',mode:'work',targetMode:'daily',weekdays:{0:0,1:480,2:480,3:480,4:480,5:480,6:0},dayTargets:{}}]};
const dailyEntries = {'2026-12-02':{minutes:540}};
assert.equal(W.day(dailyEntries,daily,'2026-12-02',minutes,'2026-12-02').balance,60);
assert.equal(W.day({},daily,'2026-12-05',minutes).target,0);
assert.equal(W.month({},daily,'2026-12',minutes).target,184*60);
assert.equal(W.month({},daily,'2026-02',minutes).target,160*60);
assert.equal(W.month({},daily,'2028-02',minutes).target,168*60);
const exception = structuredClone(daily);
exception.rules[0].dayTargets['2026-12-25']=0;
assert.equal(W.month({},exception,'2026-12',minutes).target,176*60);
exception.rules[0].dayTargets['2026-12-02']=360;
assert.equal(W.day(dailyEntries,exception,'2026-12-02',minutes).balance,180);
assert.equal(W.day(dailyEntries,daily,'2026-12-03',minutes,'2026-12-02').balance,null);
assert.equal(W.day(dailyEntries,daily,'2026-12-03',minutes,'2026-12-02').target,480);
const incomplete=structuredClone(daily); delete incomplete.rules[0].weekdays[3];
assert.equal(W.month({},incomplete,'2026-12',minutes).balance,null);
const later=structuredClone(daily); later.rules.push({...daily.rules[0],from:'2026-12',weekdays:{0:0,1:360,2:360,3:360,4:360,5:360,6:0}});
assert.equal(W.day({},later,'2026-11-02',minutes).target,480);
assert.equal(W.day({},later,'2026-12-02',minutes).target,360);
assert.equal(W.day(dailyEntries,overtime,'2026-12-02',minutes).balance,540);
console.log('13 additional daily schedule assertions passed.');
const weekly = {rules:[{from:'2026-01',mode:'work',targetMode:'weekly',target:2400}]};
const boundaryData={'2026-03-30':{minutes:480},'2026-04-01':{minutes:480},'2026-04-06':{minutes:480}};
assert.deepEqual(W.weekBounds('2026-04-01'),{start:'2026-03-30',end:'2026-04-05'});
assert.equal(W.week(boundaryData,weekly,'2026-04-01',minutes).actual,960);
assert.equal(W.week(boundaryData,weekly,'2026-04-01',minutes).balance,-1440);
assert.equal(W.month(boundaryData,weekly,'2026-03',minutes).target,12000);
assert.equal(W.month(boundaryData,weekly,'2026-03',minutes).actual,960);
assert.equal(W.month(boundaryData,weekly,'2026-04',minutes).actual,480);
assert.equal(W.month(boundaryData,weekly,'2026-04',minutes).target,9600);
assert.equal(W.ownerMonth(weekly,'2026-04-01'),'2026-03');
const monthTarget={rules:[{from:'2026-01',mode:'work',targetMode:'month',target:9600}]};
assert.equal(W.month(entries,monthTarget,'2026-01',minutes).balance,600);
assert.equal(W.day(entries,monthTarget,'2026-01-02',minutes).target,null);
assert.equal(W.day(entries,weekly,'2026-01-02',minutes).target,null);
const weeklyZero=structuredClone(weekly); weeklyZero.rules[0].target=0;
assert.equal(W.month(boundaryData,weeklyZero,'2026-03',minutes).balance,960);
console.log('12 additional week/month assertions passed.');

// Rule transitions classify each entry by its effective date. Weekly-work dates
// belong to the Monday month; overtime dates remain in their calendar month.
const weeklyToOvertime = {rules:[
  {from:'2026-01',mode:'work',targetMode:'weekly',target:2400},
  {from:'2026-04',mode:'overtime',targetMode:'fixed',target:0}
]};
const transitionEntries={'2026-03-30':{minutes:480},'2026-03-31':{minutes:480},'2026-04-01':{minutes:480}};
assert.equal(W.week(transitionEntries,weeklyToOvertime,'2026-04-01',minutes).actual,960);
assert.equal(W.week(transitionEntries,weeklyToOvertime,'2026-04-01',minutes).target,2400);
assert.equal(W.month(transitionEntries,weeklyToOvertime,'2026-03',minutes).actual,960);
assert.equal(W.month(transitionEntries,weeklyToOvertime,'2026-03',minutes).target,12000);
assert.equal(W.month(transitionEntries,weeklyToOvertime,'2026-04',minutes).actual,480);
assert.equal(W.month(transitionEntries,weeklyToOvertime,'2026-04',minutes).balance,480);
assert.equal(W.month(transitionEntries,weeklyToOvertime,'2026-03',minutes).actual + W.month(transitionEntries,weeklyToOvertime,'2026-04',minutes).actual,1440);

// A weekly period beginning after a monthly->weekly transition is owned by
// Monday's month; the monthly target and first weekly target both remain full.
const monthlyToWeekly = {rules:[
  {from:'2026-01',mode:'work',targetMode:'fixed',target:9600},
  {from:'2026-04',mode:'work',targetMode:'weekly',target:2400}
]};
const monthlyTransitionEntries={'2026-03-30':{minutes:300},'2026-04-01':{minutes:480},'2026-04-03':{minutes:480}};
assert.equal(W.week(monthlyTransitionEntries,monthlyToWeekly,'2026-04-01',minutes).actual,960);
assert.equal(W.week(monthlyTransitionEntries,monthlyToWeekly,'2026-04-01',minutes).target,2400);
assert.equal(W.month(monthlyTransitionEntries,monthlyToWeekly,'2026-03',minutes).actual,1260);
assert.equal(W.month(monthlyTransitionEntries,monthlyToWeekly,'2026-03',minutes).target,12000);
assert.equal(W.month(monthlyTransitionEntries,monthlyToWeekly,'2026-04',minutes).actual,0);
assert.equal(W.month(monthlyTransitionEntries,monthlyToWeekly,'2026-03',minutes).actual + W.month(monthlyTransitionEntries,monthlyToWeekly,'2026-04',minutes).actual,1260);
console.log('10 rule-transition assertions passed.');

// Unclassified actual time remains visible in its calendar month, while its
// balance stays incomplete until an effective rule classifies it.
const unconfiguredEntries={'2026-03-30':{minutes:480},'2026-04-01':{minutes:480}};
assert.equal(W.month(unconfiguredEntries,{rules:[]},'2026-03',minutes).actual,480);
assert.equal(W.month(unconfiguredEntries,{rules:[]},'2026-03',minutes).balance,null);
const firstWeeklyRule={rules:[{from:'2026-04',mode:'work',targetMode:'weekly',target:2400}]};
const carryResult=W.period(unconfiguredEntries,firstWeeklyRule,'2026-03-01','2026-04-30',minutes);
assert.equal(carryResult.rows[0].actual,960);
assert.equal(carryResult.rows[1].actual,0);
assert.equal(carryResult.rows[0].balance,null);
assert.equal(carryResult.rows.reduce((sum,row)=>sum+row.actual,0),960);
console.log('5 unclassified-actual assertions passed.');

// First recorded day never reduces configured targets for the first period.
const lateStart={'2026-07-13':{minutes:480}};
assert.equal(W.month(lateStart,daily,'2026-07',minutes).target,11040);
assert.equal(W.month(lateStart,weekly,'2026-07',minutes).target,9600);
assert.equal(W.month(lateStart,monthTarget,'2026-07',minutes).target,9600);
assert.equal(W.day(lateStart,daily,'2026-07-10',minutes).balance,-480);
console.log('Full first-period targets and missing-entry zero checks passed.');

const reductionSettings={rules:[{from:'0001-01',mode:'overtime',targetMode:'daily',target:null}]};
const reductions={'2026-03-31':{minutes:60},'2026-04-01':{minutes:-180},'2026-04-02':{minutes:-25},'2027-01-01':{minutes:-900}};
assert.equal(W.day(reductions,reductionSettings,'2026-04-01',minutes,'2026-12-03').balance,-180);
assert.equal(W.month(reductions,reductionSettings,'2026-04',minutes,'2026-12-03').balance,-205);
assert.equal(W.period(reductions,reductionSettings,'2026-01-01','2026-12-31',minutes,'2026-12-03').balance,-145);
assert.equal(W.month(reductions,reductionSettings,'2027-01',minutes,'2026-12-03').balance,0);
console.log('Overtime reductions and negative balances remain valid; future reductions are excluded.');
