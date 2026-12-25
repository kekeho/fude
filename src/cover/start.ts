/** はじめの案。どれも、あとから1つずつ直せる部品でできている。 */
import { makeMotif } from './motif'
import { line } from './shapes'
import { node, type Cover, type SvgNode } from './svg'
import { makeText, type Shaper } from './text'

export interface BookText {
  title: string
  subtitle: string
  author: string
}
const isJapanese = (text: string) => /[\u3000-\u9fff]/.test(text)

const long = (line: string) => [...line].reduce((n, c) => n + (c.charCodeAt(0) < 0x2000 ? 0.56 : 1), 0)
/** 題が長くても、決めた幅に収める。 */
const fit = (text: string, size: number, room: number) => Math.min(size, room / Math.max(1, ...text.split('\n').map(long)))

/** 欧文の題は、語の切れ目で `n` 行に分ける。行の長さがなるべく揃う分け方を選ぶ。 */
function wrapped(words: string[], n: number): string[] {
  if (n === 1) return [words.join(' ')]
  let best: string[] = []
  for (let i = 1; i <= words.length - n + 1; i++) {
    const lines = [words.slice(0, i).join(' '), ...wrapped(words.slice(i), n - 1)]
    if (!best.length || Math.max(...lines.map(long)) < Math.max(...best.map(long))) best = lines
  }
  return best
}

const LEADING = 1.12
/** 題の組み方。欧文は、大きく組めるなら `most` 行まで分ける。`more` は、2行目から下に要る高さ。 */
function heading(title: string, size: number, room: number, most = 3) {
  const words = title.split(/\s+/).filter(Boolean)
  let text = title
  if (!isJapanese(title)) for (let n = 1; n <= Math.min(most, words.length) && fit(text, size, room) < size; n++) text = wrapped(words, n).join('\n')
  const got = fit(text, size, room)
  return { text, size: got, more: (text.split('\n').length - 1) * got * LEADING }
}

/** 本の言葉に合う書体と、細い字の太さ、字間、題と副題のあいだに足す高さ。 */
function faces(book: BookText) {
  const ja = isJapanese(book.title + book.subtitle + book.author)
  return { serif: ja ? 'Hiragino Mincho ProN' : 'Baskerville', sans: ja ? 'Hiragino Sans' : 'Avenir Next', light: ja ? 300 : 400, drop: ja ? 0 : 0.012, loose: (em: number) => (ja ? em : em / 3) }
}

export interface Start {
  id: string
  name: string
  /** 日本語の題にだけ合う案。 */
  japanese?: true
  make: (page: { width: number; height: number }, book: BookText, shape: Shaper) => Promise<SvgNode[]>
}

const ALL: Start[] = [
  {
    id: 'spacetime',
    name: '交わる線',
    async make({ width: w, height: h }, book, shape) {
      const { serif, sans, light, drop, loose } = faces(book)
      const pad = w * 0.095
      const title = heading(book.title, w * 0.125, w - pad * 2, 4)
      return [
        node('rect', { x: 0, y: 0, width: w, height: h, fill: '#16314b' }),
        makeMotif({ x: w * 0.3, y: 0 }, '#9fc3dd', 0.28, { kind: 'spacetime', count: 7, density: 4, seed: 11, w: w * 0.62, h: h * 0.6 }, { opacity: 0.55 }),
        await makeText({ x: pad, y: h * 0.735 - title.more }, title.size, '#ffffff', { text: title.text, leading: LEADING, family: serif, weight: 600, tight: true, tracking: loose(0.02) }, shape),
        ...(book.subtitle ? [await makeText({ x: pad, y: h * (0.79 + drop) }, fit(book.subtitle, w * 0.036, w - pad * 2), '#c3d7e6', { text: book.subtitle, family: sans, weight: light, tracking: loose(0.08) }, shape)] : []),
        ...(book.author ? [await makeText({ x: pad, y: h * 0.935 }, w * 0.032, '#ffffff', { text: book.author, family: sans, weight: 400, tracking: loose(0.12) }, shape)] : []),
      ]
    },
  },
  {
    id: 'upright',
    name: '縦書き',
    japanese: true,
    async make({ width: w, height: h }, book, shape) {
      const { serif, light, loose } = faces(book)
      const size = fit(book.title, w * 0.128, h * 0.66)
      const x = w * 0.79
      return [
        node('rect', { x: 0, y: 0, width: w, height: h, fill: '#f3eee3' }),
        node('ellipse', { cx: w * 0.3, cy: h * 0.72, rx: w * 0.17, ry: w * 0.17, fill: '#b3541e' }),
        await makeText({ x, y: h * 0.1 }, size, '#26221d', { text: book.title, family: serif, weight: 600, vertical: true, tracking: loose(0.06) }, shape),
        ...(book.subtitle ? [await makeText({ x: x - size * 1.15, y: h * 0.105 }, fit(book.subtitle, w * 0.04, h * 0.55), '#5a5247', { text: book.subtitle, family: serif, weight: light, vertical: true, tracking: loose(0.12) }, shape)] : []),
        line([{ x: w * 0.1, y: h * 0.1 }, { x: w * 0.1, y: h * 0.9 }], { stroke: '#26221d', 'stroke-width': 0.25 }),
        ...(book.author ? [await makeText({ x: w * 0.9, y: h * 0.925 }, w * 0.032, '#26221d', { text: book.author, family: serif, weight: light, align: 'end', tracking: loose(0.12) }, shape)] : []),
      ]
    },
  },
  {
    id: 'log',
    name: 'マス目',
    async make({ width: w, height: h }, book, shape) {
      const { sans, loose } = faces(book)
      const pad = w * 0.095
      const title = heading(book.title, w * 0.118, w - pad * 2)
      const top = Math.min(h * 0.19, h * 0.3 - title.more)
      return [
        node('rect', { x: 0, y: 0, width: w, height: h, fill: '#fbfaf7' }),
        makeMotif({ x: pad, y: h * 0.44 }, '#1f4e79', 0.3, { kind: 'log', count: 7, density: 3, seed: 5, w: w - pad * 2, h: h * 0.38 }),
        await makeText({ x: pad, y: top }, title.size, '#15181b', { text: title.text, leading: LEADING, family: sans, weight: 800, tight: true }, shape),
        ...(book.subtitle ? [await makeText({ x: pad, y: top + title.more + h * 0.06 }, fit(book.subtitle, w * 0.038, w - pad * 2), '#1f4e79', { text: book.subtitle, family: sans, weight: 600, tracking: loose(0.04) }, shape)] : []),
        ...(book.author ? [await makeText({ x: pad, y: h * 0.935 }, w * 0.032, '#15181b', { text: book.author, family: sans, weight: 500, tracking: loose(0.1) }, shape)] : []),
      ]
    },
  },
  {
    id: 'ring',
    name: 'リング',
    async make({ width: w, height: h }, book, shape) {
      const { serif, light, drop, loose } = faces(book)
      const title = heading(book.title, w * 0.105, w * 0.82)
      const R = w * 0.43 - title.more * 0.3
      return [
        node('rect', { x: 0, y: 0, width: w, height: h, fill: '#1d3b34' }),
        makeMotif({ x: w / 2 - R, y: h * 0.4 - R - title.more * 0.45 }, '#d9b25f', 0.3, { kind: 'ring', count: 13, density: 4, seed: 8, w: R * 2, h: R * 2 }),
        await makeText({ x: w / 2, y: h * 0.79 - title.more }, title.size, '#f6f1e2', { text: title.text, leading: LEADING, family: serif, weight: 600, align: 'middle', tracking: loose(0.1) }, shape),
        ...(book.subtitle ? [await makeText({ x: w / 2, y: h * (0.845 + drop) }, fit(book.subtitle, w * 0.034, w * 0.8), '#d9b25f', { text: book.subtitle, family: serif, weight: light, align: 'middle', tracking: loose(0.14) }, shape)] : []),
        ...(book.author ? [await makeText({ x: w / 2, y: h * 0.94 }, w * 0.03, '#f6f1e2', { text: book.author, family: serif, weight: light, align: 'middle', tracking: loose(0.14) }, shape)] : []),
      ]
    },
  },
  {
    id: 'plain',
    name: '文字のみ',
    async make({ width: w, height: h }, book, shape) {
      const { serif, light, loose } = faces(book)
      const title = heading(book.title, w * 0.1, w * 0.8, 4)
      return [
        node('rect', { x: 0, y: 0, width: w, height: h, fill: '#ffffff' }),
        await makeText({ x: w / 2, y: h * 0.3 }, title.size, '#1b1d1f', { text: title.text, leading: LEADING, family: serif, weight: 600, align: 'middle', tracking: loose(0.08) }, shape),
        ...(book.subtitle ? [await makeText({ x: w / 2, y: h * 0.36 + title.more }, fit(book.subtitle, w * 0.036, w * 0.8), '#474d53', { text: book.subtitle, family: serif, weight: light, align: 'middle', tracking: loose(0.1) }, shape)] : []),
        ...(book.author ? [await makeText({ x: w / 2, y: h * 0.9 }, w * 0.032, '#1b1d1f', { text: book.author, family: serif, weight: light, align: 'middle', tracking: loose(0.12) }, shape)] : []),
      ]
    },
  },
]

export const startsFor = (book: BookText): Start[] => ALL.filter((s) => !s.japanese || isJapanese(book.title))

export const begin = async (start: Start, page: { width: number; height: number }, book: BookText, shape: Shaper): Promise<Cover> => ({ ...page, attrs: {}, items: await start.make(page, book, shape) })
