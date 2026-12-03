async page => {
  const browser=page.context().browser(),contexts=[];
  const check=(c,m)=>{if(!c)throw new Error(m);};
  const base='http://127.0.0.1:8766';
  const api=(action,body={})=>page.request.post(base+'/api/sync',{data:{accessCode:'simulation-user',action,...body}});
  const remote=async()=>await(await page.request.get(base+'/api/preview-state')).json();
  const seed={name:'Beispiel A',unitOneName:'Einheit 1',unitOneMinutes:25,unitTwoName:'Einheit 2',unitTwoMinutes:60,viewMonth:'2026-04-01',entries:{}};
  const queued=p=>p.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('zee-isolated-offline:change:')).map(k=>JSON.parse(localStorage[k])));
  const firstCount=p=>p.locator('#entryRows tr').first().locator('.count-control input').first();
  const firstNote=p=>p.locator('#entryRows tr').first().locator('.note-cell input');
  try{
    await page.request.post(base+'/api/reset',{data:{}});
    await api('saveWorktime',{displayName:'Beispiel A',expectedRevision:0,rules:[{from:'0001-01',mode:'overtime',targetMode:'daily',target:null}]});
    const c=await browser.newContext({viewport:{width:1280,height:900}});contexts.push(c);
    let productionRequests=0;await c.route('https://*.supabase.co/**',r=>{productionRequests++;return r.abort();});
    await c.addInitScript(s=>{if(!localStorage.getItem('zee-isolated-preview-v1'))localStorage.setItem('zee-isolated-preview-v1',JSON.stringify(s));},seed);
    const p=await c.newPage();await p.goto(base+'/index.html?previewSync=1');
    await p.fill('#accessCode','simulation-user');await p.click('#unlockAccess');
    await p.locator('#loadPersonData').waitFor({state:'visible'});
    check(await p.locator('#toolbarPanel').isHidden(),'PIN skipped name confirmation');
    await p.click('#loadPersonData');await p.locator('#toolbarPanel').waitFor({state:'visible'});
    await p.evaluate(()=>navigator.serviceWorker.ready);await p.waitForFunction(()=>navigator.serviceWorker.controller!==null);
    // Install promotion is driven by the browser event, never a fake automatic prompt.
    await p.evaluate(()=>{
      const event=new Event('beforeinstallprompt',{cancelable:true});
      event.prompt=async()=>{window.installPromptCalls=(window.installPromptCalls||0)+1;};
      event.userChoice=Promise.resolve({outcome:'dismissed'});window.dispatchEvent(event);
    });
    await p.locator('#pwaInstall').waitFor({state:'visible'});await p.click('#installApp');
    check(await p.evaluate(()=>window.installPromptCalls)===1,'Install prompt not user triggered');
    await p.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));
    check(await p.locator('#pwaInstall').isHidden(),'Installed app still promoted');
    check(await p.evaluate(()=>localStorage.getItem('zee-pwa-installed'))==='1','Installation not remembered');
    await c.setOffline(true);
    await firstCount(p).fill('2');await firstNote(p).fill('Offline notiert');
    check((await queued(p)).length===1,'Offline change missing from durable outbox');
    check((await p.locator('#saveStatus').innerText()).includes('Auf Gerät gespeichert'),'Offline save status misleading');
    await p.reload();await p.locator('#toolbarPanel').waitFor({state:'visible'});
    check(await firstCount(p).inputValue()==='2'&&await firstNote(p).inputValue()==='Offline notiert','Offline reload lost edits');
    check((await queued(p)).length===1,'Reload discarded pending change');
    await c.setOffline(false);await p.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith('zee-isolated-offline:change:')));
    let saved=(await remote()).entries;
    check(saved.length===1&&saved[0].unit_one_count===2&&saved[0].note==='Offline notiert','Reconnect failed to sync only edited day');
    const firstVersion=saved[0].version;
    // Commit at the server, then lose the HTTP response. Retry must not write twice.
    let dropped=false;
    await p.route('**/api/sync',async route=>{
      if(route.request().postDataJSON().action==='syncEntries'&&!dropped){dropped=true;await route.fetch();await route.abort('failed');}
      else await route.continue();
    });
    await firstNote(p).fill('Antwort verloren');
    await p.waitForFunction(()=>document.getElementById('connectionNotice').textContent.includes('Jetzt synchronisieren'));
    check((await queued(p)).length===1,'Lost response discarded the retry');
    await p.unroute('**/api/sync');await p.locator('#connectionNotice button').click();
    await p.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith('zee-isolated-offline:change:')));
    saved=(await remote()).entries;
    check(saved[0].version===firstVersion+1&&saved[0].note==='Antwort verloren','Retry duplicated server write');
    // Another device changes the same date while this device is offline.
    await c.setOffline(true);await firstNote(p).fill('Meine Offline-Angabe');
    await api('saveEntries',{displayName:'Beispiel A',entries:[{work_date:'2026-04-01',unit_one_count:7,unit_one_minutes:25,unit_two_count:0,unit_two_minutes:60,note:'Anderes Gerät'}]});
    await c.setOffline(false);await p.locator('#syncConflicts').waitFor({state:'visible'});
    check((await p.locator('#syncConflicts').innerText()).includes('Anderes Gerät'),'Remote conflict value missing');
    check((await remote()).entries[0].note==='Anderes Gerät','Conflict silently overwrote remote data');
    await p.getByRole('button',{name:'Meine Angaben behalten',exact:true}).click();
    await p.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith('zee-isolated-offline:change:')));
    check((await remote()).entries[0].note==='Meine Offline-Angabe','Explicit local conflict choice failed');
    await c.setOffline(true);await firstNote(p).fill('Wird verworfen');
    await api('saveEntries',{displayName:'Beispiel A',entries:[{work_date:'2026-04-01',unit_one_count:9,unit_one_minutes:25,unit_two_count:0,unit_two_minutes:60,note:'Online behalten'}]});
    await c.setOffline(false);await p.locator('#syncConflicts').waitFor({state:'visible'});
    await p.getByRole('button',{name:'Online-Angaben übernehmen',exact:true}).click();
    check((await queued(p)).length===0&&await firstNote(p).inputValue()==='Online behalten','Explicit remote conflict choice failed');
    await c.setOffline(true);await firstNote(p).fill('Bleibt nach Abmelden');await p.click('#lockAccess');
    check(await p.locator('#resumeOffline').isHidden(),'Logout left offline account accessible');
    await p.reload();check(await p.locator('#resumeOffline').isHidden(),'Reload bypassed explicit logout');
    check((await queued(p)).length===1,'Logout lost unsent changes');
    await c.setOffline(false);await p.fill('#accessCode','simulation-user');await p.click('#unlockAccess');
    await p.locator('#loadPersonData').waitFor({state:'visible'});
    check(await p.locator('#toolbarPanel').isHidden(),'Re-login skipped name selection');
    await p.fill('#personName','Beispiel A');await p.click('#loadPersonData');
    await p.locator('#toolbarPanel').waitFor({state:'visible'});
    await p.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith('zee-isolated-offline:change:')));
    check((await remote()).entries[0].note==='Bleibt nach Abmelden','Re-login failed to recover employee outbox');
    check(productionRequests===0,'Local PWA contacted production');
    return {result:'PASS',offlineReload:true,reconnect:true,onlyDirtyDaysSent:true,lostResponseIdempotent:true,conflictBothChoices:true,logoutIsolation:true,reloginRecovery:true,installPromotion:true,productionRequests};
  }finally{for(const context of contexts)await context.close();}
}
