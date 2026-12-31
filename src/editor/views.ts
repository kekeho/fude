import { putOff } from './near'
import { cmdKey } from '../platform/keys'
import type { Node } from '@tiptap/pm/model'
import type { NodeViewConstructor } from '@tiptap/pm/view'
import { isComment, divLabel, isTableTwoCol, isTwoCol, parseAttrs } from '../qmd/attrs'
import { backPageOf } from '../qmd/backmatter'
import { parseCite } from '../qmd/markdown'
import { readTable } from '../qmd/table'
import { TOUCH } from '../platform/screen'
import { markOf } from '../editions/marks'
import { closed, editField, field } from './field'
import { citeText, frontTitle, guideText, mathHtml, pseudocodeHtml, qmdInlineHtml, rawInlineText, refs, renderTableHtml } from './render'
import { inBook, t } from '../i18n'

type View = ReturnType<NodeViewConstructor>
/** 直している途中の、書きかけの式で画面が揺れないように、最後に組めたものを覚えておく。 */
interface Kept {
  editing: boolean
  html: string
}
type Draw = (dom: HTMLElement, node: Node, kept: Kept) => void

/** 数式を組む。直している途中で組めないあいだは、前に組めたものを薄く残す。 */
const putMath = (dom: HTMLElement, tex: string, display: boolean, kept: Kept) => {
  const html = mathHtml(tex, display)
  const broken = html.startsWith('<code class="broken"')
  if (!broken) kept.html = html
  const stale = broken && kept.editing && !!kept.html
  dom.innerHTML = stale ? kept.html : html
  dom.classList.toggle('is-stale', stale)
}

const el = (tag: string, className = '', text = '') => {
  const e = document.createElement(tag)
  if (className) e.className = className
  if (text) e.textContent = text
  return e
}

const setId = (dom: HTMLElement, node: Node) => {
  if (node.attrs.bid) dom.dataset.bid = node.attrs.bid
}

/** 中身を直接は打てないノード。クリックすると、下に入力欄が出る。 */
const atom =
  (tag: string, className: string, attr: string, draw: Draw, live = false): NodeViewConstructor =>
  (node, view, getPos): View => {
    const dom = el(tag, className)
    let current = node
    const kept: Kept = { editing: false, html: '' }
    const paint = () => {
      const now = field.getState(view.state)
      kept.editing = !!now && now.pos === getPos()
      if (kept.editing) closed.add(settle)
      // 近づいてから組むときは、もう選ばれていることがある。
      const selected = dom.classList.contains('is-selected')
      dom.className = className
      dom.classList.toggle('is-selected', selected)
      dom.replaceChildren()
      refs.within(view, () => draw(dom, current, kept))
    }
    // 欄を閉じたら、書いてあるとおりに出し直す。
    const settle = () => {
      closed.delete(settle)
      if (dom.classList.contains('is-stale')) paint()
    }
    setId(dom, node)
    if (attr !== 'tex' || !putOff(view, dom, node.attrs.tex, paint)) paint()
    dom.addEventListener('click', (e) => {
      // 表や図の説明の中の参照は、押したものへ移る。指の端末には ⌘ がないので、押すだけで移る。
      const inside = (e.target as HTMLElement).closest<HTMLElement>('[data-ref]')?.dataset.ref
      if (TOUCH && inside && refs.labels.has(inside)) return refs.go(inside)
      if (cmdKey(e)) {
        const label = inside ?? (current.type.name === 'cite' ? parseCite(current.attrs.raw).items.find((i) => refs.labels.has(i.key))?.key : undefined)
        if (label) return refs.go(label)
      }
      const pos = getPos()
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-attr]')?.dataset.attr ?? attr
      // 表では、押したマス目から直す。結合セルでは論理座標 `data-row` / `data-col` を使う。
      const cell = (e.target as HTMLElement).closest<HTMLTableCellElement>('.raw-block td, .raw-block th')
      const at: [number, number] | undefined = cell
        ? cell.dataset.row !== undefined && cell.dataset.col !== undefined
          ? [Number(cell.dataset.row), Number(cell.dataset.col)]
          : [(cell.parentElement as HTMLTableRowElement).rowIndex, cell.cellIndex]
        : undefined
      if (pos !== undefined) editField(view, pos, target, at)
    })
    if (live) refs.listeners.add(paint)
    return {
      dom,
      update(next) {
        if (next.type !== current.type) return false
        const same = next.sameMarkup(current)
        current = next
        setId(dom, next)
        if (!same) paint()
        return true
      },
      selectNode: () => dom.classList.add('is-selected'),
      deselectNode: () => dom.classList.remove('is-selected'),
      ignoreMutation: () => true,
      destroy: () => (closed.delete(settle), void refs.listeners.delete(paint)),
    }
  }

/** 属性（ラベルなど）を見せる小さな札。 */
const tag = (attr: string, text: string, title = '') => {
  const chip = el('button', 'tag', text)
  chip.dataset.attr = attr
  chip.title = title
  chip.contentEditable = 'false'
  chip.tabIndex = -1
  return chip
}

/** 中身が編集できるブロック。`head` と `tail` は飾り。 */
const wrapper =
  (tagName: string, contentTag: string, decorate: (parts: { dom: HTMLElement; head: HTMLElement; content: HTMLElement }, node: Node) => void, live = false): NodeViewConstructor =>
  (node, view, getPos): View => {
    const dom = el(tagName)
    const head = el('div', 'head')
    head.contentEditable = 'false'
    const content = el(contentTag, 'content')
    dom.append(head, content)
    let current = node
    const paint = () => {
      head.replaceChildren()
      refs.within(view, () => decorate({ dom, head, content }, current))
    }
    setId(dom, node)
    paint()
    if (live) refs.listeners.add(paint)
    head.addEventListener('mousedown', (e) => {
      const go = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go
      if (go && e.button === 0) {
        e.preventDefault()
        return refs.go(go)
      }
      const attr = (e.target as HTMLElement).closest<HTMLElement>('[data-attr]')?.dataset.attr
      const pos = getPos()
      e.preventDefault()
      if ((e.target as HTMLElement).closest('[data-draw]') && view.editable) return refs.draw((current.attrs.bid as string | null) ?? null, String(current.attrs.src ?? ''), view)
      if (attr && pos !== undefined) editField(view, pos, attr)
    })
    return {
      dom,
      contentDOM: content,
      update(next) {
        if (next.type !== current.type) return false
        const same = next.sameMarkup(current)
        current = next
        setId(dom, next)
        if (!same) paint()
        return true
      },
      stopEvent: (e) => head.contains(e.target as globalThis.Node),
      ignoreMutation: (m) => m.type !== 'selection' && !content.contains(m.target),
      destroy: () => void refs.listeners.delete(paint),
    }
  }

export const views: Record<string, NodeViewConstructor> = {
  mathInline: atom('span', 'math', 'tex', (dom, n, kept) => putMath(dom, n.attrs.tex, false, kept)),
  mathBlock: atom('div', 'math-block', 'tex', (dom, n, kept) => {
    putMath(dom, n.attrs.tex, true, kept)
    dom.append(tag('attrs', parseAttrs(n.attrs.attrs).id ?? t('ラベル'), t('式のラベル')))
    dom.classList.toggle('no-label', !n.attrs.attrs)
  }),
  cite: atom(
    'span',
    'cite',
    'raw',
    (dom, n) => {
      const c = citeText(n.attrs.raw)
      dom.textContent = c.text
      dom.title = n.attrs.raw
      dom.classList.toggle('is-unknown', c.unknown)
      dom.classList.toggle('is-ref', c.ref)
      dom.classList.toggle('is-sup', !!c.sup)
    },
    true,
  ),
  rawInline: atom('span', 'raw-inline', 'raw', (dom, n) => {
    const r = rawInlineText(n.attrs.raw)
    if (r.kind === 'ruby') {
      const ruby = el('ruby', '', r.text)
      ruby.append(el('rt', '', r.title || '　'))
      dom.append(ruby)
    } else {
      dom.textContent = r.text
      dom.title = r.title
    }
    dom.classList.add(`raw-${r.kind}`)
  }),
  pseudocode: atom('div', 'pseudocode', 'text', (dom, n, kept) => {
    const { html, error } = pseudocodeHtml(n.attrs.text)
    if (html) kept.html = html
    const stale = !html && !!error && kept.editing && !!kept.html
    dom.classList.toggle('is-stale', stale)
    if (html || stale) dom.innerHTML = html || kept.html
    else dom.append(el('pre', 'raw', n.attrs.text || t('擬似コード')))
    if (error) dom.append(el('div', 'problem', t('表示できません: {error}', { error })))
    const label = /^#\|\s*label:\s*(\S+)/m.exec(n.attrs.text)?.[1]
    if (label) dom.append(tag('text', label))
  }),
  rawBlock: atom('div', 'raw-block', 'text', (dom, n) => {
    const text: string = n.attrs.text
    const tbl = readTable(text)
    if (tbl) dom.innerHTML = renderTableHtml(tbl)
    else if (/^: /.test(text)) {
      const caption = el('p', 'table-caption')
      caption.innerHTML = qmdInlineHtml(text.replace(/^: /, '').replace(/\s*\{[^{}]*\}$/, '')) || t('表の説明')
      dom.append(caption)
      const label = /\{#(tbl-[^\s}]*)/.exec(text)?.[1]
      const wide = isTableTwoCol(text)
      if (label || wide) dom.append(tag('text', [label, wide && t('2段')].filter(Boolean).join(' · ')))
    }
    else if (isComment(text)) {
      const note = el('p', markOf(text) ? 'comment is-mark' : 'comment', text.replace(/^\s*<!--\s*|\s*-->\s*$/g, '') || '<!-- -->')
      note.title = t('コメント（本には出ません）')
      dom.append(note)
    } else dom.append(el('pre', 'raw', text || t('ソース')))
  }),
  frontmatter: atom('div', 'frontmatter', 'text', (dom, n) => {
    dom.append(el('span', '', frontTitle(n.attrs.text) || t('文書設定')), el('span', 'hint', t('文書設定')))
  }),
  figure: (node, view, getPos) => {
    const img = el('img') as HTMLImageElement
    const draw = tag('draw', t('図を編集'), t('fude で描いた図を編集'))
    delete draw.dataset.attr
    draw.dataset.draw = ''
    let shown = ''
    let latestSrc = String(node.attrs.src ?? '')
    img.addEventListener('dblclick', () => draw.isConnected && !draw.hidden && view.editable && refs.draw(img.closest<HTMLElement>('figure')?.dataset.bid ?? null, latestSrc))
    return wrapper(
      'figure',
      'figcaption',
      ({ dom, head }, n) => {
        const { src } = n.attrs
        latestSrc = String(src ?? '')
        const key = `${src}#${refs.stamp(src, view)}`
        if (key !== shown) {
          shown = key
          img.removeAttribute('src')
          img.alt = src
          draw.hidden = !!src
          draw.textContent = src ? t('図を編集') : t('図を描く')
          void refs.image(src, view).then((url) => {
            if (key !== shown) return
            dom.classList.toggle('is-missing', !url)
            if (url) img.src = url
          })
          if (src) void refs.drawn(src, view).then((yes) => key === shown && (draw.hidden = !yes))
        }
        const parsed = parseAttrs(n.attrs.attrs)
        const width = parsed.values.width
        img.style.width = width && /^\d+(\.\d+)?(%|px|em|cm|mm|in)$/.test(width) ? width : ''
        const wide = isTwoCol(n.attrs.attrs, 'fig')
        const attrTag = [parsed.id ?? (wide ? null : t('ラベル')), wide && t('2段')].filter(Boolean).join(' · ')
        head.append(img, tag('src', src || t('画像を選択'), t('画像のパス')), tag('attrs', attrTag, t('図のラベルと幅')), draw)
      },
      true,
    )(node, view, getPos, [], null as never)
  },
  div: wrapper('section', 'div', ({ dom, head }, n) => {
    const d = divLabel(n.attrs.attrs)
    dom.className = `div div-${d.kind}`
    // 巻末のページの中身は、書き出すときに組まれる。
    const back = backPageOf(n.attrs.attrs)
    if (back) {
      dom.classList.add('is-back')
      head.append(el('span', 'div-label', back === 'references' ? t('書き出すと、ここに参考文献の一覧が入ります') : t('書き出すと、ここに索引が入ります')))
      return
    }
    const guide = guideText(n.attrs.attrs)
    if (guide) {
      dom.classList.add('is-guide')
      const go = el('span', `div-label${guide.known ? ' is-link' : ''}`, guide.text)
      if (guide.known) {
        go.dataset.go = guide.to
        go.title = t('この章へ移動（⌘[ で戻る）')
      }
      head.append(go, tag('attrs', t('参照先を変更')))
      return
    }
    // 定理などの題は、本では種類の後ろの括弧に入る。
    const title = d.kind === 'callout' ? '' : parseAttrs(n.attrs.attrs).values.name
    const label = tag('attrs', d.name + (title ? inBook('（{x}）', { x: title }) : ''), t('ブロックの種類とラベル'))
    label.classList.add('div-label')
    head.append(label)
    if (d.id) head.append(tag('attrs', d.id))
  }, true),
  codeBlock: wrapper('pre', 'code', ({ dom, head, content }, n) => {
    dom.className = 'code'
    content.spellcheck = false
    head.append(tag('info', n.attrs.info || t('言語'), t('コードの言語')))
  }),
  heading: (node, view, getPos) => {
    const dom = el(`h${node.attrs.level}`)
    const content = el('span', 'content')
    let current = node
    let chip: HTMLElement | null = null
    const paint = () => {
      chip?.remove()
      chip = null
      const { id, classes } = parseAttrs(current.attrs.attrs)
      chip = tag('attrs', id ?? (classes.includes('unnumbered') ? t('番号なし') : classes[0] ? `.${classes[0]}` : t('ラベルを追加')), t('見出しのラベル'))
      if (!current.attrs.attrs) chip.classList.add('is-empty')
      dom.append(chip)
    }
    setId(dom, node)
    dom.append(content)
    paint()
    dom.addEventListener('mousedown', (e) => {
      if (!(e.target as HTMLElement).closest('.tag')) return
      e.preventDefault()
      const pos = getPos()
      if (pos !== undefined) editField(view, pos, 'attrs')
    })
    return {
      dom,
      contentDOM: content,
      update(next) {
        if (next.type !== current.type || next.attrs.level !== current.attrs.level) return false
        const same = next.attrs.attrs === current.attrs.attrs
        current = next
        setId(dom, next)
        if (!same) paint()
        return true
      },
      stopEvent: (e) => !!(e.target as HTMLElement).closest?.('.tag'),
      ignoreMutation: (m) => m.type !== 'selection' && !content.contains(m.target),
    }
  },
}
