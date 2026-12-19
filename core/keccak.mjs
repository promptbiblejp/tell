// Keccak-256, written out here so the auditor has no dependencies and runs unchanged in a
// browser and in Node. Lanes are kept as pairs of 32-bit halves: s[2i] is the low half of
// lane i, s[2i+1] the high half.

const RC = new Uint32Array([
  0x00000001, 0x00000000, 0x00008082, 0x00000000, 0x0000808a, 0x80000000, 0x80008000, 0x80000000,
  0x0000808b, 0x00000000, 0x80000001, 0x00000000, 0x80008081, 0x80000000, 0x00008009, 0x80000000,
  0x0000008a, 0x00000000, 0x00000088, 0x00000000, 0x80008009, 0x00000000, 0x8000000a, 0x00000000,
  0x8000808b, 0x00000000, 0x0000008b, 0x80000000, 0x00008089, 0x80000000, 0x00008003, 0x80000000,
  0x00008002, 0x80000000, 0x00000080, 0x80000000, 0x0000800a, 0x00000000, 0x8000000a, 0x80000000,
  0x80008081, 0x80000000, 0x00008080, 0x80000000, 0x80000001, 0x00000000, 0x80008008, 0x80000000,
]);

// Rotation offsets, indexed by lane (x + 5y).
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
// Where each lane moves in the pi step.
const PI = new Array(25);
for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) PI[x + 5 * y] = y + 5 * ((2 * x + 3 * y) % 5);

const B = new Uint32Array(50);

// Index tables, so the round function does no arithmetic on lane numbers.
const PI2 = PI.map((j) => 2 * j);
const CHI1 = new Array(25);
const CHI2 = new Array(25);
for (let y = 0; y < 5; y++) {
  for (let x = 0; x < 5; x++) {
    CHI1[x + 5 * y] = 2 * (((x + 1) % 5) + 5 * y);
    CHI2[x + 5 * y] = 2 * (((x + 2) % 5) + 5 * y);
  }
}

function permute(s) {
  for (let round = 0; round < 48; round += 2) {
    const c0 = s[0] ^ s[10] ^ s[20] ^ s[30] ^ s[40];
    const c1 = s[1] ^ s[11] ^ s[21] ^ s[31] ^ s[41];
    const c2 = s[2] ^ s[12] ^ s[22] ^ s[32] ^ s[42];
    const c3 = s[3] ^ s[13] ^ s[23] ^ s[33] ^ s[43];
    const c4 = s[4] ^ s[14] ^ s[24] ^ s[34] ^ s[44];
    const c5 = s[5] ^ s[15] ^ s[25] ^ s[35] ^ s[45];
    const c6 = s[6] ^ s[16] ^ s[26] ^ s[36] ^ s[46];
    const c7 = s[7] ^ s[17] ^ s[27] ^ s[37] ^ s[47];
    const c8 = s[8] ^ s[18] ^ s[28] ^ s[38] ^ s[48];
    const c9 = s[9] ^ s[19] ^ s[29] ^ s[39] ^ s[49];
    const d0 = c8 ^ ((c2 << 1) | (c3 >>> 31));
    const d1 = c9 ^ ((c3 << 1) | (c2 >>> 31));
    const d2 = c0 ^ ((c4 << 1) | (c5 >>> 31));
    const d3 = c1 ^ ((c5 << 1) | (c4 >>> 31));
    const d4 = c2 ^ ((c6 << 1) | (c7 >>> 31));
    const d5 = c3 ^ ((c7 << 1) | (c6 >>> 31));
    const d6 = c4 ^ ((c8 << 1) | (c9 >>> 31));
    const d7 = c5 ^ ((c9 << 1) | (c8 >>> 31));
    const d8 = c6 ^ ((c0 << 1) | (c1 >>> 31));
    const d9 = c7 ^ ((c1 << 1) | (c0 >>> 31));
    for (let y = 0; y < 50; y += 10) {
      s[y] ^= d0;
      s[y + 1] ^= d1;
      s[y + 2] ^= d2;
      s[y + 3] ^= d3;
      s[y + 4] ^= d4;
      s[y + 5] ^= d5;
      s[y + 6] ^= d6;
      s[y + 7] ^= d7;
      s[y + 8] ^= d8;
      s[y + 9] ^= d9;
    }
    for (let i = 0; i < 25; i++) {
      const lo = s[2 * i];
      const hi = s[2 * i + 1];
      const r = ROT[i];
      const j = PI2[i];
      if (r === 0) {
        B[j] = lo;
        B[j + 1] = hi;
      } else if (r < 32) {
        B[j] = (lo << r) | (hi >>> (32 - r));
        B[j + 1] = (hi << r) | (lo >>> (32 - r));
      } else if (r === 32) {
        B[j] = hi;
        B[j + 1] = lo;
      } else {
        const m = r - 32;
        B[j] = (hi << m) | (lo >>> (32 - m));
        B[j + 1] = (lo << m) | (hi >>> (32 - m));
      }
    }
    for (let i = 0; i < 25; i++) {
      const a = 2 * i;
      const b = CHI1[i];
      const c = CHI2[i];
      s[a] = B[a] ^ (~B[b] & B[c]);
      s[a + 1] = B[a + 1] ^ (~B[b + 1] & B[c + 1]);
    }
    s[0] ^= RC[round];
    s[1] ^= RC[round + 1];
  }
}

const RATE = 136;
const state = new Uint32Array(50);
const block = new Uint8Array(RATE);

function absorb(bytes, offset) {
  for (let i = 0; i < RATE / 4; i++) {
    const o = offset + 4 * i;
    state[i] ^= bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24);
  }
  permute(state);
}

/** Keccak-256 of a Uint8Array. Writes 32 bytes into `out` (or a new array) and returns it. */
export function keccak256(bytes, out = new Uint8Array(32)) {
  state.fill(0);
  const len = bytes.length;
  let offset = 0;
  while (len - offset >= RATE) {
    absorb(bytes, offset);
    offset += RATE;
  }
  block.fill(0);
  block.set(bytes.subarray(offset));
  block[len - offset] ^= 0x01;
  block[RATE - 1] ^= 0x80;
  absorb(block, 0);
  for (let i = 0; i < 8; i++) {
    const w = state[i];
    out[4 * i] = w & 0xff;
    out[4 * i + 1] = (w >>> 8) & 0xff;
    out[4 * i + 2] = (w >>> 16) & 0xff;
    out[4 * i + 3] = w >>> 24;
  }
  return out;
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function toHex(bytes) {
  let s = '0x';
  for (let i = 0; i < bytes.length; i++) s += HEX[bytes[i]];
  return s;
}

export function fromHex(hex) {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(2 * i, 2), 16);
  return out;
}

/** A 32-byte big-endian word from a bigint, a number, or a hex string (left-padded). */
export function word(value) {
  let v = typeof value === 'string' ? BigInt(value) : BigInt(value);
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0 && v > 0n; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function keccakHex(bytes) {
  return toHex(keccak256(bytes));
}

const utf8 = new TextEncoder();

/** The four-byte selector of a function signature such as "commit(bytes32)". */
export function selector(signature) {
  return toHex(keccak256(utf8.encode(signature)).subarray(0, 4));
}
