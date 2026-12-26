import { FORMS, frameOf, stretch } from './shapes'
import { esc, labelRuns, spans, widthOf } from './label'
import { EMPTY, INK, pathOf, pointOn, byId, type Figure, type Item, type Link, type Point, type Shaped } from './model'

/** 教科書の図と同じ書体と大きさ。書体のない環境では、後ろのものを使う。 */
const FONT = `'Hiragino Mincho ProN','Noto Serif CJK JP','Yu Mincho','STIXGeneral','Apple Symbols',serif`
export const SIZE = 16
const MARGIN = 10

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
const n = (v: number) => String(Math.round(v * 10) / 10)

export interface Placed {
  x: number
  y: number
  align: 'start' | 'middle' | 'end'
  size: number
}
const LINE = 1.35

/** ラベルを書く所。1行目の下端の位置。 */
export function placeOf(f: Figure, i: Item): Placed {
  const lines = i.label.split('\n').length
  const lead = SIZE * LINE
  switch (i.kind) {
    case 'process':
      return { x: i.x - 10, y: i.y + 5 - ((lines - 1) * lead) / 2, align: 'end', size: SIZE }
    case 'event': {
      const p = pointOn(f, i)
      const up = i.side === 'up'
      return { x: p.x, y: up ? p.y - 10 - (lines - 1) * lead : p.y + 21, align: 'middle', size: SIZE }
    }
    case 'interval': {
      const p = pointOn(f, i)
      return { x: p.x + i.w / 2, y: i.side === 'up' ? p.y - 10 - (lines - 1) * lead : p.y + 22, align: 'middle', size: SIZE }
    }
    case 'link': {
      const { mid, from, to, via } = pathOf(f, i)
      // 線の右か上の、線に重ならない側に置く。曲げた線では、ふくらんだ側に置く。
      const [dx, dy] = [to.x - from.x, to.y - from.y]
      const len = Math.hypot(dx, dy) || 1
      const flat = Math.abs(dy) < Math.abs(dx) * 0.25
      if (flat && via && via.y > (from.y + to.y) / 2) return { x: mid.x, y: mid.y + 18, align: 'middle', size: SIZE }
      if (flat) return { x: mid.x, y: mid.y - 7 - (lines - 1) * lead, align: 'middle', size: SIZE }
      const side = dx * dy >= 0 ? 1 : -1
      return { x: mid.x + 6 + (Math.abs(dy) / len) * 3, y: mid.y + (side > 0 ? -1 : 10), align: 'start', size: SIZE }
    }
    case 'box':
      // 人の名前は、絵の下に書く。
      if (i.shape === 'person' || FORMS[i.shape]?.icon || FORMS[i.shape]?.beside === 'below') return { x: i.x + i.w / 2, y: i.y + i.h + 18, align: 'middle', size: SIZE }
      if (FORMS[i.shape]?.beside) {
        const left = FORMS[i.shape].beside === 'left'
        return { x: left ? i.x - 8 : i.x + i.w + 8, y: i.y + i.h / 2 + 5.5 - ((lines - 1) * lead) / 2, align: left ? 'end' : 'start', size: SIZE }
      }
      if (i.shape === 'area') return { x: i.x + 8, y: i.y + 19, align: 'start', size: SIZE }
      return { x: i.x + i.w / 2, y: i.y + i.h / 2 + 5.5 - ((lines - 1) * lead) / 2 + (i.shape === 'cylinder' ? 4 : i.shape === 'balloon' ? -Math.min(14, i.h / 3) / 2 : i.shape === 'document' ? -3 : (FORMS[i.shape]?.lift ?? 0) * i.h), align: 'middle', size: SIZE }
    case 'text':
      return { x: i.x, y: i.y, align: i.align ?? 'start', size: i.size ?? SIZE }
  }
}

function words(f: Figure, i: Item, macros: Record<string, string>): string {
  if (!i.label.trim()) return ''
  const p = placeOf(f, i)
  const color = i.color ?? INK
  const common = `${p.align === 'start' ? '' : ` text-anchor="${p.align}"`}${p.size === SIZE ? '' : ` font-size="${p.size}"`}${color === INK ? '' : ` fill="${color}"`}`
  const colorAttr = color === INK ? '' : ` fill="${color}"`
  return i.label
    .split('\n')
    .map((line, k) => {
      if (!line) return ''
      const runs = labelRuns(line, macros)
      const y = p.y + k * p.size * LINE
      if (!runs.some((r) => r.frac || r.vec)) return `<text x="${n(p.x)}" y="${n(y)}"${common}>${spans(runs, p.size)}</text>`
      // 分数またはベクトル矢印を含む行は、横位置を揃えて分子・横線・分母や上付き矢印を描く。
      const totalW = widthOf(runs) * p.size
      let curX = p.align === 'middle' ? p.x - totalW / 2 : p.align === 'end' ? p.x - totalW : p.x
      const small = Math.round(p.size * 0.78 * 10) / 10
      const parts: string[] = []
      let buf: typeof runs = []
      const flush = () => {
        if (!buf.length) return
        const w = widthOf(buf) * p.size
        parts.push(`<text x="${n(curX)}" y="${n(y)}"${p.size === SIZE ? '' : ` font-size="${p.size}"`}${colorAttr}>${spans(buf, p.size)}</text>`)
        curX += w
        buf = []
      }
      for (const r of runs) {
        if (!r.frac && !r.vec) {
          buf.push(r)
          continue
        }
        flush()
        const fw = widthOf([r]) * p.size
        if (r.vec) {
          parts.push(`<text x="${n(curX)}" y="${n(y)}"${p.size === SIZE ? '' : ` font-size="${p.size}"`}${colorAttr}>${spans([r], p.size)}</text>`)
          const ay = y - p.size * 0.86
          const x1 = curX + 1
          const x2 = curX + Math.max(fw, p.size * 0.55)
          parts.push(`<path d="M${n(x1)} ${n(ay)}H${n(x2)}M${n(x2 - 3)} ${n(ay - 2.2)}L${n(x2)} ${n(ay)}L${n(x2 - 3)} ${n(ay + 2.2)}" fill="none" stroke="${color}" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"/>`)
          curX += fw
          continue
        }
        const cx = curX + fw / 2
        const barY = y - p.size * 0.32
        parts.push(
          `<text x="${n(cx)}" y="${n(barY - p.size * 0.16)}" text-anchor="middle" font-size="${small}"${colorAttr}>${spans(r.frac!.num, small)}</text>` +
            `<line x1="${n(curX + 2)}" y1="${n(barY)}" x2="${n(curX + fw - 2)}" y2="${n(barY)}" stroke="${color}" stroke-width="1"/>` +
            `<text x="${n(cx)}" y="${n(barY + p.size * 0.72)}" text-anchor="middle" font-size="${small}"${colorAttr}>${spans(r.frac!.den, small)}</text>`,
        )
        curX += fw
      }
      flush()
      return parts.join('')
    })
    .join('')
}

function shape(b: Shaped): string {
  const color = b.color ?? INK
  const style = `fill="${b.fill ?? (b.shape === 'area' || b.shape === 'none' ? 'none' : '#fff')}"${b.shape === 'none' ? '' : ` stroke="${color}"`}${b.dash || b.shape === 'area' ? ' stroke-dasharray="5 4"' : ''}`
  if (b.shape === 'none') return b.fill ? `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" ${style}/>` : ''
  if (b.shape === 'ellipse') return `<ellipse cx="${n(b.x + b.w / 2)}" cy="${n(b.y + b.h / 2)}" rx="${n(b.w / 2)}" ry="${n(b.h / 2)}" ${style}/>`
  if (b.shape === 'cylinder') {
    const r = Math.min(8, b.h / 5)
    const arc = (sweep: 0 | 1, x: number) => `A${n(b.w / 2)} ${n(r)} 0 0 ${sweep} ${n(x)}`
    return `<path d="M${n(b.x)} ${n(b.y + r)}${arc(1, b.x + b.w)} ${n(b.y + r)}V${n(b.y + b.h - r)}${arc(1, b.x)} ${n(b.y + b.h - r)}Z" ${style}/><path d="M${n(b.x)} ${n(b.y + r)}${arc(0, b.x + b.w)} ${n(b.y + r)}" fill="none" stroke="${color}"/>`
  }
  const form = FORMS[b.shape]
  if (form) {
    const f = frameOf(form, b.x, b.y, b.w, b.h)
    const [body, ...lines] = form.paths.map((d) => stretch(d, f.x, f.y, f.w, f.h))
    return (body.trim() && `<path d="${body}" ${style} stroke-linejoin="round"/>`) + lines.map((d) => `<path d="${d}" fill="none" stroke="${color}" stroke-linejoin="round" stroke-linecap="round"/>`).join('')
  }
  const path = (d: string) => `<path d="${d}" ${style}${b.shape === 'diamond' ? '' : ' stroke-linejoin="round"'}/>`
  const [x, y, X, Y] = [b.x, b.y, b.x + b.w, b.y + b.h]
  if (b.shape === 'diamond') return path(`M${n(x + b.w / 2)} ${n(y)}L${n(X)} ${n(y + b.h / 2)}L${n(x + b.w / 2)} ${n(Y)}L${n(x)} ${n(y + b.h / 2)}Z`)
  if (b.shape === 'parallelogram') {
    const s = Math.min(b.w / 4, b.h / 2.5)
    return path(`M${n(x + s)} ${n(y)}H${n(X)}L${n(X - s)} ${n(Y)}H${n(x)}Z`)
  }
  if (b.shape === 'document') {
    const w = Math.min(10, b.h / 5)
    return path(`M${n(x)} ${n(y)}H${n(X)}V${n(Y - w)}C${n(X - b.w / 4)} ${n(Y - 2.6 * w)} ${n(x + b.w / 4)} ${n(Y + w)} ${n(x)} ${n(Y - w * 0.6)}Z`)
  }
  if (b.shape === 'balloon') {
    const [t, q] = [Math.min(14, b.h / 3), 8]
    const base = Y - t
    return path(`M${n(x + q)} ${n(y)}H${n(X - q)}Q${n(X)} ${n(y)} ${n(X)} ${n(y + q)}V${n(base - q)}Q${n(X)} ${n(base)} ${n(X - q)} ${n(base)}H${n(x + b.w * 0.36)}L${n(x + b.w * 0.2)} ${n(Y)}L${n(x + b.w * 0.22)} ${n(base)}H${n(x + q)}Q${n(x)} ${n(base)} ${n(x)} ${n(base - q)}V${n(y + q)}Q${n(x)} ${n(y)} ${n(x + q)} ${n(y)}Z`)
  }
  if (b.shape === 'person') {
    const r = Math.min(b.w / 4, b.h / 4.4)
    const cx = x + b.w / 2
    return `<circle cx="${n(cx)}" cy="${n(y + r)}" r="${n(r)}" ${style}/>${path(`M${n(cx - b.w / 2)} ${n(Y)}C${n(cx - b.w / 2)} ${n(y + 2.1 * r)} ${n(cx + b.w / 2)} ${n(y + 2.1 * r)} ${n(cx + b.w / 2)} ${n(Y)}Z`)}`
  }
  const r = b.shape === 'round' ? ` rx="${n(Math.min(b.h / 2, 10))}"` : b.shape === 'area' ? ' rx="6"' : ''
  return `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}"${r} ${style}/>`
}

/** 矢じり。`marker` は、書き出す道具によって色が抜けるので、三角をそのまま描く。 */
function head(tip: Point, from: Point, color: string): string {
  const a = Math.atan2(tip.y - from.y, tip.x - from.x)
  const at = (back: number, side: number) => `${n(tip.x - Math.cos(a) * back - Math.sin(a) * side)} ${n(tip.y - Math.sin(a) * back + Math.cos(a) * side)}`
  return `<path d="M${n(tip.x)} ${n(tip.y)}L${at(8, 3.4)}L${at(8, -3.4)}Z" fill="${color}"/>`
}
/** 線は、矢じりの付け根で止める。先まで引くと、先が太って見える。 */
const back = (tip: Point, from: Point, by: number): Point => {
  const d = Math.hypot(tip.x - from.x, tip.y - from.y) || 1
  return d <= by ? tip : { x: tip.x + ((from.x - tip.x) / d) * by, y: tip.y + ((from.y - tip.y) / d) * by }
}

function link(f: Figure, l: Link): string {
  const { from, to, via } = pathOf(f, l)
  const color = l.color ?? INK
  const [a, b] = [l.head === 'both' ? back(from, via ?? to, 6) : from, l.head === 'none' || l.lost ? to : back(to, via ?? from, 6)]
  const d = via ? `M${n(a.x)} ${n(a.y)}Q${n(via.x)} ${n(via.y)} ${n(b.x)} ${n(b.y)}` : `M${n(a.x)} ${n(a.y)}L${n(b.x)} ${n(b.y)}`
  const line = `<path d="${d}" fill="none" stroke="${color}"${l.dash ? ' stroke-dasharray="5 4"' : ''}/>`
  const heads = (l.head === 'both' ? head(from, via ?? to, color) : '') + (l.head !== 'none' && !l.lost ? head(to, via ?? from, color) : '')
  return line + heads + (l.lost ? cross(to, 5, '#bf0000') : '')
}
const cross = (p: Point, r: number, color: string) => `<path d="M${n(p.x - r)} ${n(p.y - r)}L${n(p.x + r)} ${n(p.y + r)}M${n(p.x + r)} ${n(p.y - r)}L${n(p.x - r)} ${n(p.y + r)}" stroke="${color}" stroke-width="2"/>`

/** 1つのものを SVG にする。 */
export function drawItem(f: Figure, i: Item, macros: Record<string, string> = {}): string {
  const color = i.color ?? INK
  let out = ''
  if (i.kind === 'process') {
    const end = { x: i.x + i.w, y: i.y }
    out = `<path d="M${n(i.x)} ${n(i.y)}H${n(i.arrow ? end.x - 6 : end.x)}" stroke="${color}"/>${i.arrow ? head(end, i, color) : ''}`
  } else if (i.kind === 'event') {
    const p = pointOn(f, i)
    if (i.mark === 'cross') out = cross(p, 6, i.color ?? '#bf0000')
    else if (i.mark !== 'none') out = `<circle cx="${n(p.x)}" cy="${n(p.y)}" r="4" fill="${i.mark === 'ring' ? '#fff' : color}"${i.mark === 'ring' ? ` stroke="${color}"` : ''}/>`
  } else if (i.kind === 'interval') {
    const p = pointOn(f, i)
    const c = i.color ?? '#1f4e79'
    out = `<path d="M${n(p.x)} ${n(p.y)}H${n(p.x + i.w)}M${n(p.x)} ${n(p.y - 6)}v12M${n(p.x + i.w)} ${n(p.y - 6)}v12" stroke="${c}" stroke-width="2.5"/>`
  } else if (i.kind === 'box') out = shape(i)
  else if (i.kind === 'link') out = link(f, i)
  return out + words(f, i, macros)
}

/** 描く順。囲みの枠を後ろに、線、矢印、点の順に重ねる。箱と文字は、並べた順のまま。 */
const DEPTH: Record<Item['kind'], number> = { box: 1, process: 2, interval: 3, link: 4, event: 5, text: 6 }
export const ordered = (f: Figure): Item[] =>
  f.items.map((i, at) => ({ i, at, d: i.kind === 'box' && i.shape === 'area' ? 0 : DEPTH[i.kind] })).sort((a, b) => a.d - b.d || a.at - b.at).map((x) => x.i)

export function wordsRect(f: Figure, i: Item, macros: Record<string, string> = {}): Rect | null {
  if (!i.label.trim()) return null
  const p = placeOf(f, i)
  const lines = i.label.split('\n')
  const w = Math.max(...lines.map((l) => widthOf(labelRuns(l, macros)))) * p.size
  return { x: p.align === 'start' ? p.x : p.align === 'end' ? p.x - w : p.x - w / 2, y: p.y - p.size * 0.88, w, h: p.size * (1.15 + (lines.length - 1) * LINE) }
}
/** ものが占める四角。文字も入れる。 */
export function rectOf(f: Figure, i: Item, macros: Record<string, string> = {}, text = true): Rect {
  let r: Rect
  if (i.kind === 'process') r = { x: i.x, y: i.y - 5, w: i.w, h: 10 }
  else if (i.kind === 'event') {
    const p = pointOn(f, i)
    r = { x: p.x - 6, y: p.y - 6, w: 12, h: 12 }
  } else if (i.kind === 'interval') {
    const p = pointOn(f, i)
    r = { x: p.x - 1, y: p.y - 7, w: i.w + 2, h: 14 }
  } else if (i.kind === 'box') r = { x: i.x, y: i.y, w: i.w, h: i.h }
  else if (i.kind === 'link') {
    const { from, to, mid } = pathOf(f, i)
    const [xs, ys] = [[from.x, to.x, mid.x], [from.y, to.y, mid.y]]
    r = { x: Math.min(...xs) - 3, y: Math.min(...ys) - 3, w: Math.max(...xs) - Math.min(...xs) + 6, h: Math.max(...ys) - Math.min(...ys) + 6 }
  } else r = { x: i.x, y: i.y - 14, w: 0, h: 18 }
  const w = text ? wordsRect(f, i, macros) : null
  return w ? join(r, w) : r
}
const join = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}
export function boundsOf(f: Figure, items = f.items, macros: Record<string, string> = {}, labels = true): Rect | null {
  return items.length ? items.map((i) => rectOf(f, i, macros, labels || i.kind === 'text')).reduce(join) : null
}

/** 書き出す SVG。もとの中身を属性に残し、あとからまた編集できるようにする。 */
export function toSvg(f: Figure, macros: Record<string, string> = {}): string {
  const b = boundsOf(f, f.items, macros) ?? { x: 0, y: 0, w: 320, h: 120 }
  const [x, y] = [Math.floor(b.x - MARGIN), Math.floor(b.y - MARGIN)]
  const [w, h] = [Math.ceil(b.x + b.w + MARGIN) - x, Math.ceil(b.y + b.h + MARGIN) - y]
  const body = ordered(f)
    .map((i) => drawItem(f, i, macros))
    .filter(Boolean)
    .map((s) => `  ${s}`)
    .join('\n')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" font-family="${FONT}" font-size="${SIZE}" fill="${INK}" data-fude="${esc(JSON.stringify(f))}">\n${body}\n</svg>\n`
}

/** 表にない形。知らない形は、四角として開く。 */
const KNOWN = new Set<string>(['rect', 'round', 'ellipse', 'diamond', 'parallelogram', 'cylinder', 'document', 'balloon', 'person', 'area', 'none'])
const KINDS = new Set(['process', 'event', 'interval', 'box', 'link', 'text'])
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const COLOR = /^(?:#[0-9a-f]{3,8}|[a-z]{1,20})$/i
/** ファイルから読んだ部品を確かめる。人からもらった本もあるので、決めた形の値だけを通す。置けないものは null。 */
function sound(raw: unknown): Item | null {
  const i = raw as Record<string, unknown> | null
  if (!i || typeof i !== 'object' || typeof i.id !== 'string' || typeof i.kind !== 'string' || !KINDS.has(i.kind)) return null
  const end = (e: unknown) => {
    const { on, x, y } = (e ?? {}) as Record<string, unknown>
    return typeof on === 'string' ? { on, x: num(x) ? x : 0, y: num(y) ? y : 0 } : num(x) && num(y) ? { x, y } : null
  }
  const needs: Record<string, string[]> = { process: ['x', 'y', 'w'], event: ['x'], interval: ['x', 'w'], box: ['x', 'y', 'w', 'h'], text: ['x', 'y'], link: [] }
  if (!needs[i.kind].every((k) => num(i[k]))) return null
  const [from, to] = [end(i.from), end(i.to)]
  if (i.kind === 'link' && (!from || !to)) return null
  if ((i.kind === 'event' || i.kind === 'interval') && typeof i.on !== 'string') return null
  const one = (key: string, of: string[], other?: string) => (of.includes(i[key] as string) ? { [key]: i[key] } : other ? { [key]: other } : {})
  const yes = (key: string) => (typeof i[key] === 'boolean' ? { [key]: i[key] } : {})
  return {
    id: i.id,
    kind: i.kind,
    ...(i.kind === 'box' && { shape: typeof i.shape === 'string' && (KNOWN.has(i.shape) || Object.hasOwn(FORMS, i.shape)) ? i.shape : 'rect' }),
    label: typeof i.label === 'string' ? i.label : '',
    ...Object.fromEntries(['x', 'y', 'w', 'h', 'bend', 'size'].filter((k) => num(i[k])).map((k) => [k, i[k]])),
    ...Object.fromEntries(['color', 'fill'].filter((k) => typeof i[k] === 'string' && COLOR.test(i[k] as string)).map((k) => [k, i[k]])),
    ...(i.kind === 'link' && { from, to, ...one('head', ['end', 'both', 'none'], 'end') }),
    ...((i.kind === 'event' || i.kind === 'interval') && { on: i.on, ...one('side', ['up', 'down'], 'up') }),
    ...(i.kind === 'event' && one('mark', ['dot', 'ring', 'cross', 'none'], 'dot')),
    ...(i.kind === 'text' && one('align', ['start', 'middle', 'end'])),
    ...yes('dash'),
    ...yes('lost'),
    ...yes('arrow'),
  } as Item
}
/** fude で描いた図なら、もとの中身を取り出す。ほかの道具で作った SVG は null。 */
export function fromSvg(svg: string): Figure | null {
  const raw = /<svg\b[^>]*?\sdata-fude="([^"]*)"/.exec(svg)?.[1]
  if (!raw) return null
  try {
    const f = JSON.parse(raw.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Figure
    if (f?.v !== 1 || !Array.isArray(f.items)) return null
    const items = f.items.map(sound).filter((i): i is Item => !!i)
    const kept = { ...EMPTY, items }
    // 乗っていた線がないものは、置く所がない。
    return { ...kept, items: items.filter((i) => (i.kind !== 'event' && i.kind !== 'interval') || byId(kept, i.on)?.kind === 'process') }
  } catch {
    return null
  }
}
