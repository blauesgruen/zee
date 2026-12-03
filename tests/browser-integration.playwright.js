async page => {
  const browser = page.context().browser();
  const base = 'http://127.0.0.1:8765';
  const contexts = [];
  const selectedMonths = new Map();
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const data = (name, month) => ({name,unitOneName:'Einheit 1',unitOneMinutes:25,unitTwoName:'Einheit 2',unitTwoMinutes:60,startDate:month+'-01',endDate:month==='2026-04'?'2026-04-30':'2026-12-31',viewMonth:month+'-01',entries:{}});
  async function device(name, chef=false, month='2026-04') {
    const context = await browser.newContext({viewport:{width:1280,height:900}});
    contexts.push(context);
    await context.addInitScript(seed => {
      if (!localStorage.getItem('zee-isolated-preview-v1')) localStorage.setItem('zee-isolated-preview-v1',JSON.stringify(seed));
    },data(name,month));
    const p = await context.newPage();
    await p.goto(base+'/zeiterfassung.html?previewSync=1');
    await p.fill('#accessCode',chef?'simulation-chef':'simulation-user');
    await p.click('#unlockAccess');
    if(!chef){await p.locator('#loadPersonData').waitFor({state:'visible'});await p.click('#loadPersonData');}
    await p.locator(chef?'#chefPanel':'#worktimePanel').waitFor({state:'visible'});
    selectedMonths.set(p,month);
    if(!chef && await p.locator('#toolbarPanel').isVisible()) await selectRange(p,month);
    return p;
  }
  async function selectRange(p,month) {
    const year=month.slice(0,4), m=month.slice(5,7);
    await p.fill('#startDate','01.'+m+'.'+year.slice(2));
    await p.fill('#endDate',(month==='2026-04'?'30':'31')+'.'+m+'.'+year.slice(2));
    await p.locator('#endDate').blur();
  }
  async function commit(p) {
    await p.click('#previewWorktime');
    check(!(await p.locator('#worktimeError').innerText()),'Unexpected preview validation error');
    if(await p.locator('#toolbarPanel').isHidden()) {
      const impact=await p.locator('#worktimeImpact').innerText();
      check(!/unvollständig|Erfassung offen|Bisher/.test(impact),'First setup shows an undefined previous balance');
      check(await p.locator('#confirmWorktime').innerText()==='Einrichtung abschließen','Setup confirmation text');
    }
    await p.click('#confirmWorktime');
    await p.locator('#worktimeEditor').waitFor({state:'hidden'});
    await selectRange(p,selectedMonths.get(p));
  }
  async function contents(download) {
    let text=''; const stream=await download.createReadStream();
    for await(const chunk of stream) text+=chunk.toString();
    return text;
  }
  const api=(action,body={})=>page.request.post(base+'/api/sync',{data:{accessCode:'simulation-user',action,...body}});
  try {
    await page.request.post(base+'/api/reset',{data:{}});
    await api('saveEntries',{displayName:'Beispiel A',entries:[{work_date:'2026-04-21',unit_one_count:1,unit_two_count:100,unit_one_minutes:25,unit_two_minutes:60,note:'Nachtrag – isolierte Testkopie'}]});
    await api('saveEntries',{displayName:'Beispiel B',entries:[{work_date:'2026-04-06',unit_one_count:0,unit_two_count:8,unit_one_minutes:25,unit_two_minutes:60,note:''}]});
    const before=(await(await page.request.get(base+'/api/preview-state')).json()).entries;
    const a=await device('Beispiel A');
    check(await a.locator('#toolbarPanel').isHidden(),'Setup must gate navigation');
    check(await a.locator('#cancelWorktime').isHidden(),'Mandatory setup must not be cancellable');
    await a.selectOption('#workMode','overtime');
    check(await a.locator('#targetSection').isHidden(),'Overtime must not request targets');
    await commit(a);
    const initial=await a.locator('#summaryHours').innerText();
    const a2=await device('Beispiel A');
    check(await a2.locator('#worktimeEditor').isHidden(),'Second device repeated setup');
    check(await a2.locator('#summaryHours').innerText()===initial,'Device balance mismatch');
    await a.click('#editWorktime'); await a.selectOption('#workMode','work');
    await a.selectOption('#calculationPeriod','month'); await a.fill('#periodTarget','160'); await a.click('#previewWorktime');
    await a2.click('#editWorktime'); await a2.selectOption('#workMode','work');
    await a2.selectOption('#calculationPeriod','month'); await a2.fill('#periodTarget','170'); await commit(a2);
    await a.click('#confirmWorktime'); await a.locator('#reloadWorktime').waitFor({state:'visible'});
    check((await a.locator('#worktimeError').innerText()).includes('anderen Gerät'),'Concurrent change was overwritten');
    await a.click('#reloadWorktime'); await a.waitForFunction(()=>document.getElementById('periodTarget').value==='170');
    await a.click('#cancelWorktime');
    await selectRange(a,'2026-04');
    const balance=await a.locator('#summaryHours').innerText();
    const downloadJson=a.waitForEvent('download'); await a.click('#exportData');
    const exported=JSON.parse(await contents(await downloadJson));
    check(exported.summary.balance===6025-170*60,'Employee export differs from configured calculation');
    const b=await device('Beispiel B');
    check(await b.locator('#toolbarPanel').isHidden(),'Different employee inherited setup');
    await b.selectOption('#workMode','work'); await b.click('#toTargets');
    await b.selectOption('#calculationPeriod','weekly'); await b.fill('#periodTarget','40'); await commit(b);
    check((await b.locator('#summaryMinutes').innerText())==='160,00 h','Weekly target not aggregated by Monday');
    check((await b.locator('#summaryHours').innerText())==='−152,00 h','Weekly balance incorrect');
    check(await b.locator('#entryRows .week-overview').count()>0,'Missing week overview');
    await b.click('#editWorktime'); await b.selectOption('#calculationPeriod','month'); await b.fill('#periodTarget','100'); await commit(b);
    check((await b.locator('#summaryHours').innerText())==='−92,00 h','Calculation-period switch incorrect');
    const empty=await device('Beispiel Leer',false,'2026-12');
    check((await empty.locator('#setupQuestion').innerText())==='Was möchten Sie erfassen?','Empty employee question');
    await empty.selectOption('#workMode','work'); await empty.click('#toTargets'); await empty.click('#previewWorktime');
    check(await empty.locator('#confirmWorktime').isHidden(),'Incomplete targets accepted');
    check(await empty.locator('#toolbarPanel').isHidden(),'Incomplete setup released app');
    for(const input of await empty.locator('[data-target-weekday]').all()) await input.fill('0');
    await commit(empty);
    check((await empty.locator('#summaryHours').innerText())==='0,00 h','Explicit zero target is not zero');
    await empty.click('#lockAccess');
    await empty.fill('#accessCode','simulation-user'); await empty.click('#unlockAccess');
    await empty.fill('#personName','Beispiel Leer');await empty.click('#loadPersonData');
    await empty.locator('#toolbarPanel').waitFor({state:'visible'});
    check(await empty.locator('#loadPersonData').isHidden(),'Known employee was not loaded after re-login');
    await empty.reload(); await empty.locator('#toolbarPanel').waitFor({state:'visible'});
    check(await empty.locator('#worktimeEditor').isHidden(),'Reload repeated completed setup');
    const futureInputs=empty.locator('[data-future-date="true"]');
    check(await futureInputs.count()>0,'Missing future-day inputs for test month');
    for(const input of await futureInputs.all()) check(await input.isDisabled(),'Future entry input enabled');
    const future=await api('saveEntries',{displayName:'Beispiel Leer',entries:[{work_date:'2099-01-01',unit_one_count:1,unit_one_minutes:25}]});
    check(future.status()===400,'Server accepted future work');
    const admin=await device('',true);
    await admin.fill('#chefFrom','10.04.26'); await admin.fill('#chefTo','20.04.26');
    const response=admin.waitForResponse(r=>r.url().endsWith('/api/sync')&&r.request().postDataJSON().action==='chefOverview');
    await admin.click('#chefRefresh'); await response;
    check(await admin.locator('#chefFrom').inputValue()==='01.04.26','Chef start not normalized');
    const row=admin.locator('#chefContent tr').filter({hasText:'Beispiel A'});
    check((await row.innerText()).includes(balance),'Chef balance differs from employee');
    const downloadCsv=admin.waitForEvent('download'); await admin.click('#chefExport');
    const csv=await contents(await downloadCsv);
    check(csv.includes((exported.summary.balance/60).toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})),'CSV lost negative balance');
    await row.locator('button').click();
    await admin.locator('#chefBackToOverview').waitFor({state:'visible'});
    check((await admin.locator('#chefContent').innerText()).includes('01.04.26 bis 30.04.26'),'Chef dates are not TT.MM.JJ');
    const after=(await(await page.request.get(base+'/api/preview-state')).json()).entries;
    check(JSON.stringify(before)===JSON.stringify(after),'Settings changed existing daily records');
    await a.setViewportSize({width:390,height:844});
    check(!(await a.evaluate(()=>document.documentElement.scrollWidth>innerWidth)),'Mobile horizontal overflow');
    check(await a.locator('#stickyBalance').isVisible(),'Mobile fixed balance missing');
    await a.emulateMedia({colorScheme:'dark'});
    await a.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    check(await a.getAttribute('html','data-theme')==='dark','Automatic dark mode mismatch');
    await a.click('#themeToggle'); check(await a.getAttribute('html','data-theme')==='light','Explicit light mode mismatch');
    return {result:'PASS',initialOvertime:initial,monthlyBalance:balance,mandatorySetup:true,threeCalculationModes:true,zeroVsMissing:true,twoDevices:true,conflictRejected:true,multipleEmployees:true,employeeChefExportMatch:true,existingEntriesPreserved:true,futureEntriesRejected:true,mobileAndTheme:true};
  } finally { for(const context of contexts) await context.close(); }
}
