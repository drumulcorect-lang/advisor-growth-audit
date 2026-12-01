'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isPublicIPv4, validatePublicUrl } = require('../src/safe-fetch');

test('accepts a normal public HTTPS URL', () => {
  const url = validatePublicUrl('https://example.com/advisors');
  assert.equal(url.hostname, 'example.com');
  assert.equal(url.protocol, 'https:');
});

test('rejects local and private destinations', () => {
  for (const address of ['http://localhost', 'http://127.0.0.1', 'http://10.0.0.1', 'http://192.168.1.1', 'http://172.20.0.1']) {
    assert.throws(() => validatePublicUrl(address));
  }
});

test('rejects non-web protocols, credentials, and unusual ports', () => {
  assert.throws(() => validatePublicUrl('file:///etc/passwd'));
  assert.throws(() => validatePublicUrl('https://user:pass@example.com'));
  assert.throws(() => validatePublicUrl('https://example.com:8443'));
});

test('public IPv4 classifier blocks reserved ranges', () => {
  assert.equal(isPublicIPv4('8.8.8.8'), true);
  assert.equal(isPublicIPv4('10.0.0.1'), false);
  assert.equal(isPublicIPv4('169.254.1.1'), false);
  assert.equal(isPublicIPv4('192.0.2.10'), false);
});
