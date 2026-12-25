/** 表紙の文字。形は図形として書き、組み直すための元の文と書体を属性に添える。 */
import { matrixText, parseTransform, times, type Matrix, type Point } from './shapes'
import { node, withAttrs, type SvgNode } from './svg'

export interface Glyph {
  /** 長さの単位は文字の大きさ。命令は M L Q C Z だけで、座標は絶対。 */
  d: string
  adv: number
}
export interface FontStyle {
  family: string
  weight: number
  italic: boolean
  vertical: boolean
  tight: boolean
}
export type Shaper = (lines: string[], style: FontStyle) => Promise<Glyph[][]>

export interface TextLook extends FontStyle {
  text: string
  /** 字と字の間に足す幅と、行の送り。単位は文字の大きさ。 */
  tracking: number
  leading: number
  align: 'start' | 'middle' | 'end'
}

export function lookOf(n: SvgNode): TextLook {
  const a = n.attrs
  const n_ = (v: string | undefined, or: number) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : or)
  return {
    text: a['data-text'] ?? '',
    family: a['data-font'] ?? 'Hiragino Mincho ProN',
    weight: n_(a['data-weight'], 600),
    italic: a['data-italic'] !== undefined,
    vertical: a['data-vertical'] !== undefined,
    tight: a['data-tight'] !== undefined,
    tracking: n_(a['data-tracking'], 0),
    leading: n_(a['data-leading'], 1.5),
    align: (['middle', 'end'] as const).find((x) => x === a['data-align']) ?? 'start',
  }
}

/** 座標をずらす。 */
const shifted = (d: string, x: number, y: number) =>
  d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, a, b) => `${Math.round((Number(a) + x) * 1e4) / 1e4} ${Math.round((Number(b) + y) * 1e4) / 1e4}`)

/** 横組みは1行目の基線の端、縦組みは1行目の上の中央が原点。 */
export function setLines(lines: Glyph[][], look: Pick<TextLook, 'vertical' | 'tracking' | 'leading' | 'align'>): string {
  return lines
    .map((glyphs, row) => {
      const gaps = glyphs.filter((g, i) => g.adv > 0 && i < glyphs.length - 1).length
      const length = glyphs.reduce((n, g) => n + g.adv, 0) + gaps * look.tracking
      let at = look.align === 'middle' ? -length / 2 : look.align === 'end' ? -length : 0
      return glyphs
        .map((g) => {
          const d = look.vertical ? shifted(g.d, -row * look.leading, at) : shifted(g.d, at, row * look.leading)
          at += g.adv + (g.adv > 0 ? look.tracking : 0)
          return d
        })
        .join('')
    })
    .join('')
}

const cache = new Map<string, Promise<Glyph[][]>>()
const shapes = (shape: Shaper, look: TextLook) => {
  const style = { family: look.family, weight: look.weight, italic: look.italic, vertical: look.vertical, tight: look.tight }
  const key = JSON.stringify([look.text, style])
  let hit = cache.get(key)
  if (!hit) {
    if (cache.size > 400) cache.clear()
    cache.set(key, (hit = shape(look.text.split('\n'), style)))
    hit.catch(() => cache.delete(key))
  }
  return hit
}

/** 書き方を変えて組み直す。空の文字は、形のない要素として残る。 */
export async function withLook(n: SvgNode, change: Partial<TextLook>, shape: Shaper): Promise<SvgNode> {
  const look = { ...lookOf(n), ...change }
  const d = setLines(await shapes(shape, look), look)
  const next = withAttrs(n, {
    'data-text': look.text,
    'data-font': look.family,
    'data-weight': look.weight,
    'data-italic': look.italic ? '' : undefined,
    'data-vertical': look.vertical ? '' : undefined,
    'data-tight': look.tight ? '' : undefined,
    'data-tracking': look.tracking || undefined,
    'data-leading': look.leading,
    'data-align': look.align === 'start' ? undefined : look.align,
    role: 'img',
    'aria-label': look.text.replace(/\n/g, ' '),
  })
  return { ...next, children: [node('path', { d })] }
}

/** 文字の大きさ（mm）。 */
export const sizeOf = (n: SvgNode) => {
  const m = parseTransform(n.attrs.transform)
  return Math.hypot(m[0], m[1])
}
/** 原点の位置は変えずに、大きさを変える。 */
export const withSize = (n: SvgNode, size: number): SvgNode => {
  const m = parseTransform(n.attrs.transform)
  const k = size / (Math.hypot(m[0], m[1]) || 1)
  return withAttrs(n, { transform: matrixText(times(m, [k, 0, 0, k, 0, 0])) })
}

export const makeText = (at: Point, size: number, fill: string, look: Partial<TextLook> & { text: string }, shape: Shaper): Promise<SvgNode> => {
  const m: Matrix = [size, 0, 0, size, at.x, at.y]
  return withLook(node('g', { fill, transform: matrixText(m) }), look, shape)
}

/** 1ポイントは 1/72 インチ。 */
export const PT = 25.4 / 72
