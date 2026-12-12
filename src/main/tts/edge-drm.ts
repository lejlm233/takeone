/**
 * Edge TTS v2 Sec-MS-GEC 令牌生成（C3）。
 *
 * 微软 2025 起强制 v2 令牌方案（v1 普通 SHA256 一律 403），算法来自 python edge-tts
 * 7.3.1 的 drm.py：定制 IV/轮常数的 SHA-256 变体 + 自研 CS64 校验和。本文件用 BigInt
 * 逐行复刻其大整数语义（乘 2^32+1 再移位、未掩码宽位 XOR 后在赋值处掩码），常数从
 * python 模块机械导出对拍——注意其中多处与标准 SHA-256 相似但被刻意改动，不可手抄。
 * 金标对拍用例见 edge-drm.test.ts（两个固定时间戳的令牌全文）。
 */
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const WIN_EPOCH = 11644473600
const M = 0xffffffffn

const SHA256_INITIAL = [
  0x6a09e667n,
  0xbb67ae85n,
  0x3c6ef372n,
  0xa54ff53an,
  0x510e527fn,
  0x9b05688cn,
  0x1f83d9abn,
  0x5be0cd19n
]
const SHA256_STATE = [
  0xfd9fbea2n,
  0x91243ce7n,
  0xbe499094n,
  0xcd2e1e0an,
  0x6c006f49n,
  0x4bd35abn,
  0xfeb0a7e4n,
  0x3effbd2n
]
const SHA256_SCHEDULE = [
  0xeb24bf9en,
  0x1558691fn,
  0xa0c09ee2n,
  0xcfa32ban,
  0xa622ee8cn,
  0xd1dd9491n,
  0xc0dd25a0n,
  0xf9e70ab6n,
  0xf0c31573n,
  0x7058ce4en,
  0x7188e606n,
  0xe5ab33n,
  0xd258b060n,
  0x72766564n
]
const SHA256_ROUND_CONSTANTS = [
  0x428a2f98n,
  0x71374491n,
  0xb5c0fbcfn,
  0xe9b5dba5n,
  0x3956c25bn,
  0x59f111f1n,
  0x923f82a4n,
  0xab1c5ed5n,
  0xd807aa98n,
  0x12835b01n,
  0x243185ben,
  0x550c7dc3n,
  0x72be5d74n,
  0x80deb1fen,
  0x9bdc06a7n,
  0xc19bf174n,
  0xe49b69c1n,
  0xefbe4786n,
  0xfc19dc6n,
  0x240ca1ccn,
  0x2de92c6fn,
  0x4a7484aan,
  0x5cb0a9dcn,
  0x76f988dan,
  0x983e5152n,
  0xa831c66dn,
  0xb00327c8n,
  0xbf597fc7n,
  0xc6e00bf3n,
  0xd5a79147n,
  0x6ca6351n,
  0x14292967n,
  0x27b70a85n,
  0x2e1b2138n,
  0x4d2c6dfcn,
  0x53380d13n,
  0x650a7354n,
  0x766a0abbn,
  0x81c2c92en,
  0x92722c85n,
  0xa2bfe8a1n,
  0xa81a664bn,
  0xc24b8b70n,
  0xc76c51a3n,
  0xd192e819n,
  0xd6990624n,
  0xf40e3585n,
  0x106aa070n,
  0x19a4c116n,
  0x1e376c08n,
  0x2748774cn,
  0x34b0bcb5n,
  0x391c0cb3n,
  0x4ed8aa4an,
  0x5b9cca4fn,
  0x682e6ff3n,
  0x748f82een,
  0x78a5636fn,
  0x84c87814n,
  0x8cc70208n,
  0x90befffan,
  0xa4506cebn,
  0xbef9a3f7n,
  0xc67178f2n
]
const SHA256_ADJUSTMENT = 0xc9dc06a7n
const SHA256_BLOCK_CONSTANTS = SHA256_ROUND_CONSTANTS.slice(0, 14).concat(
  [SHA256_ADJUSTMENT],
  SHA256_ROUND_CONSTANTS.slice(15)
)
const SHA256_SIGMA0_ADJUSTMENT = 0x59c0b80n
const SHA256_SIGMA1_ADJUSTMENT = 0xb92c0n

const CS64_COEFFICIENTS = [
  [0xe82e91b1n, 0xb32700d0n],
  [0x44de24c6n, 0x88dff51dn],
  [0x3beb65bcn, 0x29514038n],
  [0xc89c5933n, 0xb328cbdfn],
  [0x8d1ec211n, 0xd405b4d5n],
  [0x314ef5d5n, 0x26e55f3cn],
  [0xe92491b1n, 0x607801c6n],
  [0xf0a5b9d5n, 0x82b2c1fbn],
  [0x6064cf3n, 0xfa51a3dan],
  [0xda79fa60n, 0x207cc464n],
  [0xbed20560n, 0x3c3c74f3n],
  [0x89f9c9f8n, 0xd2d14b61n],
  [0x35fa38c6n, 0xbb04a2c1n],
  [0xcb49e3c6n, 0xc5626167n]
]
const CS64_FACTOR = 0x82893933n
const CS64_ADJUSTMENT0 = 0xf2f90b1an
const CS64_ADJUSTMENT1 = 0xb1a0000n

const rol16 = (v: bigint): bigint => (((v & M) << 16n) | ((v & M) >> 16n)) & M

/** 消息调度用小 σ（掩码语义与 python _sigma0/_sigma1 一致） */
function sigma0(v: bigint): bigint {
  return ((v >> 7n) ^ (v << 25n) ^ (v >> 18n) ^ (v << 14n) ^ (v >> 3n)) & M
}
function sigma1(v: bigint): bigint {
  return ((v >> 17n) ^ (v << 15n) ^ (v >> 19n) ^ (v << 13n) ^ (v >> 10n)) & M
}
/** 轮函数用大 Σ：python 用 x*(2^32+1) 右移的 64 位未掩码值参与求和，最后统一掩码 */
function sigma0Wide(x: bigint): bigint {
  const r = x * 0x100000001n
  return (r >> 2n) ^ (r >> 13n) ^ (r >> 22n)
}
function sigma1Wide(x: bigint): bigint {
  const r = x * 0x100000001n
  return (r >> 6n) ^ (r >> 11n) ^ (r >> 25n)
}

function sha256Rounds(state: bigint[], words: bigint[], firstRound: bigint): bigint[] {
  let [a, b, c, d, e, f, g, h] = state
  const constants = firstRound === 14n ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS
  const aligned = BigInt(Math.min(64, Math.floor((Number(firstRound) + 7) / 8) * 8))
  for (let i = firstRound; i < aligned; i++) {
    const t1 = h + sigma1Wide(e) + (g ^ (e & (f ^ g))) + constants[Number(i)] + words[Number(i)]
    const t2 = sigma0Wide(a) + ((a & b) | (c & (a | b)))
    const na = (t1 + t2) & M
    const nd = (d + t1) & M
    ;[a, b, c, d, e, f, g, h] = [na, a, b, c, nd, e, f, g]
  }
  for (let i = aligned; i < 64n; i += 8n) {
    const k = Number(i)
    let t1 = h + sigma1Wide(e) + (g ^ (e & (f ^ g))) + constants[k] + words[k]
    d = (d + t1) & M
    h = (t1 + sigma0Wide(a) + ((a & b) | (c & (a | b)))) & M
    t1 = g + sigma1Wide(d) + (f ^ (d & (e ^ f))) + constants[k + 1] + words[k + 1]
    c = (c + t1) & M
    g = (t1 + sigma0Wide(h) + ((h & a) | (b & (h | a)))) & M
    t1 = f + sigma1Wide(c) + (e ^ (c & (d ^ e))) + constants[k + 2] + words[k + 2]
    b = (b + t1) & M
    f = (t1 + sigma0Wide(g) + ((g & h) | (a & (g | h)))) & M
    t1 = e + sigma1Wide(b) + (d ^ (b & (c ^ d))) + constants[k + 3] + words[k + 3]
    a = (a + t1) & M
    e = (t1 + sigma0Wide(f) + ((f & g) | (h & (f | g)))) & M
    t1 = d + sigma1Wide(a) + (c ^ (a & (b ^ c))) + constants[k + 4] + words[k + 4]
    h = (h + t1) & M
    d = (t1 + sigma0Wide(e) + ((e & f) | (g & (e | f)))) & M
    t1 = c + sigma1Wide(h) + (b ^ (h & (a ^ b))) + constants[k + 5] + words[k + 5]
    g = (g + t1) & M
    c = (t1 + sigma0Wide(d) + ((d & e) | (f & (d | e)))) & M
    t1 = b + sigma1Wide(g) + (a ^ (g & (h ^ a))) + constants[k + 6] + words[k + 6]
    f = (f + t1) & M
    b = (t1 + sigma0Wide(c) + ((c & d) | (e & (c | d)))) & M
    t1 = a + sigma1Wide(f) + (h ^ (f & (g ^ h))) + constants[k + 7] + words[k + 7]
    e = (e + t1) & M
    a = (t1 + sigma0Wide(b) + ((b & c) | (d & (b | c)))) & M
  }
  return [a, b, c, d, e, f, g, h]
}

function expandSchedule(words: bigint[], firstWord: bigint): void {
  for (let i = firstWord; i < 64n; i++) {
    const n = Number(i)
    const x = words[n - 2],
      y = words[n - 15]
    const s1 = (x >> 17n) ^ (x << 15n) ^ (x >> 19n) ^ (x << 13n) ^ (x >> 10n)
    const s0 = (y >> 7n) ^ (y << 25n) ^ (y >> 18n) ^ (y << 14n) ^ (y >> 3n)
    words[n] = (s1 + words[n - 7] + s0 + words[n - 16]) & M
  }
}

function sha256Init(data7: Uint8Array): bigint[] {
  const be24 = (BigInt(data7[0]) << 16n) | (BigInt(data7[1]) << 8n) | BigInt(data7[2])
  const be32 =
    (BigInt(data7[3]) << 24n) |
    (BigInt(data7[4]) << 16n) |
    (BigInt(data7[5]) << 8n) |
    BigInt(data7[6])
  const words: bigint[] = new Array(14).fill(0n).concat([be24, be32])
  for (let i = 16; i < 30; i++) {
    let value = SHA256_SCHEDULE[i - 16]
    if (i - 2 >= 14)
      value += i === 16 ? sigma1(words[i - 2]) ^ SHA256_SIGMA1_ADJUSTMENT : sigma1(words[i - 2])
    if (i - 7 >= 14) value += words[i - 7]
    if (i - 15 >= 14)
      value += i === 29 ? sigma0(words[i - 15]) ^ SHA256_SIGMA0_ADJUSTMENT : sigma0(words[i - 15])
    words[i] = value & M
  }
  words[30] =
    (sigma1(words[28]) +
      words[23] +
      sigma0(words[15]) +
      words[14] +
      SHA256_ADJUSTMENT -
      SHA256_ROUND_CONSTANTS[14]) &
    M
  expandSchedule(words, 31n)
  const working = sha256Rounds(SHA256_STATE, words, 14n)
  return SHA256_INITIAL.map((v, i) => (v + working[i]) & M)
}

function sha256Digest(data: Buffer): Buffer {
  if (data.length < 7) throw new Error('Token salt must contain at least seven bytes')
  const length = 57 + data.length
  const padded: bigint[] = []
  for (let i = 7; i < data.length; i++) padded.push(BigInt(data[i]))
  padded.push(0x80n)
  for (let i = 0; i < (((55 - length) % 64) + 64) % 64; i++) padded.push(0n)
  const bits = BigInt(length * 8)
  for (let shift = 56n; shift >= 0n; shift -= 8n) padded.push((bits >> shift) & 0xffn)
  let state = sha256Init(data.subarray(0, 7))
  for (let off = 0; off < padded.length; off += 64) {
    const words: bigint[] = []
    for (let i = 0; i < 16; i++) {
      const b = (j: number): bigint => padded[off + i * 4 + j]
      words.push((b(0) << 24n) | (b(1) << 16n) | (b(2) << 8n) | b(3))
    }
    expandSchedule(words, 16n)
    const working = sha256Rounds(state, words, 0n)
    state = state.map((v, i) => (v + working[i]) & M)
  }
  const out = Buffer.alloc(32)
  state.forEach((v, i) => out.writeUInt32BE(Number(v), i * 4))
  return out
}

function wordsLe4Even(bytes: bigint[]): bigint[] {
  const padded = bytes.concat(new Array<bigint>(((-bytes.length % 4) + 4) % 4).fill(0n))
  const words: bigint[] = []
  for (let i = 0; i < padded.length; i += 4) {
    words.push(padded[i] | (padded[i + 1] << 8n) | (padded[i + 2] << 16n) | (padded[i + 3] << 24n))
  }
  if (words.length % 2) words.push(0n)
  return words
}

function cs64Digest(data: Buffer, digest: Buffer): [bigint, bigint] {
  const keyA = BigInt(digest.readUInt32LE(0)) | 1n
  const keyB = BigInt(digest.readUInt32LE(4)) | 1n
  const factors = [(keyA * CS64_FACTOR) & M, (keyB * CS64_FACTOR) & M]
  const terms = CS64_COEFFICIENTS.map(([coef], i) => (coef * factors[i % 2]) & M)
  const offsets = CS64_COEFFICIENTS.map(([, off]) => off)
  const dataBytes = [0n].concat(Array.from(data).map(BigInt))
  wordsLe4Even(dataBytes).forEach((word, index) => {
    let term = word * (index % 2 === 0 ? keyA : keyB)
    let offset = rol16(word) * (index % 2 === 0 ? 0xef0569fbn : 0xc31713dbn)
    if (index === 0) {
      term += CS64_ADJUSTMENT0 * factors[0]
      offset += CS64_ADJUSTMENT1
    }
    terms.push(term & M)
    offsets.push(offset & M)
  })
  let swapAcc = 0n,
    swapLast = 0n,
    state = 0n,
    acc = 0n
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i],
      y = terms[i + 1]
    let t = rol16((offsets[i] + x) & M)
    let q = (t * 0x76f50f34n) & M
    swapAcc += (rol16(q) * 0xc3efea97n + q) & M
    t = rol16((offsets[i + 1] + y) & M)
    q = (t * 0x1881ce3cn) & M
    swapLast = (rol16(q) * 0x35bd1ec9n + q) & M
    swapAcc = (swapAcc + swapLast) & M
    state = (state * keyA + x) & M
    state = (rol16(state) * 0xcf98b111n) & M
    state = (rol16(state) * 0x87085b9fn) & M
    state = (rol16(state) * 0x12ceb96dn) & M
    state = (rol16(state) * 0x257e1d83n) & M
    acc += state
    let tt = (state * keyB + y) & M
    tt = (rol16(tt) * 0xa27416f5n) & M
    tt = (rol16(tt) * 0xd38396ffn) & M
    state = (rol16((rol16(tt) * 0x7c932b89n) & M) * 0xbfa49f69n) & M
    acc = (acc + state) & M
  }
  return [swapLast ^ state, swapAcc ^ acc]
}

function tokenHash(data: Buffer): [string, string] {
  const digest = sha256Digest(data)
  const [c0, c1] = cs64Digest(data, digest)
  const cs64 = Buffer.alloc(8)
  cs64.writeUInt32LE(Number(c0 & M), 0)
  cs64.writeUInt32LE(Number(c1 & M), 4)
  return [cs64.toString('hex').toUpperCase(), digest.toString('hex').toUpperCase()]
}

/**
 * 生成 v2 Sec-MS-GEC 令牌（格式 `<CS64 16hex>-<SHA256 64hex>`）。
 * @param unixTimestamp 测试可注入固定时间；缺省用当前时间
 */
export function generateSecMsGecV2(unixTimestamp?: number): string {
  let ticks = (unixTimestamp ?? Date.now() / 1000) + WIN_EPOCH
  ticks -= ticks % 300 // 5 分钟窗口对齐
  ticks *= 1e7 // 100ns ticks
  const strToHash = `${ticks.toFixed(0)}${TRUSTED_CLIENT_TOKEN}`
  const [cs64, sha256] = tokenHash(Buffer.from(strToHash, 'ascii'))
  return `${cs64}-${sha256}`
}
