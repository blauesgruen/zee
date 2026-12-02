const assert = require('node:assert/strict');
const http = require('node:http');
const { createPreviewServer, parsePort } = require('../tools/preview-server.cjs');

function rawRequest(port, pathname, method = 'GET', body = '') {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: pathname, method, headers: body ? { 'content-type': 'application/json' } : {} }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

(async () => {
  assert.equal(parsePort([]), 8765);
  assert.equal(parsePort(['--port', '0']), 0);
  assert.throws(() => parsePort(['--port', '99999']));
  const { server, harness } = createPreviewServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    assert.equal(server.address().address, '127.0.0.1');
    const app = await rawRequest(port, '/zeiterfassung.html?previewSync=1');
    assert.equal(app.status, 200);
    assert.match(app.body, /previewSync/);
    assert.equal((await rawRequest(port, '/worktime.js')).status, 200);
    for (const route of ['/prepared-backend/README.md', '/tests/fixtures/supabase-anonymized.json', '/supabase/functions/zee-sync/index.ts', '/..%2fprepared-backend%2fREADME.md']) {
      assert.equal((await rawRequest(port, route)).status, 404, route);
    }
    assert.equal((await rawRequest(port, '/api/sync', 'GET')).status, 405);
    assert.equal((await rawRequest(port, '/api/sync', 'POST', '{bad')).status, 400);
    const login = await rawRequest(port, '/api/sync', 'POST', JSON.stringify({ action: 'unlock', accessCode: 'simulation-user' }));
    assert.equal(login.status, 200);
    assert.equal(JSON.parse(login.body).role, 'user');
    const person = await rawRequest(port, '/api/sync', 'POST', JSON.stringify({ action: 'loadPerson', displayName: 'Beispiel A', accessCode: 'simulation-user' }));
    assert.equal(JSON.parse(person.body).worktime.revision, 0);
    const rules = [{ from: '2026-01', mode: 'work', targetMode: 'daily', target: null, weekdays: { 0: 0, 1: 480, 2: 480, 3: 480, 4: 480, 5: 480, 6: 0 }, dayTargets: {} }];
    const saved = await rawRequest(port, '/api/sync', 'POST', JSON.stringify({ action: 'saveWorktime', displayName: 'Beispiel A', rules, expectedRevision: 0, accessCode: 'simulation-user' }));
    assert.equal(JSON.parse(saved.body).worktime.revision, 1);
    assert.equal(harness.state.settings.size, 1, 'HTTP writes share the harness state');
    const reset = await rawRequest(port, '/api/reset', 'POST', '{}');
    assert.equal(reset.status, 200);
    assert.equal(harness.state.settings.size, 0);
    const previewState = JSON.parse((await rawRequest(port, '/api/preview-state')).body);
    assert.equal(previewState.people.length, 3);
    assert.equal(JSON.stringify(previewState).includes('SUPABASE_SERVICE_ROLE_KEY'), false);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  console.log('Preview server route assertions passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
