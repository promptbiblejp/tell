// Makes a developer-owned OpenFour deployment on a local fork of BNB Smart Chain testnet, by
// running OpenFour's own script, developer/fork-deploy/fork-from-chain.js, unmodified.
//
//   anvil --fork-url https://bsc-testnet.publicnode.com --chain-id 97 --port 8597
//   node fork-deploy.mjs --kit <path to a checkout of four-meme-community/openfour-docs>
//
// That script reads the public testnet deployment and creates new proxies, owned by the key
// it is given, that point at the same implementations. Here the key is made on the spot and
// funded only inside the fork (anvil_setBalance); it never holds anything on a public network.
// The key and the resulting addresses go to .fork/, which is not committed.
//
// Why this file mines the blocks itself. OpenFour's script uses ethers with its defaults, and
// ethers reuses an account's nonce for 250 ms. On a local node a transaction can be mined and
// seen sooner than that, and the next one is then refused with "nonce has already been used":
// at the second deployment in both runs tried with anvil's instant mining, and in one run out
// of three with one-second blocks. So mining is switched off for the duration, and a block is
// mined only once a transaction has waited 400 ms. Afterwards the node is left on one-second
// blocks, which is what run.mjs was written and tested with.

import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';

const require = createRequire(import.meta.url);
const { ethers } = require('ethers');

const args = process.argv.slice(2);
const flag = (name, fallback) => (args.indexOf(`--${name}`) >= 0 ? args[args.indexOf(`--${name}`) + 1] : fallback);
const rpc = flag('rpc', 'http://127.0.0.1:8597');
const kit = flag('kit');
if (!kit) {
  console.error('Usage: node fork-deploy.mjs --kit <path to openfour-docs> [--rpc http://127.0.0.1:8597]');
  process.exit(2);
}
const forkDeploy = join(resolve(kit), 'developer', 'fork-deploy');
if (!existsSync(join(forkDeploy, 'node_modules', 'ethers'))) {
  console.error(`Install the script's two dependencies first: cd ${forkDeploy} && npm ci --no-workspaces`);
  process.exit(2);
}

const provider = new ethers.JsonRpcProvider(rpc, undefined, { staticNetwork: true, cacheTimeout: -1 });
const { chainId } = await provider.getNetwork();
const client = await provider.send('web3_clientVersion', []);
if (chainId !== 97n || !/anvil/i.test(client)) {
  console.error(`This is for a local anvil fork of BNB Smart Chain testnet (chain 97). Found chain ${chainId} on ${client}.`);
  process.exit(2);
}

const wallet = ethers.Wallet.createRandom();
await provider.send('anvil_setBalance', [wallet.address, ethers.toBeHex(ethers.parseEther('100'))]);
const HERE = fileURLToPath(new URL('./.fork/', import.meta.url));
mkdirSync(HERE, { recursive: true });
writeFileSync(`${HERE}key.json`, JSON.stringify({ address: wallet.address, privateKey: wallet.privateKey, note: 'made for one local anvil fork; holds nothing anywhere else' }, null, 2) + '\n');

const out = join(forkDeploy, 'out', 'fork-deployment.json');
if (existsSync(out)) rmSync(out);
const forkBlock = await provider.getBlockNumber();
await provider.send('evm_setAutomine', [false]);
await provider.send('evm_setIntervalMining', [0]);

const started = Date.now();
const child = spawn(process.execPath, ['fork-from-chain.js'], {
  cwd: forkDeploy,
  env: { ...process.env, RPC_URL: rpc, DEPLOYER_PRIVATE_KEY: wallet.privateKey, DRY_RUN: '0' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
const exited = new Promise((done) => child.on('exit', (code) => done(code)));
let running = true;
let mined = 0;
exited.then(() => (running = false));
for (let waitingSince = null; running; ) {
  await new Promise((r) => setTimeout(r, 100));
  const pending = Number((await provider.send('txpool_status', [])).pending);
  if (!pending) waitingSince = null;
  else if (waitingSince === null) waitingSince = Date.now();
  else if (Date.now() - waitingSince >= 400) {
    await provider.send('evm_mine', []);
    mined += 1;
    waitingSince = null;
  }
}
const status = await exited;
await provider.send('evm_setIntervalMining', [1]);
if (status !== 0 || !existsSync(out)) {
  console.error(`fork-from-chain.js failed (exit ${status})`);
  process.exit(1);
}
copyFileSync(out, `${HERE}fork-deployment.json`);
// Which revision of OpenFour's kit made this fork, for the record that run.mjs writes.
const head = spawnSync('git', ['-C', resolve(kit), 'rev-parse', 'HEAD'], { encoding: 'utf8' });
writeFileSync(`${HERE}kit.json`, JSON.stringify({ commit: head.status === 0 ? head.stdout.trim() : null, forkBlock }, null, 2) + '\n');
console.log(`\nOpenFour's fork-from-chain.js finished in ${Math.round((Date.now() - started) / 1000)} s on a fork taken at block ${forkBlock} (${mined} blocks mined).`);
console.log(`Owner of the new Registry and signer of the new Core: ${wallet.address}`);
console.log('The node now mines a block every second. Next: node run.mjs');
