import type { Node } from '@tiptap/pm/model'
import { closeHistory } from '@tiptap/pm/history'
import { NodeSelection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { isComment, divLabel, parseAttrs } from '../qmd/attrs'
import { draftKind } from '../qmd/drafts'
import { sentences } from '../qmd/sentences'
import { normalizeInline, inlineToQmd } from '../qmd/serialize'
import type { Json } from '../qmd/parse'
import { flatten, rangeIn } from './flatten'
import { t } from '../i18n'

export interface OutlineItem {
  bid: string
  kind: 'heading' | 'text' | 'block'
  /** 見出しの深さ。段落は、属する見出しの深さ + 1。 */
  level: number
  /** 見出しか、段落の一文目（Markdown）。 */
  text: string
  /** 「定理」など。 */
  label: string
  pos: number
  /** このまとまりの終わり。見出しは、次の同じ深さの見出しまで。 */
  end: number
  /** 本文ではないもの。もう一方の周の章への案内や、本に出ないコメント。 */
  guide?: boolean
}

const NAMES: Record<string, string> = { figure: '図', pseudocode: '擬似コード', mathBlock: '式', codeBlock: 'コード', rawBlock: 'ソース', bulletList: '箇条書き', orderedList: '箇条書き', blockquote: '引用' }

/** もう一方の周の章への案内。本には載るが、節の本文ではない。 */
export const isGuide = (node: Node) => node.type.name === 'div' && parseAttrs(node.attrs.attrs).classes.some((c) => c === 'tosecond' || c === 'tofirst')

const firsts = new WeakMap<Node, string>()
/** 段落の一文目。書き換えていない段落は、同じノードのまま残るので、前の結果を使う。 */
export function topicSentence(node: Node): string {
  let text = firsts.get(node)
  if (text === undefined) firsts.set(node, (text = firstSentence(node)))
  return text
}
function firstSentence(node: Node): string {
  if (!node.isTextblock) return node.firstChild ? topicSentence(node.firstChild) : ''
  const flat = flatten(node, 0)
  const [first] = sentences(flat.text)
  if (!first) return ''
  const range = rangeIn(flat, first.from, first.to)!
  return inlineToQmd(normalizeInline((node.slice(range.from - 1, range.to - 1).content.toJSON() ?? []) as Json[]))
}

/** 文章でないブロックの、種類と一言。 */
function describe(node: Node): { label: string; text: string } {
  const label = t(NAMES[node.type.name] ?? '')
  switch (node.type.name) {
    case 'pseudocode':
      return { label, text: /\\caption\{([^}]*)\}/.exec(node.attrs.text)?.[1] ?? '' }
    case 'mathBlock':
      return { label, text: `$${node.attrs.tex}$` }
    case 'codeBlock': {
      const lines = node.textContent.split('\n')
      const caption = lines.map((l) => /^#\|\s*lst-cap:\s*["']?(.*?)["']?\s*$/.exec(l)?.[1]).find(Boolean)
      return { label, text: caption ?? `\`${(lines.find((l) => l.trim() && !l.startsWith('#|')) ?? '').replace(/`/g, '')}\`` }
    }
    case 'rawBlock': {
      const text: string = node.attrs.text
      if (/^\|/.test(text)) return { label: t('表'), text: text.split('\n')[0].split('|').map((c) => c.trim()).filter(Boolean).join(t('・')) }
      if (/^: /.test(text)) return { label: t('表の説明'), text: text.slice(2).replace(/\s*\{[^{}]*\}$/, '') }
      return { label, text: text.split('\n')[0].replace(/[\\`*_[\]$@~^<{}]/g, '\\$&') }
    }
    default:
      return { label, text: topicSentence(node) }
  }
}

const heads = new WeakMap<Node, string>()
function headingText(node: Node): string {
  let text = heads.get(node)
  if (text === undefined) heads.set(node, (text = inlineToQmd((node.toJSON() as Json).content ?? [])))
  return text
}

export function buildOutline(doc: Node): OutlineItem[] {
  const items: OutlineItem[] = []
  let level = 0
  doc.forEach((node, pos) => {
    const bid = node.attrs.bid as string
    const at = { bid, pos, end: pos + node.nodeSize }
    switch (node.type.name) {
      case 'frontmatter':
      case 'horizontalRule':
        return
      case 'heading':
        level = node.attrs.level
        return void items.push({ ...at, kind: 'heading', level, label: '', text: headingText(node) })
      case 'paragraph':
        if (node.content.size) items.push({ ...at, kind: 'text', level: level + 1, label: '', text: topicSentence(node) })
        return
      case 'div': {
        const title = node.firstChild!.type.name === 'heading' ? node.firstChild! : null
        const body = title ? (node.childCount > 1 ? node.child(1) : title) : node.firstChild!
        const guide = !!draftKind(node) || isGuide(node)
        return void items.push({ ...at, kind: 'block', level: level + 1, label: divLabel(node.attrs.attrs).name, text: title ? title.textContent : topicSentence(body), ...(guide && { guide }) })
      }
      default:
        items.push({ ...at, kind: 'block', level: level + 1, ...describe(node), ...(node.type.name === 'rawBlock' && isComment(node.attrs.text) && { guide: true }) })
    }
  })
  items.forEach((item, i) => {
    if (item.kind !== 'heading') return
    const next = items.slice(i + 1).find((x) => x.kind === 'heading' && x.level <= item.level)
    item.end = next ? next.pos : doc.content.size
  })
  return items
}

/** まとまりを `before` の前（null なら最後）に動かす。見出しは、下の段落ごと動く。 */
export function moveItem(state: EditorState, bid: string, before: string | null): Transaction | null {
  const items = buildOutline(state.doc)
  const item = items.find((i) => i.bid === bid)
  const target = before === null ? state.doc.content.size : items.find((i) => i.bid === before)?.pos
  if (!item || target === undefined || (target >= item.pos && target <= item.end)) return null
  const { content } = state.doc.slice(item.pos, item.end)
  const tr = state.tr
  // 先に入れると同じIDが2つになり、メモの行き先が迷う。消してから入れる。
  if (item.pos === 0 && item.end === state.doc.content.size) return null
  tr.delete(item.pos, item.end)
  const to = target > item.pos ? target - (item.end - item.pos) : target
  tr.insert(to, content)
  // カーソルも一緒に運ぶ。続けて動かせるようにする。
  const { selection } = state
  if (selection.from >= item.pos && selection.to <= item.end) {
    const by = to - item.pos
    if (selection instanceof NodeSelection) tr.setSelection(NodeSelection.create(tr.doc, selection.from + by))
    else tr.setSelection(TextSelection.between(tr.doc.resolve(selection.anchor + by), tr.doc.resolve(selection.head + by)))
  }
  return closeHistory(tr)
}

/** 1つ上か下の、同じ深さのまとまりと入れ替える。 */
export function shiftItem(state: EditorState, bid: string, direction: -1 | 1): Transaction | null {
  const items = buildOutline(state.doc)
  const i = items.findIndex((x) => x.bid === bid)
  if (i < 0) return null
  const item = items[i]
  if (item.kind !== 'heading') {
    // 段落は、見出しも1つずつ越える。
    if (direction < 0) return i > 0 ? moveItem(state, bid, items[i - 1].bid) : null
    return i + 1 < items.length ? moveItem(state, bid, items[i + 2]?.bid ?? null) : null
  }
  const siblings = items.filter((x) => x.kind === 'heading')
  const at = siblings.indexOf(item)
  const stop = (x: OutlineItem) => x.level < item.level
  if (direction < 0) {
    for (let k = at - 1; k >= 0 && !stop(siblings[k]); k--) if (siblings[k].level === item.level) return moveItem(state, bid, siblings[k].bid)
    return null
  }
  const next = siblings.slice(at + 1).find((x) => x.level <= item.level)
  if (!next || stop(next)) return null
  return moveItem(state, bid, items.find((x) => x.pos >= next.end)?.bid ?? null)
}

/** 見出しの深さを、下の見出しごと変える。 */
export function shiftLevel(state: EditorState, bid: string, delta: -1 | 1): Transaction | null {
  const items = buildOutline(state.doc)
  const item = items.find((i) => i.bid === bid)
  if (item?.kind !== 'heading') return null
  const group = items.filter((i) => i.kind === 'heading' && i.pos >= item.pos && i.pos < item.end)
  if (group.some((g) => g.level + delta < 1 || g.level + delta > 6)) return null
  const tr = state.tr
  for (const g of group) tr.setNodeAttribute(g.pos, 'level', g.level + delta)
  return tr
}
