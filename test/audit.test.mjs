// End-to-end tests: play every fixture on a local anvil chain, audit each contract from its
// address alone, and check that Tell reports the planted leak, with the right amounts, and
// reports nothing on the reference launch.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startAnvil, play, BIDS } from '../scenario/play.mjs';
import { audit } from '../core/audit.mjs';
import { Recorder, Replay } from '../core/rpc.mjs';

let node;
let world;
const reports = {};

before(async () => {
  node = await startAnvil(8599);
  world = await play(node.rpc);
  for (const launch of world.launches) {
    reports[launch.name] = {
      sealed: await audit(node.rpc, launch.address, { at: world.sealedBlock }),
      final: await audit(node.rpc, launch.address, { at: world.finalBlock }),
    };
  }
});

after(() => node?.stop());

const ids = (report) => report.findings.map((f) => f.id);
const finding = (report, id) => report.findings.find((f) => f.id === id);
const bidsOf = (report, key) => report.bidders.map((b) => b[key]);
const expectBids = BIDS.map(String);

test('every fixture is recognised as a four-bidder commit-reveal launch', () => {
  for (const launch of world.launches) {
    const { sealed, final } = reports[launch.name];
    assert.equal(sealed.bidders.length, 4, launch.name);
    assert.equal(sealed.phase, 'sealed', launch.name);
    assert.equal(final.phase, 'revealing or settled', launch.name);
    assert.ok(final.scheme, `${launch.name}: the hash layout is learned from the reveals`);
  }
});

test('NakedHash: all four bids are recovered while still sealed', () => {
  const { sealed, final } = reports.NakedHashLaunch;
  assert.equal(finding(sealed, 'reversible-commitment').severity, 'High');
  assert.deepEqual(bidsOf(sealed, 'recovered'), expectBids);
  assert.deepEqual(bidsOf(sealed, 'revealed'), [null, null, null, null]);
  assert.equal(sealed.verdict.text, 'Fail');
  assert.equal(final.scheme, 'keccak256(abi.encode(amount))');
});

test('WeakSalt: a one-byte salt does not stop the search', () => {
  const { sealed, final } = reports.WeakSaltLaunch;
  assert.equal(finding(sealed, 'reversible-commitment').severity, 'High');
  assert.deepEqual(bidsOf(sealed, 'recovered'), expectBids);
  assert.equal(final.saltBits, 8);
  assert.deepEqual(bidsOf(final, 'recovered'), expectBids);
});

test('ValueTell: deposits differ while sealed, and are proven to be the bids after reveal', () => {
  const { sealed, final } = reports.ValueTellLaunch;
  assert.equal(finding(sealed, 'deposit-reveals-amount').severity, 'Medium');
  assert.deepEqual(bidsOf(sealed, 'deposit'), expectBids);
  assert.equal(finding(final, 'deposit-reveals-amount').severity, 'High');
  assert.ok(!ids(sealed).includes('reversible-commitment'));
});

test('PrivateCap: the cap is read from calldata and from private storage', () => {
  const { sealed, final } = reports.PrivateCapLaunch;
  const f = finding(sealed, 'plaintext-argument');
  assert.equal(f.severity, 'Medium');
  assert.match(f.condition, /mapping at slot 7/);
  assert.match(f.evidence.join('\n'), /eth_getStorageAt/);
  const g = finding(final, 'plaintext-argument');
  assert.equal(g.severity, 'High');
  assert.match(g.condition, /mapping at slot 7/);
  assert.match(g.impact, /3 of 3\) and equals it in 2/);
});

test('Copycat: the duplicate is seen while sealed and the accepted copy after reveal', () => {
  const { sealed, final } = reports.CopycatLaunch;
  assert.equal(finding(sealed, 'copyable-commitment').severity, 'Medium');
  assert.equal(finding(final, 'copyable-commitment').severity, 'High');
  assert.equal(final.scheme, 'keccak256(abi.encode(amount, salt))');
  assert.equal(final.bidders[3].revealed, final.bidders[0].revealed);
});

test('FreeOption: nothing shows while sealed; the free exit shows once it happens', () => {
  const { sealed, final } = reports.FreeOptionLaunch;
  assert.deepEqual(ids(sealed), []);
  assert.equal(sealed.verdict.text, 'Pass so far');
  const f = finding(final, 'free-option');
  assert.equal(f.severity, 'Medium');
  assert.match(f.evidence[0], /received 5 test BNB back/);
});

test('Sound: no finding at either block, and the residual leaks are still listed', () => {
  const { sealed, final } = reports.SoundLaunch;
  assert.deepEqual(ids(sealed), []);
  assert.deepEqual(ids(final), []);
  assert.equal(final.verdict.text, 'Pass');
  assert.equal(final.verdict.pass, true);
  assert.equal(final.scheme, 'keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))');
  assert.ok(final.saltBits > 200);
  assert.ok(final.residual.length >= 3);
  assert.match(final.passed.join('\n'), /forfeited 5 test BNB/);
  assert.deepEqual(bidsOf(final, 'recovered'), [null, null, null, null]);
});

test('each fixture reports exactly its planted leaks, and the reference reports none', () => {
  for (const launch of world.launches) {
    const found = ids(reports[launch.name].final);
    assert.deepEqual(found, launch.expect, launch.name);
  }
});

test('a recording replays to the same report with no network', async () => {
  const launch = world.launches[0];
  const recorder = new Recorder(node.rpc);
  const live = await audit(recorder, launch.address, { at: world.sealedBlock });
  const replayed = await audit(new Replay(recorder.answers), launch.address, { at: world.sealedBlock });
  live.stats.ms = replayed.stats.ms = 0;
  live.findings.forEach((f) => (f.evidence[0] = ''));
  replayed.findings.forEach((f) => (f.evidence[0] = ''));
  assert.deepEqual(replayed, live);
});

test('an address with no code is refused', async () => {
  await assert.rejects(audit(node.rpc, '0x000000000000000000000000000000000000dEaD'), /No contract/);
});
