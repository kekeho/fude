import { similarity } from '../sidecar/match'

/** 前の文と後の文の違い。`-` は消えた所、`+` は足した所。 */
export interface Piece {
  kind: '=' | '-' | '+'
  text: string
}

const segmenter = new Intl.Segmenter('ja', { granularity: 'word' })
/** 語に分ける。数式、引用、コード、LaTeX の命令は1語として扱う。 */
export const words = (text: string): string[] =>
  text
    .split(/(\$[^$\n]+\$|\[-?@[^\]\n]+\]|`[^`\n]+`|\\[A-Za-z]+)/)
    .flatMap((part, i) => (i % 2 ? [part] : [...segmenter.segment(part)].map((s) => s.segment)))

/** 語の単位で比べる。変わった所に挟まれた短い一致は、まとめて「変わった」とみなす。 */
export function diff(before: string, after: string): Piece[] {
  const a = words(before)
  const b = words(after)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const x = a.slice(start, a.length - end)
  const y = b.slice(start, b.length - end)

  const raw: Piece[] = [{ kind: '=', text: a.slice(0, start).join('') }]
  if (x.length * y.length > 4_000_000) raw.push({ kind: '-', text: x.join('') }, { kind: '+', text: y.join('') })
  else {
    const width = y.length + 1
    const table = new Uint16Array((x.length + 1) * width)
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--) table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    let i = 0
    let j = 0
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) raw.push({ kind: '=', text: x[(j++, i++)] })
      else if (j >= y.length || (i < x.length && table[(i + 1) * width + j] >= table[i * width + j + 1])) raw.push({ kind: '-', text: x[i++] })
      else raw.push({ kind: '+', text: y[j++] })
    }
  }
  raw.push({ kind: '=', text: end ? b.slice(-end).join('') : '' })
  return tidy(raw)
}

/** 続く変更を「消した、足した」の1組にまとめる。間の2文字までの一致は、両方に入れる。 */
function tidy(raw: Piece[]): Piece[] {
  const same: Piece[] = []
  for (const p of raw) {
    if (!p.text) continue
    const last = same.at(-1)
    if (last?.kind === p.kind) last.text += p.text
    else same.push({ ...p })
  }
  const out: Piece[] = []
  let gone = ''
  let came = ''
  const flush = () => {
    if (gone) out.push({ kind: '-', text: gone })
    if (came) out.push({ kind: '+', text: came })
    gone = came = ''
  }
  same.forEach((p, i) => {
    if (p.kind === '-') gone += p.text
    else if (p.kind === '+') came += p.text
    else if ((gone || came) && i < same.length - 1 && p.text.length <= 2 && !/[。．，、\n]/.test(p.text)) {
      gone += p.text
      came += p.text
    } else {
      flush()
      out.push(p)
    }
  })
  flush()
  return out
}

const length = (pieces: Piece[], kind: Piece['kind']) => pieces.reduce((n, p) => n + (p.kind === kind ? p.text.length : 0), 0)

const sentences = (text: string) => text.match(/[^。．！？\n]*[。．！？\n]+|[^。．！？\n]+$/g) ?? []

/** `share` より変わっていない所が少なければ、細かく混ぜずに、丸ごと入れ替わったとする。 */
function whole(before: string, after: string, share: number): Piece[] {
  const pieces = diff(before, after)
  if (!before || !after || length(pieces, '=') >= share * Math.max(before.length, after.length)) return pieces
  return [
    { kind: '-', text: before },
    { kind: '+', text: after },
  ]
}

/** 似た文を、並び順を崩さずに対にしてから比べる。書き足した文のために、変わっていない文まで塗らない。 */
function bySentence(a: string[], b: string[]): Piece[] {
  const width = b.length + 1
  const alike = a.map((x) => b.map((y) => (x === y ? 1 : similarity(x, y))))
  const worth = (i: number, j: number) => (alike[i][j] >= 0.4 ? alike[i][j] * Math.min(a[i].length, b[j].length) : 0)
  const table = new Float64Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) {
      const pair = worth(i, j)
      table[i * width + j] = Math.max(table[(i + 1) * width + j], table[i * width + j + 1], pair ? pair + table[(i + 1) * width + j + 1] : 0)
    }
  const raw: Piece[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    const pair = i < a.length && j < b.length ? worth(i, j) : 0
    if (pair && table[i * width + j] === pair + table[(i + 1) * width + j + 1]) raw.push(...whole(a[i++], b[j++], 0.3))
    else if (j >= b.length || (i < a.length && table[(i + 1) * width + j] >= table[i * width + j + 1])) raw.push({ kind: '-', text: a[i++] })
    else raw.push({ kind: '+', text: b[j++] })
  }
  return tidy(raw)
}

/** 読める形の違い。多くが同じなら語で、そうでなければ文どうしで比べる。 */
export function legible(before: string, after: string): Piece[] {
  const pieces = diff(before, after)
  if (!before || !after || length(pieces, '=') >= 0.6 * Math.max(before.length, after.length)) return pieces
  const [a, b] = [sentences(before), sentences(after)]
  return a.length * b.length > 1 && a.length * b.length <= 1600 ? bySentence(a, b) : whole(before, after, 0.4)
}

/** 違いのうち `at` 番目のひとまとまり（消した所と足した所の組）だけを、後の側に替えた文。 */
export function takeOne(pieces: Piece[], at: number): string {
  let out = ''
  let hunk = -1
  pieces.forEach((p, i) => {
    if (p.kind !== '=' && (pieces[i - 1]?.kind ?? '=') === '=') hunk++
    const chosen = hunk === at
    if (p.kind === '=' || (p.kind === '-' && !chosen) || (p.kind === '+' && chosen)) out += p.text
  })
  return out
}
