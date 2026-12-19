// Plays the OpenFour Trade module (contracts/openfour/SealedAllocationTradeModule.sol) and its
// flawed first draft on a local anvil chain, against the MockFourCore that OpenFour ships in
// its starter. OpenFourCore itself is closed source, so Core's side of a trade is exercised
// the way the starter's own tests do: call `evaluate`, hand the result to
// `MockFourCore.enforceTradeResult`.

import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { send, call, hashOf, passTime } from './play.mjs';
import { hex } from '../core/rpc.mjs';
import { word, concat, toHex, fromHex, selector } from '../core/keccak.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const E = 10n ** 18n;
const artifact = (file, name) => JSON.parse(readFileSync(`${ROOT}out/${file}/${name}.json`, 'utf8')).bytecode.object;
const tail = (words) => toHex(concat(words)).slice(2);

export const OFFERED = 400_000n * E;
export const BOND = E / 20n;
export const TOKEN_BIDS = [150_000n * E, 80_000n * E, 300_000n * E, 225_000n * E];
const COMMIT = 600;
const REVEAL = 600;

function pad(bytes) {
  const out = new Uint8Array(Math.ceil(bytes.length / 32) * 32);
  out.set(bytes);
  return out;
}

// init(address token, address fourCore, bytes params, string version)
function initCall(token, core, params, version) {
  const v = new TextEncoder().encode(version);
  const paramsAt = 0x80;
  const versionAt = paramsAt + 32 + pad(params).length;
  return call('init(address,address,bytes,string)', [word(token), word(core), word(paramsAt), word(versionAt), word(params.length), pad(params), word(v.length), pad(v)]);
}

const EVALUATE = selector('evaluate((address,address,uint256,bool,uint256,uint256,uint256,uint256,uint256,bytes))');
const ENFORCE = selector('enforceTradeResult((bool,uint256,uint256,(address,uint16)[],bytes))');

function evaluateCall(ctx) {
  const words = [word(0x20), word(ctx.token), word(ctx.trader), word(ctx.amount), word(ctx.isBuy ? 1 : 0), word(ctx.timestamp), word(ctx.blockNumber), word(0), word(0), word(0), word(0x140), word(0)];
  return EVALUATE + tail(words);
}

async function rawCall(url, to, data) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }) });
  return res.json();
}

/** Ask the module, then hand its answer to MockFourCore the way Core would. */
export async function coreWouldTrade(rpc, core, module, ctx) {
  const answer = await rpc.call('eth_call', [{ to: module, data: evaluateCall(ctx) }, 'latest']);
  const allowed = BigInt('0x' + answer.slice(2 + 64, 2 + 128)) === 1n;
  const maxAmount = BigInt('0x' + answer.slice(2 + 192, 2 + 256));
  const enforced = await rawCall(rpc.url, core, ENFORCE + answer.slice(2));
  const revertData = enforced.error ? (typeof enforced.error.data === 'string' ? enforced.error.data : enforced.error.data?.data ?? '') : null;
  return { allowed, maxAmount, reverted: !!enforced.error, revertSelector: revertData ? revertData.slice(0, 10) : null };
}

export async function playOpenFour(rpc) {
  const acc = await rpc.call('eth_accounts');
  const chainId = BigInt(await rpc.call('eth_chainId'));
  const deploy = async (file, name, ctor = []) => (await send(rpc, { from: acc[0], data: artifact(file, name) + tail(ctor) })).contractAddress.toLowerCase();

  const core = await deploy('MockFourCore.sol', 'MockFourCore', [word(1)]);
  const customData = await deploy('SealedAllocationTradeModule.sol', 'StubCustomData');
  const token = await deploy('SealedAllocationTradeModule.sol', 'StubToken', [word(customData)]);
  const treasury = acc[39];
  const params = concat([word(COMMIT), word(REVEAL), word(BOND), word(OFFERED), word(treasury)]);

  const launches = [];
  for (const [name, flaw, base] of [
    ['SealedAllocationDraft', 'The salt is accepted but left out of the hash.', 29],
    ['SealedAllocationTradeModule', null, 33],
  ]) {
    const address = await deploy('SealedAllocationTradeModule.sol', name);
    await send(rpc, { from: acc[0], to: address, data: initCall(token, core, params, '0.1.0') });
    launches.push({ name, flaw, address, bidders: acc.slice(base, base + 4), secrets: [] });
  }

  for (const launch of launches) {
    for (const [i, from] of launch.bidders.entries()) {
      const amount = TOKEN_BIDS[i];
      const salt = new Uint8Array(randomBytes(32));
      launch.secrets.push({ amount, salt });
      const digest = launch.name === 'SealedAllocationDraft' ? hashOf([word(amount), word(from)]) : hashOf([word(amount), salt, word(from), word(launch.address), word(chainId)]);
      await send(rpc, { from, to: launch.address, value: hex(BOND), data: call('commit(bytes32)', [word(digest)]) });
    }
  }
  const sealedBlock = Number(await rpc.call('eth_blockNumber'));
  const sealedTime = Number((await rpc.call('eth_getBlockByNumber', ['latest', false])).timestamp);
  const module = launches[1];
  const ctx = (trader, extra = {}) => ({ token, trader, amount: 1000n * E, isBuy: true, timestamp: sealedTime, blockNumber: sealedBlock, ...extra });
  const checks = { whileSealed: await coreWouldTrade(rpc, core, module.address, ctx(module.bidders[0])) };

  await passTime(rpc, COMMIT + 1);
  for (const launch of launches) {
    for (let i = 0; i < 3; i++) {
      const { amount, salt } = launch.secrets[i];
      await send(rpc, { from: launch.bidders[i], to: launch.address, data: call('reveal(uint256,bytes32)', [word(amount), salt]) });
    }
  }
  await passTime(rpc, REVEAL + 1);
  for (const launch of launches) {
    for (const from of launch.bidders) await send(rpc, { from, to: launch.address, data: call('settleBond()') });
  }
  const finalBlock = Number(await rpc.call('eth_blockNumber'));
  const now = Number((await rpc.call('eth_getBlockByNumber', ['latest', false])).timestamp);
  const after = (trader, extra = {}) => ctx(trader, { timestamp: now, blockNumber: finalBlock, ...extra });

  const revealedTotal = TOKEN_BIDS[0] + TOKEN_BIDS[1] + TOKEN_BIDS[2];
  checks.expectedAllocation = (TOKEN_BIDS[0] * OFFERED) / revealedTotal;
  checks.bidder = await coreWouldTrade(rpc, core, module.address, after(module.bidders[0]));
  checks.silent = await coreWouldTrade(rpc, core, module.address, after(module.bidders[3]));
  checks.stranger = await coreWouldTrade(rpc, core, module.address, after(acc[38]));
  checks.sell = await coreWouldTrade(rpc, core, module.address, after(acc[38], { isBuy: false }));
  await send(rpc, { from: acc[0], to: customData, data: call('record(address,uint256)', [word(module.bidders[0]), word(checks.expectedAllocation)]) });
  checks.usedUp = await coreWouldTrade(rpc, core, module.address, after(module.bidders[0]));
  checks.descriptor = await rpc.call('eth_call', [{ to: module.address, data: selector('descriptor()') }, 'latest']);
  checks.selectors = {
    SealedRoundOpen: selector('SealedRoundOpen(uint256)'),
    NoAllocation: selector('NoAllocation(address)'),
    AllocationUsed: selector('AllocationUsed(address,uint256,uint256)'),
  };
  // A second init must fail.
  const again = await rawCall(rpc.url, module.address, initCall(token, core, params, '9.9.9'));
  checks.secondInitRefused = !!again.error;

  return {
    chainId: chainId.toString(),
    sealedBlock,
    finalBlock,
    core,
    token,
    checks,
    launches: launches.map(({ name, flaw, address }) => ({ name, flaw, address })),
  };
}
