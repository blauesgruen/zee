#!/usr/bin/env node
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createBackendHarness } = require('../tests/helpers/backend-harness.cjs');

const ROOT = path.resolve(__dirname, '..');
const STATIC = new Map([
  ['/', ['zeiterfassung.html', 'text/html; charset=utf-8']],
  ['/zeiterfassung.html', ['zeiterfassung.html', 'text/html; charset=utf-8']],
  ['/worktime.js', ['worktime.js', 'text/javascript; charset=utf-8']],
  ['/offline-store.js', ['offline-store.js', 'text/javascript; charset=utf-8']],
  ['/pwa.js', ['pwa.js', 'text/javascript; charset=utf-8']],
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/icons/icon-192.png', ['dist/icons/icon-192.png', 'image/png']]
]);
const MAX_BODY = 250000;

function createPreviewServer(options = {}) {
  const harness = options.harness || createBackendHarness(options.worktime);
  const publicRoot = options.built ? path.join(ROOT,'dist') : ROOT;
  const assets = options.built ? new Map(JSON.parse(fs.readFileSync(path.join(ROOT,'prepared-backend/release-package.json'),'utf8')).files.map(file=>['/'+file.path,[file.path,file.path.endsWith('.html')?'text/html; charset=utf-8':file.path.endsWith('.js')?'text/javascript; charset=utf-8':file.path.endsWith('.png')?'image/png':'application/manifest+json']])) : STATIC;
  if (options.built) assets.set('/',assets.get('/index.html'));
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/api/sync') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        const body = await readJson(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: 'Expected a JSON object' });
        const result = await harness.call(String(body.action || ''), body, String(body.accessCode || ''));
        return sendJson(res, result.status, result.body);
      }
      if (url.pathname === '/api/preview-state') {
        if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
        return sendJson(res, 200, {
          people: harness.state.people.map(({ id, display_name }) => ({ id, displayName: display_name })),
          entries: harness.state.entries,
          worktime: [...harness.state.settings.entries()].map(([personId, value]) => ({ personId, ...value }))
        });
      }
      if (url.pathname === '/api/reset') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        await readBody(req);
        harness.reset();
        return sendJson(res, 200, { status: 'reset' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed');

      // Match the exact allowlist before reading a file. Encoded traversal and
      // every repository path outside these assets therefore return 404.
      const asset = assets.get(url.pathname);
      if (!asset) return sendText(res, 404, 'Not found');
      const filePath = path.join(publicRoot, asset[0]);
      const body = await fs.promises.readFile(filePath);
      res.writeHead(200, { 'Content-Type': asset[1], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      const status = error && error.statusCode ? error.statusCode : error instanceof SyntaxError ? 400 : 500;
      sendJson(res, status, { error: status === 500 ? 'Preview server error' : error.message });
    }
  });
  return { server, harness };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, tooLarge = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) { const error = new Error('Payload too large'); error.statusCode = 413; reject(error); }
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

async function readJson(req) {
  const text = await readBody(req);
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new SyntaxError('Invalid JSON body'); }
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}
function sendText(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  res.end(value);
}

function parsePort(args) {
  const index = args.indexOf('--port');
  if (index < 0) return 8765;
  const port = Number(args[index + 1]);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--port must be an integer from 0 to 65535');
  return port;
}

if (require.main === module) {
  let port;
  try { port = parsePort(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 2; }
  if (port !== undefined) {
    const built = process.argv.includes('--built');
    const { server } = createPreviewServer({built});
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      console.log(`Isolated preview: http://127.0.0.1:${address.port}/${built?'index.html':'zeiterfassung.html'}?previewSync=1`);
      console.log('Fake codes: simulation-user / simulation-chef');
    });
  }
}

module.exports = { createPreviewServer, parsePort };
