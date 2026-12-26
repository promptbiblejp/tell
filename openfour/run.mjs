// Runs the Sealed Allocation preset under the real OpenFourCore, on a developer-owned fork of
// BNB Smart Chain testnet made by OpenFour's own fork-deploy script (see fork-deploy.mjs).
//
//   node run.mjs [--rpc http://127.0.0.1:8597] [--fork .fork/fork-deployment.json] [--key .fork/key.json]
//
// It registers the modules and two presets (the module set and its flawed first draft) on the
// fork Registry, creates a token with each through Core.createToken, plays one sealed round,
// trades through Core.buy / Core.sell, settles the bonds, and has Tell audit both round books
// as of the last sealed block and as of the end. Every step is checked; the result is written
// to record/. Test assets only. Nothing is sent to a public network.

import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { audit } from '../core/audit.mjs';
import { toMarkdown } from '../core/report.mjs';
import { HttpRpc, Recorder } from '../core/rpc.mjs';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');

const HERE = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => (args.indexOf(`--${name}`) >= 0 ? args[args.indexOf(`--${name}`) + 1] : fallback);
const RPC = flag('rpc', process.env.RPC_URL ?? 'http://127.0.0.1:8597');
const FORK_JSON = flag('fork', `${HERE}.fork/fork-deployment.json`);
const KEY_JSON = flag('key', `${HERE}.fork/key.json`);
const OUT = flag('out', `${HERE}record/`);

const E = 10n ** 18n;
const GAS = { gasPrice: 100_000_000n };
const coder = ethers.AbiCoder.defaultAbiCoder();
const VERSION = '0.2.0';
const KIND = { trade: 3, customData: 5 };

// The launch: the amounts OpenFour's own smoke test uses for Bonding V1, plus the sealed round.
const LAUNCH = { maxSupply: 10_000_000_000n * E, saleAmount: 8_000_000_000n * E, raiseAmount: E / 10n };
const ROUND = { commitSeconds: '600', revealSeconds: '600', exclusiveSeconds: '600', bond: '0.05', offered: '400000000', maxBid: '300000000' };
const BIDS = [150_000_000n * E, 80_000_000n * E, 300_000_000n * E, 225_000_000n * E]; // the fourth never reveals
const BOND = ethers.parseEther(ROUND.bond);
const OFFERED = ethers.parseUnits(ROUND.offered, 18);
const MAX_BID = ethers.parseUnits(ROUND.maxBid, 18);

const artifact = (name) => JSON.parse(readFileSync(`${HERE}artifacts/${name}.json`, 'utf8'));
const ART = Object.fromEntries(['SealedAllocationData', 'SealedAllocationDraft', 'SealedAllocationTradeModule', 'SealedAllocationPresetValidator'].map((n) => [n, artifact(n)]));

const PARAM = 'tuple(string name,string abiType,uint8 decimals,bool optional,string title,string defaultValue,string hint,string minValue,string maxValue)';
const SCHEMA = `tuple(string kind,uint8 version,${PARAM}[] params)`;
const PRESET = 'tuple(uint256 id,string name,string description,string version,bool active,bool createEnabled,address validator,bytes32 tokenModuleId,bytes32 vaultModuleId,bytes32 curveModuleId,bytes32 tradeModuleId,bytes32 migrateModuleId,bytes32 tokenImplId,bytes32 customDataId,address author)';
const CREATE = 'tuple(uint256 requestId,uint256 presetId,uint256 validTimestamp,uint256 createFee,uint256 presaleQuote,bool antiSniperEnabled,address partner,tuple(string name,string symbol,string tokenUri,uint256 maxSupply,uint256 saleAmount,uint256 raiseAmount,address quoteAsset,bytes32 tokenSalt,bytes tokenParams,bytes vaultParams,bytes curveParams,bytes tradeParams,bytes migrateParams,bytes customDataParams) initParams)';
const ESTIMATE = 'tuple(uint256 curveQuote,uint256 totalFee,uint256 userPays,uint256 userReceives,uint256 tokenAmount,uint256 executionPrice)';
const REGISTRY_ABI = [
  'function owner() view returns (address)',
  `function getPreset(uint256 presetId) view returns (${PRESET})`,
  'function getModuleImplementation(bytes32 moduleKey) view returns (address)',
  'function upsertModule(bytes32 moduleKey, address implementation, uint8 kind, tuple(bytes32 moduleId, string version, string name, string description, address author, uint16 feeShareBps) metadata, bool active)',
  `function upsertPreset(${PRESET} preset)`,
];
const CORE_ABI = [
  'function createToken(bytes createArgs, bytes signature) payable returns (address)',
  'function buy(address token, uint256 amount, uint256 maxQuotePayAmount, uint256 options, bytes proof) payable',
  'function sell(address token, uint256 amount, uint256 minQuoteRecvAmount, uint256 options, bytes proof)',
  'function buyByBudget(address token, uint256 maxPayAmount, uint256 minAmountOut, uint256 options, bytes proof) payable',
  'function migrate(address token)',
  'function tokens(address) view returns (uint32 version,address creator,uint256 presetId,address token,string name,string symbol,uint256 maxSupply,uint256 saleAmount,uint256 raiseAmount,address quoteAsset,address vault,address curveModule,address tradeModule,address migrateModule,address tokenModule,address customData,uint256 createBlock,bool exists,bool paused,bool antiSniperEnabled)',
  'function signer() view returns (address)',
  'event TokenCreated(uint256 requestId, uint256 indexed presetId, address indexed creator, address indexed token, string name, string symbol, uint256 maxSupply, uint256 saleAmount, uint256 raiseAmount, uint256 initialPrice, address quoteAsset, address vault, address curveModule, address tradeModule, address migrateModule, address customData, address tokenModule, string tokenMetaUri, uint256 flags, bytes encodedTags)',
];
const TOOLS_ABI = [
  `function getPresetEncodeSchemas(uint256) view returns (${SCHEMA},${SCHEMA},${SCHEMA},${SCHEMA},${SCHEMA},${SCHEMA})`,
  `function estimateBuy(address token,address trader,uint256 amount,uint256 options,bytes proof) returns (${ESTIMATE})`,
  `function estimateSell(address token,address trader,uint256 amount,uint256 options,bytes proof) returns (${ESTIMATE})`,
  `function estimateBuyByBudget(address token,address trader,uint256 maxQuotePayAmount,uint256 options,bytes proof) returns (${ESTIMATE})`,
];
const VAULT_ABI = ['function remainingForSale() view returns (uint256)', 'function phase() view returns (uint8)', 'function isSoldOut() view returns (bool)'];
const PHASE = ['Created', 'Trading', 'MigratePending', 'Migrated', 'Terminal', 'SoldOut'];
const ERC20_ABI = ['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function deposit() payable'];
// Names of the reverts this run can meet: the modules' own, and Core's from IOpenFourErrors.sol.
const ERRORS = new ethers.Interface([
  ...Object.values(ART).flatMap((a) => a.abi.filter((x) => x.type === 'error')).filter((x, i, all) => all.findIndex((y) => y.name === x.name) === i),
  ...['CoreErrTradeMax', 'CoreErrTradeMin', 'CoreErrTradeRejected', 'CoreErrBadPhase', 'CoreErrSlippage', 'CoreErrCurveRejected', 'CoreErrBadConfig', 'CoreErrInsufficientNative', 'CoreErrBudgetNotExecutable', 'CoreErrPresetCreateDisabled'].map((n) => `error ${n}()`),
]);

// cacheTimeout -1: ethers otherwise reuses an account's nonce for 250 ms, and a transaction mined
// sooner than that makes the next one from the same account fail with "nonce has already been used".
const provider = new ethers.JsonRpcProvider(RPC, undefined, { staticNetwork: true, pollingInterval: 250, cacheTimeout: -1 });
const fork = JSON.parse(readFileSync(FORK_JSON, 'utf8'));
const kit = existsSync(`${HERE}.fork/kit.json`) ? JSON.parse(readFileSync(`${HERE}.fork/kit.json`, 'utf8')) : {};
// Which of OpenFour's address lists the fork was made from, without the local folder it sat in.
const sourceList = typeof fork.forkedFrom === 'string' && fork.forkedFrom.replace(/\\/g, '/').includes('/developer/') ? fork.forkedFrom.replace(/\\/g, '/').split('/developer/').pop() : null;
const deployer = new ethers.Wallet(JSON.parse(readFileSync(KEY_JSON, 'utf8')).privateKey, provider);
const checks = [];
const txs = {};
const gasUsed = {};

function check(id, title, ok, detail = '') {
  checks.push({ id, title, ok: !!ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${id.padEnd(22)} ${title}${detail ? `  [${detail}]` : ''}`);
}
const mined = async (sent, label) => {
  const rc = await (await sent).wait();
  if (!rc || rc.status !== 1) throw new Error(`${label ?? 'transaction'} failed`);
  if (label) {
    txs[label] = rc.hash;
    gasUsed[label] = Number(rc.gasUsed);
  }
  return rc;
};
const now = async () => (await provider.getBlock('latest')).timestamp;
const fmt = (wei) => ethers.formatEther(wei);

/** The name and arguments of a revert, from the data a failed eth_call returns. */
function explain(err) {
  const data = err?.data ?? err?.info?.error?.data ?? err?.error?.data;
  if (typeof data !== 'string' || data.length < 10) return { name: `no revert data (${err?.shortMessage ?? err?.message ?? err})`.slice(0, 160), args: [] };
  if (data.startsWith('0x08c379a0')) return { name: 'Error', args: [coder.decode(['string'], '0x' + data.slice(10))[0]], raw: data };
  const parsed = ERRORS.parseError(data);
  return parsed ? { name: parsed.name, args: [...parsed.args].map(String), raw: data } : { name: `unknown ${data.slice(0, 10)}`, args: [], raw: data };
}
/** Run a call that must revert; report what it reverted with. */
async function refusal(call) {
  try {
    await call();
    return { name: 'did not revert', args: [] };
  } catch (err) {
    return explain(err);
  }
}
const said = (r) => `${r.name}${r.args.length ? `(${r.args.join(', ')})` : ''}`;

async function passTimeTo(timestamp) {
  const t = await now();
  if (t >= timestamp) return;
  await provider.send('evm_increaseTime', [timestamp - t]);
  await provider.send('evm_mine', []);
  for (let i = 0; i < 50 && (await now()) < timestamp; i++) await provider.send('evm_mine', []);
}

function encodeBySchema(schema, form) {
  if (!schema.params.length) return '0x';
  const values = schema.params.map((p) => {
    const raw = String(form[p.name] ?? p.defaultValue);
    if (p.abiType === 'address') return raw;
    return Number(p.decimals) > 0 ? ethers.parseUnits(raw, Number(p.decimals)) : BigInt(raw);
  });
  return coder.encode([`(${schema.params.map((p) => p.abiType).join(',')})`], [values]);
}

let requestSeq = BigInt(Date.now()) * 1000n;
async function createArgsFor({ presetId, name, symbol, quote, customData, launch = LAUNCH, tradeParams = '0x', presaleQuote = 0n }) {
  const args = coder.encode([CREATE], [[
    ++requestSeq, presetId, BigInt((await now()) + 3600), 0n, presaleQuote, false, ethers.ZeroAddress,
    [name, symbol, '', launch.maxSupply, launch.saleAmount, launch.raiseAmount, quote, ethers.ZeroHash, '0x', '0x', '0x', tradeParams, '0x', customData],
  ]]);
  const payload = ethers.solidityPacked(['string', 'uint256', 'address', 'bytes32'], ['createOpenFourToken', 97, deployer.address, ethers.keccak256(args)]);
  return { args, signature: await deployer.signMessage(ethers.getBytes(ethers.keccak256(payload))) };
}

// ---------------------------------------------------------------------------------------------

const client = await provider.send('web3_clientVersion', []);
const chainId = Number((await provider.getNetwork()).chainId);
if (chainId !== 97 || !/anvil/i.test(client)) throw new Error(`this run is for a local anvil fork of BNB Smart Chain testnet (chain 97); found chain ${chainId} on ${client}`);
if (fork.deployer.toLowerCase() !== deployer.address.toLowerCase()) throw new Error('the key is not the fork deployer');
if (await provider.send('anvil_getAutomine', [])) throw new Error('run fork-deploy.mjs first: it leaves the node on one-second blocks, which is what this run was made and tested with');

const registry = new ethers.Contract(fork.addresses.registry, REGISTRY_ABI, deployer);
const core = new ethers.Contract(fork.addresses.core, CORE_ABI, deployer);
const tools = new ethers.Contract(fork.addresses.tools, TOOLS_ABI, deployer);
const wbnb = new ethers.Contract(fork.addresses.wbnb, ERC20_ABI, deployer);
const startBlock = await provider.getBlockNumber();

// 0. The Core that will execute the trades is OpenFour's own implementation, read through the
//    fork from the public testnet, behind a proxy this developer owns.
const IMPL_SLOT = ethers.toBeHex(BigInt(ethers.id('eip1967.proxy.implementation')) - 1n, 32); // ERC-1967
const coreImpl = ethers.getAddress('0x' + (await provider.getStorage(fork.addresses.core, IMPL_SLOT)).slice(26));
const coreImplCode = await provider.getCode(coreImpl);
check('core.real', 'the fork Core proxy points at the OpenFourCore implementation deployed on BNB Smart Chain testnet', coreImpl.toLowerCase() === String(fork.reusedImplementations?.core ?? '').toLowerCase() && coreImplCode.length > 2, `${coreImpl}, ${(coreImplCode.length - 2) / 2} bytes`);
// The public deployment, read through the fork: its Core proxy runs that same implementation, and
// its Registry belongs to someone else, which is why the preset is registered on a fork.
const publicCoreImpl = ethers.getAddress('0x' + (await provider.getStorage(fork.source.core, IMPL_SLOT)).slice(26));
const publicRegistryOwner = await new ethers.Contract(fork.source.registry, REGISTRY_ABI, provider).owner();
check('core.live', 'the public OpenFourCore proxy on BNB Smart Chain testnet runs that same implementation, as of the fork block', publicCoreImpl === coreImpl && publicRegistryOwner !== deployer.address, `public Core ${fork.source.core} -> ${publicCoreImpl}; public Registry owned by ${publicRegistryOwner}`);
check('core.owner', 'the fork Registry is owned by, and the fork Core signs with, the developer key', (await registry.owner()) === deployer.address && (await core.signer()) === deployer.address, deployer.address);

// 1. Deploy the implementations and check they are the committed artifacts.
const deploy = async (name, ctor = []) => {
  const c = await new ethers.ContractFactory(ART[name].abi, ART[name].bytecode, deployer).deploy(...ctor, GAS);
  await c.waitForDeployment();
  return c;
};
const impl = { data: await deploy('SealedAllocationData'), draft: await deploy('SealedAllocationDraft'), trade: await deploy('SealedAllocationTradeModule') };
const sameCode = await Promise.all([['data', 'SealedAllocationData'], ['draft', 'SealedAllocationDraft'], ['trade', 'SealedAllocationTradeModule']].map(async ([k, n]) => (await provider.getCode(await impl[k].getAddress())) === ART[n].deployedBytecode));
check('impl.code', 'the deployed implementations are byte-for-byte the committed artifacts (solc 0.8.24, viaIR, 200 runs)', sameCode.every(Boolean));
const lockedData = await refusal(() => impl.data.init.staticCall(deployer.address, deployer.address, '0x', VERSION));
const lockedTrade = await refusal(() => impl.trade.init.staticCall(deployer.address, deployer.address, '0x', VERSION));
check('impl.locked', 'init on an implementation itself is refused', /already initialized/.test(said(lockedData)) && /already initialized/.test(said(lockedTrade)), said(lockedData));

// 2. Register the modules and the two presets on the fork Registry, the way register.js does.
const stock = await registry.getPreset(BigInt(fork.presets.bondingV1));
const key = (source) => ethers.keccak256(ethers.toUtf8Bytes(source));
const MODULES = [
  { slot: 'trade', source: 'module.trade.sealed_allocation', contract: 'SealedAllocationTradeModule', at: impl.trade, about: 'Reads the round book and tells Core who may buy. Writes nothing.' },
  { slot: 'customData', source: 'module.data.sealed_allocation', contract: 'SealedAllocationData', at: impl.data, about: 'Round book: sealed bids, pro-rata allocation, bonds, purchases recorded by Core.' },
  { slot: 'customData', source: 'module.data.sealed_allocation_draft', contract: 'SealedAllocationDraft', at: impl.draft, about: 'First draft of the round book, with a commitment that leaks. Kept to show what Tell catches.' },
];
for (const m of MODULES) {
  m.key = key(m.source);
  m.address = await m.at.getAddress();
  await mined(registry.upsertModule(m.key, m.address, KIND[m.slot], { moduleId: m.key, version: VERSION, name: m.contract, description: m.about, author: deployer.address, feeShareBps: 0 }, true, GAS), `upsertModule ${m.source}`);
}
const registered = await Promise.all(MODULES.map(async (m) => (await registry.getModuleImplementation(m.key)) === m.address));
// Why a fork is needed at all: a Registry takes modules from its owner only.
const outsider = ethers.Wallet.createRandom().connect(provider);
const notOwner = await refusal(() => registry.connect(outsider).upsertModule.staticCall(MODULES[0].key, MODULES[0].address, KIND.trade, { moduleId: MODULES[0].key, version: VERSION, name: 'x', description: '', author: outsider.address, feeShareBps: 0 }, true));
check('registry.ownerOnly', 'an address that does not own the Registry cannot register a module on it', /not the owner/.test(said(notOwner)), said(notOwner));
check('registry.modules', 'Registry.upsertModule accepted the Trade module and both CustomData modules', registered.every(Boolean), MODULES.map((m) => m.source).join(', '));

const presetBase = BigInt(Date.now());
const PRESETS = {
  module: { id: presetBase, name: 'Sealed Allocation', dataKey: MODULES[1].key, description: 'First tranche by sealed bids' },
  draft: { id: presetBase + 1n, name: 'Sealed Allocation (draft)', dataKey: MODULES[2].key, description: 'First draft. Do not use.' },
};
for (const p of Object.values(PRESETS)) {
  p.validator = await deploy('SealedAllocationPresetValidator', [p.id, stock.validator]);
  p.validatorAddress = await p.validator.getAddress();
  await mined(
    registry.upsertPreset({
      id: p.id, name: p.name, description: p.description, version: VERSION, active: true, createEnabled: true, validator: p.validatorAddress,
      tokenModuleId: stock.tokenModuleId, vaultModuleId: stock.vaultModuleId, curveModuleId: stock.curveModuleId, tradeModuleId: MODULES[0].key,
      migrateModuleId: stock.migrateModuleId, tokenImplId: stock.tokenImplId, customDataId: p.dataKey, author: deployer.address,
    }, GAS),
    `upsertPreset ${p.name}`,
  );
}
const onChain = await registry.getPreset(PRESETS.module.id);
check('registry.preset', 'Registry.upsertPreset accepted the preset: Bonding V1 token, vault, curve and migrate modules, with our Trade, CustomData and validator', onChain.active && onChain.createEnabled && onChain.tradeModuleId === MODULES[0].key && onChain.customDataId === MODULES[1].key && onChain.validator === PRESETS.module.validatorAddress, `preset ${PRESETS.module.id}`);
check('validator.chain', 'the validator is bound to its preset id and chains to the Bonding V1 validator', (await PRESETS.module.validator.expectedPresetId()) === PRESETS.module.id && (await PRESETS.module.validator.baseValidator()) === stock.validator, stock.validator);

// 3. The official Tools contract now serves the schema of the round, so a frontend can render the form.
const schemas = await tools.getPresetEncodeSchemas(PRESETS.module.id);
const [, , , tradeSchema, , dataSchema] = schemas;
const treasury = ethers.Wallet.createRandom().address;
const form = { ...ROUND, treasury };
const roundParams = encodeBySchema(dataSchema, form);
const direct = coder.encode(['tuple(uint64,uint64,uint64,uint256,uint256,uint256,address)'], [[600, 600, 600, BOND, OFFERED, MAX_BID, treasury]]);
check('tools.schema', 'OpenFourTools.getPresetEncodeSchemas returns the round schema, and encoding a form by it gives abi.encode(Config)', dataSchema.kind === 'customData' && dataSchema.params.length === 7 && tradeSchema.params.length === 0 && roundParams === direct, dataSchema.params.map((p) => p.name).join(', '));

// 4. Creation is refused by the validator, through Core, when the round and the launch disagree.
const quote = fork.addresses.wbnb;
const roundWith = (patch) => encodeBySchema(dataSchema, { ...form, ...patch });
const tryCreate = async (over, value = 0n) => {
  const { args: a, signature } = await createArgsFor({ presetId: PRESETS.module.id, name: 'Refused', symbol: 'NO', quote, customData: roundParams, ...over });
  return refusal(() => core.createToken.staticCall(a, signature, { ...GAS, value }));
};
const refusedCreates = {
  OfferedOutOfRange: await tryCreate({ customData: roundWith({ offered: '8000000001', maxBid: '300000000' }) }),
  MaxBidOutOfRange: await tryCreate({ customData: roundWith({ maxBid: '400000001' }) }),
  WindowOutOfRange: await tryCreate({ customData: roundWith({ exclusiveSeconds: String(8 * 86400) }) }),
  TradeParamsNotEmpty: await tryCreate({ tradeParams: '0x' + '00'.repeat(32) }),
  SaleOutOfRange: await tryCreate({ launch: { ...LAUNCH, saleAmount: LAUNCH.maxSupply + 1n } }),
};
check('validator.core', 'Core.createToken is refused with the validator\'s own error for each broken relation', Object.entries(refusedCreates).every(([name, r]) => r.name === name), Object.values(refusedCreates).map(said).join('; '));
// Core always hands a validator the id of the preset it is registered on, so this one is asked directly.
const validate = new ethers.Contract(PRESETS.module.validatorAddress, ART.SealedAllocationPresetValidator.abi, provider);
const otherPreset = await refusal(() => validate.validate(PRESETS.draft.id, ['Refused', 'NO', '', LAUNCH.maxSupply, LAUNCH.saleAmount, LAUNCH.raiseAmount, quote, ethers.ZeroHash, '0x', '0x', '0x', '0x', '0x', roundParams]));
check('validator.preset', 'asked directly about another preset id, the validator refuses, so it cannot wave through a different module set', otherPreset.name === 'WrongPreset', said(otherPreset));

// 5. Create one token per preset through Core.createToken.
const launches = {};
for (const [which, p] of Object.entries(PRESETS)) {
  const { args: a, signature } = await createArgsFor({ presetId: p.id, name: which === 'module' ? 'Sealed Allocation Demo' : 'Sealed Draft Demo', symbol: which === 'module' ? 'SEAL' : 'DRAFT', quote, customData: roundParams });
  await core.createToken.staticCall(a, signature, GAS);
  const rc = await mined(core.createToken(a, signature, GAS), `createToken ${p.name}`);
  const created = rc.logs.map((l) => { try { return core.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === 'TokenCreated');
  const runtime = await core.tokens(created.args.token);
  launches[which] = {
    name: which === 'module' ? 'SealedAllocationData' : 'SealedAllocationDraft',
    token: created.args.token, vault: runtime.vault, tradeModule: runtime.tradeModule, customData: runtime.customData, createBlock: rc.blockNumber, createTx: rc.hash, presetId: p.id.toString(),
    data: new ethers.Contract(runtime.customData, ART.SealedAllocationData.abi, provider),
    trade: new ethers.Contract(runtime.tradeModule, ART.SealedAllocationTradeModule.abi, provider),
    erc20: new ethers.Contract(created.args.token, ERC20_ABI, provider),
  };
}
const L = launches.module;
// The baseline the gas of a buy is compared with: a token of Bonding V1 itself, registered once
// more under a new id with its own name, description and modules, and the same author as ours.
// A preset's first trade writes FeeRouter storage for the first time, so only a preset that has
// never traded pays what ours pays on its first trade; `gas.buy` checks that both sides did.
// Beside it, a throwaway token of the original preset (see the warm-up trade below).
const baselinePresetId = presetBase + 2n;
await mined(
  registry.upsertPreset({
    id: baselinePresetId, name: stock.name, description: stock.description, version: stock.version, active: true, createEnabled: true, validator: stock.validator,
    tokenModuleId: stock.tokenModuleId, vaultModuleId: stock.vaultModuleId, curveModuleId: stock.curveModuleId, tradeModuleId: stock.tradeModuleId,
    migrateModuleId: stock.migrateModuleId, tokenImplId: stock.tokenImplId, customDataId: stock.customDataId, author: deployer.address,
  }, GAS),
  'upsertPreset Bonding V1 (baseline copy)',
);
const stockSchemas = await tools.getPresetEncodeSchemas(BigInt(fork.presets.bondingV1));
const createStock = async (presetId, name, symbol) => {
  const a = await createArgsFor({ presetId, name, symbol, quote, tradeParams: encodeBySchema(stockSchemas[3], {}), customData: encodeBySchema(stockSchemas[5], {}) });
  const rc = await mined(core.createToken(a.args, a.signature, GAS), `createToken ${name}`);
  const token = rc.logs.map((l) => { try { return core.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === 'TokenCreated').args.token;
  return { token, tradeModule: (await core.tokens(token)).tradeModule };
};
const baseline = await createStock(baselinePresetId, 'Bonding V1 Baseline', 'BASE');
const warmUp = await createStock(BigInt(fork.presets.bondingV1), 'Bonding V1 Warm-up', 'WARM');
const tag = async (c) => (await c.descriptor())[1];
check('create.token', 'Core.createToken created the token and one Trade and one CustomData instance for it', (await L.data.token()) === L.token && (await L.data.fourCore()) === fork.addresses.core && (await L.trade.boundToken()) === L.token && (await L.trade.fourCore()) === fork.addresses.core, `token ${L.token}, round book ${L.customData}, trade module ${L.tradeModule}`);
check('create.tags', 'the instances report their tags and the Registry version', (await tag(L.data)) === 'module.data.sealed_allocation' && (await tag(L.trade)) === 'module.trade.sealed_allocation' && (await L.data.descriptor())[2] === VERSION, `${await tag(L.data)}, ${await tag(L.trade)}, ${VERSION}`);
check('create.params', 'the round book kept the params Core passed, and decoded them into the same Config', (await L.data.getInitParams()) === roundParams && (await L.data.config()).offered === OFFERED && (await L.data.config()).treasury === treasury && (await L.trade.getInitParams()) === '0x');
const again = await refusal(() => L.data.connect(deployer).init.staticCall(L.token, deployer.address, roundParams, '9.9.9'));
const againTrade = await refusal(() => L.trade.connect(deployer).init.staticCall(L.token, deployer.address, '0x', '9.9.9'));
check('init.once', 'a second init on the live instances is refused', /already initialized/.test(said(again)) && /already initialized/.test(said(againTrade)), said(again));
const stamp = await now();
const hookCtx = [L.token, deployer.address, E, E, true, stamp, await provider.getBlockNumber(), 0n, 0n, '0x'];
const notCore = await refusal(() => L.data.connect(deployer).afterHook.staticCall(hookCtx));
const notCoreMigrate = await refusal(() => L.data.connect(deployer).onMigrate.staticCall([L.vault, L.token, quote, deployer.address, 0n, 0n, stamp]));
check('hooks.onlyCore', 'afterHook and onMigrate are refused for any caller but Core', /only fourCore/.test(said(notCore)) && /only fourCore/.test(said(notCoreMigrate)), said(notCore));
const wrongTokenCtx = [deployer.address, deployer.address, E, true, stamp, 1n, 0n, 0n, 0n, '0x'];
const wrongToken = await refusal(() => L.trade.evaluate.staticCall(wrongTokenCtx));
check('trade.wrongToken', 'evaluate is refused for a context that names another token', /wrong token/.test(said(wrongToken)), said(wrongToken));

// 6. The sealed round. Four bidders, a stranger, and two buyers for the baseline, funded with test coin on the fork.
const people = Array.from({ length: 7 }, () => new ethers.Wallet(ethers.Wallet.createRandom().privateKey, provider));
const bidders = people.slice(0, 4);
const stranger = people[4];
const [baseBuyer, lateBuyer] = people.slice(5);
let nonce = await provider.getTransactionCount(deployer.address);
await Promise.all(people.map((w) => deployer.sendTransaction({ to: w.address, value: 2n * E, nonce: nonce++, ...GAS }).then((t) => t.wait())));
await Promise.all(people.map(async (w) => {
  await mined(wbnb.connect(w).deposit({ value: E / 2n, ...GAS }));
  await mined(wbnb.connect(w).approve(fork.addresses.core, ethers.MaxUint256, GAS));
}));
// The creator cannot buy ahead of the bidders: a creation that carries a presale is refused.
await mined(wbnb.deposit({ value: E / 100n, ...GAS }));
await mined(wbnb.approve(fork.addresses.core, ethers.MaxUint256, GAS));
const buyOn = async (token, who, amount, label) => {
  const est = await tools.connect(who).estimateBuy.staticCall(token, who.address, amount, 0n, '0x');
  return mined(core.connect(who).buy(token, amount, (est.userPays * 105n) / 100n, 0n, '0x', GAS), label);
};
// The first trade ever routed through a new FeeRouter pays for storage that every later trade
// reuses: about 105,000 gas in an earlier run of this script, where it landed on whichever buy
// came first. A throwaway trade on a throwaway token takes that one-off cost out of the comparison.
// (The first trade of each preset pays a smaller one-off of its own; both sides below pay it.)
await buyOn(warmUp.token, deployer, 1_000_000n * E, 'Core.buy on a throwaway token (warm-up)');
const presale = await tryCreate({ presaleQuote: E / 1000n });
const presaleNative = await tryCreate({ presaleQuote: E / 1000n }, E / 1000n);
check('creator.presale', 'a creation that carries a presale buy for the creator is refused by Core: nobody trades while bids are sealed', presaleNative.name === 'CoreErrTradeRejected', `with the presale paid in native coin: ${said(presaleNative)}; unpaid: ${said(presale)}`);

const secrets = {};
for (const [which, launch] of Object.entries(launches)) {
  secrets[which] = bidders.map(() => ethers.hexlify(randomBytes(32)));
  await Promise.all(bidders.map((w, i) => {
    const digest = which === 'draft'
      ? ethers.keccak256(coder.encode(['uint256', 'address'], [BIDS[i], w.address]))
      : ethers.keccak256(coder.encode(['uint256', 'bytes32', 'address', 'address', 'uint256'], [BIDS[i], secrets[which][i], w.address, launch.customData, 97]));
    return mined(launch.data.connect(w).commit(digest, { value: BOND, ...GAS }), i === 0 ? `commit ${launch.name}` : undefined);
  }));
}
const sealedBlock = await provider.getBlockNumber();
const wrongBond = await refusal(() => L.data.connect(stranger).commit.staticCall(ethers.hexlify(randomBytes(32)), { value: BOND / 2n }));
check('round.commit', 'four bidders committed with the same bond; a different bond is refused', (await provider.getBalance(L.customData)) === 4n * BOND && /wrong bond/.test(said(wrongBond)), `${fmt(4n * BOND)} test BNB held by the round book`);
const buyArgs = (amount, maxPay = E / 4n) => [L.token, amount, maxPay, 0n, '0x', GAS];
// The Core deployed on testnet answers a refused trade with CoreErrTradeRejected() and drops the
// module's revertData (the starter's MockFourCore bubbles it). So each refusal is checked twice:
// what Core does, and what the module's own evaluate() says for the same trader and time.
const moduleSays = async (trader, amount = 1000n * E) => {
  const r = await L.trade.evaluate.staticCall([L.token, trader, amount, true, await now(), await provider.getBlockNumber(), 0n, 0n, 0n, '0x']);
  return r.allowed ? { name: 'allowed', args: [String(r.maxAmount)] } : explain({ data: r.revertData });
};
const refused = (coreAnswer, moduleAnswer, reason) => coreAnswer.name === 'CoreErrTradeRejected' && moduleAnswer.name === reason;
// The whole of Core's revert data is printed: it is the four bytes of CoreErrTradeRejected() and nothing else.
const both = (coreAnswer, moduleAnswer) => `Core: ${said(coreAnswer)}, revert data ${coreAnswer.raw}; module: ${said(moduleAnswer)}`;
const whileSealed = await refusal(() => core.connect(bidders[0]).buy.staticCall(...buyArgs(1000n * E)));
const whySealed = await moduleSays(bidders[0].address);
const quoteSealed = await refusal(() => tools.connect(bidders[0]).estimateBuy.staticCall(L.token, bidders[0].address, 1000n * E, 0n, '0x'));
check('core.sealed', 'Core.buy while bids are sealed is refused by Core; the module gives SealedRoundOpen with the time trading opens', refused(whileSealed, whySealed, 'SealedRoundOpen') && whySealed.args[0] === String(await L.data.revealEnd()), `${both(whileSealed, whySealed)}; Tools.estimateBuy: ${said(quoteSealed)}`);

const rpc = new HttpRpc(RPC);
const tell = {};
const recorders = {};
for (const [which, launch] of Object.entries(launches)) {
  recorders[which] = new Recorder(rpc);
  tell[which] = { sealed: await audit(recorders[which], launch.customData.toLowerCase(), { at: sealedBlock, from: launch.createBlock }) };
}
const ids = (r) => r.findings.map((f) => `${f.severity}:${f.id}`);
check('tell.sealed.module', 'Tell, reading the round book as of the last sealed block, recovers no bid', ids(tell.module.sealed).length === 0 && tell.module.sealed.bidders.every((b) => b.recovered === null || b.recovered === undefined), `${tell.module.sealed.bidders.length} commitments read`);
check('tell.sealed.draft', 'Tell, reading the draft as of the last sealed block, recovers every bid', ids(tell.draft.sealed).includes('High:reversible-commitment') && JSON.stringify(tell.draft.sealed.bidders.map((b) => b.recovered)) === JSON.stringify(BIDS.map(String)), ids(tell.draft.sealed).join(', '));

// 7. Reveal: three of four open their bids.
await passTimeTo(Number(await launches.draft.data.commitEnd()) + 1);
const overCap = await refusal(() => L.data.connect(bidders[3]).reveal.staticCall(MAX_BID + 1n, secrets.module[3]));
const wrongSalt = await refusal(() => L.data.connect(bidders[0]).reveal.staticCall(BIDS[0], ethers.hexlify(randomBytes(32))));
check('round.reveal.guard', 'a reveal above maxBid, or with the wrong salt, is refused', /amount out of range/.test(said(overCap)) && /bad reveal/.test(said(wrongSalt)), `${said(overCap)}; ${said(wrongSalt)}`);
for (const [which, launch] of Object.entries(launches)) {
  await Promise.all([0, 1, 2].map((i) => mined(launch.data.connect(bidders[i]).reveal(BIDS[i], secrets[which][i], GAS), i === 0 ? `reveal ${launch.name}` : undefined)));
}
const stillClosed = await refusal(() => core.connect(bidders[0]).buy.staticCall(...buyArgs(1000n * E)));
const whyClosed = await moduleSays(bidders[0].address);
check('core.revealing', 'Core.buy during the reveal window is still refused', refused(stillClosed, whyClosed, 'SealedRoundOpen'), both(stillClosed, whyClosed));

// 8. The exclusive window: allocations are enforced by Core, purchases are recorded by Core.
await passTimeTo(Number(await launches.draft.data.revealEnd()) + 1);
const totalRevealed = BIDS[0] + BIDS[1] + BIDS[2];
const expected = BIDS.slice(0, 3).map((b) => (b * OFFERED) / totalRevealed);
const allocations = await Promise.all(bidders.map((w) => L.data.allocationOf(w.address)));
check('round.allocation', 'demand exceeded the offer, so each revealed bid was scaled by the same factor; the silent bidder has none', allocations[0] === expected[0] && allocations[1] === expected[1] && allocations[2] === expected[2] && allocations[3] === 0n && (await L.data.totalRevealed()) === totalRevealed, allocations.map((a) => fmt(a)).join(' / '));
const strangerTry = await refusal(() => core.connect(stranger).buy.staticCall(...buyArgs(1000n * E)));
const silentTry = await refusal(() => core.connect(bidders[3]).buy.staticCall(...buyArgs(1000n * E)));
const whyStranger = await moduleSays(stranger.address);
const whySilent = await moduleSays(bidders[3].address);
check('core.noAllocation', 'Core.buy by a stranger, or by the bidder who did not reveal, is refused by Core; the module gives NoAllocation', refused(strangerTry, whyStranger, 'NoAllocation') && refused(silentTry, whySilent, 'NoAllocation'), both(strangerTry, whyStranger));
const tooMuch = await refusal(() => core.connect(bidders[0]).buy.staticCall(...buyArgs(expected[0] + E)));
check('core.overAllocation', 'Core.buy for more than the allocation is refused by Core from the module\'s maxAmount', tooMuch.name === 'CoreErrTradeMax', said(tooMuch));

// Storage one transaction changed, from the node's state diff: per contract, how many slots in
// all, and how many of them held zero before (the expensive kind of write).
const storageDiff = async (hash) => {
  const diff = await provider.send('debug_traceTransaction', [hash, { tracer: 'prestateTracer', tracerConfig: { diffMode: true } }]);
  const out = {};
  for (const address of new Set([...Object.keys(diff.pre ?? {}), ...Object.keys(diff.post ?? {})])) {
    const pre = diff.pre?.[address]?.storage ?? {};
    const post = diff.post?.[address]?.storage ?? {};
    const changed = new Set([...Object.keys(pre), ...Object.keys(post)]).size;
    if (changed) out[address.toLowerCase()] = { changed, first: Object.keys(post).filter((slot) => !(slot in pre) || BigInt(pre[slot]) === 0n).length };
  }
  return out;
};
const slotsWritten = async (hash) => (await storageDiff(hash))[L.customData.toLowerCase()]?.changed ?? 0;
const buy = async (who, amount, label) => {
  const est = await tools.connect(who).estimateBuy.staticCall(L.token, who.address, amount, 0n, '0x');
  const before = await L.erc20.balanceOf(who.address);
  const rc = await mined(core.connect(who).buy(L.token, amount, (est.userPays * 105n) / 100n, 0n, '0x', GAS), label);
  return { received: (await L.erc20.balanceOf(who.address)) - before, paid: est.userPays, tx: rc.hash };
};
const half = expected[0] / 2n;
const first = await buy(bidders[0], half, 'Core.buy half of an allocation');
check('core.buy', 'a revealed bidder bought half of the allocation through Core; Core\'s afterHook recorded it in the round book, in one storage slot', first.received === half && (await L.data.usedOf(bidders[0].address)) === half && (await slotsWritten(first.tx)) === 1, `${fmt(half)} tokens for ${fmt(first.paid)} test WBNB`);
const leftover = await refusal(() => core.connect(bidders[0]).buy.staticCall(...buyArgs(expected[0] - half + 1n)));
const rest = await buy(bidders[0], expected[0] - half, 'Core.buy the rest of the allocation');
const used = await refusal(() => core.connect(bidders[0]).buy.staticCall(...buyArgs(E)));
const whyUsed = await moduleSays(bidders[0].address);
check('core.allocationUsed', 'one wei more than what is left is refused; after buying the rest, any further buy is refused and the module gives AllocationUsed', leftover.name === 'CoreErrTradeMax' && rest.received === expected[0] - half && refused(used, whyUsed, 'AllocationUsed') && whyUsed.args[1] === String(expected[0]), both(used, whyUsed));
// The same two buys on the stock preset, by a buyer who is as new as the bidder was: the same
// amounts, each the first and the second buy on a fresh curve.
await buyOn(baseline.token, baseBuyer, half, 'Core.buy on Bonding V1, first buy (baseline)');
await buyOn(baseline.token, baseBuyer, expected[0] - half, 'Core.buy on Bonding V1, second buy (baseline)');
const quarter = expected[1] / 4n;
await buy(bidders[1], quarter, 'Core.buy a quarter of an allocation');
const sellAmount = half / 10n;
await mined(L.erc20.connect(bidders[0]).approve(fork.addresses.core, ethers.MaxUint256, GAS));
const before = { wbnb: await wbnb.balanceOf(bidders[0].address), coin: await provider.getBalance(bidders[0].address), token: await L.erc20.balanceOf(bidders[0].address) };
const sold = await mined(core.connect(bidders[0]).sell(L.token, sellAmount, 0n, 0n, '0x', GAS), 'Core.sell during the exclusive window');
const gained = { wbnb: (await wbnb.balanceOf(bidders[0].address)) - before.wbnb, coin: (await provider.getBalance(bidders[0].address)) - before.coin + sold.gasUsed * sold.gasPrice };
check('core.sell', 'selling through Core is never restricted, and does not give allocation back', before.token - (await L.erc20.balanceOf(bidders[0].address)) === sellAmount && gained.wbnb + gained.coin > 0n && (await L.data.usedOf(bidders[0].address)) === expected[0], `${fmt(sellAmount)} tokens sold for ${fmt(gained.wbnb)} test WBNB and ${fmt(gained.coin)} test BNB`);
// The same sell on the baseline: the buyer who made the same two buys sells the same amount.
await mined(new ethers.Contract(baseline.token, ERC20_ABI, provider).connect(baseBuyer).approve(fork.addresses.core, ethers.MaxUint256, GAS));
await mined(core.connect(baseBuyer).sell(baseline.token, sellAmount, 0n, 0n, '0x', GAS), 'Core.sell on Bonding V1 (baseline)');
const early = await refusal(() => L.data.connect(bidders[0]).settleBond.staticCall());
check('bond.early', 'a bond cannot be settled before the exclusive window closes', /exclusive window open/.test(said(early)), said(early));

// 9. Public trading, then bonds.
await passTimeTo(Number(await launches.draft.data.publicAt()) + 1);
const open = await buy(stranger, 1_000_000n * E, 'Core.buy by a stranger after the exclusive window');
check('core.public', 'after the exclusive window anyone may buy through Core; the purchase no longer counts against an allocation, and the round book is not written at all', open.received === 1_000_000n * E && (await L.data.usedOf(stranger.address)) === 0n && (await slotsWritten(open.tx)) === 0, `${fmt(open.received)} tokens; storage slots of the round book changed: ${await slotsWritten(open.tx)}`);
// The baseline for a buy after the round: a new buyer on the stock token, whose curve has also been traded on.
await buyOn(baseline.token, lateBuyer, 1_000_000n * E, 'Core.buy on Bonding V1 by a new buyer (baseline)');
const settled = [];
for (const [which, launch] of Object.entries(launches)) {
  for (const [i, w] of bidders.entries()) {
    const rc = await mined(launch.data.connect(w).settleBond(GAS), which === 'module' && i === 0 ? 'settleBond' : undefined);
    const ev = rc.logs.map((l) => { try { return launch.data.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === 'BondSettled');
    if (which === 'module') settled.push({ returned: ev.args.returned, forfeited: ev.args.forfeited });
  }
}
const partial = (BOND * quarter) / expected[1];
check('bond.settle', 'bonds: bought in full, all returned; bought a quarter, a quarter returned; revealed but bought nothing, or never revealed, forfeited', settled[0].returned === BOND && settled[1].returned === partial && settled[2].returned === 0n && settled[3].returned === 0n, settled.map((s) => `${fmt(s.returned)} back`).join(' / '));
const owed = settled.reduce((sum, s) => sum + s.forfeited, 0n);
const twice = await refusal(() => L.data.connect(bidders[0]).settleBond.staticCall());
await mined(L.data.connect(stranger).sweepForfeited(GAS), 'sweepForfeited');
check('bond.treasury', 'forfeited bonds reach the treasury, a bond settles once, and the round book is left empty', (await provider.getBalance(treasury)) === owed && owed === 4n * BOND - settled.reduce((s, x) => s + x.returned, 0n) && /nothing to settle/.test(said(twice)) && (await provider.getBalance(L.customData)) === 0n, `${fmt(owed)} test BNB to the treasury`);
// What the round costs. Totals are whole transactions; evaluate and afterHook are the frames of
// Core's own calls into the modules, from the node's call trace.
const coreAddress = fork.addresses.core.toLowerCase();
const GET_PRESET = ethers.id('getPreset(uint256)').slice(0, 10);
const measured = async (label, tradeModule, roundBook) => {
  const trace = await provider.send('trace_transaction', [txs[label]]);
  const spent = (to) => trace.filter((t) => t.action?.from?.toLowerCase() === coreAddress && t.action?.to?.toLowerCase() === to.toLowerCase()).reduce((sum, t) => sum + Number(BigInt(t.result?.gasUsed ?? '0x0')), 0);
  // The FeeRouter's own call to Registry.getPreset: the whole preset record, strings included.
  const presetReads = trace.filter((t) => t.action?.to?.toLowerCase() === fork.addresses.registry.toLowerCase() && t.action?.input?.startsWith(GET_PRESET));
  const diff = await storageDiff(txs[label]);
  return {
    total: gasUsed[label], evaluate: spent(tradeModule), afterHook: roundBook ? spent(roundBook) : 0,
    presetReads: presetReads.length, presetRead: presetReads.reduce((sum, t) => sum + Number(BigInt(t.result?.gasUsed ?? '0x0')), 0),
    // Slots written for the first time: in the FeeRouter, in the round book, and everywhere else.
    firstWrites: {
      feeRouter: diff[fork.addresses.feeRouter.toLowerCase()]?.first ?? 0,
      roundBook: roundBook ? diff[roundBook.toLowerCase()]?.first ?? 0 : 0,
      elsewhere: Object.entries(diff).filter(([address]) => address !== fork.addresses.feeRouter.toLowerCase() && address !== roundBook?.toLowerCase()).reduce((sum, [, d]) => sum + d.first, 0),
    },
  };
};
const buys = {
  exclusiveFirst: await measured('Core.buy half of an allocation', L.tradeModule, L.customData),
  exclusiveLater: await measured('Core.buy the rest of the allocation', L.tradeModule, L.customData),
  afterRound: await measured('Core.buy by a stranger after the exclusive window', L.tradeModule, L.customData),
  stockFirst: await measured('Core.buy on Bonding V1, first buy (baseline)', baseline.tradeModule),
  stockLater: await measured('Core.buy on Bonding V1, second buy (baseline)', baseline.tradeModule),
  stockNewBuyer: await measured('Core.buy on Bonding V1 by a new buyer (baseline)', baseline.tradeModule),
};
const sells = {
  ours: await measured('Core.sell during the exclusive window', L.tradeModule, L.customData),
  stock: await measured('Core.sell on Bonding V1 (baseline)', baseline.tradeModule),
};
// The throwaway trade itself: what the first trade through a new FeeRouter writes. (On a fork
// that has already been run on, it is no longer the first, and writes nothing new there.)
const firstTrade = await measured('Core.buy on a throwaway token (warm-up)', warmUp.tradeModule);
const added = { exclusiveFirst: buys.exclusiveFirst.total - buys.stockFirst.total, exclusiveLater: buys.exclusiveLater.total - buys.stockLater.total, afterRound: buys.afterRound.total - buys.stockNewBuyer.total };
const addedToASell = sells.ours.total - sells.stock.total;
const signed = (x) => `${x < 0 ? '' : '+'}${x}`;
const part = (b) => `evaluate ${b.evaluate}, afterHook ${b.afterHook}`;
// Like for like: outside the round book, each buy writes as many slots for the first time as the
// baseline buy it is compared with. Inside it, one for a bidder's first buy and none afterwards.
const same = (a, b) => a.firstWrites.feeRouter === b.firstWrites.feeRouter && a.firstWrites.elsewhere === b.firstWrites.elsewhere;
const likeForLike = same(buys.exclusiveFirst, buys.stockFirst) && same(buys.exclusiveLater, buys.stockLater) && same(buys.afterRound, buys.stockNewBuyer) && same(sells.ours, sells.stock)
  && buys.exclusiveFirst.firstWrites.roundBook === 1 && buys.exclusiveLater.firstWrites.roundBook === 0 && buys.afterRound.firstWrites.roundBook === 0 && sells.ours.firstWrites.roundBook === 0;
const firsts = (b) => `${b.firstWrites.feeRouter}+${b.firstWrites.elsewhere}`;
check('gas.trade', 'what the sealed round adds to a trade through Core, against the same trade on a Bonding V1 preset in the same state: under 100,000 gas for a buy while the window is exclusive, under 50,000 once the round is over, and under 20,000 for a sell', Object.values(added).every((x) => x > 0) && added.exclusiveFirst < 100_000 && added.exclusiveLater < 100_000 && added.afterRound < 50_000 && addedToASell > 0 && addedToASell < 20_000 && [...Object.values(buys), ...Object.values(sells)].every((b) => b.evaluate > 0) && likeForLike,
  `a bidder's first buy +${added.exclusiveFirst} (${part(buys.exclusiveFirst)}); the next +${added.exclusiveLater} (${part(buys.exclusiveLater)}); a new buyer after the round +${added.afterRound} (${part(buys.afterRound)}); a sell ${signed(addedToASell)} (${part(sells.ours)}); the stock module's evaluate ${buys.stockFirst.evaluate} for a buy and ${sells.stock.evaluate} for a sell; slots written for the first time outside the round book (FeeRouter+elsewhere), ours and the baseline: ${firsts(buys.exclusiveFirst)} and ${firsts(buys.stockFirst)}, then ${firsts(buys.exclusiveLater)} and ${firsts(buys.stockLater)}, then ${firsts(buys.afterRound)} and ${firsts(buys.stockNewBuyer)}; the sell ${firsts(sells.ours)} and ${firsts(sells.stock)}; the first trade through the new FeeRouter ${firsts(firstTrade)}`);
// What a preset's own strings cost. The FeeRouter reads the whole preset record from the Registry
// in every trade, so each 32-byte word of name and description is paid for by every trader.
const bytesOf = (text) => ethers.toUtf8Bytes(text).length;
const ours = await registry.getPreset(PRESETS.module.id);
const strings = { ours: [ours.name, ours.description, ours.version].map(bytesOf), stock: [stock.name, stock.description, stock.version].map(bytesOf) };
const traded = await Promise.all(Object.keys(txs).filter((label) => /^Core\.(buy|sell)/.test(label)).map(async (label) => (await provider.send('trace_transaction', [txs[label]])).filter((t) => t.action?.to?.toLowerCase() === fork.addresses.registry.toLowerCase() && t.action?.input?.startsWith(GET_PRESET)).length));
check('gas.presetRead', 'every trade reads the whole preset record once, strings included; this preset keeps each string in one storage slot and costs less to read than Bonding V1', traded.length >= 9 && traded.every((n) => n === 1) && strings.ours.every((n) => n <= 31) && buys.exclusiveFirst.presetRead < buys.stockFirst.presetRead,
  `Registry.getPreset inside a trade: ${buys.exclusiveFirst.presetRead} gas for this preset (name, description, version: ${strings.ours.join(', ')} bytes), ${buys.stockFirst.presetRead} for Bonding V1 (${strings.stock.join(', ')} bytes); read once in each of ${traded.length} trades`);
const finalBlock = await provider.getBlockNumber();

// 10. Tell again, once the bonds are settled.
for (const [which, launch] of Object.entries(launches)) tell[which].final = await audit(recorders[which], launch.customData.toLowerCase(), { at: finalBlock, from: launch.createBlock });
check('tell.final.module', 'Tell, reading the round book at the end: no finding, verdict Pass', ids(tell.module.final).length === 0 && tell.module.final.verdict.text === 'Pass' && tell.module.final.scheme === 'keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))', tell.module.final.scheme);
check('tell.final.draft', 'Tell, reading the draft at the end: the commitment ignores the salt, verdict Fail', tell.draft.final.verdict.text === 'Fail' && tell.draft.final.scheme === 'keccak256(abi.encode(amount, msg.sender))', ids(tell.draft.final).join(', '));

// 11. The round does not strand the launch. In the public window the rest of the sale is bought
//     out, the way OpenFour's own smoke test does it, and Core migrates the token.
const vault = new ethers.Contract(L.vault, VAULT_ABI, provider);
const budget = LAUNCH.raiseAmount * 3n;
const leftBefore = await vault.remainingForSale();
let rounds = 0;
while (!(await vault.isSoldOut()) && rounds < 8) {
  rounds += 1;
  const est = await tools.connect(stranger).estimateBuyByBudget.staticCall(L.token, stranger.address, budget, 0n, '0x');
  if (est.tokenAmount === 0n || est.userPays === 0n) break;
  await mined(core.connect(stranger).buyByBudget(L.token, budget, 0n, 0n, '0x', GAS), 'Core.buyByBudget until the sale is sold out');
}
if (Number(await vault.phase()) !== 3 && (await vault.isSoldOut())) await mined(core.connect(stranger).migrate(L.token, GAS), 'Core.migrate');
const phase = PHASE[Number(await vault.phase())];
check('core.migrate', 'the round does not strand the launch: in the public window the rest of the sale was bought out and Core migrated the token', (await vault.isSoldOut()) && phase === 'Migrated' && (await vault.remainingForSale()) === 0n, `${fmt(leftBefore)} tokens bought in ${rounds} buy(s); vault phase ${phase}`);
check('hooks.onMigrate', 'Core called onMigrate on the round book', (await L.data.migrated()) === true && (await L.data.migratedAt()) > 0n, `migratedAt ${await L.data.migratedAt()}`);
const lastBlock = await provider.getBlockNumber();

// ---------------------------------------------------------------------------------------------

mkdirSync(OUT, { recursive: true });
const failed = checks.filter((c) => !c.ok);
const summary = (r) => ({ verdict: r.verdict.text, phase: r.phase, scheme: r.scheme ?? null, findings: ids(r), recovered: r.bidders.map((b) => b.recovered ?? null) });
const record = {
  what: 'The Sealed Allocation preset registered on a developer-owned fork of BNB Smart Chain testnet and run under the real OpenFourCore implementation. Test assets only; nothing was sent to a public network.',
  ranAt: new Date().toISOString(),
  version: VERSION,
  chain: { chainId, client, upstream: 'https://bsc-testnet.publicnode.com', firstBlockOfThisRun: startBlock + 1, sealedBlock, finalBlock, lastBlockOfThisRun: lastBlock },
  openFour: { madeBy: 'developer/fork-deploy/fork-from-chain.js in four-meme-community/openfour-docs', docsCommit: kit.commit ?? null, sourceList: sourceList ? `developer/${sourceList}` : null, publicDeployment: fork.source ?? null, coreImplementation: coreImpl, publicCoreImplementationAtFork: publicCoreImpl, publicRegistryOwner, coreImplementationCodeHash: ethers.keccak256(coreImplCode), reusedImplementations: fork.reusedImplementations },
  fork: { deployer: deployer.address, registry: fork.addresses.registry, core: fork.addresses.core, tools: fork.addresses.tools, feeRouter: fork.addresses.feeRouter },
  compiler: JSON.parse(readFileSync(`${HERE}artifacts/build-info.json`, 'utf8')).compiler,
  modules: MODULES.map((m) => ({ slot: m.slot, keySource: m.source, moduleKey: m.key, contract: m.contract, implementation: m.address, runtimeCodeHash: ethers.keccak256(ART[m.contract].deployedBytecode) })),
  presets: Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, { id: p.id.toString(), name: p.name, validator: p.validatorAddress, baseValidator: stock.validator }])),
  launches: Object.fromEntries(Object.entries(launches).map(([k, l]) => [k, { name: l.name, token: l.token, roundBook: l.customData, tradeModule: l.tradeModule, vault: l.vault, presetId: l.presetId, createBlock: l.createBlock, createTx: l.createTx }])),
  round: { ...ROUND, treasury, bids: BIDS.map(fmt), revealed: 3, allocations: allocations.map(fmt), bondsReturned: settled.map((s) => fmt(s.returned)), forfeitedToTreasury: fmt(owed) },
  migration: { soldOut: true, vaultPhase: phase, buysToSellOut: rounds },
  transactions: txs,
  gas: {
    note: 'gasUsed of single transactions in this run. evaluate and afterHook are the frames of Core\'s calls into the modules, and presetRead the FeeRouter\'s call to Registry.getPreset, from trace_transaction. firstWrites counts storage slots that held zero before, from the prestate tracer. A throwaway trade came first, so no trade compared here is the first one a new FeeRouter ever saw: that trade is firstTradeThroughANewFeeRouter. The baseline is Bonding V1 registered under a new id, so both sides make a preset\'s first trade. addedByTheRound is ours minus the baseline, for the three buys and the sell.',
    bidderCalls: { commit: gasUsed['commit SealedAllocationData'], reveal: gasUsed['reveal SealedAllocationData'], settleBond: gasUsed.settleBond },
    buys,
    sells,
    addedByTheRound: { ...added, sell: addedToASell },
    firstTradeThroughANewFeeRouter: firstTrade,
    presetRecord: { note: 'Registry.getPreset as the FeeRouter calls it inside a trade; string lengths in bytes: name, description, version.', ours: buys.exclusiveFirst.presetRead, stock: buys.stockFirst.presetRead, stringBytes: strings, tradesTraced: traded.length },
  },
  gasUsed,
  checks,
  tell: Object.fromEntries(Object.entries(tell).map(([k, t]) => [k, { sealed: summary(t.sealed), final: summary(t.final) }])),
  result: failed.length ? `${failed.length} of ${checks.length} checks failed` : `all ${checks.length} checks passed`,
};
writeFileSync(`${OUT}fork-run.json`, JSON.stringify(record, null, 2) + '\n');
for (const [which, launch] of Object.entries(launches)) {
  for (const stage of ['sealed', 'final']) {
    const label = `Fork of BNB Smart Chain testnet (chain 97) on a local anvil node, under the real OpenFourCore implementation ${coreImpl}. ${launch.name} is the CustomData instance Core created for a token of the preset "${PRESETS[which].name}". Test assets only, read as of the ${stage === 'sealed' ? 'last sealed block' : 'final block'}.`;
    writeFileSync(`${OUT}${launch.name}.${stage}.md`, toMarkdown(tell[which][stage], { label }));
  }
  writeFileSync(`${OUT}${launch.name}.recording.json`, JSON.stringify({ name: launch.name, address: launch.customData.toLowerCase(), chainId: String(chainId), stages: { sealed: sealedBlock, final: finalBlock }, from: launch.createBlock, answers: recorders[which].answers }));
}
console.log(`\n${record.result}. Written to ${OUT}fork-run.json`);
process.exit(failed.length ? 1 : 0);
