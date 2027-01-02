import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { consumeScript, networkKey } from '../lib/notification-limit.js';

test('direct requests use socket address, not spoofed forwarding headers', () => {
  const old = process.env.VERCEL; delete process.env.VERCEL;
  try {
    assert.equal(networkKey({ headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '192.0.2.1' } }), '192.0.2.1');
    assert.equal(networkKey({ socket: { remoteAddress: '::ffff:192.0.2.1' } }), '192.0.2.1');
    assert.equal(networkKey({ socket: { remoteAddress: '2001:db8:1:2::1' } }), networkKey({ socket: { remoteAddress: '2001:db8:1:2::2' } }));
    assert.throws(() => networkKey({ socket: { remoteAddress: 'not-an-ip' } }));
  } finally { if (old === undefined) delete process.env.VERCEL; else process.env.VERCEL = old; }
});
test('Vercel requests require a single valid ingress IP', () => {
  const old = process.env.VERCEL; process.env.VERCEL = '1';
  try {
    assert.equal(networkKey({ headers: { 'x-vercel-forwarded-for': '192.0.2.2' } }), '192.0.2.2');
    assert.throws(() => networkKey({ headers: { 'x-vercel-forwarded-for': '192.0.2.2, 192.0.2.3' } }));
    assert.throws(() => networkKey({ socket: { remoteAddress: '192.0.2.1' } }));
  } finally { if (old === undefined) delete process.env.VERCEL; else process.env.VERCEL = old; }
});

test('disposable Redis enforces shared budgets atomically and denied requests do not charge other keys',
  { skip: process.env.TEST_LOCAL_REDIS !== '1' }, () => {
    const root = 'morrow-test:' + randomUUID();
    const globalKey = root + ':global', ip1 = root + ':ip1', ip2 = root + ':ip2';
    const redis = (...args) => execFileSync('redis-cli', ['-h','127.0.0.1','-p','6379','--raw', ...args], { encoding:'utf8', timeout: 3000 }).trim();
    const attempt = (network) => Number(redis('EVAL', consumeScript, '2', globalKey, network, '2','60','1','30'));
    try {
      assert.equal(attempt(ip1), 0);
      assert.ok(attempt(ip1) > 0);
      assert.equal(redis('GET',globalKey), '1');
      assert.equal(attempt(ip2), 0);
      assert.ok(attempt(ip2) > 0);
      assert.equal(redis('GET',globalKey), '2');
      assert.ok(Number(redis('TTL',globalKey)) > 0);
      assert.ok(Number(redis('TTL',ip1)) > 0);
      // A corrupt per-network counter must not debit shared capacity.
      for (const bad of ['-3','0','1.5','1e2','invalid']) {
        redis('SET',globalKey,'1','EX','60');
        redis('SET',ip1,bad,'EX','30');
        assert.ok(Number.isNaN(attempt(ip1)));
        assert.equal(redis('GET',globalKey),'1');
      }
      redis('SET',ip1,'1','EX','120');
      assert.ok(Number.isNaN(attempt(ip1)));
      assert.equal(redis('GET',globalKey),'1');
    } finally { redis('DEL',globalKey,ip1,ip2); }
});

