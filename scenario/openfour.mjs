// Plays the Sealed Allocation preset (contracts/openfour/) and its flawed first draft on a
// local anvil chain, offline. The modules are the committed artifacts in openfour/artifacts/,
// built with OpenFour's compiler settings. Core's side is stood in for the way OpenFour's
// starter does it: each module instance is a clone initialised with MockFourCore as its Core,
// `evaluate` answers are handed to `MockFourCore.enforceTradeResult`, and hooks are sent from
// the Core address. The same modules under the real OpenFourCore are in openfour/run.mjs.

import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { send, call, hashOf, passTime } from './play.mjs';
import { hex } from '../core/rpc.mjs';
import { word, concat, toHex, fromHex, selector } from '../core/keccak.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const E = 10n ** 18n;
export const artifact = (name) => JSON.parse(readFileSync(`${ROOT}openfour/artifacts/${name}.json`, 'utf8'));
const code = (name) => artifact(name).bytecode;
const utf8 = (text) => new TextEncoder().encode(text);

export const VERSION = '0.2.0';
export const OFFERED = 400_000n * E;
export const MAX_BID = 300_000n * E;
export const BOND = E / 20n;
export const TOKEN_BIDS = [150_000n * E, 80_000n * E, 300_000n * E, 225_000n * E];
export const WINDOW = 600;

function pad(bytes) {
  const out = new Uint8Array(Math.ceil(bytes.length / 32) * 32);
  out.set(bytes);
  return out;
}

/** ABI-encode a tuple. A field is a 32-byte word, or `{ dyn: bytes }` for `bytes` and `string`. */
export function tuple(fields) {
  const head = [];
  const tails = [];
  let offset = fields.length * 32;
  for (const f of fields) {
    if (f instanceof Uint8Array) head.push(f);
    else {
      head.push(word(offset));
      const body = concat([word(f.dyn.length), pad(f.dyn)]);
      tails.push(body);
      offset += body.length;
    }
  }
  return concat([...head, ...tails]);
}
const data = (signature, bytes) => selector(signature) + toHex(bytes).slice(2);

/** abi.encode(SealedAllocationData.Config) */
export const roundParams = ({ commit = WINDOW, reveal = WINDOW, exclusive = WINDOW, bond = BOND, offered = OFFERED, maxBid = MAX_BID, treasury }) =>
  concat([word(commit), word(reveal), word(exclusive), word(bond), word(offered), word(maxBid), word(treasury)]);

export const initCall = (token, core, params, version = VERSION) => data('init(address,address,bytes,string)', tuple([word(token), word(core), { dyn: params }, { dyn: utf8(version) }]));

const TRADE_CTX = '(address,address,uint256,bool,uint256,uint256,uint256,uint256,uint256,bytes)';
const HOOK_CTX = '(address,address,uint256,uint256,bool,uint256,uint256,uint256,uint256,bytes)';
export const evaluateCall = (ctx) =>
  data(`evaluate(${TRADE_CTX})`, concat([word(0x20), tuple([word(ctx.token), word(ctx.trader), word(ctx.amount ?? 1000n * E), word(ctx.isBuy === false ? 0 : 1), word(ctx.timestamp), word(ctx.blockNumber ?? 0), word(0), word(0), word(0), { dyn: new Uint8Array() }])]));
export const afterHookCall = (ctx) =>
  data(`afterHook(${HOOK_CTX})`, concat([word(0x20), tuple([word(ctx.token), word(ctx.trader), word(ctx.amount), word(ctx.amount), word(ctx.isBuy === false ? 0 : 1), word(ctx.timestamp), word(ctx.blockNumber ?? 0), word(0), word(0), { dyn: new Uint8Array() }])]));
export const onMigrateCall = (ctx) => call('onMigrate((address,address,address,address,uint256,uint256,uint256))', [word(ctx.vault ?? ctx.token), word(ctx.token), word(ctx.token), word(ctx.token), word(0), word(0), word(ctx.timestamp)]);

/** validate(uint256 presetId, OpenFourTypes.TokenInitParams params) */
export function validateCall(presetId, p) {
  const empty = { dyn: new Uint8Array() };
  const fields = [
    { dyn: utf8('Token') }, { dyn: utf8('TKN') }, empty, word(p.maxSupply), word(p.saleAmount), word(p.raiseAmount), word(p.quoteAsset ?? 1), word(0),
    empty, empty, empty, { dyn: p.tradeParams ?? new Uint8Array() }, empty, { dyn: p.customDataParams },
  ];
  return data('validate(uint256,(string,string,string,uint256,uint256,uint256,address,bytes32,bytes,bytes,bytes,bytes,bytes,bytes))', concat([word(presetId), word(0x40), tuple(fields)]));
}

/** eth_call that reports a revert instead of throwing: { ok, data }. */
export async function attempt(rpc, tx, block = 'latest') {
  const res = await fetch(rpc.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [tx, block] }) });
  const body = await res.json();
  if (!body.error) return { ok: true, data: body.result };
  const d = typeof body.error.data === 'string' ? body.error.data : body.error.data?.data ?? '';
  return { ok: false, data: d, message: body.error.message };
}
/** The text of a `require(..., "text")` failure, or the 4-byte selector of a custom error. */
export function reason(result) {
  if (result.ok) return 'did not revert';
  const d = result.data ?? '';
  if (d.startsWith('0x08c379a0')) {
    const length = Number(BigInt('0x' + d.slice(10 + 64, 10 + 128)));
    return new TextDecoder().decode(fromHex('0x' + d.slice(10 + 128, 10 + 128 + length * 2)));
  }
  return d.slice(0, 10) || result.message;
}

const ENFORCE = selector('enforceTradeResult((bool,uint256,uint256,(address,uint16)[],bytes))');
/** Ask the Trade module, then hand its answer to MockFourCore the way the starter's tests do. */
export async function coreWouldTrade(rpc, round, ctx) {
  const stamp = ctx.timestamp ?? Number((await rpc.call('eth_getBlockByNumber', ['latest', false])).timestamp);
  const answer = await attempt(rpc, { to: round.trade, data: evaluateCall({ token: round.token, ...ctx, timestamp: stamp }) });
  if (!answer.ok) return { evaluateReverted: reason(answer) };
  const allowed = BigInt('0x' + answer.data.slice(2 + 64, 2 + 128)) === 1n;
  const maxAmount = BigInt('0x' + answer.data.slice(2 + 192, 2 + 256));
  const enforced = await attempt(rpc, { to: round.core, data: ENFORCE + answer.data.slice(2) });
  return { allowed, maxAmount, reverted: !enforced.ok, revertSelector: enforced.ok ? null : enforced.data.slice(0, 10), revertData: enforced.ok ? null : enforced.data };
}

/** Deploy the implementations once, as OpenFour's Registry holds them. */
export async function deployKit(rpc) {
  const acc = await rpc.call('eth_accounts');
  const deploy = async (name, ctor = []) => (await send(rpc, { from: acc[0], data: code(name) + toHex(concat(ctor)).slice(2) })).contractAddress.toLowerCase();
  const core = await deploy('MockFourCore', [word(1)]);
  await rpc.call('anvil_setBalance', [core, hex(E)]);
  await rpc.call('anvil_impersonateAccount', [core]);
  return {
    acc,
    deploy,
    core,
    chainId: BigInt(await rpc.call('eth_chainId')),
    impl: { data: await deploy('SealedAllocationData'), draft: await deploy('SealedAllocationDraft'), trade: await deploy('SealedAllocationTradeModule') },
  };
}

/** One token's worth of instances: a clone of the round book, a clone of the Trade module, and a token that points at the round book. */
/** An EIP-1167 clone: a fresh, uninitialised instance of an implementation. */
export const cloneOf = async (rpc, kit, implementation) =>
  (await send(rpc, { from: kit.acc[0], data: '0x3d602d80600a3d3981f3363d3d373d3d3d363d73' + implementation.slice(2) + '5af43d82803e903d91602b57fd5bf3' })).contractAddress.toLowerCase();

export async function newRound(rpc, kit, { draft = false, treasury = kit.acc[39], ...config } = {}) {
  const book = await cloneOf(rpc, kit, draft ? kit.impl.draft : kit.impl.data);
  const trade = await cloneOf(rpc, kit, kit.impl.trade);
  const token = await kit.deploy('StubToken', [word(book)]);
  const params = roundParams({ treasury, ...config });
  const made = await send(rpc, { from: kit.acc[0], to: book, data: initCall(token, kit.core, params) });
  // The round's clock starts at the block that initialized the book, not at whatever block is latest later.
  const createdAt = Number((await rpc.call('eth_getBlockByNumber', [made.blockNumber, false])).timestamp);
  await send(rpc, { from: kit.acc[0], to: trade, data: initCall(token, kit.core, new Uint8Array()) });
  return { book, trade, token, core: kit.core, params, treasury, draft, chainId: kit.chainId, createdAt };
}

export const digestFor = (round, bidder, amount, salt) => (round.draft ? hashOf([word(amount), word(bidder)]) : hashOf([word(amount), salt, word(bidder), word(round.book), word(round.chainId)]));
export async function commit(rpc, round, bidder, amount, bond = BOND) {
  const salt = new Uint8Array(randomBytes(32));
  await send(rpc, { from: bidder, to: round.book, value: hex(bond), data: call('commit(bytes32)', [word(digestFor(round, bidder, amount, salt))]) });
  return salt;
}
export const reveal = (rpc, round, bidder, amount, salt) => send(rpc, { from: bidder, to: round.book, data: call('reveal(uint256,bytes32)', [word(amount), salt]) });
export const timeOf = async (rpc) => Number((await rpc.call('eth_getBlockByNumber', ['latest', false])).timestamp);
/** What Core does after a buy: record it in the round book. Sent from the Core address. */
export async function coreRecordsBuy(rpc, round, trader, amount, extra = {}) {
  return send(rpc, { from: round.core, to: round.book, data: afterHookCall({ token: round.token, trader, amount, timestamp: await timeOf(rpc), ...extra }) });
}
export const read = async (rpc, to, signature, words = []) => BigInt(await rpc.call('eth_call', [{ to, data: call(signature, words) }, 'latest']));
export const balance = async (rpc, address) => BigInt(await rpc.call('eth_getBalance', [address, 'latest']));

/** The recorded scenario: one round on the draft and one on the module, played side by side. */
export async function playOpenFour(rpc) {
  const kit = await deployKit(rpc);
  const { acc } = kit;
  const launches = [];
  for (const [name, flaw, base, draft] of [
    ['SealedAllocationDraft', 'The salt is accepted but left out of the hash.', 29, true],
    ['SealedAllocationData', null, 33, false],
  ]) {
    const round = await newRound(rpc, kit, { draft });
    launches.push({ name, flaw, address: round.book, round, bidders: acc.slice(base, base + 4), salts: [] });
  }
  for (const launch of launches) for (const [i, from] of launch.bidders.entries()) launch.salts.push(await commit(rpc, launch.round, from, TOKEN_BIDS[i]));
  const sealedBlock = Number(await rpc.call('eth_blockNumber'));
  const { round, bidders } = launches[1];
  const stranger = acc[38];
  const checks = { whileSealed: await coreWouldTrade(rpc, round, { trader: bidders[0] }) };

  await passTime(rpc, WINDOW + 1);
  checks.whileRevealing = await coreWouldTrade(rpc, round, { trader: bidders[0] });
  for (const launch of launches) for (let i = 0; i < 3; i++) await reveal(rpc, launch.round, launch.bidders[i], TOKEN_BIDS[i], launch.salts[i]);

  await passTime(rpc, WINDOW + 1);
  const revealedTotal = TOKEN_BIDS[0] + TOKEN_BIDS[1] + TOKEN_BIDS[2];
  checks.expectedAllocation = (TOKEN_BIDS[0] * OFFERED) / revealedTotal;
  checks.bidder = await coreWouldTrade(rpc, round, { trader: bidders[0] });
  checks.silent = await coreWouldTrade(rpc, round, { trader: bidders[3] });
  checks.stranger = await coreWouldTrade(rpc, round, { trader: stranger });
  checks.sell = await coreWouldTrade(rpc, round, { trader: stranger, isBuy: false });
  await coreRecordsBuy(rpc, round, bidders[0], checks.expectedAllocation / 2n);
  checks.halfUsed = await coreWouldTrade(rpc, round, { trader: bidders[0] });
  await coreRecordsBuy(rpc, round, bidders[0], checks.expectedAllocation - checks.expectedAllocation / 2n);
  checks.usedUp = await coreWouldTrade(rpc, round, { trader: bidders[0] });

  await passTime(rpc, WINDOW + 1);
  checks.strangerInPublic = await coreWouldTrade(rpc, round, { trader: stranger });
  for (const launch of launches) for (const from of launch.bidders) await send(rpc, { from, to: launch.round.book, data: call('settleBond()') });
  const finalBlock = Number(await rpc.call('eth_blockNumber'));

  checks.descriptor = { book: await rpc.call('eth_call', [{ to: round.book, data: selector('descriptor()') }, 'latest']), trade: await rpc.call('eth_call', [{ to: round.trade, data: selector('descriptor()') }, 'latest']) };
  checks.selectors = {
    SealedRoundOpen: selector('SealedRoundOpen(uint256)'),
    NoAllocation: selector('NoAllocation(address)'),
    AllocationUsed: selector('AllocationUsed(address,uint256,uint256)'),
  };
  return { chainId: kit.chainId.toString(), sealedBlock, finalBlock, core: kit.core, token: round.token, checks, launches: launches.map(({ name, flaw, address }) => ({ name, flaw, address })) };
}
