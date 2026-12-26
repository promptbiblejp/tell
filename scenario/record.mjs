// Writes the recordings the web page replays, and the reports in reports/.
//
// The seven fixtures are played here on a local anvil chain, and every RPC answer the auditor
// needed is kept. The two OpenFour round books are not played here: their answers were kept by
// openfour/run.mjs when the modules ran under the real OpenFourCore on a fork of BNB Smart Chain
// testnet (openfour/record/). This script audits them again from those kept answers, with no
// node behind it, and writes the result. All of it is test data and is labelled as such.

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startAnvil, play } from './play.mjs';
import { audit } from '../core/audit.mjs';
import { toMarkdown } from '../core/report.mjs';
import { Recorder, Replay } from '../core/rpc.mjs';

const OUT = fileURLToPath(new URL('../web/recordings/', import.meta.url));
const REPORTS = fileURLToPath(new URL('../reports/', import.meta.url));
const FORK = fileURLToPath(new URL('../openfour/record/', import.meta.url));
mkdirSync(OUT, { recursive: true });
mkdirSync(REPORTS, { recursive: true });

const asOf = (stage) => `read as of the ${stage === 'sealed' ? 'last sealed block' : 'final block'}.`;
const line = (name, stage, report) => console.log(`${name.padEnd(22)} ${stage.padEnd(7)} ${report.verdict.text.padEnd(8)} ${report.findings.map((f) => `${f.severity}:${f.id}`).join(', ') || '-'}`);
const index = [];

// The OpenFour round books, from the run under the real Core.
const run = JSON.parse(readFileSync(`${FORK}fork-run.json`, 'utf8'));
for (const which of ['draft', 'module']) {
  const launch = run.launches[which];
  const kept = JSON.parse(readFileSync(`${FORK}${launch.name}.recording.json`, 'utf8'));
  const label = which === 'draft' ? 'OpenFour round book, draft' : 'OpenFour round book';
  const flaw = which === 'draft' ? 'The salt is accepted but left out of the hash.' : null;
  const where = `Fork of BNB Smart Chain testnet on a local anvil node, under the real OpenFourCore implementation ${run.openFour.coreImplementation}: ${launch.name} is the round book Core created for a token of the preset "${run.presets[which].name}". Test assets only`;
  for (const [stage, at] of Object.entries(kept.stages)) {
    const report = await audit(new Replay(kept.answers), kept.address, { at, from: kept.from });
    writeFileSync(`${REPORTS}${launch.name}.${stage}.md`, toMarkdown(report, { label: `${where}, ${asOf(stage)}` }));
    line(launch.name, stage, report);
  }
  const file = `${launch.name}.json`;
  writeFileSync(OUT + file, JSON.stringify({ name: launch.name, label, kind: 'OpenFour CustomData module', flaw, where, address: kept.address, chainId: kept.chainId, stages: kept.stages, from: kept.from, answers: kept.answers }));
  index.push({ name: launch.name, label, flaw, address: kept.address, stages: kept.stages, file });
}

// The fixtures, played now.
const node = await startAnvil(8598);
try {
  const world = await play(node.rpc);
  const stages = { sealed: world.sealedBlock, final: world.finalBlock };
  for (const launch of world.launches) {
    const recorder = new Recorder(node.rpc);
    for (const [stage, at] of Object.entries(stages)) {
      const report = await audit(recorder, launch.address, { at });
      writeFileSync(`${REPORTS}${launch.name}.${stage}.md`, toMarkdown(report, { label: `Simulation: fixture ${launch.name} on a local anvil chain, test assets only, ${asOf(stage)}` }));
      line(launch.name, stage, report);
    }
    const file = `${launch.name}.json`;
    writeFileSync(OUT + file, JSON.stringify({ name: launch.name, kind: 'fixture', flaw: launch.flaw, address: launch.address, chainId: world.chainId, stages, answers: recorder.answers }));
    index.push({ name: launch.name, flaw: launch.flaw, address: launch.address, stages, file });
  }
} finally {
  node.stop();
}
writeFileSync(`${OUT}index.json`, JSON.stringify(index, null, 2));
