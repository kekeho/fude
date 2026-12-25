import { t } from '../i18n'
/** 表紙の SVG を木として読み書きする。ほかの道具で作った要素も、知らないまま持ち続ける。 */

export interface SvgNode {
  /** 開いているあいだだけの名前。ファイルには書かない。 */
  id: string
  tag: string
  attrs: Readonly<Record<string, string>>
  children: readonly SvgNode[]
  /** 要素の間の文字は、タグのない子として持つ。 */
  text?: string
}

export interface Cover {
  /** 紙の大きさ（mm）。 */
  width: number
  height: number
  /** 根に付いていた、ほかの属性。 */
  attrs: Readonly<Record<string, string>>
  /** 後ろにあるものから順に。 */
  items: readonly SvgNode[]
}

let count = 0
export const newId = () => `s${++count}`
export const node = (tag: string, attrs: Record<string, string | number | undefined> = {}, children: readonly SvgNode[] = []): SvgNode => ({
  id: newId(),
  tag,
  attrs: Object.fromEntries(Object.entries(attrs).flatMap(([k, v]) => (v === undefined ? [] : [[k, typeof v === 'number' ? num(v) : v]]))),
  children,
})

/** 0.001mm より細かい端数は捨てる。 */
export const num = (v: number) => String(Math.round(v * 1000) / 1000 || 0)

export const withAttrs = (n: SvgNode, attrs: Record<string, string | number | undefined>): SvgNode => {
  const next: Record<string, string> = { ...n.attrs }
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined) delete next[k]
    else next[k] = typeof v === 'number' ? num(v) : v
  }
  return { ...n, attrs: next }
}

/** 動くもの、ほかのファイルを読むものは持ち込まない。 */
const BARRED = new Set(['script', 'foreignobject', 'iframe', 'animate', 'animatemotion', 'animatetransform', 'set'])
const safe = (name: string, value: string) =>
  !/^on/i.test(name) && !(/^(xlink:)?href$/i.test(name) && !/^\s*(#|data:image\/)/i.test(value)) && !/url\(\s*['"]?(?!#)/i.test(value)

function read(el: Element): SvgNode | null {
  if (BARRED.has(el.localName.toLowerCase())) return null
  const attrs: Record<string, string> = {}
  for (const a of Array.from(el.attributes)) if (safe(a.name, a.value) && !a.name.startsWith('xmlns')) attrs[a.name] = a.value
  const children: SvgNode[] = []
  for (const c of Array.from(el.childNodes)) {
    if (c.nodeType === 1) {
      const n = read(c as Element)
      if (n) children.push(n)
    } else if ((c.nodeType === 3 || c.nodeType === 4) && (/\S/.test(c.nodeValue!) || /^(text|tspan|textPath)$/.test(el.localName)))
      children.push({ id: newId(), tag: '', attrs: {}, children: [], text: el.localName === 'style' ? c.nodeValue!.replace(/@import[^;]*;?|url\(\s*['"]?(?!#)[^)]*\)/gi, '') : c.nodeValue! })
  }
  return { id: newId(), tag: el.localName, attrs, children }
}

const MM: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, px: 25.4 / 96, '': 25.4 / 96 }
const length = (s: string | undefined) => {
  const m = /^\s*([\d.]+)\s*(mm|cm|in|pt|px|)\s*$/.exec(s ?? '')
  return m ? Number(m[1]) * MM[m[2]] : null
}

/** 読めなければ理由を投げる。座標は、いつも mm に揃える。 */
export function parseCover(text: string): Cover {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (root.localName !== 'svg' || doc.querySelector('parsererror')) throw new Error(t('SVG として読み込めません'))
  const { attrs, children } = read(root)!
  const box = (attrs.viewBox ?? '').trim().split(/[\s,]+/).map(Number)
  const boxed = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0
  const width = length(attrs.width) ?? (boxed ? box[2] : 176)
  const height = length(attrs.height) ?? (boxed ? (width * box[3]) / box[2] : 250)
  const { width: _w, height: _h, viewBox: _v, ...rest } = attrs
  const [x, y, w, h] = boxed ? box : [0, 0, (width * 96) / 25.4, (height * 96) / 25.4]
  const same = x === 0 && y === 0 && Math.abs(w - width) < 0.01 && Math.abs(h - height) < 0.01
  // ほかの道具の SVG は px で書いてある。まとめて mm に縮める。
  const items = same || !children.length ? children : [node('g', { transform: `scale(${width / w} ${height / h}) translate(${-x} ${-y})` }, children)]
  return { width, height, attrs: rest, items }
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const quote = (s: string) => escape(s).replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;')

export function serialize(n: SvgNode, indent = ''): string {
  if (!n.tag) return escape(n.text ?? '')
  const open = `<${n.tag}${Object.entries(n.attrs).map(([k, v]) => ` ${k}="${quote(v)}"`).join('')}`
  if (!n.children.length) return `${indent}${open}/>`
  const flat = n.children.some((c) => !c.tag)
  const inner = n.children.map((c) => serialize(c, flat || !indent ? '' : `${indent}  `)).join(flat || !indent ? '' : '\n')
  return flat || !indent ? `${indent}${open}>${inner}</${n.tag}>` : `${indent}${open}>\n${inner}\n${indent}</${n.tag}>`
}

const uses = (n: SvgNode, prefix: string): boolean => Object.keys(n.attrs).some((k) => k.startsWith(prefix)) || n.children.some((c) => uses(c, prefix))

export function serializeCover(c: Cover): string {
  const spaces = ['xlink', ...Object.keys(c.attrs).flatMap((k) => (k.includes(':') && !k.startsWith('xml:') ? [k.split(':')[0]] : []))]
  const known: Record<string, string> = { xlink: 'http://www.w3.org/1999/xlink' }
  const ns = spaces.filter((s) => known[s] && c.items.some((n) => uses(n, `${s}:`))).map((s) => ` xmlns:${s}="${known[s]}"`).join('')
  const own = Object.entries(c.attrs).filter(([k]) => !k.includes(':')).map(([k, v]) => ` ${k}="${quote(v)}"`).join('')
  const head = `<svg xmlns="http://www.w3.org/2000/svg"${ns} viewBox="0 0 ${num(c.width)} ${num(c.height)}" width="${num(c.width)}mm" height="${num(c.height)}mm"${own}>`
  return `${head}\n${c.items.map((n) => serialize(n, '  ')).join('\n')}\n</svg>\n`
}

/** よその SVG を1つのものとして取り込む。中の名前が、ほかと重ならないようにする。 */
export function importSvg(text: string, page: Cover): SvgNode {
  const svg = parseCover(text)
  const own = `i${Math.random().toString(36).slice(2, 7)}-`
  const fix = (v: string) => v.replace(/url\(\s*['"]?#([^)'"]+)['"]?\s*\)/g, `url(#${own}$1)`)
  const rename = (n: SvgNode): SvgNode => ({
    ...n,
    text: n.text === undefined ? undefined : fix(n.text),
    attrs: Object.fromEntries(Object.entries(n.attrs).map(([k, v]) => [k, k === 'id' ? own + v : /^(xlink:)?href$/.test(k) && v.startsWith('#') ? `#${own}${v.slice(1)}` : fix(v)])),
    children: n.children.map(rename),
  })
  const k = Math.min(1, (page.width * 0.7) / svg.width, (page.height * 0.7) / svg.height)
  const [x, y] = [(page.width - svg.width * k) / 2, (page.height - svg.height * k) / 2]
  const { attrs } = svg
  return node('g', { ...attrs, transform: `translate(${num(x)} ${num(y)}) scale(${k})` }, svg.items.map(rename))
}
