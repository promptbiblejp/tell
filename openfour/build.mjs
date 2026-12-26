// Compiles contracts/openfour/** with the compiler settings of OpenFour's starter kit
// (developer/startup/hardhat.config.js: solc 0.8.24, optimizer 200 runs, viaIR) and writes
// the result to openfour/artifacts/. The artifacts are committed, so the tests need no compiler.
//
//   cd openfour && npm install && npm run build
//
// test/openfour.test.mjs fails if a source changed after the last build.

import { readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { keccakHex } from '../core/keccak.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = 'contracts/openfour';
const OUT = fileURLToPath(new URL('./artifacts/', import.meta.url));

export const SETTINGS = {
  optimizer: { enabled: true, runs: 200 },
  viaIR: true,
  evmVersion: 'paris',
  outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.methodIdentifiers'] } },
};

/** Every .sol file under contracts/openfour, with line endings normalised so a checkout on any platform builds the same bytes. */
export function readSources() {
  const sources = {};
  const walk = (dir) => {
    for (const name of readdirSync(ROOT + dir).sort()) {
      const path = `${dir}/${name}`;
      if (statSync(ROOT + path).isDirectory()) walk(path);
      else if (name.endsWith('.sol')) sources[path] = readFileSync(ROOT + path, 'utf8').replace(/\r\n/g, '\n');
    }
  };
  walk(SRC);
  return sources;
}

export const sourceHashes = (sources) => Object.fromEntries(Object.entries(sources).map(([path, text]) => [path, keccakHex(new TextEncoder().encode(text))]));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // The compiler is loaded only when building, so the tests can import this file without it.
  const solc = createRequire(import.meta.url)('solc');
  const version = solc.version();
  if (!version.startsWith('0.8.24+')) throw new Error(`expected solc 0.8.24, found ${version}`);
  const sources = readSources();
  const input = { language: 'Solidity', sources: Object.fromEntries(Object.entries(sources).map(([path, content]) => [path, { content }])), settings: SETTINGS };
  const started = Date.now();
  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const problems = (output.errors ?? []).filter((e) => e.severity === 'error');
  for (const e of output.errors ?? []) console.error(e.formattedMessage.trimEnd());
  if (problems.length) process.exit(1);

  mkdirSync(OUT, { recursive: true });
  const built = [];
  for (const [sourceName, contracts] of Object.entries(output.contracts)) {
    for (const [contractName, c] of Object.entries(contracts)) {
      if (!c.evm.bytecode.object) continue; // interfaces and libraries with nothing to deploy
      const deployed = '0x' + c.evm.deployedBytecode.object;
      writeFileSync(
        `${OUT}${contractName}.json`,
        JSON.stringify({ contractName, sourceName, abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, deployedBytecode: deployed, methodIdentifiers: c.evm.methodIdentifiers }, null, 1) + '\n',
      );
      built.push({ contractName, sourceName, runtimeBytes: (deployed.length - 2) / 2 });
    }
  }
  const { outputSelection, ...settings } = SETTINGS;
  writeFileSync(`${OUT}build-info.json`, JSON.stringify({ compiler: version, settings, sources: sourceHashes(sources), contracts: built }, null, 1) + '\n');
  console.log(`solc ${version}, viaIR, optimizer 200 runs, ${Math.round((Date.now() - started) / 100) / 10} s`);
  for (const b of built) console.log(`  ${b.contractName.padEnd(34)} ${String(b.runtimeBytes).padStart(6)} bytes  ${b.sourceName}`);
}
