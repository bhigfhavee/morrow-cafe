import assert from 'node:assert/strict';
import { test, beforeEach, afterEach } from 'node:test';
import bookings from '../api/bookings.js';
import orders from '../api/orders.js';

const envKeys = ['META_ACCESS_TOKEN', 'META_PHONE_NUMBER_ID', 'OWNER_WHATSAPP', 'META_GRAPH_API_VERSION', 'WHATSAPP_TEMPLATE_LANGUAGE', 'WHATSAPP_BOOKING_TEMPLATE', 'WHATSAPP_ORDER_TEMPLATE', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'MORROW_RATE_LIMIT_SECRET', 'MORROW_NOTIFICATION_SCOPE', 'VERCEL'];
const before = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
const originalFetch = globalThis.fetch;
const book = { ref: 'MOR-123', name: 'Demo Guest', phone: '+2348000000000', guests: '3', date: '28 December', time: '12:00', notes: 'Window seat' };
const order = { ref: 'MOR-124', name: 'Demo Guest', phone: '+2348000000000', pickupDate: '28 December', pickupTime: '09:00', items: '1 coffee\n2 teas', total: 'NGN 3,000', notes: '' };
let calls;

beforeEach(() => {
  calls = [];
  for (const k of envKeys) delete process.env[k];
  Object.assign(process.env, { META_ACCESS_TOKEN: 'mock-token', META_PHONE_NUMBER_ID: '12345', OWNER_WHATSAPP: '2348000000000', UPSTASH_REDIS_REST_URL: 'https://redis.example.test', UPSTASH_REDIS_REST_TOKEN: 'mock-redis-token', MORROW_RATE_LIMIT_SECRET: 'x'.repeat(32), MORROW_NOTIFICATION_SCOPE: 'test' });
  globalThis.fetch = async (url, options) => {
    if (url === 'https://redis.example.test/') return { ok: true, json: async () => ({ result: 0 }) };
    calls.push({ url, options });
    return { ok: true, json: async () => ({ messages: [{ id: 'test-id' }] }) };
  };
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const k of envKeys) {
    if (before[k] === undefined) delete process.env[k];
    else process.env[k] = before[k];
  }
});

async function invoke(handler, body, method = 'POST') {
  const result = {};
  const res = { status(n) { result.status = n; return this; }, json(data) { result.body = data; return this; }, setHeader() {} };
  await handler({ method, body, socket: { remoteAddress: '192.0.2.1' } }, res);
  return result;
}

test('booking supplies seven separate template parameters in the documented order', async () => {
  assert.equal((await invoke(bookings, book)).status, 200);
  const params = JSON.parse(calls[0].options.body).template.components[0].parameters;
  assert.deepEqual(params.map(p => p.text), Object.values(book));
});
test('order supplies eight parameters and normalizes multiline notes; preserves message ID', async () => {
  assert.deepEqual(await invoke(orders, order), { status: 200, body: { success: true, messageId: 'test-id' } });
  const params = JSON.parse(calls[0].options.body).template.components[0].parameters;
  assert.equal(params.length, 8);
  assert.equal(params[5].text, '1 coffee 2 teas');
  assert.equal(params[7].text, 'None');
});
test('non-POST requests are rejected without calling provider', async () => {
  assert.equal((await invoke(bookings, book, 'GET')).status, 405);
  assert.equal(calls.length, 0);
});
test('missing field and invalid body are rejected without calling provider', async () => {
  assert.equal((await invoke(orders, { ...order, name: '' })).status, 400);
  assert.equal((await invoke(bookings, null)).status, 400);
  assert.equal(calls.length, 0);
});
test('missing recipient configuration fails closed', async () => {
  delete process.env.OWNER_WHATSAPP;
  assert.equal((await invoke(bookings, book)).status, 503);
  assert.equal(calls.length, 0);
});
test('provider rejection and network failure return controlled errors', async () => {
  globalThis.fetch = async (url) => url === 'https://redis.example.test/' ? { ok: true, json: async () => ({ result: 0 }) } : { ok: false };
  assert.equal((await invoke(bookings, book)).status, 502);
  globalThis.fetch = async (url) => { if (url === 'https://redis.example.test/') return { ok: true, json: async () => ({ result: 0 }) }; throw new Error('network'); };
  assert.equal((await invoke(orders, order)).status, 500);
});

test('missing Redis configuration fails closed before outbound delivery', async () => {
  delete process.env.MORROW_RATE_LIMIT_SECRET;
  assert.equal((await invoke(bookings, book)).status, 503);
  assert.equal(calls.length, 0);
});
test('shared rejection prevents both endpoints from contacting WhatsApp', async () => {
  let limiterCalls = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://redis.example.test/');
    const command = JSON.parse(options.body);
    assert.equal(command[0], 'EVAL');
    assert.equal(command[2], 3);
    assert.ok(!options.body.includes(book.phone));
    assert.ok(!options.body.includes('192.0.2.1'));
    limiterCalls++;
    return { ok: true, json: async () => ({ result: 40 }) };
  };
  assert.equal((await invoke(bookings, book)).status, 429);
  assert.equal((await invoke(orders, order)).status, 429);
  assert.equal(limiterCalls, 2);
});
test('malformed budget response or network failure prevents delivery', async () => {
  for (const value of [{ result: -1 }, { result: '0' }, { result: 0, error: 'bad' }]) {
    globalThis.fetch = async () => ({ ok: true, json: async () => value });
    assert.equal((await invoke(orders, order)).status, 503);
  }
  globalThis.fetch = async () => { throw Error('network'); };
  assert.equal((await invoke(orders, order)).status, 503);
});
