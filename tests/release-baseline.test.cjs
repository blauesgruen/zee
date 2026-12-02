const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const baseline = require('../prepared-backend/release-baseline.json');
assert.equal(baseline.repository, 'blauesgruen/zee');
assert.equal(baseline.ref, '80e7e12e604fcbcca2cbb04fe42c32d1c62c6efc');
assert.deepEqual(baseline.files.map(file=>file.path).sort(), ['index.html','manifest.webmanifest','service-worker.js']);
for (const file of baseline.files) {
  const body = Buffer.from(file.content, 'utf8');
  const hash = crypto.createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
  assert.equal(hash, file.gitBlobSha, `${file.path}: snapshot must match the fetched Git blob`);
}
const worker = baseline.files.find(file=>file.path === 'service-worker.js').content;
assert.match(worker, /zeiterfassung-pwa-v8/);
assert.equal(baseline.edgeFunction.version, 8);
console.log('PASS: all three rollback file snapshots match their Git blob hashes.');
