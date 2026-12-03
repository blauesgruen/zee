async page => {
  const browser=page.context().browser(), contexts=[];
  const check=(condition,message)=>{if(!condition)throw new Error(message);};
  const seed={name:'Kalendertest',unitOneName:'Einheit 1',unitOneMinutes:25,unitTwoName:'Einheit 2',unitTwoMinutes:60,startDate:'2024-06-01',endDate:'2024-08-31',viewMonth:'2026-04-01',entries:{},worktime:{revision:1,rules:[{from:'2020-01',mode:'overtime',targetMode:'daily',target:null,weekdays:{},dayTargets:{}}]}};
  async function makeContext(nextYear=false){
    const c=await browser.newContext({hasTouch:true,isMobile:true,viewport:{width:390,height:844},locale:'de-DE'});contexts.push(c);
    await c.addInitScript(s=>{if(!localStorage.getItem('zee-preview-v3'))localStorage.setItem('zee-preview-v3',JSON.stringify(s));},seed);
    if(nextYear)await c.addInitScript(()=>{const RealDate=Date;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[Date.UTC(2027,0,3,12)]));}static now(){return Date.UTC(2027,0,3,12);}};});
    return c;
  }
  async function nativeTap(p,id){
    const locator=p.locator('#'+id);await locator.scrollIntoViewIfNeeded();
    const hit=await locator.evaluate(input=>{const r=input.getBoundingClientRect();return {width:r.width,height:r.height,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.id,hidden:input.getAttribute('aria-hidden'),tabIndex:input.tabIndex};});
    check(hit.width>=40&&hit.height>=40&&hit.hit===id&&hit.hidden!=='true'&&hit.tabIndex>=0,'Native calendar is not the accessible tap target: '+id);
    await locator.evaluate(input=>input.addEventListener('click',event=>{window.calendarTap={id:input.id,trusted:event.isTrusted};},{once:true}));
    await locator.tap();
    check(await p.evaluate(id=>window.calendarTap?.id===id&&window.calendarTap.trusted,id),'Calendar did not receive trusted gesture');
    await p.keyboard.press('Escape');
  }
  try{
    const context=await makeContext(),p=await context.newPage();
    await p.goto('http://127.0.0.1:8765/zeiterfassung.html');
    check(await p.locator('#startDate').inputValue()==='01.01.26','Old saved range replaced year default');
    check(await p.locator('#endDate').inputValue()==='31.12.26','Full year end missing');
    await p.evaluate(()=>{HTMLInputElement.prototype.showPicker=undefined;});
    await nativeTap(p,'startDatePicker');
    await p.locator('#startDatePicker').fill('2026-03-19');
    check(await p.locator('#startDate').inputValue()==='01.03.26','Native start date not synchronized as TT.MM.JJ');
    check(await p.locator('#startDatePicker').inputValue()==='2026-03-01','Native start not aligned with full month');
    await nativeTap(p,'endDatePicker');
    await p.locator('#endDatePicker').fill('2026-09-10');
    check(await p.locator('#endDate').inputValue()==='30.09.26','Native end date not synchronized');
    await p.click('#nextMonth');
    check(await p.locator('#startDate').inputValue()==='01.03.26'&&await p.locator('#endDate').inputValue()==='30.09.26','Month navigation reset selected range');
    await p.reload();
    check(await p.locator('#startDate').inputValue()==='01.01.26'&&await p.locator('#endDate').inputValue()==='31.12.26','Reopen did not restore current year default');
    const next=await(await makeContext(true)).newPage();await next.goto('http://127.0.0.1:8765/zeiterfassung.html');
    check(await next.locator('#startDate').inputValue()==='01.01.27'&&await next.locator('#endDate').inputValue()==='31.12.27','Year rollover retained stale year');
    const chef=await context.newPage();await chef.goto('http://127.0.0.1:8765/zeiterfassung.html?previewSync=1');
    await chef.fill('#accessCode','simulation-chef');await chef.click('#unlockAccess');await chef.locator('#chefPanel').waitFor({state:'visible'});
    check(await chef.locator('#chefFrom').inputValue()==='01.01.26'&&await chef.locator('#chefTo').inputValue()==='31.12.26','Chef year default mismatch');
    await nativeTap(chef,'chefFromPicker');await chef.locator('#chefFromPicker').fill('2026-02-02');
    check(await chef.locator('#chefFrom').inputValue()==='02.02.26','Chef native date change lost');
    await nativeTap(chef,'chefToPicker');
    return {result:'PASS',nativeTrustedTaps:true,worksWithoutShowPicker:true,manualDateSynchronization:true,yearDefault:true,oldCacheReplaced:true,yearRollover:true,selectedRangeSurvivesMonthChange:true,chefPickers:true};
  }finally{for(const context of contexts)await context.close();}
}
