/* Run with Playwright available as a dev tool, or PLAYWRIGHT_MODULE set to it. */
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
  const profile=path.resolve(__dirname,'../.playwright-mcp/pwa-installability-'+Date.now());
  const context=await chromium.launchPersistentContext(profile,{channel:process.env.PWA_BROWSER_CHANNEL||'chrome',headless:true,args:['--disable-background-networking']});
  try{
    const page=await context.newPage();
    await page.route('https://*.supabase.co/**',route=>route.abort());
    await page.goto('http://127.0.0.1:8766/index.html?previewSync=1');
    await page.evaluate(()=>navigator.serviceWorker.ready);
    await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
    const cdp=await context.newCDPSession(page);
    const manifest=await cdp.send('Page.getAppManifest');
    const install=await cdp.send('Page.getInstallabilityErrors');
    assert.deepEqual(manifest.errors,[]);
    assert.deepEqual(install.installabilityErrors,[]);
    const icons=await page.evaluate(async()=>{
      const m=await(await fetch(document.querySelector('link[rel=manifest]').href)).json();
      return Promise.all(m.icons.map(async icon=>{
        const blob=await(await fetch(icon.src)).blob(),bitmap=await createImageBitmap(blob);
        return {size:icon.sizes,width:bitmap.width,height:bitmap.height,purpose:icon.purpose};
      }));
    });
    assert.ok(icons.every(icon=>icon.size===`${icon.width}x${icon.height}`));
    assert.ok(icons.some(icon=>icon.purpose==='maskable'));
    const result={result:'PASS',incognito:false,manifestErrors:manifest.errors,installabilityErrors:install.installabilityErrors,icons};
    fs.writeFileSync(path.resolve(__dirname,'../.playwright-mcp/installability-result.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify(result));
  }finally{await context.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
