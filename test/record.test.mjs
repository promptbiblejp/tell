// The committed record of the run under the real OpenFourCore (openfour/record/), and the
// recordings the web page replays. These tests use no node and no network: they read the files
// in the repository and run the auditor on the kept RPC answers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { audit } from '../core/audit.mjs';
import { Replay } from '../core/rpc.mjs';
import { toMarkdown } from '../core/report.mjs';
import { keccakHex, fromHex } from '../core/keccak.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const run = read('openfour/record/fork-run.json');
const ids = (x) => x.findings.map((f) => `${f.severity}:${f.id}`);
const check = (id) => run.checks.find((c) => c.id === id);

test('the run under the real Core: every recorded check passed, and none is missing', () => {
  assert.deepEqual(run.checks.filter((c) => !c.ok), []);
  assert.equal(run.result, `all ${run.checks.length} checks passed`);
  const expected = [
    'core.real', 'core.live', 'core.owner', 'impl.code', 'impl.locked', 'registry.ownerOnly', 'registry.modules', 'registry.preset', 'validator.chain', 'tools.schema', 'validator.core', 'validator.preset',
    'create.token', 'create.tags', 'create.params', 'init.once', 'hooks.onlyCore', 'trade.wrongToken', 'creator.presale', 'round.commit', 'core.sealed',
    'tell.sealed.module', 'tell.sealed.draft', 'round.reveal.guard', 'core.revealing', 'round.allocation', 'core.noAllocation', 'core.overAllocation', 'core.buy',
    'core.allocationUsed', 'core.sell', 'bond.early', 'core.public', 'bond.settle', 'bond.treasury', 'gas.trade', 'gas.presetRead', 'tell.final.module', 'tell.final.draft', 'core.migrate', 'hooks.onMigrate',
  ];
  assert.deepEqual(run.checks.map((c) => c.id), expected);
});

test('the run was on a fork of BNB Smart Chain testnet, under the Core implementation OpenFour deployed there', () => {
  assert.equal(run.chain.chainId, 97);
  assert.match(run.chain.client, /^anvil\//);
  // The addresses OpenFour publishes for BNB Smart Chain testnet (openfour-docs, developer/fork-deploy).
  assert.equal(run.openFour.coreImplementation, '0xEDF713d363b481cFB1824De1312c88D0bA541033');
  assert.equal(run.openFour.reusedImplementations.core, run.openFour.coreImplementation);
  // Read through the fork: the public Core proxy ran that implementation at the fork block.
  assert.equal(run.openFour.publicCoreImplementationAtFork, run.openFour.coreImplementation);
  assert.equal(run.openFour.publicDeployment.core, '0xd6DAC7815A3B007822E0829bcDB3f193041285Db');
  assert.notEqual(run.openFour.publicRegistryOwner, run.fork.deployer, 'the public Registry belongs to someone else');
  assert.match(run.openFour.coreImplementationCodeHash, /^0x[0-9a-f]{64}$/);
  // The proxies are the developer's own, as OpenFour's fork-deploy makes them: not the public ones.
  assert.notEqual(run.fork.core.toLowerCase(), '0xd6dac7815a3b007822e0829bcdb3f193041285db');
  assert.notEqual(run.fork.registry.toLowerCase(), '0xe5014c0616e528b0abf7cc120a58032c1fbe7060');
});

test('the modules that ran are the artifacts in this repository', () => {
  assert.equal(run.compiler, read('openfour/artifacts/build-info.json').compiler);
  assert.deepEqual(run.modules.map((m) => [m.slot, m.keySource, m.contract]), [
    ['trade', 'module.trade.sealed_allocation', 'SealedAllocationTradeModule'],
    ['customData', 'module.data.sealed_allocation', 'SealedAllocationData'],
    ['customData', 'module.data.sealed_allocation_draft', 'SealedAllocationDraft'],
  ]);
  for (const m of run.modules) {
    assert.equal(m.runtimeCodeHash, keccakHex(fromHex(read(`openfour/artifacts/${m.contract}.json`).deployedBytecode)), `${m.contract}: rebuild, then run openfour/run.mjs again`);
    assert.equal(m.moduleKey, keccakHex(new TextEncoder().encode(m.keySource)), 'the module key is keccak256 of its tag, as OpenFour registers it');
  }
  assert.ok(check('impl.code').ok, 'and the run itself compared the deployed code with the artifacts');
});

test('under the real Core: allocations, bonds and the treasury add up', () => {
  const E = 10n ** 18n;
  const wei = (s) => { const [a, b = ''] = s.split('.'); return BigInt(a) * E + BigInt((b + '0'.repeat(18)).slice(0, 18)); };
  const bids = run.round.bids.map(wei);
  const offered = BigInt(run.round.offered) * E;
  const revealed = bids.slice(0, run.round.revealed).reduce((s, x) => s + x, 0n);
  assert.ok(revealed > offered, 'demand exceeded the offer');
  assert.deepEqual(run.round.allocations.map(wei), [...bids.slice(0, 3).map((b) => (b * offered) / revealed), 0n]);
  const bond = wei(run.round.bond);
  const returned = run.round.bondsReturned.map(wei);
  assert.deepEqual([returned[0], returned[2], returned[3]], [bond, 0n, 0n]);
  assert.ok(returned[1] > 0n && returned[1] < bond, 'bought a quarter, so part of the bond came back');
  assert.equal(wei(run.round.forfeitedToTreasury), 4n * bond - returned.reduce((s, x) => s + x, 0n));
});

test('under the real Core: a refused trade surfaces as the four bytes of CoreErrTradeRejected(), and the reason is read from the module', () => {
  // OpenFour's developer guide says Core bubbles the module's revertData. The Core on testnet did not.
  const selector = keccakHex(new TextEncoder().encode('CoreErrTradeRejected()')).slice(0, 10);
  for (const [id, reason] of [['core.sealed', 'SealedRoundOpen'], ['core.revealing', 'SealedRoundOpen'], ['core.noAllocation', 'NoAllocation'], ['core.allocationUsed', 'AllocationUsed']]) {
    assert.match(check(id).detail, new RegExp(`^Core: CoreErrTradeRejected, revert data ${selector}; module: ${reason}\\(`), id);
  }
  assert.match(check('core.sealed').detail, /Tools\.estimateBuy: did not revert$/);
  assert.equal(check('core.overAllocation').detail, 'CoreErrTradeMax');
  assert.match(check('creator.presale').detail, /CoreErrTradeRejected/);
});

for (const which of ['draft', 'module']) {
  const launch = run.launches[which];
  test(`Tell replays ${launch.name} from the answers kept during that run, offline, to the same result`, async () => {
    const kept = read(`openfour/record/${launch.name}.recording.json`);
    assert.equal(kept.address, launch.roundBook.toLowerCase());
    assert.equal(kept.from, launch.createBlock);
    assert.deepEqual(kept.stages, { sealed: run.chain.sealedBlock, final: run.chain.finalBlock });
    for (const stage of ['sealed', 'final']) {
      const report = await audit(new Replay(kept.answers), kept.address, { at: kept.stages[stage], from: kept.from });
      const recorded = run.tell[which][stage];
      assert.deepEqual({ verdict: report.verdict.text, scheme: report.scheme ?? null, findings: ids(report), recovered: report.bidders.map((b) => b.recovered ?? null) }, { verdict: recorded.verdict, scheme: recorded.scheme, findings: recorded.findings, recovered: recorded.recovered }, stage);
    }
  });
}

test('Tell on the round books Core created: the draft loses every bid while sealed, the module none', () => {
  const E = 10n ** 18n;
  const bids = run.round.bids.map((s) => (BigInt(s.split('.')[0]) * E).toString());
  assert.deepEqual(run.tell.draft.sealed.recovered, bids);
  assert.deepEqual(run.tell.draft.sealed.findings, ['High:reversible-commitment']);
  assert.equal(run.tell.draft.final.verdict, 'Fail');
  assert.deepEqual(run.tell.module.sealed.recovered, [null, null, null, null]);
  assert.deepEqual(run.tell.module.sealed.findings, []);
  assert.deepEqual([run.tell.module.final.verdict, run.tell.module.final.findings], ['Pass', []]);
  assert.equal(run.tell.module.final.scheme, 'keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid))');
});

test('under the real Core: the round did not strand the launch, which sold out and migrated', () => {
  assert.deepEqual(run.migration, { soldOut: true, vaultPhase: 'Migrated', buysToSellOut: run.migration.buysToSellOut });
  assert.match(check('core.migrate').detail, /vault phase Migrated$/);
  assert.match(check('hooks.onMigrate').detail, /^migratedAt \d+$/);
});

const LABELS = {
  exclusiveFirst: 'Core.buy half of an allocation', exclusiveLater: 'Core.buy the rest of the allocation', afterRound: 'Core.buy by a stranger after the exclusive window',
  stockFirst: 'Core.buy on Bonding V1, first buy (baseline)', stockLater: 'Core.buy on Bonding V1, second buy (baseline)', stockNewBuyer: 'Core.buy on Bonding V1 by a new buyer (baseline)',
};
const PAIRS = [['exclusiveFirst', 'stockFirst'], ['exclusiveLater', 'stockLater'], ['afterRound', 'stockNewBuyer']];
const n = (x) => x.toLocaleString('en-US');
const readme = () => readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('under the real Core: what the round adds to a trade, measured like for like against Bonding V1', () => {
  const { buys, sells, addedByTheRound: added } = run.gas;
  const g = run.gasUsed;
  for (const label of Object.keys(run.transactions)) assert.ok(Number.isInteger(g[label]) && g[label] > 21_000, label);
  // The totals are the receipts' gasUsed, and what the round adds is the difference between two of them.
  for (const [key, label] of Object.entries(LABELS)) assert.equal(buys[key].total, g[label], label);
  for (const [ours, base] of PAIRS) assert.equal(added[ours], buys[ours].total - buys[base].total, ours);
  assert.ok(added.exclusiveFirst > 0 && added.exclusiveFirst < 100_000 && added.exclusiveLater > 0 && added.exclusiveLater < 100_000 && added.afterRound > 0 && added.afterRound < 50_000, JSON.stringify(added));
  assert.ok(added.exclusiveFirst > added.exclusiveLater && added.exclusiveLater > added.afterRound, 'dearest for a first buy in the window, cheapest once the round is over');
  assert.match(check('gas.trade').detail, new RegExp(`^a bidder's first buy \\+${added.exclusiveFirst} \\(evaluate ${buys.exclusiveFirst.evaluate}, afterHook ${buys.exclusiveFirst.afterHook}\\)`));

  // Like for like. A new FeeRouter's first trade, and each preset's first trade, write storage for
  // the first time; a comparison that lets only one side pay for that is wrong by that much. Here a
  // throwaway trade went first, and outside the round book each buy wrote as many slots for the
  // first time as the baseline buy beside it.
  const order = Object.keys(run.transactions);
  assert.ok(order.indexOf('Core.buy on a throwaway token (warm-up)') >= 0 && order.indexOf('Core.buy on a throwaway token (warm-up)') < Math.min(...Object.values(LABELS).map((label) => order.indexOf(label))));
  for (const [ours, base] of PAIRS) {
    assert.deepEqual([buys[ours].firstWrites.feeRouter, buys[ours].firstWrites.elsewhere], [buys[base].firstWrites.feeRouter, buys[base].firstWrites.elsewhere], ours);
    assert.deepEqual([buys[base].firstWrites.roundBook, buys[base].afterHook], [0, 0], 'the stock preset has no round book');
    assert.ok(buys[ours].evaluate > buys[base].evaluate && buys[base].evaluate > 0);
  }
  assert.ok(buys.stockFirst.firstWrites.feeRouter > 0, 'the baseline preset had never traded either');
  assert.equal(buys.stockLater.firstWrites.feeRouter, 0);
  assert.ok(run.gas.firstTradeThroughANewFeeRouter.firstWrites.feeRouter > buys.stockFirst.firstWrites.feeRouter, 'and the first trade a new FeeRouter ever routes writes more than that');

  // The round book is written once per bidder, by the first buy inside the window, and never again
  // once the round is public: from then on a buy costs one read of it.
  assert.deepEqual([buys.exclusiveFirst.firstWrites.roundBook, buys.exclusiveLater.firstWrites.roundBook, buys.afterRound.firstWrites.roundBook], [1, 0, 0]);
  assert.match(check('core.public').detail, /storage slots of the round book changed: 0$/);
  assert.ok(buys.afterRound.evaluate < buys.exclusiveLater.evaluate && buys.afterRound.afterHook < buys.exclusiveLater.afterHook);

  // A sell is never refused and never recorded, but Core calls afterHook on a CustomData module
  // for every trade, and for a sell that call is the first touch of the round book.
  assert.deepEqual([sells.ours.total, sells.stock.total], [g['Core.sell during the exclusive window'], g['Core.sell on Bonding V1 (baseline)']]);
  assert.equal(added.sell, sells.ours.total - sells.stock.total);
  assert.ok(added.sell > 0 && added.sell < 20_000 && added.sell < added.afterRound, String(added.sell));
  assert.deepEqual([sells.ours.firstWrites.roundBook, sells.ours.firstWrites.feeRouter, sells.ours.firstWrites.elsewhere], [0, sells.stock.firstWrites.feeRouter, sells.stock.firstWrites.elsewhere]);
  assert.ok(sells.ours.evaluate < buys.afterRound.evaluate);
});

test('under the real Core: every trade reads the preset record, and this preset is the cheaper one to read', () => {
  const { buys, sells, presetRecord } = run.gas;
  for (const [key, b] of [...Object.entries(buys), ...Object.entries(sells)]) assert.equal(b.presetReads, 1, key);
  assert.ok(presetRecord.tradesTraced >= 9);
  assert.deepEqual([presetRecord.ours, presetRecord.stock], [buys.exclusiveFirst.presetRead, buys.stockFirst.presetRead]);
  assert.ok(presetRecord.stringBytes.ours.every((bytes) => bytes <= 31), 'name, description and version each fit one storage slot');
  assert.ok(presetRecord.stringBytes.stock.some((bytes) => bytes > 31), 'Bonding V1 keeps a longer description');
  assert.ok(presetRecord.ours < presetRecord.stock);
  for (const key of ['exclusiveFirst', 'exclusiveLater', 'afterRound']) assert.equal(buys[key].presetRead, presetRecord.ours, key);
  for (const key of ['stockFirst', 'stockLater', 'stockNewBuyer']) assert.equal(buys[key].presetRead, presetRecord.stock, key);
});

test('the gas tables in the README quote this record', () => {
  const { buys, sells, addedByTheRound: added, bidderCalls, presetRecord } = run.gas;
  const text = readme();
  const signed = (x) => `${x < 0 ? '-' : '+'}${n(Math.abs(x))}`;
  for (const [call, gas] of Object.entries(bidderCalls)) assert.ok(text.includes(`| \`${call}\` | ${n(gas)} |`), `README: ${call} should read ${n(gas)}`);
  for (const [ours, base] of PAIRS) assert.ok(text.includes(`| ${n(buys[ours].total)} | ${n(buys[base].total)} | +${n(added[ours])} |`), `README: ${ours} should read ${n(buys[ours].total)}, ${n(buys[base].total)}, +${n(added[ours])}`);
  assert.ok(text.includes(`| ${n(sells.ours.total)} | ${n(sells.stock.total)} | ${signed(added.sell)} |`), `README: the sell should read ${n(sells.ours.total)}, ${n(sells.stock.total)}, ${signed(added.sell)}`);
  const row = (field) => `| ${n(buys.exclusiveFirst[field])} | ${n(buys.exclusiveLater[field])} | ${n(buys.afterRound[field])} |`;
  assert.ok(text.includes(`${row('evaluate')} ${n(buys.stockFirst.evaluate)} |`), `README: evaluate should read ${row('evaluate')} ${n(buys.stockFirst.evaluate)} |`);
  assert.ok(text.includes(`${row('afterHook')} none |`), `README: afterHook should read ${row('afterHook')} none |`);
  assert.ok(text.includes(`${row('presetRead')} ${n(presetRecord.stock)} |`), `README: Registry.getPreset should read ${row('presetRead')} ${n(presetRecord.stock)} |`);

  // The sentences around the tables round the same record.
  const hundred = (x) => n(Math.round(x / 100) * 100);
  assert.ok(text.includes(`about ${hundred(added.afterRound)} gas on a buy and ${hundred(added.sell)} on a sell`), `README: later trades should read about ${hundred(added.afterRound)} and ${hundred(added.sell)}`);
  assert.ok(text.includes(`costs ${n(presetRecord.stock)} gas inside a trade`) && text.includes(`costs ${n(presetRecord.ours)} to read`), 'README: the cost of reading the two preset records');
  // "about 2,250 [gas] a slot of text" and "about 4,500 gas off every trade"
  const slots = (bytes) => bytes.reduce((sum, b) => sum + (b <= 31 ? 1 : 1 + Math.ceil(b / 32)), 0);
  const perSlot = (presetRecord.stock - presetRecord.ours) / (slots(presetRecord.stringBytes.stock) - slots(presetRecord.stringBytes.ours));
  assert.ok(Math.abs(perSlot - 2_250) <= 100 && Math.abs(presetRecord.stock - presetRecord.ours - 4_500) <= 100, `${perSlot} gas a slot`);
  // "wrote eight of the FeeRouter's storage slots for the first time, and each preset's first trade three"
  assert.deepEqual([run.gas.firstTradeThroughANewFeeRouter.firstWrites.feeRouter, buys.stockFirst.firstWrites.feeRouter, buys.exclusiveFirst.firstWrites.feeRouter], [8, 3, 3]);
  assert.match(text, new RegExp(`${run.checks.length} checks, from\\s+registration to migration, all passing`));
});

test('the record carries no key and no local path', () => {
  for (const file of readdirSync(new URL('../openfour/record/', import.meta.url))) {
    const text = readFileSync(new URL(`../openfour/record/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /privateKey|mnemonic|DEPLOYER_PRIVATE_KEY/i, file);
    assert.doesNotMatch(text, /\b[A-Za-z]:[\\/]|\/Users\/|\/home\//, `${file} names a local folder`);
  }
});

// ---- The page ----

const index = read('web/recordings/index.json');

test('the page lists nine recordings: the two round books from the real-Core run, then the seven fixtures', () => {
  assert.deepEqual(index.map((e) => e.name), ['SealedAllocationDraft', 'SealedAllocationData', 'NakedHashLaunch', 'ValueTellLaunch', 'PrivateCapLaunch', 'CopycatLaunch', 'FreeOptionLaunch', 'WeakSaltLaunch', 'SoundLaunch']);
  for (const which of ['draft', 'module']) {
    const onPage = read(`web/recordings/${run.launches[which].name}.json`);
    const kept = read(`openfour/record/${run.launches[which].name}.recording.json`);
    assert.deepEqual(onPage.answers, kept.answers, 'the page replays exactly what was kept during the run');
    assert.match(onPage.where, /real OpenFourCore implementation 0xEDF713d363b481cFB1824De1312c88D0bA541033/);
  }
});

test('the numbers on the page are the numbers in the record', () => {
  const page = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const facts = [...page.matchAll(/<li><b[^>]*>([^<]+)<\/b>/g)].map((m) => m[1]);
  const recovered = run.tell.draft.sealed.recovered.filter(Boolean).length;
  assert.deepEqual(facts, [`${run.checks.length} of ${run.checks.length}`, `${recovered} of ${run.round.bids.length}`, String(index.length)]);
  assert.match(page, /href="\.\.\/openfour\/record\/fork-run\.json"/);
});

test('every recording on the page replays offline: a planted flaw is found, and a sound launch passes', async () => {
  for (const entry of index) {
    const rec = read(`web/recordings/${entry.file}`);
    const final = await audit(new Replay(rec.answers), rec.address, { at: rec.stages.final, from: rec.from });
    const sealed = await audit(new Replay(rec.answers), rec.address, { at: rec.stages.sealed, from: rec.from });
    if (entry.flaw) assert.ok(final.findings.length > 0 && final.verdict.text !== 'Pass', `${entry.name}: ${final.verdict.text}`);
    else assert.deepEqual([final.verdict.text, ids(final), ids(sealed)], ['Pass', [], []], entry.name);
  }
});

test('the page runs the same auditor as the command line: web/tell.js is core/ joined, up to date, and loads', async () => {
  const bundle = readFileSync(new URL('../web/tell.js', import.meta.url), 'utf8');
  for (const name of ['keccak', 'rpc', 'audit', 'report']) {
    const source = readFileSync(new URL(`../core/${name}.mjs`, import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
    assert.ok(bundle.includes(source), `core/${name}.mjs changed after the last \`npm run web\``);
  }
  // Joining the modules puts their top-level names in one scope, where two modules that each
  // declare the same name stop the whole script. So load it the way the page does, and audit a
  // recording with what it sets.
  const page = {};
  new Function('window', bundle)(page);
  const rec = read(`web/recordings/${index[0].file}`);
  const opts = { at: rec.stages.sealed, from: rec.from };
  const fromPage = await page.Tell.audit(new page.Tell.Replay(rec.answers), rec.address, opts);
  const fromCore = await audit(new Replay(rec.answers), rec.address, opts);
  assert.ok(fromPage.bidders.length > 0);
  assert.deepEqual([fromPage.verdict.text, ids(fromPage), fromPage.bidders.length], [fromCore.verdict.text, ids(fromCore), fromCore.bidders.length]);
  // The report, without its date and the time the search took.
  const text = (md) => md.split('\n').slice(3).join('\n').replace(/ in \d+ ms/g, '');
  assert.equal(text(page.Tell.toMarkdown(fromPage)), text(toMarkdown(fromCore)));
});

test('the bundled page data is the recordings: web/recordings.js was rebuilt after the last recording', () => {
  const js = readFileSync(new URL('../web/recordings.js', import.meta.url), 'utf8');
  const bundled = JSON.parse(js.slice(js.indexOf('window.TELL_RECORDINGS = ') + 'window.TELL_RECORDINGS = '.length, js.lastIndexOf(';')));
  assert.deepEqual(bundled.map((r) => [r.name, r.address, r.stages]), index.map((e) => [e.name, e.address, e.stages]));
  assert.deepEqual(bundled, index.map((e) => read(`web/recordings/${e.file}`)));
});
