async page => {
  const browser=page.context().browser(),contexts=[];
  const check=(condition,message)=>{if(!condition)throw new Error(message);};
  const api=(action,body={})=>page.request.post('http://127.0.0.1:8765/api/sync',{data:{accessCode:'simulation-user',action,...body}});
  const snapshot=async()=>await(await page.request.get('http://127.0.0.1:8765/api/preview-state')).json();
  async function open(seed,isolated=true){
    const c=await browser.newContext({viewport:{width:1280,height:900}});contexts.push(c);
    await c.addInitScript(({key,seed})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(seed));},{key:isolated?'zee-isolated-preview-v1':'zee-preview-v3',seed});
    const p=await c.newPage();await p.goto('http://127.0.0.1:8765/zeiterfassung.html'+(isolated?'?previewSync=1':''));
    if(isolated){await p.fill('#accessCode','simulation-user');await p.click('#unlockAccess');await p.click('#loadPersonData');}
    await p.locator('#toolbarPanel').waitFor({state:'visible'});return p;
  }
  async function save(p){
    await p.click('#previewWorktime');check(!await p.locator('#worktimeError').innerText(),'Invalid global settings');
    await p.click('#confirmWorktime');await p.locator('#worktimeEditor').waitFor({state:'hidden'});
  }
  try{
    await page.request.post('http://127.0.0.1:8765/api/reset',{data:{}});
    await api('saveEntries',{displayName:'Beispiel A',entries:[
      {work_date:'2024-02-29',unit_two_count:9,unit_two_minutes:60},
      {work_date:'2026-04-02',unit_two_count:10,unit_two_minutes:60}
    ]});
    await api('saveWorktime',{displayName:'Beispiel A',expectedRevision:0,rules:[
      {from:'2024-02',mode:'work',targetMode:'month',target:9600},
      {from:'2026-04',mode:'overtime',targetMode:'daily',target:null}
    ]});
    const before=(await snapshot()).entries;
    const p=await open({name:'Beispiel A',viewMonth:'2026-04-01',entries:{}});
    await p.click('#editWorktime');
    check(await p.locator('#changeKind,#workFrom').count()===0,'Effective-month controls remain');
    await p.selectOption('#workMode','work');await p.selectOption('#calculationPeriod','month');await p.fill('#periodTarget','160');
    await p.click('#previewWorktime');
    const impact=await p.locator('#worktimeImpact').innerText();
    check(impact.includes('Februar 2024')&&impact.includes('−151,00 h'),'Earlier records missing from impact');
    check(impact.includes('01.01.26 – 31.12.26')&&impact.includes('−1.910,00 h'),'Impact total differs from selected year');
    await p.click('#confirmWorktime');await p.locator('#worktimeEditor').waitFor({state:'hidden'});
    let rules=(await snapshot()).worktime[0].rules;
    check(rules.length===1&&rules[0].from==='0001-01','Global save kept old monthly rules');
    check(await p.locator('#summaryHours').innerText()==='−150,00 h','Current month calculation');
    check(await p.locator('#summaryPeriodHours').innerText()==='−1.910,00 h','Year total calculation');
    await p.evaluate(()=>{const s=JSON.parse(localStorage.getItem('zee-isolated-preview-v1'));s.viewMonth='2024-02-01';localStorage.setItem('zee-isolated-preview-v1',JSON.stringify(s));});
    await p.reload();await p.locator('#toolbarPanel').waitFor({state:'visible'});
    check(await p.locator('#summaryHours').innerText()==='−151,00 h','Old month did not use global setting after reload');
    check(await p.locator('#stickyBalanceHours').innerText()==='−151,00 h','Sticky balance differs');
    await p.click('#editWorktime');await p.selectOption('#workMode','overtime');
    check(await p.locator('#targetSection').isHidden(),'Overtime requested targets');await save(p);
    check(await p.locator('#summaryHours').innerText()==='+9,00 h','Overtime older month');
    rules=(await snapshot()).worktime[0].rules;
    check(rules.length===1&&rules[0].target===null&&Object.keys(rules[0].weekdays).length===0,'Overtime kept deducted targets');
    await p.click('#editWorktime');await p.selectOption('#workMode','work');await p.selectOption('#calculationPeriod','daily');
    for(const input of await p.locator('[data-target-weekday]').all())await input.fill('0');
    await p.locator('[data-target-weekday="1"]').fill('8');
    await p.fill('#overrideDate','29.02.24');await p.fill('#overrideHours','2');await p.click('#addDayOverride');await save(p);
    check(await p.locator('#summaryMinutes').innerText()==='34,00 h','Daily target including leap-day override');
    check(await p.locator('#summaryHours').innerText()==='−25,00 h','Daily balance');
    await p.click('#editWorktime');await p.selectOption('#calculationPeriod','weekly');await p.fill('#periodTarget','40');await save(p);
    check(await p.locator('#summaryHours').innerText()==='−151,00 h','Weekly old month');
    check(JSON.stringify((await snapshot()).entries)===JSON.stringify(before),'Setting conversion changed raw entries');
    // Future values can exist in old browser data: retain them, but never count them as worked.
    const q=await open({name:'Zukunftstest',viewMonth:'2026-12-01',entries:{
      '2026-12-01':{unitOne:0,unitTwo:1,unitOneMinutes:25,unitTwoMinutes:60,note:''},
      '2026-12-31':{unitOne:0,unitTwo:10,unitOneMinutes:25,unitTwoMinutes:60,note:''}
    },worktime:{rules:[{from:'0001-01',mode:'overtime',targetMode:'daily',target:null}]}},false);
    check(await q.locator('#summaryUnits').innerText()==='1','Future units counted');
    check(await q.locator('#summaryMinutes').innerText()==='60 min','Future minutes counted: '+await q.locator('#summaryMinutes').innerText());
    check(await q.locator('#summaryHours').innerText()==='+1,00 h','Future overtime counted');
    await q.setViewportSize({width:390,height:844});
    check(await q.locator('.day-card').last().locator('.day-card-total').innerText()==='Geplant','Future mobile card shows worked hours');
    check(!await q.evaluate(()=>document.documentElement.scrollWidth>innerWidth),'Mobile overflow');
    return {result:'PASS',noEffectiveMonth:true,globalReplacement:true,earlierYears:true,impactMatchesSelectedYear:true,dailyWeeklyMonthly:true,overtimeNoTargets:true,entriesUnchanged:true,futureTotalsExcluded:true};
  }finally{for(const context of contexts)await context.close();}
}
