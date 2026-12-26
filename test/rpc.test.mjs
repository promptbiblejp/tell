// A public endpoint is busy now and then. The auditor asks again for that, and only for that.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { HttpRpc } from '../core/rpc.mjs';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// Answer each request from a list: a number is an HTTP status, an object is a JSON-RPC body,
// an Error is a network failure.
function serve(answers) {
  const asked = [];
  globalThis.fetch = async (url, init) => {
    asked.push(JSON.parse(init.body).method);
    const next = answers.shift();
    if (next instanceof Error) throw next;
    if (typeof next === 'number') return { ok: false, status: next, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => next };
  };
  return asked;
}
const quiet = { sleep: async () => {} };

test('a busy answer is asked again, and the pauses grow', async () => {
  const pauses = [];
  const asked = serve([504, 429, new Error('fetch failed'), { error: { message: 'Rate limit exceeded' } }, { result: '0x61' }]);
  const rpc = new HttpRpc('http://example.invalid', { retries: 4, pauseMs: 2000, sleep: async (ms) => { if (ms > 1000) pauses.push(ms); } });
  assert.equal(await rpc.call('eth_chainId'), '0x61');
  assert.equal(asked.length, 5);
  // Waits of a second or less are the spacing between requests, not the pauses.
  assert.deepEqual(pauses, [2000, 6000, 18000, 30000]);
  assert.equal(rpc.retried, 4);
});

test('it gives up after the retries it was allowed', async () => {
  const asked = serve([503, 503, 503, 503]);
  const rpc = new HttpRpc('http://example.invalid', { retries: 2, ...quiet });
  await assert.rejects(rpc.call('eth_blockNumber'), /eth_blockNumber: HTTP 503/);
  assert.equal(asked.length, 3);
});

test('a refusal that asking again cannot fix is final at once', async () => {
  for (const answer of [400, 401, 404, { error: { message: 'ranges over 100 blocks are not supported on free plan' } }, { error: { message: 'execution reverted' } }]) {
    const asked = serve([answer, { result: '0x1' }]);
    const rpc = new HttpRpc('http://example.invalid', { retries: 4, ...quiet });
    await assert.rejects(rpc.call('eth_getLogs'));
    assert.equal(asked.length, 1, JSON.stringify(answer));
  }
});

test('without retries nothing is asked twice, as a local node wants', async () => {
  const asked = serve([504, { result: '0x1' }]);
  await assert.rejects(new HttpRpc('http://example.invalid').call('eth_chainId'), /HTTP 504/);
  assert.equal(asked.length, 1);
});

test('a busy answer halves how many requests go out at once, down to one', async () => {
  let out = 0;
  let most = 0;
  let busyLeft = 3;
  globalThis.fetch = async () => {
    out++;
    most = Math.max(most, out);
    await new Promise((r) => setTimeout(r, 2));
    out--;
    if (busyLeft-- > 0) return { ok: false, status: 429, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ result: '0x1' }) };
  };
  let clock = 0;
  const rpc = new HttpRpc('http://example.invalid', { retries: 4, parallel: 8, now: () => clock, sleep: async (ms) => { clock += ms; } });
  await Promise.all(Array.from({ length: 24 }, () => rpc.call('eth_chainId')));
  assert.equal(most, 8, 'it starts at the width it was given');
  assert.equal(rpc.parallel, 1);
  most = 0;
  await Promise.all(Array.from({ length: 6 }, () => rpc.call('eth_chainId')));
  assert.equal(most, 1, 'and is still narrow right afterwards');
  // Calm answers widen it again, a step for every run of them, and close the gap.
  for (let i = 0; i < 400; i++) await rpc.call('eth_chainId');
  assert.equal(rpc.parallel, 8);
  assert.equal(rpc.gapMs, 0);
});

test('it waits as long as the endpoint asks, and never more than half a minute by itself', async () => {
  const pauses = [];
  const answers = [{ status: 429, after: '7' }, { status: 429 }, { status: 429 }, { status: 429 }, { status: 429 }, { status: 429 }, { status: 200 }];
  globalThis.fetch = async () => {
    const a = answers.shift();
    return { ok: a.status === 200, status: a.status, headers: { get: () => a.after ?? null }, json: async () => ({ result: '0x1' }) };
  };
  // A clock that moves only when the client sleeps, so the spacing between requests is exact.
  let clock = 0;
  const rpc = new HttpRpc('http://example.invalid', { retries: 7, pauseMs: 400, now: () => clock, sleep: async (ms) => { clock += ms; if (ms > 1000) pauses.push(ms); } });
  assert.equal(await rpc.call('eth_chainId'), '0x1');
  assert.deepEqual(pauses, [7000, 1200, 3600, 10800, 30000, 30000]);
  assert.ok(rpc.gapMs >= 100 && rpc.gapMs <= 1000);
});
