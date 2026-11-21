/**
 * QQ Music's QRC cipher: a triple DES whose tables differ from the standard,
 * so Node's or WebCrypto's 3DES can't decrypt it.
 *
 * Written from the algorithm in WXRIW/QQMusicDecoder (DESHelper.cs) as also
 * implemented in LDDC (tripledes.py). All arithmetic stays in unsigned 32 bits.
 */

const SBOX: number[][] = [
  [
    14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8, 4, 1,
    14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13,
  ],
  [
    15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1, 10, 6, 9, 11, 5, 0, 14,
    7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9,
  ],
  [
    10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1, 13, 6,
    4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12,
  ],
  [
    7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9, 10, 6,
    9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 10, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14,
  ],
  [
    2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6, 4, 2, 1,
    11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3,
  ],
  [
    12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8, 9, 14,
    15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13,
  ],
  [
    4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6, 1, 4,
    11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12,
  ],
  [
    13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2, 7, 11,
    4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11,
  ],
];

/** Bit `b` of a byte block (in this cipher's odd word order), moved to position `c`. */
const bitnum = (a: Uint8Array, b: number, c: number) =>
  (((a[((b / 32) | 0) * 4 + 3 - (((b % 32) / 8) | 0)] >>> (7 - (b % 8))) & 1) << c) >>> 0;
/** Bit `b` (from the top) of a 32-bit word, moved to position `c`. */
const bitR = (a: number, b: number, c: number) => (((a >>> (31 - b)) & 1) << c) >>> 0;
/** Bit `b` (from the top) of a 32-bit word, moved down to position `31 - c`. */
const bitL = (a: number, b: number, c: number) => (((a << b) & 0x80000000) >>> c) >>> 0;
const sboxBit = (a: number) => (a & 32) | ((a & 31) >>> 1) | ((a & 1) << 4);

function initialPermutation(d: Uint8Array): [number, number] {
  const order0 = [
    57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3, 61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23,
    15, 7,
  ];
  const order1 = [
    56, 48, 40, 32, 24, 16, 8, 0, 58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22,
    14, 6,
  ];
  let s0 = 0,
    s1 = 0;
  for (let i = 0; i < 32; i++) {
    s0 |= bitnum(d, order0[i], 31 - i);
    s1 |= bitnum(d, order1[i], 31 - i);
  }
  return [s0 >>> 0, s1 >>> 0];
}

function inversePermutation(s0: number, s1: number): Uint8Array {
  const out = new Uint8Array(8);
  // Byte k (in output order 3,2,1,0,7,6,5,4) takes bits n, n+8, n+16, n+24 of s1 and s0, interleaved.
  const slots = [3, 2, 1, 0, 7, 6, 5, 4];
  for (let n = 0; n < 8; n++) {
    out[slots[n]] =
      bitR(s1, 7 - n, 7) |
      bitR(s0, 7 - n, 6) |
      bitR(s1, 15 - n, 5) |
      bitR(s0, 15 - n, 4) |
      bitR(s1, 23 - n, 3) |
      bitR(s0, 23 - n, 2) |
      bitR(s1, 31 - n, 1) |
      bitR(s0, 31 - n, 0);
  }
  return out;
}

const P_ORDER = [
  15, 6, 19, 20, 28, 11, 27, 16, 0, 14, 22, 25, 4, 17, 30, 9, 1, 7, 23, 13, 31, 26, 2, 8, 18, 12, 29, 5, 21, 10, 3, 24,
];

function f(state: number, key: number[]): number {
  const t1 =
    (bitL(state, 31, 0) |
      ((state & 0xf0000000) >>> 1) |
      bitL(state, 4, 5) |
      bitL(state, 3, 6) |
      ((state & 0x0f000000) >>> 3) |
      bitL(state, 8, 11) |
      bitL(state, 7, 12) |
      ((state & 0x00f00000) >>> 5) |
      bitL(state, 12, 17) |
      bitL(state, 11, 18) |
      ((state & 0x000f0000) >>> 7) |
      bitL(state, 16, 23)) >>>
    0;
  const t2 =
    (bitL(state, 15, 0) |
      ((state & 0x0000f000) << 15) |
      bitL(state, 20, 5) |
      bitL(state, 19, 6) |
      ((state & 0x00000f00) << 13) |
      bitL(state, 24, 11) |
      bitL(state, 23, 12) |
      ((state & 0x000000f0) << 11) |
      bitL(state, 28, 17) |
      bitL(state, 27, 18) |
      ((state & 0x0000000f) << 9) |
      bitL(state, 0, 23)) >>>
    0;

  const l = [
    ((t1 >>> 24) & 0xff) ^ key[0],
    ((t1 >>> 16) & 0xff) ^ key[1],
    ((t1 >>> 8) & 0xff) ^ key[2],
    ((t2 >>> 24) & 0xff) ^ key[3],
    ((t2 >>> 16) & 0xff) ^ key[4],
    ((t2 >>> 8) & 0xff) ^ key[5],
  ];
  const s =
    ((SBOX[0][sboxBit(l[0] >>> 2)] << 28) |
      (SBOX[1][sboxBit(((l[0] & 0x03) << 4) | (l[1] >>> 4))] << 24) |
      (SBOX[2][sboxBit(((l[1] & 0x0f) << 2) | (l[2] >>> 6))] << 20) |
      (SBOX[3][sboxBit(l[2] & 0x3f)] << 16) |
      (SBOX[4][sboxBit(l[3] >>> 2)] << 12) |
      (SBOX[5][sboxBit(((l[3] & 0x03) << 4) | (l[4] >>> 4))] << 8) |
      (SBOX[6][sboxBit(((l[4] & 0x0f) << 2) | (l[5] >>> 6))] << 4) |
      SBOX[7][sboxBit(l[5] & 0x3f)]) >>>
    0;

  let out = 0;
  for (let i = 0; i < 32; i++) out |= bitL(s, P_ORDER[i], i);
  return out >>> 0;
}

function crypt(block: Uint8Array, key: number[][]): Uint8Array {
  let [s0, s1] = initialPermutation(block);
  for (let i = 0; i < 15; i++) {
    const prev = s1;
    s1 = (f(s1, key[i]) ^ s0) >>> 0;
    s0 = prev;
  }
  s0 = (f(s1, key[15]) ^ s0) >>> 0;
  return inversePermutation(s0, s1);
}

const ENCRYPT = 1,
  DECRYPT = 0;
const ROT = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const PERM_C = [
  56, 48, 40, 32, 24, 16, 8, 0, 57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35,
];
const PERM_D = [
  62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 60, 52, 44, 36, 28, 20, 12, 4, 27, 19, 11, 3,
];
const COMPRESS = [
  13, 16, 10, 23, 0, 4, 2, 27, 14, 5, 20, 9, 22, 18, 11, 3, 25, 7, 15, 6, 26, 19, 12, 1, 40, 51, 30, 36, 46, 54, 29, 39,
  50, 44, 32, 47, 43, 48, 38, 55, 33, 52, 45, 41, 49, 35, 28, 31,
];

function keySchedule(key: Uint8Array, mode: number): number[][] {
  const sched = Array.from({ length: 16 }, () => [0, 0, 0, 0, 0, 0]);
  let c = 0,
    d = 0;
  for (let i = 0; i < 28; i++) {
    c = (c + bitnum(key, PERM_C[i], 31 - i)) >>> 0;
    d = (d + bitnum(key, PERM_D[i], 31 - i)) >>> 0;
  }
  for (let i = 0; i < 16; i++) {
    c = (((c << ROT[i]) | (c >>> (28 - ROT[i]))) & 0xfffffff0) >>> 0;
    d = (((d << ROT[i]) | (d >>> (28 - ROT[i]))) & 0xfffffff0) >>> 0;
    const k = sched[mode === DECRYPT ? 15 - i : i];
    for (let j = 0; j < 24; j++) k[(j / 8) | 0] |= bitR(c, COMPRESS[j], 7 - (j % 8));
    for (let j = 24; j < 48; j++) k[(j / 8) | 0] |= bitR(d, COMPRESS[j] - 27, 7 - (j % 8));
  }
  return sched;
}

const QRC_KEY = new TextEncoder().encode("!@#)(*$%123ZXC!@!@#)(NHL");
let decryptSchedule: number[][][] | null = null;

/** Decrypts QQ Music's hex QRC payload to the zlib stream inside it. */
export function qrcDecryptBytes(hex: string): Uint8Array {
  decryptSchedule ??= [
    keySchedule(QRC_KEY.subarray(16), DECRYPT),
    keySchedule(QRC_KEY.subarray(8), ENCRYPT),
    keySchedule(QRC_KEY.subarray(0), DECRYPT),
  ];
  const data = new Uint8Array(hex.length / 2);
  for (let i = 0; i < data.length; i++) data[i] = parseInt(hex.substr(i * 2, 2), 16);
  const out = new Uint8Array(data.length);
  for (let i = 0; i + 8 <= data.length; i += 8) {
    let block = data.subarray(i, i + 8) as Uint8Array;
    for (const k of decryptSchedule) block = crypt(block, k);
    out.set(block, i);
  }
  return out;
}
