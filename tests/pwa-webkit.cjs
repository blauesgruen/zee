/* Focused WebKit QA against the built local preview. Never resets the preview DB. */
const assert = require('node:assert/strict');
const path = require('node:path');

const base = 'http://127.0.0.1:8766';
const playwrightRoot = path.join(process.env.LOCALAPPDATA || '', 'npm-cache', '_npx', '9833c18b2d85bc59', 'node_modules', 'playwright');
const { webkit } = require(playwrightRoot);
const iphoneSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function main() {
  console.log('Reading synthetic preview state');
  const before = await json(`${base}/api/preview-state`);
  const b = before.people.find(person => person.displayName === 'Beispiel B');
  assert.ok(b, 'synthetic employee Beispiel B is available');
  if (!before.worktime.some(item => item.personId === b.id && item.rules && item.rules.length)) {
    const response = await fetch(`${base}/api/sync`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        accessCode: 'simulation-user', action: 'saveWorktime', displayName: 'Beispiel B', expectedRevision: 0,
        rules: [{ from: '0001-01', mode: 'overtime', targetMode: 'daily', target: null, weekdays: {}, dayTargets: {} }]
      })
    });
    assert.equal(response.status, 200, `prepare only Beispiel B worktime (${response.status})`);
  }
  console.log('Prepared only Beispiel B; launching Windows WebKit');

  const browser = await webkit.launch({ headless: true });
  const errors = [], productionRequests = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: iphoneSafari
    });
    await context.route('https://*.supabase.co/**', route => { productionRequests.push(route.request().url()); return route.abort(); });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    await page.goto(`${base}/index.html?previewSync=1`);
    console.log('Loaded built preview in iPhone Safari context');
    await page.fill('#accessCode', 'simulation-user');
    await page.click('#unlockAccess');
    await page.locator('#loadPersonData').waitFor({ state: 'visible' });
    await page.fill('#personName', 'Beispiel B');
    await page.click('#loadPersonData');
    await page.locator('#toolbarPanel').waitFor({ state: 'visible' });
    console.log('Loaded synthetic employee B');

    assert.equal(await page.locator('#pwaInstall').isVisible(), true, 'iPhone Safari shows install help');
    await page.click('#installApp');
    assert.equal(await page.locator('#installHelp').isVisible(), true, 'install button reveals manual Safari steps');
    assert.match(await page.locator('#installHelp').innerText(), /Zum Home-Bildschirm/i);
    await page.click('#alreadyInstalled');
    assert.equal(await page.locator('#pwaInstall').isHidden(), true, 'Safari can remember an already installed app');

    const serviceWorkerAvailable = await page.evaluate(() => 'serviceWorker' in navigator);
    assert.equal(serviceWorkerAvailable, true, 'WebKit exposes Service Worker API');
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
    console.log('Service Worker controls first page');

    const firstMobileDay = page.locator('#mobileRows .day-card').first();
    const chosenDate = await firstMobileDay.locator('.day-card-title').innerText();
    const count = firstMobileDay.locator('.count-control input').first();
    await context.setOffline(true);
    await count.fill('4');
    await page.waitForFunction(() => Object.keys(localStorage).some(key => key.startsWith('zee-isolated-offline:change:')));
    const pendingBeforeReload = await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('zee-isolated-offline:change:')));
    assert.equal(pendingBeforeReload.length, 1, 'offline edit is in the per-day outbox');
    assert.match(await page.locator('#saveStatus').innerText(), /Auf Gerät gespeichert/i);

    await page.reload();
    await page.locator('#toolbarPanel').waitFor({ state: 'visible', timeout: 20000 });
    console.log('Reloaded while offline');
    assert.equal(await page.locator('#pwaInstall').isHidden(), true, 'Remembered installation stays hidden after reload');
    const countAfterReload = page.locator('#mobileRows .day-card').first().locator('.count-control input').first();
    assert.equal(await countAfterReload.inputValue(), '4', 'offline edit survives a Service Worker reload');
    const pendingAfterReload = await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('zee-isolated-offline:change:')));
    assert.deepEqual(pendingAfterReload, pendingBeforeReload, 'reload preserves the queued local change');
    assert.deepEqual(errors, [], `no page parse/runtime errors: ${errors.join('; ')}`);
    await context.close();

    const standaloneContext = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: iphoneSafari
    });
    await standaloneContext.addInitScript(() => Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true }));
    await standaloneContext.route('https://*.supabase.co/**', route => { productionRequests.push(route.request().url()); return route.abort(); });
    const standalonePage = await standaloneContext.newPage();
    await standalonePage.goto(`${base}/index.html?previewSync=1`);
    assert.equal(await standalonePage.locator('#pwaInstall').isHidden(), true, 'standalone mode hides install help');
    await standaloneContext.close();

    assert.deepEqual(productionRequests, [], 'no production Supabase request was attempted');
    const after = await json(`${base}/api/preview-state`);
    const bEntriesBefore = before.entries.filter(entry => entry.person_id === b.id);
    const bEntriesAfter = after.entries.filter(entry => entry.person_id === b.id);
    assert.deepEqual(bEntriesAfter, bEntriesBefore, 'offline QA did not write entry data to the preview backend');
    console.log(JSON.stringify({ result: 'PASS', webkit: 'Windows WebKit 27.2', safariInstallHelp: true, standaloneHidesHelp: true, serviceWorkerReload: true, localOutboxSurvives: true, syncedServerEntries: false, productionRequests: 0, testDate: chosenDate }));
  } finally {
    await browser.close();
  }
}

async function json(url) {
  const response = await fetch(url);
  assert.equal(response.status, 200, `${url} responds`);
  return response.json();
}

main().catch(error => { console.error(error); process.exitCode = 1; });
