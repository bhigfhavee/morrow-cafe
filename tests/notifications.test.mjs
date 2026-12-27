import assert from 'node:assert/strict';
import { test, beforeEach, afterEach } from 'node:test';
import bookings from '../api/bookings.js';
import orders from '../api/orders.js';

const envKeys = ['META_ACCESS_TOKEN', 'META_PHONE_NUMBER_ID', 'OWNER_WHATSAPP', 'META_GRAPH_API_VERSION', 'WHATSAPP_TEMPLATE_LANGUAGE', 'WHATSAPP_BOOKING_TEMPLATE', 'WHATSAPP_ORDER_TEMPLATE'];
const before = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
const originalFetch = globalThis.fetch;
const book = { ref: 'MOR-123', name: 'Demo Guest', phone: '+2348000000000', guests: '3', date: '28 December', time: '12:00', notes: 'Window seat' };
const order = { ref: 'MOR-124', name: 'Demo Guest', phone: '+2348000000000', pickupDate: '28 December', pickupTime: '09:00', items: '1 coffee\n2 teas', total: 'NGN 3,000', notes: '' };
let calls;

beforeEach(() => {
  calls = [];
  for (const k of envKeys) delete process.env[k];
  Object.assign(process.env, { META_ACCESS_TOKEN: 'mock-token', META_PHONE_NUMBER_ID: '12345', OWNER_WHATSAPP: '2348000000000' });
  globalThis.fetch = async (url, options) => {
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
  await handler({ method, body }, res);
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
  globalThis.fetch = async () => ({ ok: false });
  assert.equal((await invoke(bookings, book)).status, 502);
  globalThis.fetch = async () => { throw new Error('network'); };
  assert.equal((await invoke(orders, order)).status, 500);
});
