// Tell: reads what a sealed-bid launch leaves in public and reports what an observer can learn.
// Input is a contract address and a JSON-RPC source. No ABI, no source code, no keys.
//
// The auditor only reads: eth_chainId, eth_blockNumber, eth_getCode, eth_getLogs,
// eth_getTransactionByHash, eth_getTransactionReceipt, eth_getBlockByNumber, eth_getStorageAt,
// eth_getBalance. It never sends a transaction.

import { keccak256, toHex, fromHex, word, concat, selector } from './keccak.mjs';
import { hex } from './rpc.mjs';

const ETHER = 10n ** 18n;
// A commitment is the output of a hash, so its 32 bytes look random. Padded addresses, small
// numbers and all-ones allowances do not: they repeat bytes. A random word has about 30
// distinct byte values; fewer than 20 does not happen by chance.
function looksHashed(wordHex) {
  if (wordHex.startsWith('0x000000000000000000000000')) return false; // a padded address or a number
  const seen = new Set();
  for (let i = 2; i < 66; i += 2) seen.add(wordHex.slice(i, i + 2));
  return seen.size >= 20;
}
const AMOUNT_MAX = 1n << 128n;

const KNOWN = [
  'commit(bytes32)', 'commit(bytes32,uint256)', 'commitBid(bytes32)', 'bid(bytes32)', 'placeBid(bytes32)',
  'reveal(uint256)', 'reveal(uint256,bytes32)', 'reveal(uint256,uint8)', 'reveal(uint256,uint256)',
  'revealBid(uint256,bytes32)', 'settle()', 'claim()', 'withdraw()', 'refund()', 'finalize()',
];
const NAMES = Object.fromEntries(KNOWN.map((s) => [selector(s), s]));

const short = (h) => (h.length > 14 ? `${h.slice(0, 8)}…${h.slice(-4)}` : h);

export function formatAmount(wei) {
  const neg = wei < 0n;
  const v = neg ? -wei : wei;
  const whole = v / ETHER;
  const frac = (v % ETHER).toString().padStart(18, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? '.' + frac : ''}`;
}

const bitLength = (v) => (v === 0n ? 0 : v.toString(2).length);

function orderedSubsets(items) {
  const out = [[]];
  const walk = (picked, rest) => {
    rest.forEach((item, i) => {
      const next = [...picked, item];
      out.push(next);
      walk(next, [...rest.slice(0, i), ...rest.slice(i + 1)]);
    });
  };
  walk([], items);
  return out;
}

const CONTEXT_ORDERS = orderedSubsets(['S', 'K', 'H']);
const CONTEXT_LABEL = { S: 'msg.sender', K: 'address(this)', H: 'block.chainid' };

// An error that must end the audit, not be treated as a refusal by the RPC.
const fatal = (message) => Object.assign(new Error(message), { fatal: true });

// Run `fn` over `items`, a few at a time, keeping the order of the results.
async function inBatches(items, fn, tick) {
  const WIDTH = 8;
  const out = [];
  for (let i = 0; i < items.length; i += WIDTH) {
    out.push(...(await Promise.all(items.slice(i, i + WIDTH).map(fn))));
    tick?.(Math.min(i + WIDTH, items.length), items.length);
  }
  return out;
}

async function loadCalls(rpc, address, fromBlock, head, notes, tell = () => {}) {
  const SCAN = 2000; // read whole blocks when the range is this short
  const MAX_REQUESTS = 300;
  const MAX_CALLS = 2000;
  const MIN_LOG_RANGE = 10;
  let start = fromBlock;
  const hashes = [];
  const seen = new Set();
  const span = head - start + 1;
  let logsWork = true;
  let size = Math.min(span, 50000);
  let requests = 0;
  // Providers cap eth_getLogs ranges differently, so start wide and halve on refusal. Walk
  // back from the head, so that if the request budget runs out it is the oldest part that
  // is left unread.
  let hi = head;
  const batches = [];
  const early = new Set();
  const tooMany = (n, lo) =>
    fatal(`More than ${n.toLocaleString('en-US')} transactions touch this address in blocks ${lo}–${head}. That is more than one launch produces, so this is probably not a launch contract. To audit it anyway, give a start block close to the launch.`);
  while (hi >= start) {
    const lo = Math.max(start, hi - size + 1);
    if (++requests > MAX_REQUESTS) {
      notes.push(`The range was too long to read in ${MAX_REQUESTS} requests; blocks before ${hi + 1} were not read. Pass a start block to narrow it.`);
      start = hi + 1;
      break;
    }
    try {
      tell(`Reading logs… blocks ${lo.toLocaleString('en-US')}–${hi.toLocaleString('en-US')} (request ${requests} of at most ${MAX_REQUESTS})`);
      const logs = await rpc.call('eth_getLogs', [{ address, fromBlock: hex(lo), toBlock: hex(hi) }]);
      batches.unshift(logs);
      for (const log of logs) early.add(log.transactionHash);
      // Stop as soon as it is clear this is not one launch, rather than reading on for minutes.
      if (early.size > MAX_CALLS) throw tooMany(MAX_CALLS, lo);
      hi = lo - 1;
    } catch (err) {
      if (err.fatal) throw err;
      // Free endpoints allow as little as 10 blocks a request, so narrow down to that.
      if (size > MIN_LOG_RANGE) {
        size = Math.max(MIN_LOG_RANGE, Math.floor(size / 4));
        continue;
      }
      logsWork = false;
      if (span > SCAN) throw new Error(`This RPC refuses eth_getLogs even for ${size} blocks (${err.message}). Use another endpoint, or pass a start block within ${SCAN} blocks of the end.`);
      notes.push('This RPC refuses eth_getLogs; the blocks were read directly instead.');
      break;
    }
  }
  if (logsWork) {
    for (const logs of batches) {
      for (const log of logs) {
        if (!seen.has(log.transactionHash)) {
          seen.add(log.transactionHash);
          hashes.push(log.transactionHash);
        }
      }
    }
  }
  // A call that emits no log is invisible to eth_getLogs. When the range is small enough,
  // read the blocks themselves as well.
  if (head - start + 1 <= SCAN) {
    const found = [];
    const numbers = [];
    for (let n = start; n <= head; n++) numbers.push(n);
    const blocks = await inBatches(
      numbers,
      (n) => rpc.call('eth_getBlockByNumber', [hex(n), true]),
      (done, all) => tell(`Reading blocks… ${done.toLocaleString('en-US')} of ${all.toLocaleString('en-US')}`),
    );
    for (const b of blocks) for (const tx of b?.transactions ?? []) if (tx.to && tx.to.toLowerCase() === address) found.push(tx.hash);
    for (const h of found) {
      if (!seen.has(h)) {
        seen.add(h);
        hashes.push(h);
      }
    }
  } else {
    notes.push(`The range is longer than ${SCAN} blocks, so only calls that emit a log were read.`);
  }
  if (hashes.length > MAX_CALLS) {
    throw tooMany(MAX_CALLS, start);
  }
  const stamps = new Map();
  const calls = [];
  let indirect = 0;
  let unread = 0;
  const fetched = await inBatches(
    hashes,
    async (hash) => {
      // A load-balanced endpoint now and then answers null for a transaction it has. Dropping
      // it would lose a bid or a reveal without a word, so ask again before giving up.
      let tx = null;
      let rc = null;
      for (let attempt = 0; attempt < 4 && (!tx || !rc); attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        tx = tx ?? (await rpc.call('eth_getTransactionByHash', [hash]));
        rc = rc ?? (await rpc.call('eth_getTransactionReceipt', [hash]));
      }
      return [hash, tx, rc];
    },
    (done, all) => tell(`Reading transactions… ${done.toLocaleString('en-US')} of ${all.toLocaleString('en-US')}`),
  );
  for (const [hash, tx, rc] of fetched) {
    if (!tx || !rc) {
      unread++;
      continue;
    }
    if (rc.status !== '0x1') continue;
    if (!tx.to || tx.to.toLowerCase() !== address) {
      indirect++;
      continue;
    }
    const block = Number(tx.blockNumber);
    if (!stamps.has(block)) {
      const b = await rpc.call('eth_getBlockByNumber', [tx.blockNumber, false]);
      stamps.set(block, Number(b.timestamp));
    }
    const data = tx.input.slice(10);
    const words = [];
    if (data.length % 64 === 0) for (let i = 0; i < data.length; i += 64) words.push('0x' + data.slice(i, i + 64));
    const logWords = new Set();
    for (const log of rc.logs) {
      if (log.address.toLowerCase() !== address) continue;
      for (const t of log.topics.slice(1)) logWords.add(t);
      const d = log.data.slice(2);
      for (let i = 0; i + 64 <= d.length; i += 64) logWords.add('0x' + d.slice(i, i + 64));
    }
    calls.push({
      hash,
      from: tx.from.toLowerCase(),
      block,
      index: Number(tx.transactionIndex),
      time: stamps.get(block),
      value: BigInt(tx.value),
      nonce: Number(tx.nonce),
      sel: tx.input.slice(0, 10),
      words,
      logWords,
      fee: BigInt(rc.gasUsed) * BigInt(rc.effectiveGasPrice ?? tx.gasPrice ?? '0x0'),
    });
  }
  calls.sort((a, b) => a.block - b.block || a.index - b.index);
  if (indirect) notes.push(`${indirect} transaction(s) reached the launch through another contract and were not analysed.`);
  calls.unread = unread;
  return calls;
}

async function findDeployBlock(rpc, address, head, tell = () => {}) {
  try {
    let lo = 0;
    let hi = head;
    while (lo < hi) {
      tell(`Finding the deployment block… within ${(hi - lo).toLocaleString('en-US')} blocks`);
      const mid = Math.floor((lo + hi) / 2);
      const code = await rpc.call('eth_getCode', [address, hex(mid)]);
      if (code && code !== '0x') hi = mid;
      else lo = mid + 1;
    }
    return lo;
  } catch (err) {
    if (err.fatal) throw err;
    return null;
  }
}

// A proxy keeps its logic, and so its constants, at another address: the EIP-1967 slot, or the
// address inside an EIP-1167 minimal proxy.
const EIP1967_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
async function implementationsOf(rpc, address, code) {
  const found = [];
  const minimal = /^0x363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3$/i.exec(code);
  if (minimal) found.push('0x' + minimal[1].toLowerCase());
  try {
    const slot = await rpc.call('eth_getStorageAt', [address, EIP1967_SLOT, 'latest']);
    if (slot && BigInt(slot) !== 0n) found.push('0x' + slot.slice(-40).toLowerCase());
  } catch {
    // An endpoint that refuses the read leaves the proxy's own code as the only source.
  }
  return found.filter((a) => a !== address);
}

// A reveal may open several bids at once: reveal(uint256[] values, bool[] fake, bytes32[] secrets).
// In calldata that is a head of offsets and, behind it, each array as a length and its
// elements. Return one virtual call per bid, or null when the call is not shaped like that.
const MAX_BATCH = 64;
export function unbatch(call) {
  const w = call.words.map((x) => BigInt(x));
  const n = w.length;
  const isOffset = (i) => w[i] % 32n === 0n && w[i] / 32n > BigInt(i) && w[i] / 32n < BigInt(n);
  const first = w.findIndex((_, i) => isOffset(i));
  if (first < 0) return null;
  const head = Number(w[first] / 32n);
  const arrays = [];
  const fixed = [];
  let end = head;
  for (let i = 0; i < head; i++) {
    if (!isOffset(i) || Number(w[i] / 32n) !== end) {
      fixed.push(call.words[i]);
      continue;
    }
    const length = Number(w[end] > BigInt(MAX_BATCH) ? -1n : w[end]);
    if (length < 1) return null;
    // Calldata may stop short. The EVM reads the missing bytes as zero, and so does Tell.
    const items = call.words.slice(end + 1, end + 1 + length);
    while (items.length < length) items.push('0x' + '0'.repeat(64));
    arrays.push(items);
    end += 1 + length;
  }
  if (arrays.length < 2 || end < n || arrays.some((a) => a.length !== arrays[0].length)) return null;
  return arrays[0].map((_, j) => ({ ...call, words: [...fixed, ...arrays.map((a) => a[j])], batchIndex: j, batchSize: arrays[0].length }));
}

// Try to explain a call as the opening of an earlier commitment: hash its arguments, in every
// order, with and without the sender, the contract and the chain id, and look for the result
// among the commitments already on chain.
function matchReveal(call, pool, address, chainId) {
  const n = call.words.length;
  if (n === 0 || n > 4) return null;
  const args = call.words.map((w) => fromHex(w));
  const ctx = { S: word(call.from), K: word(address), H: word(chainId) };
  const packed = { S: fromHex(call.from), K: fromHex(address), H: ctx.H };
  // Every ordering of every non-empty subset of the arguments, longest first: a contract may
  // accept an argument and leave it out of the hash.
  const orders = orderedSubsets(args.map((_, i) => i))
    .filter((o) => o.length)
    .sort((a, b) => b.length - a.length);
  for (const order of orders) {
    const body = order.map((i) => args[i]);
    for (const context of CONTEXT_ORDERS) {
      for (const position of ['suffix', 'prefix']) {
        for (const pack of [false, true]) {
          if (pack && !context.includes('S') && !context.includes('K')) continue;
          const extra = context.map((c) => (pack ? packed[c] : ctx[c]));
          const bytes = concat(position === 'suffix' ? [...body, ...extra] : [...extra, ...body]);
          const digest = toHex(keccak256(bytes));
          const hit = pool.get(digest);
          if (hit) return { commitment: digest, hit, scheme: { order, context, position, pack } };
        }
        // abi.encodePacked writes a bool as one byte: the layout of the BlindAuction in the
        // Solidity documentation, keccak256(abi.encodePacked(value, fake, secret)).
        const small = order.filter((i) => BigInt(call.words[i]) <= 1n);
        if (small.length && order.length > 1) {
          // A zero may be the flag or a zero secret, so try every choice of which ones are bools.
          for (let mask = 1; mask < 1 << small.length; mask++) {
            const flags = small.filter((_, k) => mask & (1 << k));
            const narrow = order.map((i) => (flags.includes(i) ? args[i].slice(31) : args[i]));
            const extra = context.map((c) => packed[c]);
            const digest = toHex(keccak256(concat(position === 'suffix' ? [...narrow, ...extra] : [...extra, ...narrow])));
            const hit = pool.get(digest);
            if (hit) return { commitment: digest, hit, scheme: { order, context, position, pack: true, flags } };
          }
        }
      }
    }
  }
  return null;
}

// Constants a contract may mix into its commitment: a version string, a type hash. They are
// not in any call, but they are in the code, as the operand of a PUSH or as plain bytes.
const printable = (bytes) => bytes.length >= 3 && bytes.every((b) => b >= 0x20 && b < 0x7f);
const MAX_CONSTANTS = 160;

export function constantsOf(codeHex) {
  const code = fromHex(codeHex);
  const words = new Map();
  const strings = new Map();
  const addString = (bytes) => {
    if (bytes.length <= 64 && printable(bytes) && strings.size < MAX_CONSTANTS) strings.set(String.fromCharCode(...bytes), bytes);
  };
  for (let i = 0; i < code.length; i++) {
    const op = code[i];
    if (op < 0x60 || op > 0x7f) continue;
    const n = op - 0x5f;
    const operand = code.slice(i + 1, i + 1 + n);
    i += n;
    if (operand.length !== n) break;
    // The optimizer stores a constant with trailing zero bits as a shorter number and a shift:
    // PUSH9 x, PUSH1 0xb9, SHL is the string "sealed-v2", which appears nowhere as bytes.
    if (code[i + 1] === 0x60 && code[i + 3] === 0x1b) {
      const shifted = (BigInt(toHex(operand)) << BigInt(code[i + 2])) & ((1n << 256n) - 1n);
      const full = word(shifted);
      if (looksHashed(toHex(full)) && words.size < MAX_CONSTANTS) words.set(toHex(full), full);
      let stop = full.length;
      while (stop > 0 && full[stop - 1] === 0) stop--;
      addString(full.slice(0, stop));
    }
    if (n === 32 && looksHashed(toHex(operand)) && words.size < MAX_CONSTANTS) words.set(toHex(operand), operand);
    // A short string literal is pushed left-aligned, padded with zeros on the right.
    let end = operand.length;
    while (end > 0 && operand[end - 1] === 0) end--;
    addString(operand.slice(0, end));
  }
  // Longer strings sit in the code as data.
  let start = -1;
  for (let i = 0; i <= code.length; i++) {
    const ok = i < code.length && code[i] >= 0x20 && code[i] < 0x7f;
    if (ok && start < 0) start = i;
    if (!ok && start >= 0) {
      if (i - start >= 6) addString(code.slice(start, i));
      start = -1;
    }
  }
  return { words: [...words.values()], strings: [...strings.values()] };
}

const CONTEXT_PAIRS = [[], ['H'], ['K'], ['H', 'K'], ['K', 'H']];
const MAX_GENERAL_ARGS = 8;

// The wider search, for the layouts real launches use: an optional constant first, then the
// chain id and the contract in either order, then the call's arguments in their own order
// with the sender anywhere among them, then whatever of chain id and contract is left.
// For example keccak256(abi.encode("sealed-v2", block.chainid, address(this), msg.sender, amount, salt)).
// A string constant is encoded as Solidity does it: an offset in its place, the text at the end.
function matchRevealWide(call, pool, address, chainId, constants, known, budget) {
  const n = call.words.length;
  if (n === 0 || n > MAX_GENERAL_ARGS) return null;
  const args = call.words.map((w) => fromHex(w));
  const ctx = { S: word(call.from), K: word(address), H: word(chainId) };
  const tryParts = (parts) => {
    const head = [];
    let tail = null;
    for (const p of parts) {
      if (p.t === 'arg') head.push(args[p.i]);
      else if (p.t === 'C' && p.string) {
        head.push(null); // the offset, once the head's length is known
        const padded = new Uint8Array(Math.ceil(p.bytes.length / 32) * 32);
        padded.set(p.bytes);
        tail = concat([word(BigInt(p.bytes.length)), padded]);
      } else if (p.t === 'C') head.push(p.bytes);
      else head.push(ctx[p.t]);
    }
    if (budget.left-- <= 0) return null;
    const filled = head.map((h) => h ?? word(BigInt(head.length * 32)));
    const digest = toHex(keccak256(concat(tail ? [...filled, tail] : filled)));
    const hit = pool.get(digest);
    return hit ? { digest, hit } : null;
  };
  const asScheme = (parts, digest, hit) => ({
    commitment: digest,
    hit,
    scheme: {
      order: parts.filter((p) => p.t === 'arg').map((p) => p.i),
      context: parts.filter((p) => 'SKH'.includes(p.t)).map((p) => p.t),
      position: 'wide',
      pack: false,
      parts,
    },
  });
  // A layout that opened one commitment opens the next at once.
  for (const parts of known) {
    if (parts.some((p) => p.t === 'arg' && p.i >= n)) continue;
    const got = tryParts(parts);
    if (got) return asScheme(parts, got.digest, got.hit);
  }
  const firsts = [
    null,
    ...constants.strings.map((bytes) => ({ t: 'C', string: true, bytes, label: JSON.stringify(String.fromCharCode(...bytes)) })),
    ...constants.words.map((bytes) => ({ t: 'C', bytes, label: `constant ${short(toHex(bytes))}` })),
    ...[1n, 2n, 3n].map((v) => ({ t: 'C', bytes: word(v), label: `${v}` })),
  ];
  // Longest selections of the arguments first: a contract may take an argument it does not hash.
  const masks = [];
  for (let m = 1; m < 1 << n; m++) masks.push(m);
  const bits = (m) => m.toString(2).replace(/0/g, '').length;
  masks.sort((a, b) => bits(b) - bits(a));
  for (const mask of masks) {
    const picked = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) picked.push({ t: 'arg', i });
    for (let at = -1; at <= picked.length; at++) {
      const body = at < 0 ? picked : [...picked.slice(0, at), { t: 'S' }, ...picked.slice(at)];
      for (const pre of CONTEXT_PAIRS) {
        for (const post of CONTEXT_PAIRS) {
          if (post.some((c) => pre.includes(c))) continue;
          const middle = [...pre.map((t) => ({ t })), ...body, ...post.map((t) => ({ t }))];
          for (const first of firsts) {
            const parts = first ? [first, ...middle] : middle;
            const got = tryParts(parts);
            if (got) {
              known.push(parts);
              return asScheme(parts, got.digest, got.hit);
            }
          }
        }
      }
    }
  }
  return null;
}

function describeScheme(scheme, roles) {
  if (scheme.parts) {
    const names = scheme.parts.map((p) => (p.t === 'arg' ? (p.i === roles.amount ? 'amount' : roles.salts.includes(p.i) ? 'salt' : `arg${p.i}`) : p.t === 'C' ? p.label : CONTEXT_LABEL[p.t]));
    return `keccak256(abi.encode(${names.join(', ')}))`;
  }
  const body = scheme.order.map((i) => (i === roles.amount ? 'amount' : scheme.flags?.includes(i) ? 'flag' : roles.salts.includes(i) ? 'salt' : `arg${i}`));
  const extra = scheme.context.map((c) => CONTEXT_LABEL[c]);
  const parts = scheme.position === 'suffix' ? [...body, ...extra] : [...extra, ...body];
  return `keccak256(abi.${scheme.pack ? 'encodePacked' : 'encode'}(${parts.join(', ')}))`;
}

function rolesOf(call, hashed = null) {
  const values = call.words.map((w) => BigInt(w));
  let candidates = values.map((v, i) => i).filter((i) => values[i] > 0n && values[i] < AMOUNT_MAX);
  // The bid is one of the arguments the commitment hashes. An argument outside the hash, such
  // as the id of the round, is never the amount, however large it is.
  if (hashed && candidates.some((i) => hashed.includes(i))) candidates = candidates.filter((i) => hashed.includes(i));
  let amount = -1;
  const logged = candidates.filter((i) => call.logWords.has(call.words[i]));
  const pool = logged.length ? logged : candidates;
  for (const i of pool) if (amount < 0 || values[i] > values[amount]) amount = i;
  // A salt is a secret-looking word. Only when a call has none is every other argument taken
  // as the salt (a counter, a small number); otherwise the rest are plain arguments such as a
  // round id or a price limit.
  const rest = values.map((_, i) => i).filter((i) => i !== amount);
  const secret = rest.filter((i) => looksHashed(call.words[i]));
  return { amount, salts: secret.length ? secret : rest };
}

// Search a list of candidate preimage layouts over a grid of amounts (and, where the layout
// has a short salt, over that salt) for the commitments on chain.
async function search({ targets, layouts, bound, budget, address, chainId, onProgress }) {
  const found = new Map();
  const out = new Uint8Array(32);
  let hashes = 0;
  let space = null;
  const fixed = { K: word(address), H: word(chainId) };
  const started = Date.now();
  for (const layout of layouts) {
    const perSender = layout.tokens.includes('S');
    const saltRange = layout.tokens.includes('s') ? layout.saltRange : 1;
    const groups = perSender ? targets.map((t) => [t]) : [targets];
    let step = 10n ** 15n;
    let count = Number(bound / step);
    const per = () => count * saltRange * groups.length;
    while (count > 20000 || per() > budget) {
      step *= 10n;
      count = Number(bound / step);
    }
    // Two sets of candidates: a fine grid up to the bound, and, where no salt multiplies the
    // work, round numbers at any scale (up to three significant digits), which covers bids
    // counted in tokens rather than in the native coin.
    const amounts = [];
    for (let i = 1; i <= count; i++) amounts.push(step * BigInt(i));
    if (saltRange === 1) for (const a of ROUND) amounts.push(a);
    if (!amounts.length) continue;
    const buf = new Uint8Array(32 * layout.tokens.length + (layout.tail ? layout.tail.length : 0));
    const at = (token) => 32 * layout.tokens.indexOf(token);
    if (layout.tail) buf.set(layout.tail, 32 * layout.tokens.length);
    if (layout.fixed) buf.set(layout.fixed, at('C'));
    for (const token of ['K', 'H']) if (layout.tokens.includes(token)) buf.set(fixed[token], at(token));
    for (const group of groups) {
      if (perSender) buf.set(word(group[0].from), at('S'));
      const wanted = new Map();
      for (const t of group) {
        const b = fromHex(t.commitment);
        const k = (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
        if (!wanted.has(k)) wanted.set(k, []);
        wanted.get(k).push(t);
      }
      const aOff = at('a');
      const sOff = layout.tokens.includes('s') ? at('s') : -1;
      for (const amount of amounts) {
        buf.set(word(amount), aOff);
        for (let s = 0; s < saltRange; s++) {
          if (sOff >= 0) {
            buf[sOff + 31] = s & 0xff;
            buf[sOff + 30] = (s >>> 8) & 0xff;
          }
          keccak256(buf, out);
          hashes++;
          const k = (out[0] << 24) | (out[1] << 16) | (out[2] << 8) | out[3];
          const maybe = wanted.get(k);
          if (maybe) {
            const digest = toHex(out);
            for (const t of maybe) if (t.commitment === digest) found.set(t.commitment, { amount, salt: sOff >= 0 ? s : null });
          }
        }
        if (hashes % 4096 < saltRange && onProgress) {
          await new Promise((r) => setTimeout(r));
          onProgress(hashes);
        }
      }
    }
    if (found.size) {
      space = { layout, step, count, saltRange, round: saltRange === 1 ? ROUND.length : 0 };
      break;
    }
  }
  return { found, hashes, ms: Date.now() - started, space };
}

// 1..999 times every power of ten up to 1e30.
const ROUND = [];
for (let k = 0n; k <= 30n; k++) for (let m = 1n; m <= 999n; m++) ROUND.push(m * 10n ** k);

const tokenLabel = { a: 'amount', s: 'salt', S: 'msg.sender', K: 'address(this)', H: 'block.chainid' };
const layoutText = (layout) => `keccak256(abi.encode(${layout.tokens.map((t) => (t === 'C' ? layout.label : tokenLabel[t])).join(', ')}))`;

const LIBRARY = [
  { tokens: ['a'] },
  { tokens: ['a', 'S'] },
  { tokens: ['S', 'a'] },
  { tokens: ['a', 'K'] },
  { tokens: ['a', 'S', 'K'] },
  { tokens: ['a', 'S', 'K', 'H'] },
  { tokens: ['a', 's'], saltRange: 256 },
  { tokens: ['a', 's', 'S'], saltRange: 256 },
  { tokens: ['a', 's', 'S', 'K', 'H'], saltRange: 256 },
];

/**
 * Audit one launch.
 * @param rpc      anything with `call(method, params)`
 * @param address  the launch contract
 * @param opts.at        read the chain as of this block (default: latest)
 * @param opts.from      first block to read (default: the deployment block)
 * @param opts.budget    most hashes to spend on one search layout (default 600,000)
 * @param opts.symbol    name of the native coin in the report
 */
export async function audit(rpc, addressInput, opts = {}) {
  const address = addressInput.toLowerCase();
  const notes = [];
  // `onStatus` receives one line of text for each step; it may throw to cancel the audit.
  const tell = opts.onStatus ?? (() => {});
  const chainId = BigInt(await rpc.call('eth_chainId', []));
  const head = opts.at ?? Number(await rpc.call('eth_blockNumber', []));
  let code;
  try {
    code = await rpc.call('eth_getCode', [address, hex(head)]);
  } catch {
    code = await rpc.call('eth_getCode', [address, 'latest']); // the RPC keeps no past state
  }
  if (!code || code === '0x') throw new Error(`No contract at ${address} as of block ${head}.`);
  let from = opts.from;
  if (from === undefined) {
    const deployed = await findDeployBlock(rpc, address, head, tell);
    if (deployed === null) {
      from = Math.max(0, head - 4999);
      notes.push('The RPC keeps no history, so the deployment block is unknown; the last 5,000 blocks were read.');
    } else from = deployed;
  }
  const symbol = opts.symbol ?? (chainId === 56n ? 'BNB' : chainId === 97n ? 'tBNB' : 'test BNB');
  const fmt = (wei) => `${formatAmount(wei)} ${symbol}`;
  // A bid larger than any deposit is not counted in the native coin (it is a token amount),
  // so it is shown as plain units.
  let largestDeposit = 0n;
  const fmtBid = (v) => `${formatAmount(v)} ${v <= largestDeposit ? symbol : 'units'}`;

  const calls = await loadCalls(rpc, address, from, head, notes, tell);

  // Pass 1: walk the calls in order. A call either opens an earlier commitment or, if it
  // carries a high-entropy word, is taken as a new commitment.
  const pool = new Map(); // commitment word -> [{ from, call }]
  const commits = [];
  const reveals = [];
  // The wider search is worth its hashes only on a call that could be a reveal: one that comes
  // after a commitment by the same sender, and carries a secret-looking word or several arguments.
  const constants = constantsOf(code);
  for (const implementation of await implementationsOf(rpc, address, code)) {
    try {
      const more = constantsOf(await rpc.call('eth_getCode', [implementation, 'latest']));
      constants.words.push(...more.words);
      constants.strings.push(...more.strings);
      notes.push(`The address is a proxy; constants were also read from its implementation ${implementation}.`);
    } catch {
      // Without the implementation's code only layouts with no constant can be recognised.
    }
  }
  // A version string or an id may also be kept in storage instead of in the code. Read the
  // first slots: a short string sits left-aligned with twice its length in the last byte.
  const STORAGE_SLOTS = 16;
  if (calls.length) {
    const slots = await inBatches([...Array(STORAGE_SLOTS).keys()], async (slot) => {
      try {
        return await rpc.call('eth_getStorageAt', [address, hex(slot), 'latest']);
      } catch {
        return null;
      }
    });
    for (const value of slots) {
      if (!value || BigInt(value) === 0n) continue;
      const bytes = fromHex(value);
      const length = bytes[31] / 2;
      if (bytes[31] % 2 === 0 && length >= 3 && length <= 31 && printable(bytes.slice(0, length)) && bytes.slice(length, 31).every((b) => b === 0)) constants.strings.push(bytes.slice(0, length));
      else constants.words.push(bytes);
    }
  }
  const knownLayouts = [];
  let wideTries = 0;
  const MAX_WIDE_TRIES = 24;
  const wideBudget = { left: 2_000_000 }; // hashes, a few seconds of work
  const committers = new Set();
  let batched = false;
  for (const call of calls) {
    let match = matchReveal(call, pool, address, chainId);
    if (!match && committers.has(call.from) && (knownLayouts.length || wideTries < MAX_WIDE_TRIES) && call.words.length >= 2) {
      wideTries++;
      match = matchRevealWide(call, pool, address, chainId, constants, knownLayouts, wideBudget);
    }
    if (match) {
      reveals.push({ call, ...match });
      continue;
    }
    // Several bids opened in one call: try each element as a reveal of its own.
    const parts = committers.has(call.from) ? unbatch(call) : null;
    if (parts) {
      const opened = parts.map((part) => ({ part, match: matchReveal(part, pool, address, chainId) })).filter((x) => x.match);
      if (opened.length) {
        for (const x of opened) reveals.push({ call: x.part, ...x.match });
        batched = true;
        continue;
      }
    }
    const high = call.words.find(looksHashed);
    if (!high) continue;
    const entry = { from: call.from, call, commitment: high };
    committers.add(call.from);
    commits.push(entry);
    if (!pool.has(high)) pool.set(high, []);
    pool.get(high).push(entry);
  }

  if (batched) notes.push('Reveals open several bids in one call; each element was matched to its commitment on its own.');
  // The commit function is the one whose words were opened; before any reveal, the first
  // function that carried a high-entropy word.
  const opened = new Set(reveals.map((r) => r.commitment));
  let commitSel = null;
  for (const c of commits) if (opened.has(c.commitment)) commitSel = c.call.sel;
  if (!commitSel && commits.length) commitSel = commits[0].call.sel;
  const bids = commits.filter((c) => c.call.sel === commitSel);

  // The scheme, once any reveal has taught it.
  let scheme = null;
  let roles = null;
  let saltBits = null;
  if (reveals.length) {
    scheme = reveals[0].scheme;
    roles = rolesOf(reveals[0].call, scheme.order);
    // Only arguments that are actually hashed count as salt.
    roles.salts = roles.salts.filter((i) => scheme.order.includes(i));
    roles.ignored = reveals[0].call.words.length - scheme.order.length;
    saltBits = roles.salts.length ? 0 : null;
    for (const r of reveals) {
      const rr = rolesOf(r.call, r.scheme.order);
      r.amountIndex = rr.amount;
      r.amount = rr.amount >= 0 ? BigInt(r.call.words[rr.amount]) : null;
      r.saltBits = null;
      for (const i of rr.salts) {
        if (!r.scheme.order.includes(i)) continue;
        const bits = bitLength(BigInt(r.call.words[i]));
        r.saltBits = Math.max(r.saltBits ?? 0, bits);
        saltBits = Math.max(saltBits ?? 0, bits);
      }
    }
  }
  // One address may bid several times, so a reveal belongs to the commitment it opens, not to
  // the address alone.
  const revealBy = new Map(); // "commitment|bidder" and "commitment" -> reveal
  for (const r of reveals) {
    revealBy.set(`${r.commitment}|${r.call.from}`, r);
    if (!revealBy.has(r.commitment)) revealBy.set(r.commitment, r);
  }
  const revealOf = (commitment, bidder) => revealBy.get(`${commitment}|${bidder}`) ?? revealBy.get(commitment);

  const bidders = bids.map((b) => {
    const r = revealOf(b.commitment, b.from);
    return {
      address: b.from,
      commitment: b.commitment,
      deposit: b.call.value,
      commitTx: b.call.hash,
      commitBlock: b.call.block,
      commitTime: b.call.time,
      nonceAtCommit: b.call.nonce,
      extra: b.call.words.filter((w) => w !== b.commitment),
      revealed: r && r.amount !== null ? r.amount : null,
      revealTx: r ? r.call.hash : null,
      recovered: null,
    };
  });

  for (const b of bidders) if (b.deposit > largestDeposit) largestDeposit = b.deposit;

  const findings = [];
  const passed = [];
  const unchecked = [];
  if (calls.unread) unchecked.push(`Completeness: the RPC returned nothing for ${calls.unread} transaction(s) named in the logs, after four tries. A bid or a reveal may be missing from this report; run it again or use another endpoint.`);
  const stats = { hashes: 0, ms: 0 };
  const selName = (s) => (NAMES[s] ? `${NAMES[s]} [${s}]` : `function ${s}`);
  const commitName = commitSel ? selName(commitSel) : null;

  if (bidders.length === 1 && !reveals.length) {
    notes.push('One call carries a hash-like word, which is not enough to call this a sealed-bid launch.');
    bidders.length = 0;
  }
  if (bidders.length && !reveals.length) {
    notes.push('No reveal has been seen yet, so it is not confirmed that these hash-like words are bid commitments.');
  }
  if (!bidders.length) {
    notes.push('No commitment was found. Tell analyses hash commit-reveal launches; this contract shows none in the blocks read.');
  }

  // 1. Can the commitment be reversed by trying amounts?
  if (bidders.length) {
    const deposits = bidders.map((b) => b.deposit).filter((d) => d > 0n);
    const bound = deposits.length ? deposits.reduce((a, b) => (a > b ? a : b)) : 10n * ETHER;
    let layouts = LIBRARY;
    let learned = false;
    let searchable = true;
    if (scheme) {
      learned = true;
      const body = scheme.order.map((i) => (i === roles.amount ? 'a' : 's'));
      let tokens = scheme.position === 'suffix' ? [...body, ...scheme.context] : [...scheme.context, ...body];
      const extra = {};
      if (scheme.parts) {
        // A layout learned by the wider search: the same tokens, in the order the contract
        // hashes them, with the constant in its place (and its text at the end, if a string).
        tokens = scheme.parts.map((p) => (p.t === 'arg' ? (p.i === roles.amount ? 'a' : 's') : p.t));
        const constant = scheme.parts.find((p) => p.t === 'C');
        if (constant) {
          extra.label = constant.label;
          if (constant.string) {
            const padded = new Uint8Array(Math.ceil(constant.bytes.length / 32) * 32);
            padded.set(constant.bytes);
            extra.fixed = word(BigInt(tokens.length * 32));
            extra.tail = concat([word(BigInt(constant.bytes.length)), padded]);
          } else extra.fixed = constant.bytes;
        }
      }
      const salts = tokens.filter((t) => t === 's').length;
      if (scheme.pack || salts > 1 || roles.amount < 0 || (salts === 1 && saltBits > 16)) searchable = false;
      else layouts = [{ tokens, saltRange: salts ? 1 << Math.max(saltBits, 8) : 1, ...extra }];
    }
    const budget = opts.budget ?? 600000;
    if (searchable) {
      const targets = bidders.map((b) => ({ from: b.address, commitment: b.commitment }));
      const result = await search({ targets, layouts, bound, budget, address, chainId, onProgress: opts.onProgress });
      stats.hashes = result.hashes;
      stats.ms = result.ms;
      if (result.found.size) {
        for (const b of bidders) {
          const hit = result.found.get(b.commitment);
          if (hit) b.recovered = hit;
        }
        const got = bidders.filter((b) => b.recovered);
        const confirmed = got.filter((b) => b.revealed !== null && b.revealed === b.recovered.amount).length;
        const { layout, step, count, saltRange, round } = result.space;
        const salted = layout.tokens.includes('s');
        findings.push({
          id: 'reversible-commitment',
          severity: 'High',
          title: salted ? 'The salt is too short to hide the amount' : 'The commitment is a hash of guessable values',
          location: commitName,
          condition: `Each commitment equals ${layoutText(layout)}${salted ? `, where the salt takes at most ${saltRange} values` : ''}. Every input other than the amount is public${salted ? ' or small enough to enumerate' : ''}.${roles && roles.ignored ? ` The reveal call takes ${roles.ignored} more argument(s) that the hash ignores.` : ''}`,
          impact: `An observer recovers the sealed amounts before the reveal phase by hashing candidate amounts. ${got.length} of ${bidders.length} bids were recovered from public data alone.`,
          fix: 'Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).',
          evidence: [
            `Search space: ${count.toLocaleString('en-US')} amounts (steps of ${fmt(step)} up to ${fmt(bound)})${round ? ` and ${round.toLocaleString('en-US')} round numbers of up to three significant digits` : ''}${salted ? ` × ${saltRange} salts` : ''}; ${result.hashes.toLocaleString('en-US')} hashes in ${result.ms} ms.`,
            ...got.map((b) => `${short(b.address)} bid ${fmtBid(b.recovered.amount)}${b.recovered.salt !== null ? ` (salt ${b.recovered.salt})` : ''}${b.revealed !== null ? (b.revealed === b.recovered.amount ? ' — matches the later reveal' : ' — differs from the later reveal') : ''}`),
            ...(confirmed ? [`${confirmed} recovered amount(s) were later confirmed by the bidder's own reveal.`] : []),
          ],
        });
      } else if (learned) {
        // The layout is known and holds no secret large enough to stop a search. Tell's own
        // grid missed these amounts, but the only unknown is the amount itself.
        const salted = saltBits !== null;
        findings.push({
          id: 'reversible-commitment',
          severity: 'High',
          title: salted ? 'The salt is too short to hide the amount' : 'The commitment has no secret input',
          location: commitName,
          condition: `The reveals show that each commitment is ${describeScheme(scheme, roles)}${salted ? `, with a salt of at most ${saltBits} bits` : ''}. Apart from the amount, every input is public${salted ? ' or small enough to enumerate' : ''}.`,
          impact: 'An observer who tries the right amounts recovers each bid before it is revealed. The amounts in this launch fall outside the grid Tell tries, so Tell did not recover them itself; a finer or better-informed search would.',
          fix: 'Include a 32-byte random salt that the bidder keeps until reveal: keccak256(abi.encode(amount, salt, msg.sender, address(this), block.chainid)).',
          evidence: [
            `Tell's search: ${result.hashes.toLocaleString('en-US')} hashes, steps of 0.001 ${symbol} up to ${fmt(bound)} and round numbers of up to three significant digits, no match.`,
            ...bidders.filter((b) => b.revealed !== null).map((b) => `${short(b.address)} revealed ${fmtBid(b.revealed)}, which is not on that grid`),
          ],
        });
      } else {
        passed.push(`Commitments resist a search of guessable amounts (${result.hashes.toLocaleString('en-US')} hashes over ${layouts.length} common layouts, steps of 0.001 ${symbol} up to ${fmt(bound)}, and round numbers of up to three significant digits). A bid off that grid would not be found; the layout is confirmed only after a reveal.`);
      }
    } else if (saltBits !== null && saltBits > 16) {
      passed.push(`Revealed salts carry up to ${saltBits} bits, too many to enumerate.`);
    }
    // The largest salt says what the contract allows; each bid is only as secret as its own.
    const weak = saltBits !== null && saltBits > 16 ? reveals.filter((r) => r.saltBits !== null && r.saltBits <= 16) : [];
    if (weak.length) {
      const sealedWith = (r) => bidders.filter((b) => b.commitment === r.commitment).length;
      const seen = new Set();
      const lines = [];
      for (const r of weak) {
        if (seen.has(r.commitment)) continue;
        seen.add(r.commitment);
        const n = sealedWith(r);
        lines.push(`${short(r.call.from)} revealed ${r.amount !== null ? fmtBid(r.amount) : 'a bid'} with a secret of ${r.saltBits} bits${n > 1 ? `; the same commitment ${short(r.commitment)} seals ${n} bids` : ''}`);
      }
      const bidsHit = bidders.filter((b) => seen.has(b.commitment)).length;
      findings.push({
        id: 'weak-secret',
        severity: 'Medium',
        title: 'Some bids were sealed with no real secret',
        location: commitName,
        condition: `${bidsHit} of ${bidders.length} bids were opened with a secret of at most 16 bits (zero, or a small number), while others used up to ${saltBits} bits. The contract accepts any secret.`,
        impact: 'A bid sealed this way can be read before the reveal by hashing candidate amounts with the few possible secrets. Reusing one secret also makes equal bids produce equal commitments, which shows on chain while bidding is open.',
        fix: 'Generate the secret from 32 random bytes in the client, and bind something unique to each bid (the bidder and a per-bid nonce) into the hash so that two bids never share a commitment.',
        evidence: lines,
      });
    }
    if (scheme && saltBits !== null && saltBits > 16 && saltBits < 80) {
      findings.push({
        id: 'short-salt',
        severity: 'Medium',
        title: 'Revealed salts are shorter than 80 bits',
        location: commitName,
        condition: `The largest salt revealed so far has ${saltBits} bits.`,
        impact: 'A salt of this size does not fall to the search Tell runs, but it is within reach of dedicated hardware.',
        fix: 'Generate the salt from 32 random bytes in the client.',
        evidence: [],
      });
    }
  }

  // 2. Does the deposit give the amount away?
  if (bidders.length) {
    const values = [...new Set(bidders.map((b) => b.deposit.toString()))];
    if (values.length > 1) {
      const revealed = bidders.filter((b) => b.revealed !== null);
      const exact = revealed.filter((b) => b.revealed === b.deposit).length;
      const proven = revealed.length > 0 && exact === revealed.length;
      findings.push({
        id: 'deposit-reveals-amount',
        severity: proven ? 'High' : 'Medium',
        title: proven ? 'The deposit is the bid' : 'Deposits differ per bidder',
        location: commitName,
        condition: `Bidders send different amounts with the commitment (${values.length} distinct values among ${bidders.length} bidders).`,
        impact: proven
          ? `The value field of each commit transaction states the sealed amount. All ${exact} revealed bids equal the deposit sent with them.`
          : 'A deposit bounds the bid from above and usually equals it. The commitment hides nothing the value field does not show.',
        fix: 'Take the same deposit from every bidder (the per-wallet maximum) and refund the difference at settlement.',
        evidence: bidders.map((b) => `${short(b.address)} deposited ${fmt(b.deposit)}${b.revealed !== null ? `, later revealed ${fmtBid(b.revealed)}` : ''}`),
      });
    } else {
      passed.push(
        bidders[0].deposit === 0n
          ? 'No native coin is sent with the commitment, so the value field says nothing about the bid. Token deposits are not compared.'
          : `Every bidder deposits the same amount (${fmt(bidders[0].deposit)}); the deposit says nothing about the bid.`,
      );
    }
  }

  // 3. Does the commit call carry the amount, or a bound on it, in the clear?
  if (bidders.length && bidders.every((b) => b.extra.length === bidders[0].extra.length) && bidders[0].extra.length) {
    for (let i = 0; i < bidders[0].extra.length; i++) {
      const vals = bidders.map((b) => BigInt(b.extra[i]));
      if (!vals.every((v) => v > 0n && v < AMOUNT_MAX)) continue;
      if (new Set(vals.map(String)).size < 2) continue;
      const revealed = bidders.filter((b) => b.revealed !== null);
      const equal = revealed.filter((b) => BigInt(b.extra[i]) === b.revealed).length;
      const bounds = revealed.filter((b) => BigInt(b.extra[i]) >= b.revealed).length;
      // A value the bidder sends again in the reveal, beside the amount, is a public label such
      // as a round id. A cap on the bid is stored at commit and is not sent twice.
      const repeated = revealed.filter((b) =>
        reveals.some((r) => r.call.from === b.address && r.call.words.some((w, k) => k !== r.amountIndex && BigInt(w) === BigInt(b.extra[i]))),
      ).length;
      // Two thirds is enough: a bid that reuses an opened commitment in another round counts
      // as revealed without a reveal call of its own.
      if (revealed.length && repeated * 3 >= revealed.length * 2) continue;
      // Before any reveal a small number cannot be told from a round id, so it is not a finding yet.
      if (!revealed.length && vals.every((v) => v < 65536n)) {
        unchecked.push(`Argument ${i + 2} of the commit call is a small number that differs between bids (${[...new Set(vals.map(String))].slice(0, 4).join(', ')}). It may be a round id or a bid in whole tokens; Tell can tell once a bid is revealed.`);
        continue;
      }
      const stored = [];
      for (const b of bidders.slice(0, 3)) {
        for (let slot = 0; slot < 16; slot++) {
          const key = toHex(keccak256(concat([word(b.address), word(slot)])));
          // Read as of the commit, so a value written later by the reveal is not mistaken for it.
          let v;
          try {
            v = await rpc.call('eth_getStorageAt', [address, key, hex(b.commitBlock)]);
          } catch {
            v = await rpc.call('eth_getStorageAt', [address, key, hex(head)]);
          }
          if (BigInt(v) === BigInt(b.extra[i])) stored.push({ bidder: b.address, slot, key });
        }
      }
      const proven = revealed.length > 0 && bounds === revealed.length;
      findings.push({
        id: 'plaintext-argument',
        severity: proven ? 'High' : 'Medium',
        title: 'A bid-sized value travels in the clear next to the commitment',
        location: commitName,
        condition: `Argument ${i + 2} of the commit call is an amount-like value that differs per bidder${stored.length ? `, and the contract keeps it in storage (mapping at slot ${stored[0].slot})` : ''}.`,
        impact: proven
          ? `The value bounds every revealed bid from above (${bounds} of ${revealed.length}) and equals it in ${equal}. Marking a variable private does not hide it: calldata and storage are public.`
          : 'An observer reads a per-bidder amount before the reveal phase. If it is a cap or the bid itself, the commitment hides nothing more.',
        fix: 'Do not take bid-dependent values at commit time. Enforce caps with the uniform deposit, or check them at reveal.',
        evidence: [
          ...bidders.map((b) => `${short(b.address)} sent ${fmtBid(BigInt(b.extra[i]))} in calldata${b.revealed !== null ? `, later revealed ${fmtBid(b.revealed)}` : ''}`),
          ...(stored.length ? [`eth_getStorageAt(${short(address)}, ${short(stored[0].key)}) returns the same value for ${short(stored[0].bidder)}.`] : []),
        ],
      });
    }
  }

  // 4. Is the commitment tied to the bidder?
  const owners = new Map();
  for (const b of bidders) {
    if (!owners.has(b.commitment)) owners.set(b.commitment, []);
    owners.get(b.commitment).push(b);
  }
  const copies = [...owners.values()].filter((g) => new Set(g.map((b) => b.address)).size > 1);
  const unbound = scheme && !scheme.context.includes('S');
  if (copies.length || unbound) {
    const replayed = copies.filter((g) => g.filter((b) => b.revealed !== null).length > 1);
    findings.push({
      id: 'copyable-commitment',
      severity: replayed.length ? 'High' : 'Medium',
      title: replayed.length ? 'A bid was copied and the copy was accepted' : copies.length ? 'The same commitment was submitted by more than one address' : 'Commitments are not tied to the bidder',
      location: commitName,
      condition: scheme
        ? `The commitment is ${describeScheme(scheme, roles)}. It does not include msg.sender.`
        : 'Two addresses submitted byte-identical commitments. A commitment that includes the sender cannot repeat.',
      impact: 'Anyone can resubmit a commitment they see in the mempool and replay the reveal once the original bidder opens it. The copier matches a bid without knowing it, which defeats sealing as a defence against copy-bidding.',
      fix: 'Include msg.sender in the committed hash and check it at reveal.',
      evidence: copies.map((g) => `${short(g[0].commitment)} was committed by ${g.map((b) => short(b.address)).join(' and ')}${g.every((b) => b.revealed !== null) ? `; both revealed ${fmtBid(g[0].revealed)}` : ''}`),
    });
  } else if (scheme) {
    passed.push(`The commitment includes msg.sender, so a copied commitment cannot be opened by the copier (${describeScheme(scheme, roles)}).`);
  } else if (bidders.length) {
    unchecked.push('Whether a commitment is tied to its bidder: the hash layout is unknown until someone reveals.');
  }

  // 5. What does it cost to commit and never reveal?
  if (bidders.length) {
    // An address is silent only if none of its commitments was opened. Its deposits are added
    // up, because a refund pays them back together.
    const byAddress = new Map();
    for (const b of bidders) {
      if (!byAddress.has(b.address)) byAddress.set(b.address, { address: b.address, deposit: 0n, commitBlock: b.commitBlock, opened: false });
      const entry = byAddress.get(b.address);
      entry.deposit += b.deposit;
      entry.commitBlock = Math.max(entry.commitBlock, b.commitBlock);
      if (revealOf(b.commitment, b.address)) entry.opened = true;
    }
    const silent = [...byAddress.values()].filter((b) => !b.opened);
    // Before any reveal has been matched, a later call with arguments may be a reveal whose
    // layout Tell could not rebuild. Calling its sender "silent" would be a guess.
    const unread = reveals.length
      ? []
      : calls.filter((c) => c.sel !== commitSel && c.words.length >= 2 && silent.some((b) => b.address === c.from && c.block > b.commitBlock));
    const exits = [];
    let historyMissing = false;
    for (const b of unread.length ? [] : silent) {
      // A call that pays in is not a way out.
      const later = calls.filter((c) => c.from === b.address && c.block > b.commitBlock && c.sel !== commitSel && c.value === 0n);
      for (const c of later) {
        try {
          const before = BigInt(await rpc.call('eth_getBalance', [b.address, hex(c.block - 1)]));
          const after = BigInt(await rpc.call('eth_getBalance', [b.address, hex(c.block)]));
          const others = calls.filter((x) => x.from === b.address && x.block === c.block).length;
          if (others !== 1) continue;
          const refund = after - before + c.fee;
          // Without a deposit there is nothing to forfeit, and a loss says nothing about a refund.
          if (b.deposit > 0n && refund >= 0n) exits.push({ bidder: b, call: c, refund });
        } catch {
          historyMissing = true;
        }
      }
    }
    const free = exits.filter((e) => e.bidder.deposit > 0n && e.refund >= e.bidder.deposit);
    if (unread.length) {
      const sels = [...new Set(unread.map((c) => c.sel))];
      unchecked.push(`The cost of not revealing: ${unread.length} later call(s) by bidders (${sels.map(selName).join(', ')}) carry arguments and may be reveals, but no hash of them matched a commitment, so Tell cannot say who stayed silent.`);
    } else if (free.length) {
      findings.push({
        id: 'free-option',
        severity: 'Medium',
        title: 'A bidder who never reveals loses nothing',
        location: selName(free[0].call.sel),
        condition: 'A bidder who committed and did not reveal received the whole deposit back.',
        impact: 'Reveals are public as they land. A bidder can wait, read every other bid, and then either reveal or walk away at no cost. The last mover holds a free option on the outcome, and can pull demand to change the clearing result.',
        fix: 'Forfeit all or part of the deposit when a commitment is not opened, or reveal all bids in one step (threshold decryption, or a batch reveal by a committee).',
        evidence: free.map((e) => `${short(e.bidder.address)} committed ${fmt(e.bidder.deposit)}, did not reveal, and received ${fmt(e.refund)} back in ${short(e.call.hash)}`),
      });
    } else if (exits.length) {
      const e = exits[0];
      const kept = e.bidder.deposit - e.refund;
      passed.push(`A bidder who did not reveal forfeited ${fmt(kept)} of a ${fmt(e.bidder.deposit)} deposit, so withholding has a cost.`);
    } else if (historyMissing) {
      unchecked.push('The cost of not revealing: the RPC keeps no past balances.');
    } else {
      unchecked.push('The cost of not revealing: no bidder has yet committed, stayed silent and settled.');
    }
  }

  // Residual: what any commit-reveal launch shows, however well it is built.
  const residual = [];
  if (bidders.length) {
    const firstBid = new Map();
    for (const b of bidders) if (!firstBid.has(b.address)) firstBid.set(b.address, b);
    const withHistory = [...firstBid.values()].filter((b) => b.nonceAtCommit > 0).length;
    const blocks = bidders.map((b) => b.commitBlock);
    const n = firstBid.size;
    residual.push(`Participation is public: ${n} address${n === 1 ? '' : 'es'} committed${bidders.length > n ? ` ${bidders.length} bids` : ''}, and the count is visible while bidding is open.`);
    residual.push(
      withHistory
        ? `${withHistory} of ${n} bidding addresses had sent transactions before, which links the bid to that history.`
        : 'No bidding address had sent a transaction before. A fresh address still has a funding source, which Tell does not trace.',
    );
    residual.push(`Commit times are public (blocks ${Math.min(...blocks)}–${Math.max(...blocks)}). Timing can single out a bidder who is known to act at a given moment.`);
    if (reveals.length) residual.push('After the reveal phase every amount is public and tied to its address. This design seals bids only until then.');
  }

  const order = { High: 0, Medium: 1, Low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  const blocking = findings.filter((f) => f.severity === 'High').length;
  const medium = findings.filter((f) => f.severity === 'Medium').length;
  const headBlock = await rpc.call('eth_getBlockByNumber', [hex(head), false]);

  return {
    address,
    chainId: chainId.toString(),
    symbol,
    bidSymbol: bidders.some((b) => (b.revealed ?? 0n) > largestDeposit || (b.recovered ? b.recovered.amount : 0n) > largestDeposit) ? 'units' : symbol,
    fromBlock: from,
    block: head,
    blockTime: Number(headBlock.timestamp),
    calls: calls.length,
    phase: !bidders.length ? 'no commitments' : reveals.length ? 'revealing or settled' : 'sealed',
    functions: [...new Set(calls.map((c) => c.sel))].map((s) => ({
      selector: s,
      name: NAMES[s] ?? null,
      calls: calls.filter((c) => c.sel === s).length,
      role: s === commitSel ? 'commit' : reveals.some((r) => r.call.sel === s) ? 'reveal' : 'other',
    })),
    scheme: scheme ? describeScheme(scheme, roles) : null,
    saltBits,
    bidders: bidders.map((b) => ({
      address: b.address,
      commitment: b.commitment,
      deposit: b.deposit.toString(),
      commitTx: b.commitTx,
      revealed: b.revealed === null ? null : b.revealed.toString(),
      recovered: b.recovered ? b.recovered.amount.toString() : null,
    })),
    findings,
    passed,
    unchecked,
    residual,
    notes,
    stats,
    verdict: {
      pass: bidders.length > 0 && blocking === 0 && medium === 0,
      high: blocking,
      medium,
      text: !bidders.length
        ? 'Not applicable'
        : blocking
          ? 'Fail'
          : medium
            ? 'Fail unless each Medium finding is accepted in writing'
            : unchecked.length
              ? 'Pass so far'
              : 'Pass',
    },
  };
}
