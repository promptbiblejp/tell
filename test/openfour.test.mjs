// The Sealed Allocation preset: does it behave as OpenFour's module rules ask, does the
// mechanism hold at its edges, and what does Tell say about it and about its flawed first draft?
//
// Offline, on a local anvil chain, with the committed artifacts in openfour/artifacts/. The six
// tests named "OpenFour rule" are the minimum OpenFour's developer skill asks of a new module.
// The same modules under the real OpenFourCore: openfour/run.mjs, openfour/record/.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { startAnvil, send, call, passTime } from '../scenario/play.mjs';
import {
  playOpenFour, deployKit, newRound, cloneOf, commit, reveal, coreRecordsBuy, coreWouldTrade, attempt, reason, read, balance, timeOf, digestFor,
  initCall, evaluateCall, afterHookCall, onMigrateCall, validateCall, roundParams, tuple, artifact, TOKEN_BIDS, OFFERED, MAX_BID, BOND, WINDOW,
} from '../scenario/openfour.mjs';
import { readSources, sourceHashes } from '../openfour/build.mjs';
import { audit } from '../core/audit.mjs';
import { fromHex, toHex, word, selector, concat } from '../core/keccak.mjs';
import { hex } from '../core/rpc.mjs';

const E = 10n ** 18n;
let node;
let rpc;
let world;
let kit;
const r = {};

before(async () => {
  node = await startAnvil(8596);
  rpc = node.rpc;
  world = await playOpenFour(rpc);
  for (const launch of world.launches) {
    r[launch.name] = {
      sealed: await audit(rpc, launch.address, { at: world.sealedBlock }),
      final: await audit(rpc, launch.address, { at: world.finalBlock }),
    };
  }
  kit = await deployKit(rpc);
});

after(() => node?.stop());

const ids = (x) => x.findings.map((f) => `${f.severity}:${f.id}`);
const next = () => passTime(rpc, WINDOW + 1);
const why = async (tx) => reason(await attempt(rpc, tx));
const text = (hexData) => new TextDecoder().decode(fromHex(hexData));
const fresh = () => toHex(randomBytes(20));
const sig = (c, s) => call(s, []);

/** Four bidders commit the usual bids; the first three reveal. Leaves the round in its exclusive window. */
async function playedRound(base, config = {}) {
  const round = await newRound(rpc, kit, config);
  const bidders = kit.acc.slice(base, base + 4);
  const salts = [];
  for (const [i, b] of bidders.entries()) salts.push(await commit(rpc, round, b, TOKEN_BIDS[i]));
  await next();
  for (let i = 0; i < 3; i++) await reveal(rpc, round, bidders[i], TOKEN_BIDS[i], salts[i]);
  await next();
  const total = TOKEN_BIDS[0] + TOKEN_BIDS[1] + TOKEN_BIDS[2];
  return { round, bidders, salts, allocations: TOKEN_BIDS.slice(0, 3).map((b) => (b * OFFERED) / total) };
}

// ---- The six tests OpenFour asks of a new module ----

test('OpenFour rule 1: init runs once, and an implementation itself can never be initialised', async () => {
  const round = await newRound(rpc, kit);
  assert.equal(await why({ from: kit.acc[0], to: round.book, data: initCall(round.token, kit.core, round.params, '9.9.9') }), 'SealedData: already initialized');
  assert.equal(await why({ from: kit.acc[0], to: round.trade, data: initCall(round.token, kit.core, new Uint8Array(), '9.9.9') }), 'SealedTrade: already initialized');
  assert.equal(await why({ from: kit.acc[0], to: kit.impl.data, data: initCall(round.token, kit.core, round.params) }), 'SealedData: already initialized');
  assert.equal(await why({ from: kit.acc[0], to: kit.impl.draft, data: initCall(round.token, kit.core, round.params) }), 'SealedData: already initialized');
  assert.equal(await why({ from: kit.acc[0], to: kit.impl.trade, data: initCall(round.token, kit.core, new Uint8Array()) }), 'SealedTrade: already initialized');
});

test('OpenFour rule 2: only Core may write through the hooks', async () => {
  const round = await newRound(rpc, kit);
  const stamp = await timeOf(rpc);
  const hook = afterHookCall({ token: round.token, trader: kit.acc[10], amount: 5n * E, timestamp: stamp });
  const migrate = onMigrateCall({ token: round.token, timestamp: stamp });
  for (const from of [kit.acc[0], kit.acc[10], round.treasury]) {
    assert.equal(await why({ from, to: round.book, data: hook }), 'SealedData: only fourCore');
    assert.equal(await why({ from, to: round.book, data: migrate }), 'SealedData: only fourCore');
  }
  await send(rpc, { from: kit.core, to: round.book, data: hook });
  assert.equal(await read(rpc, round.book, 'usedOf(address)', [word(kit.acc[10])]), 5n * E);
  await send(rpc, { from: kit.core, to: round.book, data: migrate });
  assert.equal(await read(rpc, round.book, 'migrated()'), 1n);
  assert.equal(await read(rpc, round.book, 'migratedAt()'), BigInt(stamp));
});

test('OpenFour rule 3: a context that names another token is refused', async () => {
  const round = await newRound(rpc, kit);
  const other = await newRound(rpc, kit);
  const stamp = await timeOf(rpc);
  assert.equal(await why({ to: round.trade, data: evaluateCall({ token: other.token, trader: kit.acc[10], timestamp: stamp }) }), 'SealedTrade: wrong token');
  assert.equal(await why({ from: kit.core, to: round.book, data: afterHookCall({ token: other.token, trader: kit.acc[10], amount: E, timestamp: stamp }) }), 'SealedData: wrong token');
  assert.equal(await why({ from: kit.core, to: round.book, data: onMigrateCall({ token: other.token, timestamp: stamp }) }), 'SealedData: wrong token');
  const blank = await cloneOf(rpc, kit, kit.impl.trade);
  assert.equal(await why({ to: blank, data: evaluateCall({ token: round.token, trader: kit.acc[10], timestamp: stamp }) }), 'SealedTrade: not initialized');
});

test('OpenFour rule 4: the schema lists Config in order, and the params round-trip through init', async () => {
  const treasury = fresh();
  const round = await newRound(rpc, kit, { commit: 700, reveal: 800, exclusive: 900, bond: 7n * E, offered: 9000n * E, maxBid: 800n * E, treasury });
  const schema = text(await rpc.call('eth_call', [{ to: round.book, data: sig(0, 'moduleEncodeSchema()') }, 'latest']));
  const names = ['commitSeconds', 'revealSeconds', 'exclusiveSeconds', 'bond', 'offered', 'maxBid', 'treasury'];
  const at = names.map((n) => schema.indexOf(`${n}\0`));
  assert.ok(at.every((p) => p > 0), 'every Config field is in the schema');
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'in the order of the struct');
  assert.match(schema, /customData/);
  const tradeSchema = await rpc.call('eth_call', [{ to: round.trade, data: sig(0, 'moduleEncodeSchema()') }, 'latest']);
  assert.match(text(tradeSchema), /trade/);
  // The return is a struct (kind, version, params[]): its third head word is where the array starts.
  const paramsAt = 2 + 64 + Number(BigInt('0x' + tradeSchema.slice(2 + 64 * 3, 2 + 64 * 4))) * 2;
  assert.equal(BigInt('0x' + tradeSchema.slice(paramsAt, paramsAt + 64)), 0n, 'the Trade module takes no params');
  const book = await rpc.call('eth_call', [{ to: round.book, data: sig(0, 'moduleEncodeSchema()') }, 'latest']);
  const bookParamsAt = 2 + 64 + Number(BigInt('0x' + book.slice(2 + 64 * 3, 2 + 64 * 4))) * 2;
  assert.equal(BigInt('0x' + book.slice(bookParamsAt, bookParamsAt + 64)), 7n, 'the round book takes seven');

  const kept = await rpc.call('eth_call', [{ to: round.book, data: sig(0, 'getInitParams()') }, 'latest']);
  assert.equal('0x' + kept.slice(2 + 128), toHex(round.params), 'getInitParams returns what init was given');
  assert.equal(await rpc.call('eth_call', [{ to: round.book, data: sig(0, 'config()') }, 'latest']), toHex(round.params), 'and Config decodes to the same seven words');
  const created = await timeOf(rpc);
  assert.equal(await read(rpc, round.book, 'commitEnd()'), BigInt(created + 700));
  assert.equal(await read(rpc, round.book, 'revealEnd()'), BigInt(created + 700 + 800));
  assert.equal(await read(rpc, round.book, 'publicAt()'), BigInt(created + 700 + 800 + 900));
});

test('OpenFour rule 5: on Core\'s path a refusal is a result, and the starter\'s MockFourCore bubbles the module error', () => {
  const c = world.checks;
  for (const sealed of [c.whileSealed, c.whileRevealing]) assert.deepEqual([sealed.allowed, sealed.reverted, sealed.revertSelector], [false, true, c.selectors.SealedRoundOpen]);
  assert.deepEqual([c.silent.allowed, c.silent.revertSelector], [false, c.selectors.NoAllocation]);
  assert.deepEqual([c.stranger.allowed, c.stranger.revertSelector], [false, c.selectors.NoAllocation]);
  assert.deepEqual([c.bidder.allowed, c.bidder.reverted, c.bidder.maxAmount], [true, false, c.expectedAllocation]);
  assert.ok(c.expectedAllocation < TOKEN_BIDS[0], 'demand exceeded the offer, so the bid is scaled down');
  assert.deepEqual([c.halfUsed.allowed, c.halfUsed.maxAmount], [true, c.expectedAllocation - c.expectedAllocation / 2n]);
  assert.deepEqual([c.usedUp.allowed, c.usedUp.revertSelector], [false, c.selectors.AllocationUsed]);
  assert.equal(BigInt('0x' + c.usedUp.revertData.slice(10 + 128, 10 + 192)), c.expectedAllocation, 'AllocationUsed carries the allocation');
  assert.deepEqual([c.sell.allowed, c.sell.reverted, c.sell.maxAmount], [true, false, (1n << 256n) - 1n]);
  assert.deepEqual([c.strangerInPublic.allowed, c.strangerInPublic.maxAmount], [true, (1n << 256n) - 1n]);
  assert.match(text(c.descriptor.book), /module\.data\.sealed_allocation/);
  assert.match(text(c.descriptor.trade), /module\.trade\.sealed_allocation/);
});

test('OpenFour rule 6: the validator passes a launch in range and refuses each relation out of range', async () => {
  const validator = await kit.deploy('SealedAllocationPresetValidator', [word(7), word(0)]);
  const treasury = fresh();
  const launch = { maxSupply: 1000n * E, saleAmount: 800n * E, raiseAmount: E };
  const config = { commit: 600, reveal: 600, exclusive: 600, bond: BOND, offered: 400n * E, maxBid: 300n * E, treasury };
  const verdict = async (id, launchPatch = {}, configPatch = {}, extra = {}) => why({ to: validator, data: validateCall(id, { ...launch, ...launchPatch, customDataParams: roundParams({ ...config, ...configPatch }), ...extra }) });
  const WEEK = 7 * 86400;

  assert.equal(await verdict(7), 'did not revert');
  assert.equal(await verdict(7, {}, { offered: 800n * E, maxBid: 800n * E, commit: WEEK, reveal: WEEK, exclusive: WEEK }), 'did not revert', 'exactly at every upper bound');
  assert.equal(await verdict(7, {}, { maxBid: 1n, offered: 1n, commit: 600, reveal: 600, exclusive: 600 }), 'did not revert', 'exactly at every lower bound');

  const refuses = async (error, ...call_) => assert.equal(await verdict(...call_), selector(error), error);
  await refuses('WrongPreset(uint256,uint256)', 8);
  await refuses('TradeParamsNotEmpty()', 7, {}, {}, { tradeParams: word(1) });
  await refuses('RoundParamsMalformed(uint256)', 7, {}, {}, { customDataParams: concat([word(600), word(600), word(600), word(BOND), word(400n * E), word(treasury)]) });
  await refuses('SaleOutOfRange(uint256,uint256)', 7, { saleAmount: 1001n * E });
  await refuses('SaleOutOfRange(uint256,uint256)', 7, { saleAmount: 0n });
  await refuses('RaiseAmountZero()', 7, { raiseAmount: 0n });
  await refuses('OfferedOutOfRange(uint256,uint256)', 7, {}, { offered: 800n * E + 1n });
  await refuses('OfferedOutOfRange(uint256,uint256)', 7, {}, { offered: 0n, maxBid: 1n });
  await refuses('OfferedOutOfRange(uint256,uint256)', 7, { maxSupply: 1n << 200n, saleAmount: 1n << 200n }, { offered: 1n << 128n });
  await refuses('MaxBidOutOfRange(uint256,uint256)', 7, {}, { maxBid: 400n * E + 1n });
  await refuses('MaxBidOutOfRange(uint256,uint256)', 7, {}, { maxBid: 0n });
  for (const window of ['commit', 'reveal', 'exclusive']) {
    await refuses('WindowOutOfRange(uint64,uint64,uint64)', 7, {}, { [window]: 0 });
    await refuses('WindowOutOfRange(uint64,uint64,uint64)', 7, {}, { [window]: 599 });
    await refuses('WindowOutOfRange(uint64,uint64,uint64)', 7, {}, { [window]: WEEK + 1 });
  }
  await refuses('BondZero()', 7, {}, { bond: 0n });
  await refuses('TreasuryZero()', 7, {}, { treasury: 0 });

  const refusing = await kit.deploy('RefusingValidator');
  const chained = await kit.deploy('SealedAllocationPresetValidator', [word(0), word(refusing)]);
  const good = validateCall(99, { ...launch, customDataParams: roundParams(config) });
  assert.equal(await why({ to: chained, data: good }), selector('BaseRefused(uint256)'), 'what the base validator refuses is refused');
  const unbound = await kit.deploy('SealedAllocationPresetValidator', [word(0), word(0)]);
  assert.equal(await why({ to: unbound, data: good }), 'did not revert', 'an expected id of zero accepts any preset');
});

// ---- The modules guard themselves, whatever the validator is ----

test('init refuses a round that could not work, without relying on the validator', async () => {
  const book = await cloneOf(rpc, kit, kit.impl.data);
  const trade = await cloneOf(rpc, kit, kit.impl.trade);
  const token = fresh();
  const treasury = fresh();
  const init = (patch) => why({ from: kit.acc[0], to: book, data: initCall(token, kit.core, roundParams({ treasury, ...patch })) });
  // A window of one second would let a creator collect every bond; one of a century would lock them.
  for (const window of ['commit', 'reveal', 'exclusive']) {
    for (const seconds of [0, 1, 599, 7 * 86400 + 1]) assert.equal(await init({ [window]: seconds }), 'SealedData: window out of range', `${window}: ${seconds}`);
  }
  assert.equal(await init({ bond: 0n }), 'SealedData: bad bond');
  assert.equal(await init({ treasury: 0 }), 'SealedData: bad bond');
  assert.equal(await init({ maxBid: 0n }), 'SealedData: bad amounts');
  assert.equal(await init({ maxBid: OFFERED + 1n }), 'SealedData: bad amounts');
  assert.equal(await init({ offered: 1n << 128n, maxBid: 1n }), 'SealedData: bad amounts');
  assert.equal(await why({ from: kit.acc[0], to: book, data: initCall(0, kit.core, roundParams({ treasury })) }), 'SealedData: zero address');
  assert.equal(await why({ from: kit.acc[0], to: book, data: initCall(token, 0, roundParams({ treasury })) }), 'SealedData: zero address');
  assert.equal(await init({}), 'did not revert');
  assert.equal(await why({ from: kit.acc[0], to: trade, data: initCall(token, kit.core, word(1)) }), 'SealedTrade: params not empty');
  assert.equal(await why({ from: kit.acc[0], to: trade, data: initCall(0, kit.core, new Uint8Array()) }), 'SealedTrade: zero address');
});

test('a token whose preset has no round book is refused with MissingCustomData, not guessed', async () => {
  const trade = await cloneOf(rpc, kit, kit.impl.trade);
  const token = await kit.deploy('StubToken', [word(0)]);
  await send(rpc, { from: kit.acc[0], to: trade, data: initCall(token, kit.core, new Uint8Array()) });
  const answer = await coreWouldTrade(rpc, { trade, token, core: kit.core }, { trader: kit.acc[10] });
  assert.deepEqual([answer.allowed, answer.revertSelector], [false, selector('MissingCustomData(address)')]);
  const sell = await coreWouldTrade(rpc, { trade, token, core: kit.core }, { trader: kit.acc[10], isBuy: false });
  assert.equal(sell.allowed, true, 'selling does not depend on the round');
});

// ---- The mechanism at its edges ----

test('commit: one commitment per address, the exact bond, a real hash, and only while the window is open', async () => {
  const round = await newRound(rpc, kit);
  const [a, b] = [kit.acc[10], kit.acc[11]];
  const hash = word(toHex(randomBytes(32)));
  const tryCommit = (from, value, commitment = hash) => why({ from, to: round.book, value: hex(value), data: call('commit(bytes32)', [commitment]) });
  assert.equal(await tryCommit(a, BOND / 2n), 'SealedData: wrong bond');
  assert.equal(await tryCommit(a, BOND + 1n), 'SealedData: wrong bond');
  assert.equal(await tryCommit(a, 0n), 'SealedData: wrong bond');
  assert.equal(await tryCommit(a, BOND, word(0)), 'SealedData: empty commitment');
  await commit(rpc, round, a, TOKEN_BIDS[0]);
  assert.equal(await tryCommit(a, BOND), 'SealedData: already committed');
  assert.equal(await tryCommit(b, BOND), 'did not revert');
  assert.notEqual(await why({ from: b, to: round.book, value: hex(BOND) }), 'did not revert', 'plain coin sent to the round book is refused');
  await next();
  assert.equal(await tryCommit(b, BOND), 'SealedData: commit closed');
});

test('reveal: only in its window, only once, only by the committer with the committed amount and salt', async () => {
  const round = await newRound(rpc, kit);
  const [a, b] = [kit.acc[10], kit.acc[11]];
  const saltA = await commit(rpc, round, a, TOKEN_BIDS[0]);
  const saltB = await commit(rpc, round, b, TOKEN_BIDS[1]);
  const tryReveal = (from, amount, salt) => why({ from, to: round.book, data: call('reveal(uint256,bytes32)', [word(amount), salt]) });
  assert.equal(await tryReveal(a, TOKEN_BIDS[0], saltA), 'SealedData: not reveal window');
  await next();
  assert.equal(await tryReveal(a, TOKEN_BIDS[0], word(toHex(randomBytes(32)))), 'SealedData: bad reveal');
  assert.equal(await tryReveal(a, TOKEN_BIDS[0] + 1n, saltA), 'SealedData: bad reveal');
  assert.equal(await tryReveal(b, TOKEN_BIDS[0], saltA), 'SealedData: bad reveal', 'another bidder cannot open someone else\'s bid as their own');
  assert.equal(await tryReveal(kit.acc[12], TOKEN_BIDS[0], saltA), 'SealedData: bad reveal', 'nor can someone who never committed');
  assert.equal(await tryReveal(a, 0n, saltA), 'SealedData: amount out of range');
  assert.equal(await read(rpc, round.book, 'allocationOf(address)', [word(a)]), 0n, 'no allocation is shown before the reveal window closes');
  await reveal(rpc, round, a, TOKEN_BIDS[0], saltA);
  assert.equal(await tryReveal(a, TOKEN_BIDS[0], saltA), 'SealedData: already revealed');
  await next();
  assert.equal(await tryReveal(b, TOKEN_BIDS[1], saltB), 'SealedData: not reveal window');
  assert.equal(await read(rpc, round.book, 'allocationOf(address)', [word(a)]), TOKEN_BIDS[0], 'demand was below the offer, so the allocation is the bid itself');
  assert.equal(await read(rpc, round.book, 'allocationOf(address)', [word(b)]), 0n);
});

test('a copied commitment cannot be opened by the copier, even once the original has been revealed', async () => {
  const round = await newRound(rpc, kit);
  const [honest, copier] = [kit.acc[10], kit.acc[11]];
  const salt = await commit(rpc, round, honest, TOKEN_BIDS[0]);
  const copied = await rpc.call('eth_call', [{ to: round.book, data: call('commitmentOf(address)', [word(honest)]) }, 'latest']);
  await send(rpc, { from: copier, to: round.book, value: hex(BOND), data: call('commit(bytes32)', [word(copied)]) });
  await next();
  await reveal(rpc, round, honest, TOKEN_BIDS[0], salt);
  // The amount and the salt are public now. They still do not open the copy.
  assert.equal(await why({ from: copier, to: round.book, data: call('reveal(uint256,bytes32)', [word(TOKEN_BIDS[0]), salt]) }), 'SealedData: bad reveal');
  await next();
  assert.equal(await read(rpc, round.book, 'allocationOf(address)', [word(copier)]), 0n);
  assert.equal(await read(rpc, round.book, 'bondRefundOf(address)', [word(copier)]), 0n, 'and the copy costs its bond');
});

test('a bid above maxBid cannot be opened, so one huge bid can neither take the offer nor block the others', async () => {
  // In version 0.1 a revealed amount had no cap: one bid near 2^256 made every later reveal
  // overflow and revert, and took the whole offer for itself. This is the regression test.
  const round = await newRound(rpc, kit);
  const [whale, honest] = [kit.acc[10], kit.acc[11]];
  const huge = (1n << 255n) + 5n;
  const saltW = await commit(rpc, round, whale, huge);
  const saltH = await commit(rpc, round, honest, TOKEN_BIDS[1]);
  const overCap = await commit(rpc, round, kit.acc[12], MAX_BID + 1n);
  await next();
  const tryReveal = (from, amount, salt) => why({ from, to: round.book, data: call('reveal(uint256,bytes32)', [word(amount), salt]) });
  assert.equal(await tryReveal(whale, huge, saltW), 'SealedData: amount out of range');
  assert.equal(await tryReveal(kit.acc[12], MAX_BID + 1n, overCap), 'SealedData: amount out of range');
  await reveal(rpc, round, honest, TOKEN_BIDS[1], saltH);
  await next();
  assert.equal(await read(rpc, round.book, 'totalRevealed()'), TOKEN_BIDS[1]);
  assert.equal(await read(rpc, round.book, 'allocationOf(address)', [word(honest)]), TOKEN_BIDS[1]);
  assert.equal(await read(rpc, round.book, 'allocationOf(address)', [word(whale)]), 0n);
  assert.equal(await read(rpc, round.book, 'bondRefundOf(address)', [word(whale)]), 0n, 'and the bid that could not be opened forfeits its bond');
});

test('allocations: every revealed bid is scaled by the same factor, and together they never exceed the offer', async () => {
  const { round, bidders, allocations } = await playedRound(10);
  const got = [];
  for (const b of bidders) got.push(await read(rpc, round.book, 'allocationOf(address)', [word(b)]));
  assert.deepEqual(got, [...allocations, 0n]);
  assert.ok(got.reduce((s, x) => s + x, 0n) <= OFFERED);
  assert.ok(OFFERED - got.reduce((s, x) => s + x, 0n) < 3n, 'rounding leaves less than one wei per bidder unallocated');
  for (const [i, a] of allocations.entries()) assert.equal((a * 1_000_000n) / TOKEN_BIDS[i], (OFFERED * 1_000_000n) / (TOKEN_BIDS[0] + TOKEN_BIDS[1] + TOKEN_BIDS[2]), 'same factor for everyone');
});

test('the exclusive window: Core\'s record of a buy is what uses an allocation up, and only buys in the window count', async () => {
  const { round, bidders, allocations } = await playedRound(10);
  const [a, , c] = bidders;
  const ask = (trader, extra = {}) => coreWouldTrade(rpc, round, { trader, ...extra });
  assert.equal((await ask(a)).maxAmount, allocations[0]);
  await coreRecordsBuy(rpc, round, a, allocations[0] - 1n);
  assert.deepEqual([(await ask(a)).allowed, (await ask(a)).maxAmount], [true, 1n], 'one wei of allocation is left');
  await coreRecordsBuy(rpc, round, a, 1n);
  assert.equal((await ask(a)).revertSelector, selector('AllocationUsed(address,uint256,uint256)'));
  await send(rpc, { from: round.core, to: round.book, data: afterHookCall({ token: round.token, trader: a, amount: 5n * E, isBuy: false, timestamp: await timeOf(rpc) }) });
  assert.equal(await read(rpc, round.book, 'usedOf(address)', [word(a)]), allocations[0], 'a sell gives no allocation back');
  assert.equal((await ask(a)).allowed, false);
  await next();
  await coreRecordsBuy(rpc, round, c, allocations[2]);
  assert.equal(await read(rpc, round.book, 'usedOf(address)', [word(c)]), 0n, 'a buy after the window does not count as using the allocation');
  assert.equal((await ask(kit.acc[20])).maxAmount, (1n << 256n) - 1n, 'and by then anyone may buy');
});

test('bonds: returned in proportion to the allocation bought in the window; an unopened or unused bid forfeits', async () => {
  const treasury = fresh();
  const { round, bidders, allocations } = await playedRound(10, { treasury });
  const [a, b, c, d] = bidders;
  assert.equal(await why({ from: a, to: round.book, data: call('settleBond()') }), 'SealedData: exclusive window open');
  await coreRecordsBuy(rpc, round, a, allocations[0]);
  await coreRecordsBuy(rpc, round, b, allocations[1] / 4n);
  await next();
  await coreRecordsBuy(rpc, round, c, allocations[2]); // too late to count
  const refund = async (who) => read(rpc, round.book, 'bondRefundOf(address)', [word(who)]);
  const partial = (BOND * (allocations[1] / 4n)) / allocations[1];
  assert.deepEqual([await refund(a), await refund(b), await refund(c), await refund(d)], [BOND, partial, 0n, 0n]);
  assert.ok(partial > 0n && partial < BOND);

  const before = await balance(rpc, a);
  await send(rpc, { from: kit.acc[20], to: round.book, data: call('settleBondFor(address)', [word(a)]) });
  assert.equal((await balance(rpc, a)) - before, BOND, 'anyone may settle a bond; the refund still goes to the bidder');
  assert.equal(await why({ from: a, to: round.book, data: call('settleBond()') }), 'SealedData: nothing to settle');
  assert.equal(await why({ from: kit.acc[20], to: round.book, data: call('settleBond()') }), 'SealedData: nothing to settle', 'someone who never committed has nothing to settle');
  for (const who of [b, c, d]) await send(rpc, { from: who, to: round.book, data: call('settleBond()') });
  const owed = BOND - partial + BOND + BOND;
  assert.equal(await read(rpc, round.book, 'forfeited()'), owed);
  assert.equal(await balance(rpc, round.book), owed, 'the round book holds exactly what was forfeited');
  await send(rpc, { from: kit.acc[20], to: round.book, data: call('sweepForfeited()') });
  assert.equal(await balance(rpc, treasury), owed);
  assert.equal(await balance(rpc, round.book), 0n);
  assert.equal(await why({ from: kit.acc[20], to: round.book, data: call('sweepForfeited()') }), 'SealedData: nothing forfeited');
});

test('a treasury that cannot receive holds up the sweep, never a bidder\'s refund', async () => {
  const treasury = await kit.deploy('RejectsCoin');
  const { round, bidders, allocations } = await playedRound(10, { treasury });
  await coreRecordsBuy(rpc, round, bidders[0], allocations[0]);
  await next();
  const before = await balance(rpc, bidders[0]);
  await send(rpc, { from: kit.acc[20], to: round.book, data: call('settleBondFor(address)', [word(bidders[0])]) });
  assert.equal((await balance(rpc, bidders[0])) - before, BOND);
  await send(rpc, { from: bidders[3], to: round.book, data: call('settleBond()') });
  assert.equal(await why({ from: kit.acc[20], to: round.book, data: call('sweepForfeited()') }), 'SealedData: sweep failed');
  assert.equal(await read(rpc, round.book, 'forfeited()'), BOND, 'the forfeited bond stays accounted for');
});

test('a bidder that cannot receive its refund holds up only its own settlement', async () => {
  const round = await newRound(rpc, kit);
  const stubborn = await kit.deploy('RejectsCoin');
  const honest = kit.acc[11];
  const through = (target, inner, value = 0n) => send(rpc, { from: kit.acc[10], to: stubborn, value: hex(value), data: selector('callWith(address,bytes)') + toHex(tuple([word(target), { dyn: fromHex(inner) }])).slice(2) });
  const salt = new Uint8Array(randomBytes(32));
  await through(round.book, call('commit(bytes32)', [word(digestFor(round, stubborn, TOKEN_BIDS[0], salt))]), BOND);
  const saltH = await commit(rpc, round, honest, TOKEN_BIDS[1]);
  await next();
  await through(round.book, call('reveal(uint256,bytes32)', [word(TOKEN_BIDS[0]), salt]));
  await reveal(rpc, round, honest, TOKEN_BIDS[1], saltH);
  await next();
  await coreRecordsBuy(rpc, round, stubborn, TOKEN_BIDS[0]);
  await coreRecordsBuy(rpc, round, honest, TOKEN_BIDS[1]);
  await next();
  assert.equal(await why({ from: kit.acc[20], to: round.book, data: call('settleBondFor(address)', [word(stubborn)]) }), 'SealedData: refund failed');
  const before = await balance(rpc, honest);
  await send(rpc, { from: kit.acc[20], to: round.book, data: call('settleBondFor(address)', [word(honest)]) });
  assert.equal((await balance(rpc, honest)) - before, BOND);
});

test('window edges: the last second of a window still belongs to it, and the first second after does not', async () => {
  const round = await newRound(rpc, kit);
  const [a, b, c, late] = kit.acc.slice(10, 14);
  const [commitEnd, revealEnd, publicAt] = [Number(await read(rpc, round.book, 'commitEnd()')), Number(await read(rpc, round.book, 'revealEnd()')), Number(await read(rpc, round.book, 'publicAt()'))];
  const nextBlockAt = (t) => rpc.call('evm_setNextBlockTimestamp', [hex(t)]);
  const saltA = await commit(rpc, round, a, TOKEN_BIDS[0]);
  const saltC = await commit(rpc, round, c, TOKEN_BIDS[2]);

  await nextBlockAt(commitEnd - 1);
  const saltB = await commit(rpc, round, b, TOKEN_BIDS[1]);
  assert.equal(await timeOf(rpc), commitEnd - 1, 'a commit in the last second of the commit window is accepted');

  await nextBlockAt(commitEnd);
  await reveal(rpc, round, a, TOKEN_BIDS[0], saltA);
  assert.equal(await timeOf(rpc), commitEnd, 'a reveal in the first second of the reveal window is accepted');
  assert.equal(await why({ from: late, to: round.book, value: hex(BOND), data: call('commit(bytes32)', [word(toHex(randomBytes(32)))]) }), 'SealedData: commit closed');

  await nextBlockAt(revealEnd - 1);
  await reveal(rpc, round, b, TOKEN_BIDS[1], saltB);
  assert.equal(await timeOf(rpc), revealEnd - 1, 'a reveal in the last second of the reveal window is accepted');

  await nextBlockAt(revealEnd);
  await assert.rejects(reveal(rpc, round, c, TOKEN_BIDS[2], saltC), /reverted/);
  assert.equal(await timeOf(rpc), revealEnd, 'a reveal in the first second of the exclusive window is too late');
  assert.equal(await read(rpc, round.book, 'allocationOf(address)', [word(a)]), TOKEN_BIDS[0], 'and from that second the allocation is shown');

  await coreRecordsBuy(rpc, round, a, TOKEN_BIDS[0]);
  await nextBlockAt(publicAt - 1);
  await assert.rejects(send(rpc, { from: a, to: round.book, data: call('settleBond()') }), /reverted/);
  assert.equal(await timeOf(rpc), publicAt - 1, 'a bond cannot be settled in the last second of the exclusive window');
  await nextBlockAt(publicAt);
  await send(rpc, { from: a, to: round.book, data: call('settleBond()') });
  assert.equal(await timeOf(rpc), publicAt, 'and can in the first second after it');
});

test('the Trade module at the edges of the exclusive window, and what Core records on either side of it', async () => {
  const { round, bidders, allocations } = await playedRound(10);
  const [revealEnd, publicAt] = [Number(await read(rpc, round.book, 'revealEnd()')), Number(await read(rpc, round.book, 'publicAt()'))];
  const stranger = kit.acc[20];
  const ask = (trader, timestamp) => coreWouldTrade(rpc, round, { trader, timestamp });
  const UNLIMITED = (1n << 256n) - 1n;
  assert.equal((await ask(bidders[0], revealEnd - 1)).revertSelector, selector('SealedRoundOpen(uint256)'));
  assert.deepEqual([(await ask(bidders[0], revealEnd)).allowed, (await ask(bidders[0], revealEnd)).maxAmount], [true, allocations[0]]);
  assert.equal((await ask(bidders[0], publicAt - 1)).maxAmount, allocations[0]);
  assert.equal((await ask(bidders[0], publicAt)).maxAmount, UNLIMITED);
  assert.equal((await ask(stranger, publicAt - 1)).revertSelector, selector('NoAllocation(address)'));
  assert.deepEqual([(await ask(stranger, publicAt)).allowed, (await ask(stranger, publicAt)).maxAmount], [true, UNLIMITED]);

  // From the node's own call trace: how many questions `evaluate` puts to the round book.
  const questions = async (trader, timestamp) => {
    const flat = (frame) => [frame, ...(frame.calls ?? []).flatMap(flat)];
    const trace = await rpc.call('debug_traceCall', [{ to: round.trade, data: evaluateCall({ token: round.token, trader, timestamp }) }, 'latest', { tracer: 'callTracer' }]);
    return flat(trace).filter((frame) => frame.type !== 'DELEGATECALL' && frame.to?.toLowerCase() === round.book.toLowerCase()).length;
  };
  assert.deepEqual([await questions(bidders[0], revealEnd - 1), await questions(bidders[0], publicAt - 1), await questions(stranger, publicAt)], [2, 4, 1],
    'two reads of the round book while it is sealed, four inside the exclusive window, and one for every buy after it');

  // From the node's own state diff: how many storage slots of the round book a transaction changed.
  const writes = async (receipt) => {
    const diff = await rpc.call('debug_traceTransaction', [receipt.transactionHash, { tracer: 'prestateTracer', tracerConfig: { diffMode: true } }]);
    const [pre, post] = [diff.pre, diff.post].map((side) => Object.keys(side?.[round.book.toLowerCase()]?.storage ?? {}));
    return new Set([...pre, ...post]).size;
  };
  const inside = await coreRecordsBuy(rpc, round, bidders[1], 7n * E, { timestamp: publicAt - 1 });
  assert.equal(await read(rpc, round.book, 'usedOf(address)', [word(bidders[1])]), 7n * E, 'a buy Core stamps inside the window uses allocation');
  assert.equal(await writes(inside), 1, 'one storage slot changed: the allocation used');
  const outside = await coreRecordsBuy(rpc, round, bidders[1], 5n * E, { timestamp: publicAt });
  assert.equal(await read(rpc, round.book, 'usedOf(address)', [word(bidders[1])]), 7n * E, 'a buy Core stamps at publicAt does not');
  assert.equal(await writes(outside), 0, 'once the round is public the hook writes nothing, so it adds no storage cost to later trades');
  await send(rpc, { from: round.core, to: round.book, data: afterHookCall({ token: round.token, trader: bidders[1], amount: 0n, timestamp: publicAt - 1 }) });
  assert.equal(await read(rpc, round.book, 'usedOf(address)', [word(bidders[1])]), 7n * E, 'a hook for an empty trade changes nothing');
});

test('invariants over random rounds: no allocation above its bid, never more than the offer in total, every bond accounted for', async () => {
  let state = 20261225;
  const rand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (n) => Math.floor(rand() * n);
  let scaled = 0;
  for (let n = 0; n < 6; n++) {
    const treasury = fresh();
    const offered = BigInt(1 + pick(900)) * 1000n * E;
    const maxBid = offered / BigInt(1 + pick(4));
    const round = await newRound(rpc, kit, { treasury, offered, maxBid });
    const people = kit.acc.slice(10, 13 + pick(4));
    const bids = people.map(() => (maxBid * BigInt(1 + pick(1000))) / 1000n);
    const opens = people.map((_, i) => i === 0 || rand() < 0.75);
    const salts = [];
    for (const [i, who] of people.entries()) salts.push(await commit(rpc, round, who, bids[i]));
    await next();
    for (const [i, who] of people.entries()) if (opens[i]) await reveal(rpc, round, who, bids[i], salts[i]);
    await next();

    const total = bids.reduce((sum, b, i) => (opens[i] ? sum + b : sum), 0n);
    if (total > offered) scaled++;
    const expected = bids.map((b, i) => (opens[i] ? (total > offered ? (b * offered) / total : b) : 0n));
    const allocations = [];
    for (const who of people) allocations.push(await read(rpc, round.book, 'allocationOf(address)', [word(who)]));
    assert.deepEqual(allocations, expected, `round ${n}`);
    assert.ok(allocations.every((a, i) => a <= bids[i]) && allocations.reduce((x, y) => x + y, 0n) <= offered, `round ${n}`);

    const used = [];
    for (const [i, who] of people.entries()) {
      const want = [0n, allocations[i] / 3n, allocations[i]][pick(3)];
      const before = await coreWouldTrade(rpc, round, { trader: who });
      if (allocations[i] === 0n) assert.equal(before.revertSelector, selector('NoAllocation(address)'), `round ${n}`);
      else assert.equal(before.maxAmount, allocations[i], `round ${n}`);
      if (want > 0n) await coreRecordsBuy(rpc, round, who, want);
      used.push(want);
      const left = await coreWouldTrade(rpc, round, { trader: who });
      if (allocations[i] > 0n && want < allocations[i]) assert.equal(left.maxAmount, allocations[i] - want, `round ${n}`);
      else assert.equal(left.allowed, false, `round ${n}`);
    }
    await next();

    let returned = 0n;
    for (const [i, who] of people.entries()) {
      const before = await balance(rpc, who);
      await send(rpc, { from: kit.acc[30], to: round.book, data: call('settleBondFor(address)', [word(who)]) });
      const got = (await balance(rpc, who)) - before;
      const due = !opens[i] ? 0n : used[i] >= allocations[i] ? BOND : (BOND * used[i]) / allocations[i];
      assert.equal(got, due, `round ${n}, bidder ${i}`);
      returned += got;
    }
    const kept = await read(rpc, round.book, 'forfeited()');
    assert.equal(returned + kept, BigInt(people.length) * BOND, `round ${n}: every bond is either returned or forfeited`);
    assert.equal(await balance(rpc, round.book), kept, `round ${n}`);
    if (kept > 0n) await send(rpc, { from: kit.acc[30], to: round.book, data: call('sweepForfeited()') });
    assert.deepEqual([await balance(rpc, treasury), await balance(rpc, round.book)], [kept, 0n], `round ${n}`);
  }
  assert.ok(scaled > 0 && scaled < 6, 'the random rounds covered both demand above the offer and demand below it');
});

test('while bids are sealed, the round book and the Trade module say the same about every address, whatever it bid', async () => {
  const round = await newRound(rpc, kit);
  const [small, large, none] = kit.acc.slice(10, 13);
  await commit(rpc, round, small, 1n);
  await commit(rpc, round, large, MAX_BID);
  const seen = async (who) => {
    const out = {};
    for (const getter of ['revealedOf', 'hasRevealed', 'usedOf', 'shareOf', 'allocationOf', 'bondRefundOf']) out[getter] = await read(rpc, round.book, `${getter}(address)`, [word(who)]);
    const trade = await coreWouldTrade(rpc, round, { trader: who });
    return { ...out, trade: [trade.allowed, trade.revertData] };
  };
  assert.deepEqual(await seen(small), await seen(large));
  assert.deepEqual(await seen(small), await seen(none), 'an address that did not bid gets the same answers');
  assert.equal(await read(rpc, round.book, 'totalRevealed()'), 0n);
  assert.equal(await balance(rpc, round.book), 2n * BOND, 'the balance counts bidders, not bids');
  const commitmentOf = (who) => rpc.call('eth_call', [{ to: round.book, data: call('commitmentOf(address)', [word(who)]) }, 'latest']);
  assert.notEqual(await commitmentOf(small), await commitmentOf(large));
  assert.equal(BigInt(await commitmentOf(none)), 0n, 'who has bid is public: that is the residual leak every report lists');
});

// ---- The build ----

test('the committed artifacts were built from these sources, with OpenFour\'s compiler settings', () => {
  const info = JSON.parse(readFileSync(new URL('../openfour/artifacts/build-info.json', import.meta.url), 'utf8'));
  assert.match(info.compiler, /^0\.8\.24\+commit\./);
  assert.deepEqual(info.settings, { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: 'paris' });
  assert.deepEqual(info.sources, sourceHashes(readSources()), 'a source changed after the last build: run `npm run build` in openfour/');
  for (const name of ['SealedAllocationData', 'SealedAllocationDraft', 'SealedAllocationTradeModule', 'SealedAllocationPresetValidator']) {
    const a = artifact(name);
    assert.ok(a.deployedBytecode.length / 2 - 1 < 24576, `${name} fits the contract size limit`);
  }
  const hooks = artifact('SealedAllocationTradeModule').abi.filter((x) => x.type === 'function' && !['view', 'pure'].includes(x.stateMutability)).map((x) => x.name);
  assert.deepEqual(hooks, ['init'], 'the Trade module has no function that writes, apart from init');
});

// ---- Tell ----

test('Tell on the draft: every bid is recovered while sealed', () => {
  const { sealed, final } = r.SealedAllocationDraft;
  assert.deepEqual(ids(sealed), ['High:reversible-commitment']);
  assert.deepEqual(sealed.bidders.map((b) => b.recovered), TOKEN_BIDS.map(String));
  assert.equal(final.scheme, 'keccak256(abi.encode(amount, msg.sender))');
  assert.match(final.findings[0].condition, /takes 1 more argument\(s\) that the hash ignores/);
  assert.equal(final.verdict.text, 'Fail');
});

test('the draft is the round book with one line changed: the same interface, a different hash', () => {
  const surface = (name) => artifact(name).abi.filter((x) => x.type !== 'constructor');
  assert.deepEqual(surface('SealedAllocationDraft'), surface('SealedAllocationData'));
  assert.notEqual(artifact('SealedAllocationDraft').deployedBytecode, artifact('SealedAllocationData').deployedBytecode);
  const source = readFileSync(new URL('../contracts/openfour/SealedAllocationData.sol', import.meta.url), 'utf8');
  const draft = source.slice(source.indexOf('contract SealedAllocationDraft'));
  assert.deepEqual(draft.match(/function \w+/g), ['function _digest', 'function _tag'], 'the draft overrides only the hash and its own tag');
});

test('the bidder who never revealed: recovered from the draft even at the end, still sealed in the round book', () => {
  const [draft, book] = [r.SealedAllocationDraft.final.bidders, r.SealedAllocationData.final.bidders];
  assert.deepEqual([draft[3].revealed, draft[3].recovered], [null, String(TOKEN_BIDS[3])]);
  assert.deepEqual([book[3].revealed, book[3].recovered], [null, null]);
  assert.deepEqual(book.slice(0, 3).map((b) => [b.revealed, b.recovered]), TOKEN_BIDS.slice(0, 3).map((b) => [String(b), null]), 'the three who revealed are shown as revealed, not as recovered');
});

test('Tell on the round book: no finding while sealed, and a pass after settlement', () => {
  const { sealed, final } = r.SealedAllocationData;
  assert.deepEqual(ids(sealed), []);
  assert.deepEqual(sealed.bidders.map((b) => b.recovered), [null, null, null, null]);
  assert.deepEqual(ids(final), []);
  assert.equal(final.verdict.text, 'Pass');
  assert.equal(final.scheme, 'keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))');
  assert.match(final.passed.join('\n'), /forfeited 0\.05 test BNB of a 0\.05 test BNB deposit/);
});
