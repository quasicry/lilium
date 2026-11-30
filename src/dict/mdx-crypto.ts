// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 quasicry

/**
 * xxHash64（純 TS 實現）＋ Salsa20（8 rounds）——MDX v3.0 加密支援的兩個原語。
 *
 * MDX v3.0：header「UUID」欄前後兩半各算 xxh64（seed 0），兩個 8 字節 digest
 * 拼成 16 字節 encrypted key；key header 前導 40 字節與 record block（encMethod=2）
 * 用該 key 走 Salsa20（IV 全零、8 rounds）解密。
 * 語義對齊 mdict-utils readmdict.py（xxhash.xxh64_digest／_salsa_decrypt）。
 */

// ------------------------------------------------------------ xxhash64

const P1 = 0x9e3779b185ebca87n;
const P2 = 0xc2b2ae3d27d4eb4fn;
const P3 = 0x165667b19e3779f9n;
const P4 = 0x85ebca77c2b2ae63n;
const P5 = 0x27d4eb2f165667c5n;
const MASK = 0xffffffffffffffffn;

function rotl64(x: bigint, r: number): bigint {
  return ((x << BigInt(r)) | (x >> BigInt(64 - r))) & MASK;
}

function readU64LE(b: Uint8Array, off: number): bigint {
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[off + i]);
  return v;
}

function readU32LE(b: Uint8Array, off: number): bigint {
  return BigInt(b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) & MASK;
}

function round64(acc: bigint, input: bigint): bigint {
  acc = (acc + input * P2) & MASK;
  acc = rotl64(acc, 31);
  acc = (acc * P1) & MASK;
  return acc;
}

function mergeRound(acc: bigint, val: bigint): bigint {
  val = round64(0n, val);
  acc = (acc ^ val) & MASK;
  acc = (acc * P1 + P4) & MASK;
  return acc;
}

/** xxh64（seed 固定 0——MDX v3 派生 key 用 seed 0）。返回 8 字節 LE。 */
export function xxh64(input: Uint8Array): Uint8Array {
  const len = BigInt(input.length);
  let h64: bigint;
  let i = 0;
  if (input.length >= 32) {
    let v1 = (P1 + P2) & MASK;
    let v2 = P2;
    let v3 = 0n;
    let v4 = (0n - P1) & MASK;
    while (i + 32 <= input.length) {
      v1 = round64(v1, readU64LE(input, i)); i += 8;
      v2 = round64(v2, readU64LE(input, i)); i += 8;
      v3 = round64(v3, readU64LE(input, i)); i += 8;
      v4 = round64(v4, readU64LE(input, i)); i += 8;
    }
    h64 = (rotl64(v1, 1) + rotl64(v2, 7) + rotl64(v3, 12) + rotl64(v4, 18)) & MASK;
    h64 = mergeRound(h64, v1);
    h64 = mergeRound(h64, v2);
    h64 = mergeRound(h64, v3);
    h64 = mergeRound(h64, v4);
  } else {
    h64 = P5;
  }
  h64 = (h64 + len) & MASK;
  while (i + 8 <= input.length) {
    const k1 = round64(0n, readU64LE(input, i));
    h64 = (h64 ^ k1) & MASK;
    h64 = (rotl64(h64, 27) * P1 + P4) & MASK;
    i += 8;
  }
  if (i + 4 <= input.length) {
    h64 = (h64 ^ (readU32LE(input, i) * P1) & MASK) & MASK;
    h64 = (rotl64(h64, 23) * P2 + P3) & MASK;
    i += 4;
  }
  while (i < input.length) {
    h64 = (h64 ^ (BigInt(input[i]) * P5) & MASK) & MASK;
    h64 = (rotl64(h64, 11) * P1) & MASK;
    i++;
  }
  h64 = (h64 ^ (h64 >> 33n)) & MASK;
  h64 = (h64 * P2) & MASK;
  h64 = (h64 ^ (h64 >> 29n)) & MASK;
  h64 = (h64 * P3) & MASK;
  h64 = (h64 ^ (h64 >> 32n)) & MASK;
  // BE 輸出——與 python xxhash.xxh64_digest 一致（mdict-utils 以此拼 v3 派生 key）
  const out = new Uint8Array(8);
  for (let j = 7; j >= 0; j--) {
    out[j] = Number(h64 & 0xffn);
    h64 >>= 8n;
  }
  return out;
}

// ------------------------------------------------------------ adler32（MDX 塊校驗用）

/** adler32（BE 序 match MDict header 欄位）；limit 可選只讀前 N 字節。 */
export function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  // 5552 字節一批（mod 65521 前最大不溢出批大小，RFC 1950 慣例）
  for (let i = 0; i < data.length; ) {
    const n = Math.min(5552, data.length - i);
    for (let j = 0; j < n; j++) {
      a += data[i + j];
      b += a;
    }
    a %= 65521;
    b %= 65521;
    i += n;
  }
  return ((b << 16) | a) >>> 0;
}

// ------------------------------------------------------------ Salsa20（8 rounds，IV 全零）

function rotl32(x: number, n: number): number {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}

/** Salsa20 keystream block（16 個 u32）。 */
function salsaBlock(key: Uint8Array, iv: Uint8Array, rounds: number): Uint32Array {
  // sigma 常量依 key 長度：16B key＝"expand 16-byte k"，32B＝"expand 32-byte k"
  const is16 = key.length === 16;
  const c = is16
    ? [0x61707865, 0x3120646e, 0x79622d36, 0x6b206574]
    : [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];
  const x = new Uint32Array(16);
  x[0] = c[0];
  x[1] = key[0] | (key[1] << 8) | (key[2] << 16) | (key[3] << 24);
  x[2] = key[4] | (key[5] << 8) | (key[6] << 16) | (key[7] << 24);
  x[3] = key[8] | (key[9] << 8) | (key[10] << 16) | (key[11] << 24);
  x[4] = key[12] | (key[13] << 8) | (key[14] << 16) | (key[15] << 24);
  x[5] = c[1];
  x[6] = iv[0] | (iv[1] << 8) | (iv[2] << 16) | (iv[3] << 24);
  x[7] = iv[4] | (iv[5] << 8) | (iv[6] << 16) | (iv[7] << 24);
  x[8] = iv[8] | (iv[9] << 8) | (iv[10] << 16) | (iv[11] << 24); // counter lo
  x[9] = iv[12] | (iv[13] << 8) | (iv[14] << 16) | (iv[15] << 24); // counter hi
  x[10] = c[2];
  const kOff = is16 ? 0 : 16;
  x[11] = key[kOff] | (key[kOff + 1] << 8) | (key[kOff + 2] << 16) | (key[kOff + 3] << 24);
  x[12] = key[kOff + 4] | (key[kOff + 5] << 8) | (key[kOff + 6] << 16) | (key[kOff + 7] << 24);
  x[13] = key[kOff + 8] | (key[kOff + 9] << 8) | (key[kOff + 10] << 16) | (key[kOff + 11] << 24);
  x[14] = key[kOff + 12] | (key[kOff + 13] << 8) | (key[kOff + 14] << 16) | (key[kOff + 15] << 24);
  x[15] = c[3];

  const z = Uint32Array.from(x);
  for (let r = 0; r < rounds / 2; r++) {
    // column round
    z[4] ^= rotl32((z[0] + z[12]) >>> 0, 7); z[8] ^= rotl32((z[4] + z[0]) >>> 0, 9);
    z[12] ^= rotl32((z[8] + z[4]) >>> 0, 13); z[0] ^= rotl32((z[12] + z[8]) >>> 0, 18);
    z[9] ^= rotl32((z[5] + z[1]) >>> 0, 7); z[13] ^= rotl32((z[9] + z[5]) >>> 0, 9);
    z[1] ^= rotl32((z[13] + z[9]) >>> 0, 13); z[5] ^= rotl32((z[1] + z[13]) >>> 0, 18);
    z[14] ^= rotl32((z[10] + z[6]) >>> 0, 7); z[2] ^= rotl32((z[14] + z[10]) >>> 0, 9);
    z[6] ^= rotl32((z[2] + z[14]) >>> 0, 13); z[10] ^= rotl32((z[6] + z[2]) >>> 0, 18);
    z[3] ^= rotl32((z[15] + z[11]) >>> 0, 7); z[7] ^= rotl32((z[3] + z[15]) >>> 0, 9);
    z[11] ^= rotl32((z[7] + z[3]) >>> 0, 13); z[15] ^= rotl32((z[11] + z[7]) >>> 0, 18);
    // row round
    z[1] ^= rotl32((z[0] + z[3]) >>> 0, 7); z[2] ^= rotl32((z[1] + z[0]) >>> 0, 9);
    z[3] ^= rotl32((z[2] + z[1]) >>> 0, 13); z[0] ^= rotl32((z[3] + z[2]) >>> 0, 18);
    z[6] ^= rotl32((z[5] + z[4]) >>> 0, 7); z[7] ^= rotl32((z[6] + z[5]) >>> 0, 9);
    z[4] ^= rotl32((z[7] + z[6]) >>> 0, 13); z[5] ^= rotl32((z[4] + z[7]) >>> 0, 18);
    z[11] ^= rotl32((z[10] + z[9]) >>> 0, 7); z[8] ^= rotl32((z[11] + z[10]) >>> 0, 9);
    z[9] ^= rotl32((z[8] + z[11]) >>> 0, 13); z[10] ^= rotl32((z[9] + z[8]) >>> 0, 18);
    z[12] ^= rotl32((z[15] + z[14]) >>> 0, 7); z[13] ^= rotl32((z[12] + z[15]) >>> 0, 9);
    z[14] ^= rotl32((z[13] + z[12]) >>> 0, 13); z[15] ^= rotl32((z[14] + z[13]) >>> 0, 18);
  }
  for (let k = 0; k < 16; k++) z[k] = (z[k] + x[k]) >>> 0;
  return z;
}

/** Salsa20（IV 全零、指定 rounds）流加密＝解密（XOR keystream）。 */
export function salsa20Xor(data: Uint8Array, key: Uint8Array, rounds = 8, iv = new Uint8Array(8)): Uint8Array {
  const out = new Uint8Array(data.length);
  let blockCount = 0;
  for (let off = 0; off < data.length; off += 64) {
    // 佈局＝pureSalsa20.setCounter 語義：x[6..7]=IV、x[8..9]=64-bit LE 塊計數器
    // （counter=1 → x[8]=0x00000001）。ivc 必須 16 字節——8 字節陣列寫 [8..11] 會靜默丟棄。
    const ivc = new Uint8Array(16);
    ivc.set(iv.subarray(0, 8), 0);
    const c = blockCount;
    // x[8]=counter 低 32 位 LE、x[9]=高 32 位 LE（pureSalsa20.setCounter 語義）。
    // 高位不得用 c >>> 32——JS 移位量 mod 32（c<2^32 時 c>>>32===c），會把低 32 位錯寫進高半！
    const cLo = c >>> 0;
    const cHi = Math.floor(c / 0x100000000);
    ivc[8] = cLo & 0xff; ivc[9] = (cLo >>> 8) & 0xff; ivc[10] = (cLo >>> 16) & 0xff; ivc[11] = (cLo >>> 24) & 0xff;
    ivc[12] = cHi & 0xff; ivc[13] = (cHi >>> 8) & 0xff; ivc[14] = (cHi >>> 16) & 0xff; ivc[15] = (cHi >>> 24) & 0xff;
    const ks = salsaBlock(key, ivc, rounds);
    const kb = new Uint8Array(64);
    for (let k = 0; k < 16; k++) {
      const v = ks[k];
      kb[k * 4] = v & 0xff; kb[k * 4 + 1] = (v >>> 8) & 0xff; kb[k * 4 + 2] = (v >>> 16) & 0xff; kb[k * 4 + 3] = (v >>> 24) & 0xff;
    }
    const n = Math.min(64, data.length - off);
    for (let j = 0; j < n; j++) out[off + j] = data[off + j] ^ kb[j];
    blockCount++;
  }
  return out;
}
