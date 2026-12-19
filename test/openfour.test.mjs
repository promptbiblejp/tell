// The OpenFour Trade module: does it behave as OpenFour's module rules ask, and what does
// Tell say about it and about its flawed first draft?

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startAnvil } from '../scenario/play.mjs';
import { playOpenFour, TOKEN_BIDS } from '../scenario/openfour.mjs';
import { audit } from '../core/audit.mjs';
import { fromHex } from '../core/keccak.mjs';

let node;
let world;
const r = {};

before(async () => {
  node = await startAnvil(8596);
  world = await playOpenFour(node.rpc);
  for (const launch of world.launches) {
    r[launch.name] = {
      sealed: await audit(node.rpc, launch.address, { at: world.sealedBlock }),
      final: await audit(node.rpc, launch.address, { at: world.finalBlock }),
    };
  }
});

after(() => node?.stop());

const ids = (x) => x.findings.map((f) => `${f.severity}:${f.id}`);

test('module rules: evaluate rejects by result, and MockFourCore bubbles the module error', () => {
  const c = world.checks;
  assert.deepEqual([c.whileSealed.allowed, c.whileSealed.reverted, c.whileSealed.revertSelector], [false, true, c.selectors.SealedRoundOpen]);
  assert.deepEqual([c.silent.allowed, c.silent.revertSelector], [false, c.selectors.NoAllocation]);
  assert.deepEqual([c.stranger.allowed, c.stranger.revertSelector], [false, c.selectors.NoAllocation]);
  assert.deepEqual([c.usedUp.allowed, c.usedUp.revertSelector], [false, c.selectors.AllocationUsed]);
  assert.deepEqual([c.sell.allowed, c.sell.reverted], [true, false]);
});

test('module rules: a revealed bidder may buy exactly the pro-rata allocation', () => {
  const c = world.checks;
  assert.equal(c.bidder.allowed, true);
  assert.equal(c.bidder.reverted, false);
  assert.equal(c.bidder.maxAmount, c.expectedAllocation);
  assert.ok(c.expectedAllocation < TOKEN_BIDS[0], 'demand exceeded the offer, so the bid is scaled down');
});

test('module rules: init runs once and the descriptor carries the tag', () => {
  assert.equal(world.checks.secondInitRefused, true);
  assert.match(new TextDecoder().decode(fromHex(world.checks.descriptor)), /module\.trade\.sealed_allocation/);
});

test('Tell on the draft: every bid is recovered while sealed', () => {
  const { sealed, final } = r.SealedAllocationDraft;
  assert.deepEqual(ids(sealed), ['High:reversible-commitment']);
  assert.deepEqual(sealed.bidders.map((b) => b.recovered), TOKEN_BIDS.map(String));
  assert.equal(final.scheme, 'keccak256(abi.encode(amount, msg.sender))');
  assert.match(final.findings[0].condition, /takes 1 more argument\(s\) that the hash ignores/);
  assert.equal(final.verdict.text, 'Fail');
});

test('Tell on the module: no finding while sealed, and a pass after settlement', () => {
  const { sealed, final } = r.SealedAllocationTradeModule;
  assert.deepEqual(ids(sealed), []);
  assert.deepEqual(ids(final), []);
  assert.equal(final.verdict.text, 'Pass');
  assert.equal(final.scheme, 'keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))');
  assert.match(final.passed.join('\n'), /forfeited 0\.05 test BNB of a 0\.05 test BNB deposit/);
});
