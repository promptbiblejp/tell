// Plays the same small launch on each fixture, on a local anvil chain: four bidders commit,
// time passes, they reveal (or do not), time passes, they settle. Returns where each fixture
// lives and the two blocks worth auditing: the last block of the sealed phase, and the end.

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HttpRpc, hex } from '../core/rpc.mjs';
import { keccak256, toHex, word, concat, selector } from '../core/keccak.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ETHER = 10n ** 18n;
const milli = (n) => (BigInt(n) * ETHER) / 1000n;

export const BIDS = [milli(1500), milli(800), milli(3000), milli(2250)];
const DEPOSIT = 5n * ETHER;
const COMMIT_SECONDS = 600;
const REVEAL_SECONDS = 600;
const RAISE_CAP = 6n * ETHER;

export const FIXTURES = [
  { name: 'NakedHashLaunch', flaw: 'The commitment is the hash of the amount alone.', expect: ['reversible-commitment', 'copyable-commitment'] },
  { name: 'ValueTellLaunch', flaw: 'Each bidder deposits exactly the bid.', expect: ['deposit-reveals-amount'] },
  { name: 'PrivateCapLaunch', flaw: 'A spending cap is sent in the clear and kept in a private variable.', expect: ['plaintext-argument'] },
  { name: 'CopycatLaunch', flaw: 'The commitment does not include the bidder.', expect: ['copyable-commitment'] },
  { name: 'FreeOptionLaunch', flaw: 'A bidder who never reveals gets the whole deposit back.', expect: ['free-option'] },
  { name: 'WeakSaltLaunch', flaw: 'The salt is a one-byte counter.', expect: ['reversible-commitment'] },
  { name: 'SoundLaunch', flaw: null, expect: [] },
];

export async function startAnvil(port = 8599) {
  const rpc = new HttpRpc(`http://127.0.0.1:${port}`);
  // A node left over from an earlier run would answer here with its old state. Refuse it,
  // rather than play on a chain this run did not start.
  let taken = false;
  try {
    await rpc.call('eth_chainId');
    taken = true;
  } catch (err) {
    // Nothing answers: the port is free.
  }
  if (taken) throw new Error(`Port ${port} already answers as a chain node. Stop that node (an anvil left from an earlier run, or a fork on the same port) and run again.`);
  const child = spawn('anvil', ['--port', String(port), '--accounts', '40', '--silent'], { stdio: 'ignore' });
  let failed = null;
  child.on('error', (err) => { failed = err; });
  for (let i = 0; ; i++) {
    if (failed) throw new Error(`anvil could not be started (is Foundry installed and on the PATH?): ${failed.message}`);
    try {
      await rpc.call('eth_chainId');
      break;
    } catch (err) {
      if (i > 100) {
        child.kill();
        throw new Error(`anvil did not start: ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  return { rpc, stop: () => child.kill() };
}

export async function send(rpc, tx) {
  const hash = await rpc.call('eth_sendTransaction', [{ gas: hex(3_000_000), ...tx }]);
  let rc = null;
  for (let i = 0; i < 200 && !rc; i++) {
    rc = await rpc.call('eth_getTransactionReceipt', [hash]);
    if (!rc) await new Promise((r) => setTimeout(r, 25));
  }
  if (!rc || rc.status !== '0x1') throw new Error(`transaction ${rc ? 'reverted' : 'was not mined'}: ${JSON.stringify(tx).slice(0, 160)}`);
  return rc;
}

export const call = (signature, words = []) => selector(signature) + toHex(concat(words)).slice(2);
export const hashOf = (words) => toHex(keccak256(concat(words)));

export async function passTime(rpc, seconds) {
  await rpc.call('evm_increaseTime', [seconds]);
  await rpc.call('evm_mine', []);
}

export async function play(rpc) {
  const accounts = await rpc.call('eth_accounts');
  const chainId = BigInt(await rpc.call('eth_chainId'));
  const deployer = accounts[0];
  const launches = [];

  for (const [i, fixture] of FIXTURES.entries()) {
    const artifact = JSON.parse(readFileSync(`${ROOT}out/Fixtures.sol/${fixture.name}.json`, 'utf8'));
    const args = toHex(concat([word(COMMIT_SECONDS), word(REVEAL_SECONDS), word(RAISE_CAP)])).slice(2);
    const rc = await send(rpc, { from: deployer, data: artifact.bytecode.object + args });
    launches.push({ ...fixture, address: rc.contractAddress.toLowerCase(), bidders: accounts.slice(1 + 4 * i, 5 + 4 * i), secrets: [] });
  }

  // Commit phase.
  for (const launch of launches) {
    const to = launch.address;
    for (const [i, from] of launch.bidders.entries()) {
      const amount = BIDS[i];
      const salt = new Uint8Array(randomBytes(32));
      const full = hashOf([word(amount), salt, word(from), word(to), word(chainId)]);
      const secret = { amount, salt };
      launch.secrets.push(secret);
      switch (launch.name) {
        case 'NakedHashLaunch':
          await send(rpc, { from, to, value: hex(DEPOSIT), data: call('commit(bytes32)', [word(hashOf([word(amount)]))]) });
          break;
        case 'ValueTellLaunch':
          await send(rpc, { from, to, value: hex(amount), data: call('commit(bytes32)', [word(full)]) });
          break;
        case 'PrivateCapLaunch': {
          const cap = i === 2 ? milli(3500) : amount;
          await send(rpc, { from, to, value: hex(DEPOSIT), data: call('commit(bytes32,uint256)', [word(full), word(cap)]) });
          break;
        }
        case 'CopycatLaunch': {
          // The fourth bidder cannot read the first bid. It resubmits the same bytes.
          const source = i === 3 ? launch.secrets[0] : secret;
          if (i === 3) launch.secrets[3] = source;
          await send(rpc, { from, to, value: hex(DEPOSIT), data: call('commit(bytes32)', [word(hashOf([word(source.amount), source.salt]))]) });
          break;
        }
        case 'WeakSaltLaunch': {
          secret.nonce = [7, 0, 201, 33][i];
          await send(rpc, { from, to, value: hex(DEPOSIT), data: call('commit(bytes32)', [word(hashOf([word(amount), word(secret.nonce), word(from)]))]) });
          break;
        }
        default:
          await send(rpc, { from, to, value: hex(DEPOSIT), data: call('commit(bytes32)', [word(full)]) });
      }
    }
  }
  const sealedBlock = Number(await rpc.call('eth_blockNumber'));

  // Reveal phase. The fourth bidder stays silent, except on Copycat, where it replays the
  // first bidder's reveal as soon as that reveal is public.
  await passTime(rpc, COMMIT_SECONDS + 1);
  for (const launch of launches) {
    const to = launch.address;
    for (const [i, from] of launch.bidders.entries()) {
      const { amount, salt, nonce } = launch.secrets[i];
      if (i === 3 && launch.name !== 'CopycatLaunch') continue;
      switch (launch.name) {
        case 'NakedHashLaunch':
          await send(rpc, { from, to, data: call('reveal(uint256)', [word(amount)]) });
          break;
        case 'WeakSaltLaunch':
          await send(rpc, { from, to, data: call('reveal(uint256,uint8)', [word(amount), word(nonce)]) });
          break;
        default:
          await send(rpc, { from, to, data: call('reveal(uint256,bytes32)', [word(amount), salt]) });
      }
    }
  }

  // Settlement.
  await passTime(rpc, REVEAL_SECONDS + 1);
  for (const launch of launches) {
    for (const from of launch.bidders) await send(rpc, { from, to: launch.address, data: call('settle()') });
  }
  const finalBlock = Number(await rpc.call('eth_blockNumber'));

  return {
    chainId: chainId.toString(),
    sealedBlock,
    finalBlock,
    launches: launches.map(({ name, flaw, expect, address, bidders }) => ({ name, flaw, expect, address, bidders })),
  };
}
