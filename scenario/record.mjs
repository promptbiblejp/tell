// Plays the fixtures on a local anvil chain and saves, for each one, every RPC answer the
// auditor needed. The web page replays these files, so the demo runs the real auditor on real
// chain data with no node behind it. The data is a simulation and is labelled as one.

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startAnvil, play } from './play.mjs';
import { playOpenFour } from './openfour.mjs';
import { audit } from '../core/audit.mjs';
import { toMarkdown } from '../core/report.mjs';
import { Recorder } from '../core/rpc.mjs';

const OUT = fileURLToPath(new URL('../web/recordings/', import.meta.url));
const REPORTS = fileURLToPath(new URL('../reports/', import.meta.url));
mkdirSync(OUT, { recursive: true });
mkdirSync(REPORTS, { recursive: true });

const node = await startAnvil(8598);
try {
  const world = await play(node.rpc);
  const openFour = await playOpenFour(node.rpc);
  const labels = { SealedAllocationDraft: 'OpenFour module, draft', SealedAllocationTradeModule: 'OpenFour module' };
  const all = [
    ...openFour.launches.map((l) => ({ ...l, label: labels[l.name], kind: 'OpenFour Trade module', stages: { sealed: openFour.sealedBlock, final: openFour.finalBlock } })),
    ...world.launches.map((l) => ({ ...l, kind: 'fixture', stages: { sealed: world.sealedBlock, final: world.finalBlock } })),
  ];
  const index = [];
  for (const launch of all) {
    const recorder = new Recorder(node.rpc);
    const stages = launch.stages;
    for (const [stage, at] of Object.entries(stages)) {
      const report = await audit(recorder, launch.address, { at });
      const label = `Simulation: ${launch.kind} ${launch.name} on a local anvil chain, test assets only, read as of the ${stage === 'sealed' ? 'last sealed block' : 'final block'}.`;
      writeFileSync(`${REPORTS}${launch.name}.${stage}.md`, toMarkdown(report, { label }));
      console.log(`${launch.name.padEnd(18)} ${stage.padEnd(7)} ${report.verdict.text.padEnd(8)} ${report.findings.map((f) => `${f.severity}:${f.id}`).join(', ') || '-'}`);
    }
    const file = `${launch.name}.json`;
    writeFileSync(OUT + file, JSON.stringify({ name: launch.name, label: launch.label, kind: launch.kind, flaw: launch.flaw, address: launch.address, chainId: world.chainId, stages, answers: recorder.answers }));
    index.push({ name: launch.name, label: launch.label, flaw: launch.flaw, address: launch.address, stages, file });
  }
  writeFileSync(`${OUT}index.json`, JSON.stringify(index, null, 2));
} finally {
  node.stop();
}
