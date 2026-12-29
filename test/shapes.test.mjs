// More shapes met on launches other people deployed, each one Tell could not read at first:
// a bid that is a list sealed packed with a 64-bit number, a bid that is EIP-712 typed data
// opened by an operator, and a registrar whose bid and opening emit no event. These fixtures
// repeat them on a local chain.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { startAnvil, send, call } from '../scenario/play.mjs';
import { audit } from '../core/audit.mjs';
import { hex } from '../core/rpc.mjs';
import { word, concat, toHex, fromHex, keccak256 } from '../core/keccak.mjs';

const E = 10n ** 18n;
const code = (name) => JSON.parse(readFileSync(new URL(`../out/Holdout.sol/${name}.json`, import.meta.url), 'utf8')).bytecode.object;
const ids = (r) => r.findings.map((f) => `${f.severity}:${f.id}`);
const rand = (n) => new Uint8Array(randomBytes(n));
// A bytes value as it sits in calldata: its length, then the data padded to whole words.
const tail = (bytes) => {
  const padded = new Uint8Array(Math.ceil(bytes.length / 32) * 32);
  padded.set(bytes);
  return concat([word(bytes.length), padded]);
};

let node;
const r = {};

before(async () => {
  node = await startAnvil(8589);
  const rpc = node.rpc;
  const acc = await rpc.call('eth_accounts');
  const deploy = async (name) => (await send(rpc, { from: acc[0], data: code(name) })).contractAddress.toLowerCase();

  // 1. A list of (price, quantity) pairs, a memo of a different length for each bidder.
  const board = await deploy('ListBoard');
  const auction = rand(32);
  const lists = [
    { who: acc[1], bids: [19_900_000_000n, 500_000_000n], memo: rand(20), open: true },
    { who: acc[2], bids: [18_500_000_000n, 300_000_000n, 18_000_000_000n, 400_000_000n], memo: rand(70), open: true },
    { who: acc[3], bids: [17_000_000_000n, 100_000_000n], memo: rand(5), open: false },
  ];
  for (const b of lists) {
    b.random = rand(8);
    b.total = b.bids.filter((_, i) => i % 2 === 1).reduce((a, x) => a + x, 0n);
    const secret = keccak256(concat([auction, ...b.bids.map((x) => word(x)), b.random]));
    await send(rpc, { from: b.who, to: board, data: call('bidWithMemo(bytes32,bytes32,uint64,bytes)', [auction, secret, word(b.total), word(0x80), tail(b.memo)]) });
  }
  const boardSealed = await audit(rpc, board);
  for (const b of lists.filter((x) => x.open)) {
    await send(rpc, { from: b.who, to: board, data: call('revealBids(bytes32,uint64[],uint64)', [auction, word(0x60), word(BigInt(toHex(b.random))), word(b.bids.length), ...b.bids.map((x) => word(x))]) });
  }
  r.board = { sealed: boardSealed, final: await audit(rpc, board), lists };

  // 2. Typed data, opened by the operator for two of three bidders in one call.
  const book = await deploy('TypedBook');
  const AUCTION = 7n;
  const typed = [
    { who: acc[4], amount: 60_000_000n, price: E, maturity: 5n },
    { who: acc[5], amount: 75_000_000n, price: 12n * E / 10n, maturity: 2n },
    { who: acc[6], amount: 90_000_000n, price: 101n * E / 100n, maturity: 1n },
  ];
  for (const b of typed) {
    b.salt = rand(32);
    b.digest = fromHex(await rpc.call('eth_call', [{ to: book, data: call('digestOf(uint256,address,uint152,uint104,uint8,bytes32)', [word(AUCTION), word(b.who), word(b.amount), word(b.price), word(b.maturity), b.salt]) }, 'latest']));
    await send(rpc, { from: b.who, to: book, data: call('createBid(uint256,uint152,bytes32,bytes)', [word(AUCTION), word(b.amount), b.digest, word(0x80), tail(rand(65))]) });
  }
  const opened = typed.slice(0, 2);
  const elements = concat(opened.flatMap((b) => [b.digest, word(b.price), word(b.maturity), b.salt]));
  await send(rpc, {
    from: acc[0],
    to: book,
    data: call('revealBids(uint256,uint64,(bytes32,uint104,uint8,bytes32)[],bytes)', [word(AUCTION), word(1), word(0x80), word(0x80 + 32 + elements.length), word(opened.length), elements, tail(rand(130))]),
  });
  r.book = { final: await audit(rpc, book), typed };

  // 3. A registrar whose bid and opening emit no event. More than 2,000 blocks pass before
  //    the audit, so Tell reads logs, and the only log is the later finalize.
  const registrar = await deploy('QuietRegistrar');
  const first = Number((await rpc.call('eth_blockNumber', [])));
  const quiet = [
    { who: acc[7], value: 26n * E / 1000n, deposit: 26n * E / 1000n },
    { who: acc[8], value: 18n * E / 1000n, deposit: 30n * E / 1000n },
  ];
  for (const b of quiet) {
    b.name = rand(32);
    b.salt = rand(32);
    const seal = keccak256(concat([b.name, word(b.who), word(b.value), b.salt]));
    await send(rpc, { from: b.who, to: registrar, value: hex(b.deposit), data: call('newBid(bytes32)', [seal]) });
    await rpc.call('anvil_mine', [hex(9)]);
    await send(rpc, { from: b.who, to: registrar, data: call('unsealBid(bytes32,uint256,bytes32)', [b.name, word(b.value), b.salt]) });
    await rpc.call('anvil_mine', [hex(20)]);
    await send(rpc, { from: b.who, to: registrar, data: call('finalize(bytes32)', [b.name]) });
    await rpc.call('anvil_mine', [hex(300)]);
  }
  await rpc.call('anvil_mine', [hex(2100)]);
  r.quiet = { final: await audit(rpc, registrar, { from: first }), bids: quiet };

  // 4. The first ENS registrar's seal: packed, the owner in the middle. Two bids arrive with
  //    a list of name hashes, most of them decoys.
  const packed = await deploy('PackedRegistrar');
  const seals = [
    { who: acc[9], value: 4n * E / 100n, deposit: 4n * E / 100n, decoys: 0, open: true },
    { who: acc[10], value: 7n * E / 100n, deposit: 2n * E / 10n, decoys: 2, open: true },
    { who: acc[11], value: 5n * E / 100n, deposit: 1n * E / 10n, decoys: 3, open: false },
  ];
  for (const b of seals) {
    b.name = rand(32);
    b.salt = rand(32);
    b.seal = keccak256(concat([b.name, fromHex(b.who), word(b.value), b.salt]));
    const names = [b.name, ...Array.from({ length: b.decoys }, () => rand(32))];
    const data = b.decoys
      ? call('startAuctionsAndBid(bytes32[],bytes32)', [word(0x40), b.seal, word(names.length), ...names])
      : call('newBid(bytes32)', [b.seal]);
    await send(rpc, { from: b.who, to: packed, value: hex(b.deposit), data });
  }
  for (const b of seals.filter((x) => x.open)) await send(rpc, { from: b.who, to: packed, data: call('unsealBid(bytes32,uint256,bytes32)', [b.name, word(b.value), b.salt]) });
  r.packed = { final: await audit(rpc, packed), seals };
  // Receipts as a node gives them for blocks before Byzantium: no status field.
  const old = {
    async call(method, params) {
      const result = await rpc.call(method, params);
      if (method !== 'eth_getTransactionReceipt' || !result) return result;
      const { status, ...rest } = result;
      return rest;
    },
  };
  r.old = await audit(old, packed);

  // The same audit through an endpoint that serves at most 100 blocks of logs a request.
  const narrow = {
    requests: 0,
    refused: 0,
    async call(method, params) {
      if (method === 'eth_getLogs') {
        const span = Number(params[0].toBlock) - Number(params[0].fromBlock) + 1;
        if (span > 100) {
          this.refused++;
          throw new Error('eth_getLogs: block range is too large, the limit is 100');
        }
        this.requests++;
      }
      return rpc.call(method, params);
    },
  };
  r.narrow = { report: await audit(narrow, registrar, { from: first }), rpc: narrow, blocks: Number(await rpc.call('eth_blockNumber', [])) - first + 1 };
});

after(() => node?.stop());

test('a bid that is a list, sealed packed with a 64-bit number, is opened and the largest entry is taken as the bid', () => {
  const { final, lists } = r.board;
  assert.equal(final.scheme, 'keccak256(abi.encodePacked(arg0, list, salt as uint64))');
  assert.deepEqual(final.bidders.map((b) => b.revealed), [String(lists[0].bids[0]), String(lists[1].bids[0]), null]);
  assert.equal(final.saltBits <= 64, true);
});

test('the length of a memo is not taken for an amount, while the quantity beside it is reported', () => {
  for (const report of [r.board.sealed, r.board.final]) {
    const plain = report.findings.filter((f) => f.id === 'plaintext-argument');
    assert.equal(plain.length, 1, plain.map((f) => f.condition).join('\n'));
    assert.match(plain[0].condition, /^Argument 3 of the commit call/);
    assert.equal(plain[0].severity, 'Medium');
    assert.match(plain[0].evidence.join(' '), /sent 0\.0000000005 /);
  }
  assert.deepEqual(ids(r.board.final).sort(), ['Medium:copyable-commitment', 'Medium:plaintext-argument', 'Medium:short-salt']);
});

test('typed-data bids opened by an operator are matched to the commitment each opening names', () => {
  const { final, typed } = r.book;
  assert.equal(final.scheme, 'keccak256(abi.encodePacked("\\x19\\x01", domainSeparator, keccak256(abi.encode(TYPEHASH, arg0, bidder, commit.arg1, amount, field1, salt))))');
  assert.deepEqual(final.bidders.map((b) => b.revealed), [String(typed[0].price), String(typed[1].price), null]);
  assert.ok(final.notes.some((line) => /opened by an address other than the bidder/.test(line)), final.notes.join('\n'));
  assert.ok(final.notes.some((line) => /EIP-712 typed-data digests under the domain "TypedBook" version "1"/.test(line)), final.notes.join('\n'));
  assert.ok(final.notes.some((line) => /several bids in one call/.test(line)));
});

test('a typed bid that includes the bidder is not called copyable, and its size sent in the clear is reported once', () => {
  const { final } = r.book;
  assert.deepEqual(ids(final), ['Medium:plaintext-argument']);
  assert.match(final.findings[0].condition, /^Argument 2 of the commit call/);
  assert.ok(final.passed.some((line) => /includes the bidder's address/.test(line)), final.passed.join('\n'));
});

test('a bid and an opening that emit no event are found in the blocks around the call that does', () => {
  const { final, bids } = r.quiet;
  assert.ok(final.notes.some((line) => /blocks around them, which held 4 more call\(s\) that emit none/.test(line)), final.notes.join('\n'));
  assert.equal(final.scheme, 'keccak256(abi.encode(salt, msg.sender, amount, salt))');
  assert.deepEqual(final.bidders.map((b) => b.revealed), bids.map((b) => String(b.value)));
  assert.ok(ids(final).some((id) => id.endsWith(':deposit-reveals-amount')), ids(final).join(', '));
});

test('a seal packed with the owner in the middle is opened, and name hashes sent beside the bid are not counted as bids', () => {
  const { final, seals } = r.packed;
  assert.equal(final.scheme, 'keccak256(abi.encodePacked(salt, msg.sender, amount, salt))');
  assert.deepEqual(final.bidders.map((b) => b.commitment), seals.map((b) => toHex(b.seal)));
  assert.deepEqual(final.bidders.map((b) => b.revealed), [String(seals[0].value), String(seals[1].value), null]);
  assert.ok(ids(final).some((id) => id.endsWith(':deposit-reveals-amount')), ids(final).join(', '));
  assert.ok(!ids(final).some((id) => id.endsWith(':copyable-commitment')), 'the owner is in the hash');
});

test('receipts with no status field, as before Byzantium, do not make their calls disappear', () => {
  assert.equal(r.old.bidders.length, 3);
  assert.deepEqual(r.old.bidders.map((b) => b.revealed), r.packed.final.bidders.map((b) => b.revealed));
  assert.deepEqual(ids(r.old), ids(r.packed.final));
});

test('an endpoint that serves 100 blocks a request is read at close to that width, not at a quarter of it', () => {
  const { report, rpc, blocks } = r.narrow;
  assert.deepEqual(report.bidders.map((b) => b.revealed), r.quiet.final.bidders.map((b) => b.revealed));
  // Narrowing by four from the whole range lands on about 43 blocks; doubling back gives 86.
  assert.ok(rpc.requests <= Math.ceil(blocks / 60), `${rpc.requests} requests for ${blocks} blocks`);
  assert.ok(rpc.refused <= 6, `${rpc.refused} refusals`);
});

test('the native coin is named after the chain: ETH on Ethereum mainnet, BNB on BNB Smart Chain', async () => {
  // The same launch, read through an endpoint that reports another chain id.
  const on = (id) => ({ call: (method, params) => (method === 'eth_chainId' ? Promise.resolve(id) : node.rpc.call(method, params)) });
  const address = r.board.final.address;
  assert.equal((await audit(on('0x1'), address)).symbol, 'ETH');
  assert.equal((await audit(on('0x38'), address)).symbol, 'BNB');
  assert.equal((await audit(on('0x61'), address)).symbol, 'tBNB');
  assert.equal(r.board.final.symbol, 'test BNB');
});
