const assert = require('node:assert/strict');
const test = require('node:test');
const { patchSslConfig, nginxSslStatus, isValidDomain } = require('../src/routes/ssl')._test;

const paths = {
  cert: '/etc/letsencrypt/live/example.test/fullchain.pem',
  key: '/etc/letsencrypt/live/example.test/privkey.pem',
};

test('SSL patch keeps HTTP on port 80 and adds an HTTPS listener', () => {
  const original = `server {
  listen 80;
  server_name example.test;
}`;
  const patched = patchSslConfig(original, 'example.test', paths);

  assert.match(patched, /listen 80;/);
  assert.doesNotMatch(patched, /listen 80 ssl;/);
  assert.match(patched, /listen 443 ssl;/);
  assert.match(patched, /ssl_certificate \/etc\/letsencrypt\/live\/example\.test\/fullchain\.pem;/);
  assert.equal(nginxSslStatus(patched, 'example.test', paths).upToDate, true);
});

test('SSL patch upgrades an existing 443 listener without duplicating it', () => {
  const original = `server {
  listen 80 ssl;
  listen 443;
  server_name example.test;
}`;
  const patched = patchSslConfig(original, 'example.test', paths);

  assert.match(patched, /listen 80;/);
  assert.match(patched, /listen 443 ssl;/);
  assert.equal((patched.match(/listen 443 ssl;/g) || []).length, 1);
});

test('domain validation rejects malformed DNS labels', () => {
  assert.equal(isValidDomain('panel.example.test'), true);
  assert.equal(isValidDomain('-panel.example.test'), false);
  assert.equal(isValidDomain('panel..example.test'), false);
  assert.equal(isValidDomain('panel.example.test;'), false);
});
