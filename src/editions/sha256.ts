/** SHA-256。`crypto.subtle` は待たないと答えが出ず、安全でない場所のページでは使えないので、小さいものを持つ。 */
const primes = (n: number) => {
  const out: number[] = []
  for (let i = 2; out.length < n; i++) if (out.every((p) => i % p)) out.push(i)
  return out
}
const frac = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0
const K = primes(64).map((p) => frac(Math.cbrt(p)))
const START = primes(8).map((p) => frac(Math.sqrt(p)))
const turn = (x: number, n: number) => (x >>> n) | (x << (32 - n))

export function sha256(data: string | Uint8Array): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const size = ((bytes.length + 8) >> 6) * 64 + 64
  const all = new Uint8Array(size)
  all.set(bytes)
  all[bytes.length] = 0x80
  const view = new DataView(all.buffer)
  view.setUint32(size - 8, Math.floor(bytes.length / 2 ** 29))
  view.setUint32(size - 4, bytes.length << 3)
  const h = Int32Array.from(START)
  const w = new Int32Array(64)
  for (let at = 0; at < size; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4)
    for (let i = 16; i < 64; i++) {
      const [a, b] = [w[i - 15], w[i - 2]]
      w[i] = w[i - 16] + (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) + w[i - 7] + (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10))
    }
    let [a, b, c, d, e, f, g, x] = h
    for (let i = 0; i < 64; i++) {
      const p = (x + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
      const q = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      ;[x, g, f, e, d, c, b, a] = [g, f, e, (d + p) | 0, c, b, a, (p + q) | 0]
    }
    ;[a, b, c, d, e, f, g, x].forEach((v, i) => (h[i] += v))
  }
  return [...h].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('')
}
