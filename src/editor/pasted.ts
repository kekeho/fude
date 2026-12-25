/**
 * Word、Google ドキュメント、Web ページなどから、書式ごと貼り付けたときの下ごしらえ。
 * 表、画像、ふりがなを黙って落とさず、見た目だけの指定は持ち込まない。
 */
import { DOMSerializer, Slice } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import { getBookLang, t } from '../i18n'
import type { Json } from '../qmd/parse'
import { writeGloss } from '../qmd/ruby'
import { inlineToQmd } from '../qmd/serialize'
import { writeTable } from '../qmd/table'
import { newId } from './ids'
import { schema } from './schema'

const atom = (doc: Document, tag: 'span' | 'div', type: string, attrs: Record<string, string>) => {
  const el = doc.createElement(tag)
  el.dataset.type = type
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(`data-${k}`, v)
  return el
}
const rename = (el: Element, tag: string) => {
  const next = el.ownerDocument.createElement(tag)
  next.append(...el.childNodes)
  el.replaceWith(next)
  return next
}
const unwrap = (el: Element) => el.replaceWith(...el.childNodes)
const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)]
const styleOf = (el: Element) => (el.getAttribute('style') ?? '').toLowerCase()
const flat = (s: string) => s.replace(/[\s\u00a0]+/g, ' ').trim()

/** マス目の中身。太字、斜体、コード、リンクだけを残す。 */
function cellOf(cell: Element): string {
  const out: Json[] = []
  const walk = (node: Node, marks: { type: string; attrs?: Record<string, unknown> }[]) => {
    if (node.nodeType === 3) {
      const text = (node.textContent ?? '').replace(/[\s\u00a0]+/g, ' ')
      if (text) out.push({ type: 'text', text, ...(marks.length && { marks }) } as Json)
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (el.getAttribute('data-type') === 'rawInline') return void out.push({ type: 'rawInline', attrs: { raw: el.getAttribute('data-raw') } } as Json)
    if (tag === 'br' || (tag === 'p' && out.length)) out.push({ type: 'text', text: ' ' } as Json)
    const type = { b: 'bold', strong: 'bold', i: 'italic', em: 'italic', code: 'code' }[tag]
    const href = tag === 'a' && /^https?:/.test(el.getAttribute('href') ?? '') ? el.getAttribute('href') : null
    const next = type && !marks.some((m) => m.type === type) ? [...marks, { type }] : href ? [...marks, { type: 'link', attrs: { href, title: null } }] : marks
    el.childNodes.forEach((c) => walk(c, next))
  }
  walk(cell, [])
  return inlineToQmd(out).replace(/\s*\n\s*/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim()
}

/** 表を、Markdown の表にする。並べるためだけの表（1列だけ、中に見出しやリストがあるもの）は、ばらして文にする。 */
function tableOf(table: HTMLTableElement): string | null {
  if (table.querySelector('table, h1, h2, h3, h4, ul, ol, pre, blockquote')) return null
  const rows = [...table.rows].map((r) => [...r.cells].flatMap((c) => [cellOf(c), ...Array.from({ length: Math.min(20, c.colSpan) - 1 }, () => '')])).filter((r) => r.some(Boolean))
  const wide = Math.max(0, ...rows.map((r) => r.length))
  if (wide < 2 || !rows.length) return null
  const full = rows.map((r) => Array.from({ length: wide }, (_, i) => r[i] ?? ''))
  const [head, ...body] = full
  const right = (i: number) => body.length > 0 && body.every((r) => /^[-+¥$€]?[\d,.\s]*%?$/.test(r[i])) && body.some((r) => /\d/.test(r[i]))
  return writeTable({ head, rows: body, aligns: head.map((_, i) => (right(i) ? 'right' : null)) as never, dashes: head.map(() => 3), padded: true })
}

/** Word の箇条書き。段落に印を付けただけの形で来るので、リストに組み直す。 */
function wordLists(doc: Document) {
  const items = all(doc.body, 'p').filter((p) => /mso-list:\s*l\d/.test(styleOf(p)))
  let run: { lists: HTMLElement[]; last: Element } | null = null
  for (const p of items) {
    const level = Math.max(1, Number(/level(\d+)/.exec(styleOf(p))?.[1] ?? 1))
    const mark = all(p, 'span').find((s) => /mso-list:\s*ignore/.test(styleOf(s)))
    const ordered = /^[\s\u00a0(（]*(?:\d+|[a-z]|[ivx]+|[\u2460-\u2473])[.)）、]?[\s\u00a0]*$/i.test(mark?.textContent ?? '') && /[\d.)）\u2460-\u2473]/.test(mark?.textContent ?? '')
    mark?.remove()
    if (run && run.last.nextElementSibling !== p) run = null
    const lists: HTMLElement[] = run ? run.lists.slice(0, level) : []
    const li = doc.createElement('li')
    while (lists.length < level) {
      const list = doc.createElement(ordered ? 'ol' : 'ul')
      const parent = lists.at(-1)
      if (!parent) p.before(list)
      else {
        if (!parent.lastElementChild) parent.append(doc.createElement('li'))
        parent.lastElementChild!.append(list)
      }
      lists.push(list)
    }
    lists.at(-1)!.append(li)
    const top = lists[0]
    li.append(p)
    run = { lists, last: top }
  }
}

/** 外から来た HTML を、fude が読める形に直す。 */
export function tidy(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const { body } = doc
  all(body, 'style, script, meta, title, o\\:p').forEach((x) => (x.tagName.toLowerCase() === 'o:p' ? unwrap(x) : x.remove()))
  // fude の内側で使う属性を、外から持ち込ませない。数式や生のブロックになりすませるため。
  for (const el of all(body, '*')) for (const { name } of [...el.attributes]) if (name.startsWith('data-')) el.removeAttribute(name)
  wordLists(doc)
  // Google ドキュメントは、全体を「太字でない b」で包む。
  all(body, 'b, strong').filter((x) => /font-weight:\s*(normal|[1-4]00)/.test(styleOf(x))).forEach(unwrap)
  for (const s of all(body, 'span')) {
    if (s.dataset.type) continue
    const style = styleOf(s)
    const wants = [[/font-weight:\s*(bold|[6-9]00)/, 'strong', 'b, strong, h1, h2, h3, h4, h5, h6, th'], [/font-style:\s*italic/, 'em', 'i, em'], [/text-decoration[^;]*line-through/, 's', 's, del']] as const
    for (const [has, tag, within] of wants) {
      if (!has.test(style) || s.closest(within) || !s.textContent?.trim()) continue
      const mark = doc.createElement(tag)
      mark.append(...s.childNodes)
      s.append(mark)
    }
  }
  const ja = getBookLang() === 'ja'
  for (const r of all(body, 'ruby')) {
    const reading = flat(all(r, 'rt').map((x) => x.textContent).join(''))
    all(r, 'rt, rp').forEach((x) => x.remove())
    const base = flat(r.textContent ?? '')
    r.replaceWith(base && reading && ja ? atom(doc, 'span', 'rawInline', { raw: writeGloss({ base, reading }) }) : base + (reading ? t('（{x}）', { x: reading }) : ''))
  }
  if (ja)
    for (const e of all(body, '[class*="sesame"], [class*="kenten"], [class*="bouten"], [style*="text-emphasis"]')) {
      const base = flat(e.textContent ?? '')
      if (base && !e.children.length && !/text-emphasis[^;]*:\s*none/.test(styleOf(e))) e.replaceWith(atom(doc, 'span', 'rawInline', { raw: writeGloss({ base, reading: null }) }))
    }
  for (const img of all(body, 'img')) {
    const src = img.getAttribute('src') ?? ''
    const alt = flat(img.getAttribute('alt') ?? '').replace(/[[\]]/g, '')
    // 1画素の計測用の画像は、絵ではない。
    if (img.getAttribute('width') === '1' || img.getAttribute('height') === '1') img.remove()
    else if (/^https?:\/\/[^\s()]+$/.test(src)) img.replaceWith(atom(doc, 'span', 'rawInline', { raw: `![${alt}](${src})` }))
    else img.replaceWith(alt ? t('（画像: {alt}）', { alt }) : t('（画像）'))
  }
  for (const table of all(body, 'table')) {
    if (!table.isConnected) continue
    const text = tableOf(table as HTMLTableElement)
    if (text) table.replaceWith(atom(doc, 'div', 'rawBlock', { text }))
    else all(table, 'td, th').filter((c) => c.closest('table') === table).forEach((c) => rename(c, 'div'))
  }
  // 段落のあいだの空行は、改行ではない。
  const BLOCK = /^(p|div|h[1-6]|ul|ol|table|blockquote|pre|figure|hr)$/i
  for (const br of all(body, 'br')) {
    const [a, b] = [br.previousElementSibling, br.nextElementSibling]
    const text = (n: Node | null) => n?.nodeType === 3 && !!n.textContent?.trim()
    if (!text(br.previousSibling) && !text(br.nextSibling) && (!a || BLOCK.test(a.tagName)) && (!b || BLOCK.test(b.tagName)) && (a || b)) br.remove()
  }
  // 章の題は1つだけ。題のある所へ貼るので、見出しを1つずつ下げる。
  if (body.querySelector('h1')) for (let n = 5; n > 0; n--) all(body, `h${n}`).forEach((h) => rename(h, `h${n + 1}`))
  return body.innerHTML
}

/** このアプリで写したものの印。外のページが真似できないよう、当てられない文字列にする。 */
const seal = (): string => {
  try {
    const kept = localStorage.getItem('fude:seal')
    if (kept) return kept
    const made = newId() + newId()
    localStorage.setItem('fude:seal', made)
    return made
  } catch {
    return (spare ??= newId() + newId())
  }
}
let spare: string | null = null

/** 写すときに、先頭の要素に印を付ける。 */
class Sealed extends DOMSerializer {
  serializeFragment(...args: Parameters<DOMSerializer['serializeFragment']>) {
    const out = super.serializeFragment(...args)
    const first = out.firstChild
    // 入れ子の中身を書き出すときにも呼ばれる。印は、いちばん外にだけ要る。
    if (!args[2] && first?.nodeType === 1) (first as HTMLElement).dataset.fude = seal()
    return out
  }
}

export const pastedPlugin = () => {
  let outside = false
  const plain = DOMSerializer.fromSchema(schema)
  return new Plugin({
    props: {
      clipboardSerializer: new Sealed(plain.nodes, plain.marks),
      handlePaste(view, event) {
        // ほかの端末の fude で写したもの（ユニバーサルクリップボード）。一緒に来る、原稿の書き方のままの文字を使う。
        const html = event.clipboardData?.getData('text/html') ?? ''
        const text = event.clipboardData?.getData('text/plain')
        if (!text || !/\sdata-fude="/.test(html) || html.includes(`data-fude="${seal()}"`)) return false
        const slice = view.someProp('clipboardTextParser', (f) => f(text, view.state.selection.$from, false, view))
        if (!slice) return false
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'))
        return true
      },
      transformPastedHTML(html) {
        // fude の中で写したものは、そのまま使える。
        outside = !html.includes(`data-fude="${seal()}"`)
        if (!outside) return html
        try {
          return tidy(html)
        } catch {
          return html.replace(/\sdata-[\w-]+/gi, ' data-x') // 整えられなくても、貼り付けは止めない
        }
      },
      transformPasted(slice) {
        if (!outside) return slice
        outside = false
        const { firstChild, lastChild, childCount } = slice.content
        // 見出しや表から始まるものを、前の段落の続きにしない。
        const open = (n: typeof firstChild) => n?.type.name === 'paragraph'
        return childCount > 1 ? new Slice(slice.content, open(firstChild) ? slice.openStart : 0, open(lastChild) ? slice.openEnd : 0) : slice
      },
    },
  })
}
