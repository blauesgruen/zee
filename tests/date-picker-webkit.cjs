/*
 * Focused WebKit regression check for native date-picker overlays and year defaults.
 * Run with: node tests/date-picker-webkit.cjs
 * Uses a task-local Playwright package from the npm cache; no project dependency is added.
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const htmlPath = path.resolve(__dirname, '..', 'zeiterfassung.html');
const playwrightRoot = path.join(process.env.LOCALAPPDATA || '', 'npm-cache', '_npx', '9833c18b2d85bc59', 'node_modules', 'playwright');
const { webkit } = require(playwrightRoot);

async function main() {
  const html = fs.readFileSync(htmlPath);
  const server = http.createServer((req, res) => {
    if (req.url === '/worktime.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.resolve(__dirname, '..', 'worktime.js')));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await webkit.launch({ headless: true });
  try {
    const nowYear = new Date().getFullYear();
    await checkDefaults(browser, url, nowYear, null, null, 'empty storage');
    await checkDefaults(browser, url, nowYear,
      { startDate: '2021-02-01', endDate: '2021-03-31', viewMonth: '2024-07-01', entries: {} },
      null, 'stale cached range');
    await checkDefaults(browser, url, 2028,
      { startDate: '2027-01-01', endDate: '2027-12-31', viewMonth: '2027-12-01', entries: {} },
      '2028-01-01T12:00:00Z', 'year rollover');
    await checkNativePicker(browser, url, nowYear);
    console.log('PASS WebKit: empty/stale/rollover year defaults and preserved month view');
    console.log('PASS WebKit: date icon hit target is the native input; click/fill sync works without showPicker');
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

async function checkDefaults(browser, url, year, state, fixedDate, label) {
  const context = await browser.newContext();
  if (fixedDate) {
    await context.addInitScript(({ iso }) => {
      const NativeDate = Date;
      const fixed = new NativeDate(iso).valueOf();
      class FrozenDate extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [fixed])); }
        static now() { return fixed; }
      }
      window.Date = FrozenDate;
    }, { iso: fixedDate });
  }
  if (state) await context.addInitScript(value => localStorage.setItem('zee-preview-v3', JSON.stringify(value)), state);
  const page = await context.newPage();
  await page.goto(url);
  const range = await page.evaluate(() => ({
    start: document.querySelector('#startDatePicker').value,
    end: document.querySelector('#endDatePicker').value,
    monthRows: document.querySelector('#entryRows').textContent
  }));
  assert.equal(range.start, `${year}-01-01`, `${label}: default start`);
  assert.equal(range.end, `${year}-12-31`, `${label}: default end`);
  if (state && state.viewMonth) {
    const [y, m, d] = state.viewMonth.split('-');
    const expectedFirstDay = `${d}.${m}.${y.slice(-2)}`;
    assert.ok(range.monthRows.includes(expectedFirstDay), `${label}: persisted month view`);
  }
  await context.close();
}

async function checkNativePicker(browser, url, year) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addInitScript(() => {
    // Ensure the test can pass only through native input interaction.
    try { Object.defineProperty(HTMLInputElement.prototype, 'showPicker', { configurable: true, value: undefined }); } catch (_) {}
  });
  await context.addInitScript(value => localStorage.setItem('zee-preview-v3', JSON.stringify(value)), {
    name: 'Isolated WebKit QA', unitOneName: 'Einheit 1', unitOneMinutes: 25,
    unitTwoName: 'Einheit 2', unitTwoMinutes: 60, entries: {},
    worktime: { revision: 1, rules: [{ from: '2020-01', mode: 'overtime', targetMode: 'daily', target: null, weekdays: {}, dayTargets: {} }] }
  });
  const page = await context.newPage();
  await page.goto(url);
  for (const id of ['startDatePicker', 'endDatePicker']) {
    const picker = page.locator(`#${id}`);
    const box = await picker.boundingBox();
    assert.ok(box && box.width >= 32 && box.height >= 32, `${id}: native input has a usable hit area`);
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, {
      x: box.x + box.width / 2, y: box.y + box.height / 2
    });
    assert.equal(hit, id, `${id}: icon tap location hits native input`);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    assert.equal(await picker.evaluate(el => document.activeElement === el), true, `${id}: native field receives focus from icon click`);
    await picker.fill(`${year}-04-17`);
    // WebKit Playwright fill emits input but not change for type=date; commit the
    // selected value as the native picker does when the user confirms a date.
    await picker.evaluate(el => el.dispatchEvent(new Event('change', { bubbles: true })));
    const expectedDay = id === 'startDatePicker' ? '01' : '30';
    assert.equal(await page.locator(id === 'startDatePicker' ? '#startDate' : '#endDate').inputValue(), `${expectedDay}.04.${String(year).slice(-2)}`, `${id}: native date change syncs to TT.MM.JJ field`);
  }
  await context.close();
}

main().catch(error => { console.error(error); process.exitCode = 1; });
