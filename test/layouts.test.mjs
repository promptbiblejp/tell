// What Tell got wrong on launches other people deployed, kept here as tests. On those it read
// no reveal at all, because their commitment starts with a version string, the chain id and
// the contract, and it then reported bidders who had revealed as silent bidders who were
// refunded. These fixtures repeat those shapes on a local chain.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { startAnvil, send, call, passTime } from '../scenario/play.mjs';
import { audit, constantsOf, unbatch } from '../core/audit.mjs';
import { hex } from '../core/rpc.mjs';
import { word, concat, toHex, fromHex, keccak256 } from '../core/keccak.mjs';

const E = 10n ** 18n;
const code = (name) => JSON.parse(readFileSync(new URL(`../out/Holdout.sol/${name}.json`, import.meta.url), 'utf8')).bytecode.object;
const ids = (r) => r.findings.map((f) => `${f.severity}:${f.id}`);
const read = async (rpc, to, data) => fromHex(await rpc.call('eth_call', [{ to, data }, 'latest']));

let node;
const r = {};
const bids = [];

before(async () => {
  node = await startAnvil(8595);
  const rpc = node.rpc;
  const acc = await rpc.call('eth_accounts');
  const deploy = async (name, ctor) => (await send(rpc, { from: acc[0], data: code(name) + toHex(concat(ctor)).slice(2) })).contractAddress.toLowerCase();
  const domain = await deploy('DomainLaunch', [word(600)]);
  const opaque = await deploy('OpaqueLaunch', [word(600)]);
  const seed = await read(rpc, opaque, call('seed()', []));

  // Three bidders; the first bids in two rounds. The last one never reveals.
  const plan = [
    { who: acc[1], round: 1n },
    { who: acc[1], round: 2n },
    { who: acc[2], round: 1n },
    { who: acc[3], round: 1n },
  ];
  for (const [i, p] of plan.entries()) {
    const bid = { ...p, limit: BigInt(3 + i) * 10n ** 9n, amount: BigInt(40 + 15 * i) * 1000n * E, salt: new Uint8Array(randomBytes(32)) };
    bids.push(bid);
    const h = await read(rpc, domain, call('commitmentOf(uint256,address,uint256,uint256,bytes32)', [word(bid.round), word(bid.who), word(bid.limit), word(bid.amount), bid.salt]));
    await send(rpc, { from: bid.who, to: domain, value: hex(2n * E), data: call('placeBid(uint256,bytes32)', [word(bid.round), h]) });
  }
  const opaqueBids = [];
  for (let i = 0; i < 3; i++) {
    const who = acc[5 + i];
    const bid = { who, amount: BigInt(7 + i) * E, salt: new Uint8Array(randomBytes(32)) };
    opaqueBids.push(bid);
    const h = keccak256(concat([seed, word(who), word(bid.amount), bid.salt]));
    await send(rpc, { from: who, to: opaque, value: hex(2n * E), data: call('placeBid(bytes32)', [h]) });
  }
  // Two bidders, two bids each, the second of each a fake; each opens both in one call.
  const batch = await deploy('BatchBlindLaunch', [word(600)]);
  const batchBids = [];
  for (let i = 0; i < 3; i++) {
    const who = acc[8 + i];
    // The third bidder seals two equal bids with a zero secret.
    const mine = [0, 1].map((k) => (i === 2 ? { amount: 7n * E / 10n, fake: 0, salt: new Uint8Array(32) } : { amount: BigInt(11 + 4 * i + k) * E / 10n, fake: k, salt: new Uint8Array(randomBytes(32)) }));
    batchBids.push({ who, mine });
    for (const b of mine) {
      const h = keccak256(concat([word(b.amount), Uint8Array.of(b.fake), b.salt]));
      await send(rpc, { from: who, to: batch, value: hex(2n * E), data: call('bid(bytes32)', [h]) });
    }
  }
  // Three bidders in rounds 21, 22 and 23, with bids of 10, 11 and 12 wei.
  const rounds = await deploy('RoundLaunch', [word(600)]);
  const roundBids = [0, 1, 2].map((i) => ({ who: acc[11 + i], round: BigInt(21 + i), amount: BigInt(10 + i), salt: new Uint8Array(randomBytes(32)) }));
  for (const b of roundBids) {
    const h = keccak256(concat([word(b.who), word(b.amount), b.salt]));
    await send(rpc, { from: b.who, to: rounds, value: hex(2n * E), data: call('placeBid(uint256,bytes32)', [word(b.round), h]) });
  }
  // A fourth bidder uses one commitment in rounds 24 and 25, and opens it in round 24 only.
  const twice = { who: acc[14], round: 24n, amount: 13n, salt: new Uint8Array(randomBytes(32)) };
  for (const round of [24n, 25n]) {
    const h = keccak256(concat([word(twice.who), word(twice.amount), twice.salt]));
    await send(rpc, { from: twice.who, to: rounds, value: hex(2n * E), data: call('placeBid(uint256,bytes32)', [word(round), h]) });
  }
  roundBids.push(twice);
  const sealed = Number(await rpc.call('eth_blockNumber'));
  await passTime(rpc, 601);
  for (const bid of bids.slice(0, 3)) {
    await send(rpc, { from: bid.who, to: domain, data: call('open(uint256,uint256,uint256,bytes32)', [word(bid.round), word(bid.limit), word(bid.amount), bid.salt]) });
  }
  for (const bid of opaqueBids) {
    await send(rpc, { from: bid.who, to: opaque, data: call('open(uint256,bytes32)', [word(bid.amount), bid.salt]) });
  }
  for (const { who, mine } of batchBids) {
    const array = (items) => [word(items.length), ...items];
    const words = [word(0x60), word(0x60 + 0x60), word(0x60 + 0xc0), ...array(mine.map((b) => word(b.amount))), ...array(mine.map((b) => word(b.fake))), ...array(mine.map((b) => b.salt))];
    await send(rpc, { from: who, to: batch, data: call('reveal(uint256[],bool[],bytes32[])', words) });
  }
  for (const b of roundBids) await send(rpc, { from: b.who, to: rounds, data: call('open(uint256,uint256,bytes32)', [word(b.round), word(b.amount), b.salt]) });
  r.batchBids = batchBids.flatMap((x) => x.mine.map((b) => String(b.amount)));
  const final = Number(await rpc.call('eth_blockNumber'));
  r.domain = { sealed: await audit(rpc, domain, { at: sealed }), final: await audit(rpc, domain, { at: final }) };
  r.opaque = { final: await audit(rpc, opaque, { at: final }) };
  r.batch = { final: await audit(rpc, batch, { at: final }) };
  r.rounds = { sealed: await audit(rpc, rounds, { at: sealed }), final: await audit(rpc, rounds, { at: final }) };
  // An endpoint that answers null for a receipt it has: the first time only, and every time.
  const nulls = (always) => {
    const asked = new Map();
    let victim = null;
    return {
      call: async (method, params) => {
        if (method === 'eth_getTransactionReceipt') {
          const n = (asked.get(params[0]) ?? 0) + 1;
          asked.set(params[0], n);
          victim = victim ?? params[0];
          if (always ? params[0] === victim : n === 1) return null;
        }
        return rpc.call(method, params);
      },
    };
  };
  r.flaky = await audit(nulls(false), domain, { at: final });
  r.lossy = await audit(nulls(true), domain, { at: final });
});

after(() => node?.stop());

test('a commitment that starts with a version string, the chain id and the contract is read', () => {
  const { final } = r.domain;
  assert.equal(final.phase, 'revealing or settled');
  assert.equal(final.scheme, 'keccak256(abi.encode("domain-v1", block.chainid, address(this), arg0, msg.sender, arg1, amount, salt))');
  assert.deepEqual(ids(final), []);
  assert.ok(final.passed.some((line) => /includes msg\.sender/.test(line)));
});

test('two bids from one address are told apart, and each is matched to its own reveal', () => {
  const { final } = r.domain;
  assert.equal(final.bidders.length, 4);
  assert.deepEqual(final.bidders.map((b) => b.revealed), [...bids.slice(0, 3).map((b) => String(b.amount)), null]);
  assert.ok(final.residual.some((line) => /3 addresses committed 4 bids/.test(line)), final.residual.join('\n'));
});

test('reveals Tell cannot read are reported as unread, not as silent bidders who were refunded', () => {
  const { final } = r.opaque;
  assert.equal(final.bidders.length, 3);
  assert.equal(final.phase, 'sealed');
  assert.deepEqual(ids(final), [], 'every bidder revealed; a free-option finding here would be false');
  assert.ok(final.unchecked.some((line) => /may be reveals/.test(line)), final.unchecked.join('\n'));
  assert.notEqual(final.verdict.text, 'Pass');
});

test('a string constant the optimizer stores as a shifted number is still found in the code', () => {
  // PUSH9 0x39b2b0b632b216bb19, PUSH1 0xb9, SHL: "sealed-v2", left-aligned in a word.
  const { strings } = constantsOf('0x6839b2b0b632b216bb1960b91b815250');
  assert.ok(strings.map((b) => String.fromCharCode(...b)).includes('sealed-v2'));
  // A plain PUSH32 of a left-aligned string.
  const direct = constantsOf('0x7f' + Buffer.from('ShadowCurve:Bid:v2').toString('hex').padEnd(64, '0') + '50');
  assert.ok(direct.strings.map((b) => String.fromCharCode(...b)).includes('ShadowCurve:Bid:v2'));
});

test('bids opened several at a time, with a packed bool and some with no secret, are each matched to their commitment', () => {
  const { final } = r.batch;
  assert.equal(final.scheme, 'keccak256(abi.encodePacked(amount, flag, salt))');
  assert.deepEqual(final.bidders.map((b) => b.revealed), r.batchBids);
  assert.deepEqual(ids(final).sort(), ['Medium:copyable-commitment', 'Medium:weak-secret']);
  const weak = final.findings.find((f) => f.id === 'weak-secret');
  assert.match(weak.condition, /^2 of 6 bids/);
  assert.match(weak.evidence.join(' '), /secret of 0 bits; the same commitment .* seals 2 bids/);
  assert.ok(final.notes.some((line) => /several bids in one call/.test(line)));
});

test('a null answer for a transaction is asked again, so no bid or reveal is dropped', () => {
  assert.deepEqual(r.flaky.bidders.map((b) => b.revealed), r.domain.final.bidders.map((b) => b.revealed));
  assert.equal(r.flaky.bidders.length, 4);
  assert.ok(!r.flaky.unchecked.some((line) => /Completeness/.test(line)));
});

test('a transaction the RPC never returns is named in the report, and the verdict is not a clean pass', () => {
  assert.ok(r.lossy.unchecked.some((line) => /Completeness: the RPC returned nothing for 1 transaction/.test(line)), r.lossy.unchecked.join('\n'));
  assert.notEqual(r.lossy.verdict.text, 'Pass');
  assert.equal(r.lossy.verdict.pass, false, 'a report with a missing transaction must not be ready to submit');
  assert.equal(r.lossy.verdict.incomplete, true);
  assert.equal(r.flaky.verdict.incomplete, false);
});

test('calldata that stops short is read as the EVM reads it, with zeros', () => {
  const w = (n) => '0x' + n.toString(16).padStart(64, '0');
  // reveal(7, [10], [false], [<missing>]): the last word was never sent.
  const parts = unbatch({ words: [w(7), w(0x80), w(0xc0), w(0x100), w(1), w(10), w(1), w(0), w(1)] });
  assert.equal(parts.length, 1);
  assert.deepEqual(parts[0].words, [w(7), w(10), w(0), w(0)]);
  assert.equal(unbatch({ words: [w(7), w(10), w(3)] }), null, 'a call with no arrays is left alone');
});

test('a round number beside the bid is not taken for the bid, even when it is the larger value', () => {
  const { sealed, final } = r.rounds;
  assert.deepEqual(final.bidders.map((b) => b.revealed), ['10', '11', '12', '13', '13'], 'a reused commitment is open wherever it was used');
  assert.equal(final.scheme, 'keccak256(abi.encode(msg.sender, amount, salt))');
  assert.deepEqual(ids(final), [], 'the round number is a public label, not a plaintext bid');
  assert.deepEqual(ids(sealed), []);
  assert.ok(sealed.unchecked.some((line) => /small number that differs between bids \(21, 22, 23, 24\)/.test(line)), sealed.unchecked.join('\n'));
});
