/* Isolated VM harness for the local Edge Function. It never uses network I/O. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Request, Response, Headers } = globalThis;

function createBackendHarness(worktime = require('../../worktime.js')) {
  const people = ['A', 'B', 'Leer'].map((name, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i + 1}`,
    display_name: `Beispiel ${name}`, access_id: `beispiel-${name.toLowerCase()}`
  }));
  const entries = [];
  const settings = new Map();
  const state = { people, entries, settings, writes: 0 };
  const env = { ZEE_USER_ACCESS_CODE: 'simulation-user', ZEE_CHEF_ACCESS_CODE: 'simulation-chef', SUPABASE_URL: 'https://simulation.invalid', SUPABASE_SERVICE_ROLE_KEY: 'simulation-key' };
  let handler;
  const fakeFetch = async (url, init) => {
    const parsed = new URL(url);
    if (parsed.origin !== 'https://simulation.invalid') throw new Error('Network access blocked by harness');
    const pathName = parsed.pathname.replace('/rest/v1/', '');
    if (pathName === 'rpc/save_worktime_settings') {
      state.writes++;
      const { p_person_id, p_rules, p_expected_revision } = JSON.parse(init.body);
      const old = settings.get(p_person_id) || { rules: [], revision: 0 };
      if (old.revision !== p_expected_revision) return new Response(JSON.stringify({ code: 'PT409' }), { status: 400 });
      const saved = { person_id: p_person_id, rules: p_rules, revision: old.revision + 1 };
      settings.set(p_person_id, saved);
      return new Response(JSON.stringify([saved]));
    }
    if (init.method === 'POST') {
      state.writes++;
      if (!pathName.startsWith('time_entries')) throw new Error(`Unexpected POST ${pathName}`);
      for (const row of JSON.parse(init.body)) {
        const index = entries.findIndex(e => e.person_id === row.person_id && e.work_date === row.work_date);
        if (index < 0) entries.push({ ...row, version: 1 }); else entries[index] = { ...entries[index], ...row, version: entries[index].version + 1 };
      }
      return new Response('[]');
    }
    if (init.method !== 'GET') throw new Error(`Unexpected method ${init.method}`);
    const table = pathName.split('?')[0];
    let rows = table === 'people' ? people : table === 'zee_worktime_settings' ? [...settings.values()] : entries;
    for (const [key, value] of parsed.searchParams) {
      const [op, ...rest] = value.split('.'), arg = rest.join('.');
      if (op === 'eq') rows = rows.filter(r => String(r[key]) === arg);
      if (op === 'gte') rows = rows.filter(r => String(r[key]) >= arg);
      if (op === 'lte') rows = rows.filter(r => String(r[key]) <= arg);
      if (op === 'ilike') rows = rows.filter(r => String(r[key]).startsWith(arg.replace('*', '').replace(/%/g, '')));
    }
    const order = parsed.searchParams.get('order');
    if (order) { const field = order.split('.')[0]; rows = [...rows].sort((a, b) => String(a[field]).localeCompare(String(b[field]))); }
    const limit = parsed.searchParams.get('limit');
    if (limit) rows = rows.slice(0, Number(limit));
    return new Response(JSON.stringify(rows));
  };
  const context = vm.createContext({ Deno: { env: { get: key => env[key] }, serve: fn => { handler = fn; } }, fetch: fakeFetch, Request, Response, Headers, TextEncoder, URL, Intl, Date, console: { error() {}, warn() {}, log() {} }, Worktime: worktime, globalThis: { Worktime: worktime } });
  const source = fs.readFileSync(path.join(__dirname, '../../supabase/functions/zee-sync/index.js'), 'utf8').replace(/^import\s+["']\.\.\/\_shared\/worktime\.js["'];\s*/m, '');
  vm.runInContext(source, context);
  async function call(action, body = {}, code = 'simulation-user') {
    const response = await handler(new Request('https://simulation.invalid', { method: 'POST', body: JSON.stringify({ action, accessCode: code, ...body }) }));
    return { status: response.status, body: await response.json() };
  }
  function reset() { entries.splice(0); settings.clear(); state.writes = 0; }
  return { call, handler, state, reset };
}

module.exports = { createBackendHarness };
