// Tell was written alongside the fixtures, so passing them proves little about anything else.
// These launches are shaped differently on purpose: off-grid amounts, a token deposit, packed
// encoding, other names and argument orders, and a contract that emits no events.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { startAnvil, send, call, hashOf, passTime } from '../scenario/play.mjs';
import { audit } from '../core/audit.mjs';
import { hex } from '../core/rpc.mjs';
import { word, concat, toHex, fromHex } from '../core/keccak.mjs';

const E = 10n ** 18n;
const code = (file, name) => JSON.parse(readFileSync(new URL(`../out/${file}/${name}.json`, import.meta.url), 'utf8')).bytecode.object;
const args = (words) => toHex(concat(words)).slice(2);
const ids = (r) => r.findings.map((f) => `${f.severity}:${f.id}`);

let node;
const r = {};

before(async () => {
  node = await startAnvil(8597);
  const rpc = node.rpc;
  const acc = await rpc.call('eth_accounts');
  const deploy = async (file, name, ctor) => (await send(rpc, { from: acc[0], data: code(file, name) + args(ctor) })).contractAddress.toLowerCase();

  const offGrid = await deploy('Fixtures.sol', 'NakedHashLaunch', [word(600), word(600), word(6n * E)]);
  const token = await deploy('Holdout.sol', 'MiniToken', []);
  const packed = await deploy('Holdout.sol', 'PackedTokenLaunch', [word(token), word(600)]);
  const silent = await deploy('Holdout.sol', 'SilentLaunch', [word(600)]);

  const odd = [1234567890123456789n, 777777777777777777n, 3141592653589793238n];
  const packedBids = [];
  const silentBids = [15n * E / 10n, 8n * E / 10n, 3n * E];
  for (let i = 0; i < 3; i++) {
    const a = acc[1 + i];
    await send(rpc, { from: a, to: offGrid, value: hex(5n * E), data: call('commit(bytes32)', [word(hashOf([word(odd[i])]))]) });

    const b = acc[5 + i];
    const salt = new Uint8Array(randomBytes(32));
    const amount = BigInt(120 + 345 * i) * E;
    packedBids.push({ salt, amount });
    await send(rpc, { from: acc[0], to: token, data: call('mint(address,uint256)', [word(b), word(1000n * E)]) });
    await send(rpc, { from: b, to: token, data: call('approve(address,uint256)', [word(packed), word(1000n * E)]) });
    await send(rpc, { from: b, to: packed, data: call('placeBid(bytes32)', [word(hashOf([fromHex(b), word(amount), salt]))]) });

    const c = acc[9 + i];
    await send(rpc, { from: c, to: silent, value: hex(5n * E), data: call('placeBid(bytes32)', [word(hashOf([word(c), word(silentBids[i])]))]) });
  }
  const sealed = Number(await rpc.call('eth_blockNumber'));
  await passTime(rpc, 601);
  for (let i = 0; i < 3; i++) {
    await send(rpc, { from: acc[1 + i], to: offGrid, data: call('reveal(uint256)', [word(odd[i])]) });
    await send(rpc, { from: acc[5 + i], to: packed, data: call('open(bytes32,uint256)', [packedBids[i].salt, word(packedBids[i].amount)]) });
    await send(rpc, { from: acc[9 + i], to: silent, data: call('open(uint256)', [word(silentBids[i])]) });
  }
  const final = Number(await rpc.call('eth_blockNumber'));
  for (const [name, address] of Object.entries({ offGrid, packed, silent })) {
    r[name] = { sealed: await audit(rpc, address, { at: sealed }), final: await audit(rpc, address, { at: final }) };
  }
  r.silentBids = silentBids.map(String);
});

after(() => node?.stop());

test('off-grid amounts: an unsalted hash is still reported once the layout is known', () => {
  console.log('offGrid sealed', ids(r.offGrid.sealed), r.offGrid.sealed.verdict.text, '| final', ids(r.offGrid.final), r.offGrid.final.verdict.text);
  assert.ok(ids(r.offGrid.final).includes('High:reversible-commitment'));
  assert.notEqual(r.offGrid.sealed.verdict.text, 'Pass');
});

test('a sound launch with a token deposit and packed encoding passes, and its layout is learned', () => {
  console.log('packed sealed', ids(r.packed.sealed), '| final', ids(r.packed.final), r.packed.final.scheme, r.packed.final.verdict.text);
  assert.equal(r.packed.final.bidders.length, 3);
  assert.equal(r.packed.final.scheme, 'keccak256(abi.encodePacked(msg.sender, amount, salt))');
  assert.deepEqual(ids(r.packed.final), []);
  assert.deepEqual(ids(r.packed.sealed), []);
});

test('a launch that emits no events is still read, and its unsalted bids are recovered', () => {
  console.log('silent sealed', ids(r.silent.sealed), r.silent.sealed.bidders.map((b) => b.recovered), '| final', ids(r.silent.final));
  assert.equal(r.silent.sealed.bidders.length, 3);
  assert.deepEqual(r.silent.sealed.bidders.map((b) => b.recovered), r.silentBids);
});
