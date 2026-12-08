import test from 'node:test';
import assert from 'node:assert/strict';
import {campusSourceAllowlist} from '../deploy/node28/campus-ingress.mjs';

test('campus ingress adds a verified VPN peer while retaining the campus subnet', () => {
  const allowlist = campusSourceAllowlist('192.0.24.0/21', ['198.51.100.81/32']);
  assert.equal(allowlist.check('192.0.27.90'), true);
  assert.equal(allowlist.check('198.51.100.81'), true);
  assert.equal(allowlist.check('198.51.100.82'), false);
  assert.equal(allowlist.check('203.0.113.1'), false);
  assert.equal(campusSourceAllowlist('192.0.24.0/21').check('198.51.100.81'), false);
});

test('campus ingress rejects malformed or overly broad supplemental networks', () => {
  for (const value of ['0.0.0.0/0', '198.51.100.0/16', '198.51.100.1/32/comment', '::1/32']) {
    assert.throws(() => campusSourceAllowlist('192.0.24.0/21', [value]), /IPv4 子网/u);
  }
  assert.throws(() => campusSourceAllowlist('192.0.24.0/21', '198.51.100.1/32'), /子网列表/u);
});
