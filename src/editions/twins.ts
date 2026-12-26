/** 並べた2つの版のあいだの操作。画面（`ui/Twin.tsx`）と、メニューやキーから呼ぶ。 */
import { closeHistory } from '@tiptap/pm/history'
import type { Node } from '@tiptap/pm/model'
import { NodeSelection, Selection, TextSelection, type Transaction } from '@tiptap/pm/state'
import type { Column, Desk } from '../desk'
import { twins, type TwinDeco } from '../editor/twin'
import { newId } from '../editor/ids'
import { parse, type Json } from '../qmd/parse'
import type { Proposal } from '../sidecar/types'
import { markOf } from './marks'
import { hasWords, unitFor, unitsOf, type Pairing, type Unit } from './pairs'
import { t } from '../i18n'

export type Pair = Pairing & { source: string; target: string }

/** 段落のあいだの枠に出すもの。 */
export interface Slot {
  key: string
  pos: number
  /** 枠のある章。 */
  path: string
  /** 相手の章。 */
  from: string
  kind: 'missing' | 'extra' | 'stale' | 'copied' | 'gone' | 'proposal'
  /** 訳す元の段落（`missing`、`extra`）か、印の付いた段落。 */
  unit: Unit
  /** 訳したときの原文と、いまの原文。 */
  change?: { before: string; after: string; type: string }
  proposal?: Proposal
  now: boolean
}

export function pairNow(desk: Desk): Pair | null {
  const { main, twin } = desk
  return twin?.path && !desk.split ? desk.project.pairing(main.path, twin.path) : null
}

/** カーソルのある、最上位の段落。 */
export function hereIn({ editor }: Column): string | null {
  const { selection, doc } = editor.state
  const { $from } = selection
  const node = $from.depth ? $from.node(1) : ($from.nodeAfter ?? doc.lastChild)
  // 段落の後ろの目印を選んでいるときは、その段落とみなす。
  const marked = node?.type.name === 'rawBlock' && markOf(node.attrs.text) && $from.depth === 0 ? $from.nodeBefore : null
  return (marked ?? node)?.attrs.bid ?? null
}
/** 段落の終わり。後ろに目印があれば、その後ろ。 */
function endOf(doc: Node, u: { pos: number; node: Node }): number {
  const end = u.pos + u.node.nodeSize
  const next = doc.resolve(end).nodeAfter
  return next?.type.name === 'rawBlock' && markOf(next.attrs.text) ? end + next.nodeSize : end
}

/** 片方の列に出す枠と印。 */
export function slotsOf(desk: Desk, p: Pair, col: Column): Slot[] {
  const translated = col.path === p.target
  const from = translated ? p.source : p.target
  const { doc } = col.editor.state
  const [mine, theirs] = translated ? [p.targets, p.sources] : [p.sources, p.targets]
  const links = translated ? p.forth : p.back
  const at = new Map(mine.map((u) => [u.bid, u]))
  // まだ何も書いていない段落も、相手のいる場所として数える。
  doc.forEach((node, pos) => void (at.has(node.attrs.bid) || at.set(node.attrs.bid, { bid: node.attrs.bid, node, pos } as Unit)))
  const now = nowIn(desk, p)
  const list = desk.project.chapter(col.path).sidecar.proposals ?? []
  const out: Slot[] = []
  const wanted = new Set((translated ? p.missing : p.extra).map((u) => u.bid))
  let end = doc.firstChild?.type.name === 'frontmatter' ? doc.firstChild.nodeSize : 0
  for (const u of theirs) {
    if (wanted.has(u.bid)) {
      const proposal = list.find((x) => !x.block && x.from === from && unitFor(x.source, theirs) === u)
      out.push({ key: `new:${u.bid}`, pos: end, path: col.path, from, kind: translated ? 'missing' : 'extra', unit: u, proposal, now: now(from).has(u.bid) })
    }
    for (const bid of links.get(u.bid) ?? []) {
      const own = at.get(bid)
      if (own) end = Math.max(end, endOf(doc, own))
    }
  }
  for (const u of mine) {
    const proposal = list.find((x) => x.block === u.bid)
    const kind = !translated ? null : p.stale.has(u.bid) ? 'stale' : p.copied.has(u.bid) ? 'copied' : p.gone.has(u.bid) ? 'gone' : null
    if (!kind && !proposal) continue
    const before = p.stale.get(u.bid)
    const change = typeof before === 'string' ? { before, after: p.back.get(u.bid)!.map((b) => p.sources.find((s) => s.bid === b)?.text ?? '').join('\n'), type: u.type } : undefined
    out.push({ key: `own:${u.bid}`, pos: endOf(doc, u), path: col.path, from, kind: kind ?? 'proposal', unit: u, change, proposal, now: now(col.path).has(u.bid) })
  }
  // 同じ境目では、上の段落の印を先に、次の訳のない所を後に置く。
  const last = (s: Slot) => (s.key.startsWith('own:') ? 0 : 1)
  return out.sort((a, b) => a.pos - b.pos || last(a) - last(b))
}

/** カーソルのある段落と、その相手。 */
function nowIn(desk: Desk, p: Pair) {
  const active = desk.columns.find((c) => c.path === desk.path)!
  const here = hereIn(active)
  const sources = new Set<string>()
  const targets = new Set<string>()
  if (here) {
    const other = (active.path === p.target ? p.back : p.forth).get(here) ?? []
    ;(active.path === p.target ? targets : sources).add(here)
    other.forEach((b) => (active.path === p.target ? sources : targets).add(b))
  }
  return (path: string) => (path === p.target ? targets : sources)
}

/** 列の飾り。いまの段落の相手には、薄い印を付ける。 */
export function decoOf(desk: Desk, p: Pair, col: Column, slots: Slot[]): TwinDeco {
  const now = nowIn(desk, p)(col.path)
  const flags = new Map(slots.filter((s) => s.key.startsWith('own:') && s.kind !== 'proposal').map((s) => [s.unit.bid, s.kind]))
  const blocks: TwinDeco['blocks'] = []
  col.editor.state.doc.forEach((node, pos) => {
    const bid = node.attrs.bid as string
    const names = [col.path !== desk.path && now.has(bid) && 'twin-now', flags.has(bid) && `twin-flag is-${flags.get(bid)}`].filter(Boolean).join(' ')
    const writing = col.path === p.target && node.type.name === 'paragraph' && !node.content.size && p.back.get(bid)?.[0]
    const hint = writing ? p.sources.find((s) => s.bid === writing)?.text.slice(0, 120) : undefined
    if (names || hint) blocks.push({ from: pos, to: pos + node.nodeSize, class: hint ? `${names} is-blank` : names, hint })
  })
  return { slots: slots.map(({ key, pos }) => ({ key, pos })), blocks }
}

const painted = new WeakMap<object, string>()
/** 飾りを付け直す。変わっていなければ何もしない。 */
export function paint(col: Column, deco: TwinDeco) {
  const { view } = col.editor
  const key = JSON.stringify([col.path, deco, view.state.doc.content.size])
  if (painted.get(col.editor) === key) return
  painted.set(col.editor, key)
  view.dispatch(view.state.tr.setMeta(twins, deco).setMeta('addToHistory', false))
}

// ───── 訳を入れる ─────

const nodesFrom = (desk: Desk, qmd: string): Node[] => (parse(qmd).doc.content ?? []).filter((n: Json) => n.type !== 'frontmatter').map((n: Json) => desk.state.schema.nodeFromJSON(n))
const columnFor = (desk: Desk, path: string) => {
  desk.show(path)
  return desk.columns.find((c) => c.path === path)!
}

/** 目印のある原稿では、訳した段落の目印を、いまの原文に合わせる。翻訳の道具が、訳したものをもう一度訳さないようにする。 */
export function remark(desk: Desk, target: string, after?: Transaction) {
  const { project } = desk
  if (!project.isMarked(target)) return
  const [source] = project.peers(target)
  const p = project.pairing(source, target)
  const col = desk.columns.find((c) => c.path === target)
  if (!col) return
  const { state, view } = col.editor
  const tr = state.tr
  const unit = new Map(p.targets.map((t) => [t.bid, t]))
  for (const s of p.sources.toReversed()) {
    const ts = (p.forth.get(s.bid) ?? []).flatMap((b) => unit.get(b) ?? [])
    const last = ts.sort((a, b) => a.pos - b.pos).at(-1)
    // 2つの原文を1つにまとめた段落は、目印では表せない。
    if (!last || p.back.get(last.bid)!.length > 1 || ts.some((t) => p.stale.has(t.bid) || p.copied.has(t.bid) || p.guessed.has(t.bid))) continue
    const text = project.markFor(source, s.bid)
    const end = last.pos + last.node.nodeSize
    if (!text || `<!-- src:${last.mark} -->` === text) continue
    if (last.mark) tr.setNodeAttribute(end, 'text', text)
    else tr.insert(end, state.schema.node('rawBlock', { text }))
  }
  // 訳を入れたときの目印は、⌘Z で訳と一緒に戻す。
  if (tr.docChanged) view.dispatch(after ? tr.setMeta('appendedTransaction', after) : tr.setMeta('addToHistory', false))
}

/** 訳案を原稿に入れる。取り消し（⌘Z）で戻せる。 */
export function accept(desk: Desk, path: string, proposals: Proposal[]): number {
  const { project } = desk
  const col = columnFor(desk, path)
  const p = project.pairing(path, proposals[0].from)
  const theirs = path === p.target ? p.sources : p.targets
  const slots = new Map(slotsOf(desk, p, col).flatMap((s) => (s.proposal ? [[s.proposal.id, s] as const] : [])))
  const { state, view } = col.editor
  let tr: Transaction = state.tr
  const links: [string, Proposal][] = []
  const done: Proposal[] = []
  // 後ろから入れると、前の位置がずれない。
  const list = proposals.flatMap((x) => (slots.has(x.id) ? [{ x, slot: slots.get(x.id)! }] : [])).sort((a, b) => b.slot.pos - a.slot.pos || theirs.indexOf(b.slot.unit) - theirs.indexOf(a.slot.unit))
  let caret = -1
  const before = desk.recordOf(path, proposals[0].from)
  for (const { x, slot } of list) {
    const nodes = nodesFrom(desk, x.text)
    if (!nodes.length) continue
    // 新しい段落のIDを先に決め、原文との対応をすぐに残せるようにする。
    const [first, ...rest] = nodes.map((n, i) => n.type.create({ ...n.attrs, bid: i === 0 && x.block ? x.block : newId() }, n.content, n.marks))
    const at = x.block ? slot.unit.pos : slot.pos
    // 分けて訳してあった残りは、まとめて訳し直したものに含まれる。後ろにあるので、先に消す。
    for (const u of (x.also ?? []).flatMap((b) => unitsOf(state.doc).find((o) => o.bid === b) ?? []).sort((a, b) => b.pos - a.pos)) tr = tr.delete(tr.mapping.map(u.pos), tr.mapping.map(endOf(state.doc, u)))
    const start = tr.mapping.map(at, x.block ? 1 : -1)
    tr = x.block ? tr.replaceWith(start, Math.max(start, tr.mapping.map(at + slot.unit.node.nodeSize, -1)), [first, ...rest]) : tr.insert(start, [first, ...rest])
    caret = start
    done.push(x)
    for (const n of [first, ...rest]) links.push([n.attrs.bid as string, x])
  }
  if (!done.length) return 0
  if (caret >= 0) tr.setSelection(Selection.near(tr.doc.resolve(Math.min(caret + 1, tr.doc.content.size))))
  const sent = closeHistory(tr).scrollIntoView()
  view.dispatch(sent)
  project.link(path, proposals[0].from, links.map(([bid, x]) => ({ bid, anchor: x.source })))
  project.dropProposals(path, done.map((x) => x.id))
  if (path === p.target) remark(desk, path, sent)
  desk.rewind(path, proposals[0].from, before)
  desk.focus()
  return done.length
}

/** 訳を自分で書き始める。段落の形とラベルは原文に合わせる。 */
export function write(desk: Desk, slot: Slot) {
  const { node } = slot.unit
  const type = node.type.name
  // 言葉のない段落（式、コード、区切り線）は、そのまま写せばよい。
  const same = !hasWords(slot.unit) || !['paragraph', 'bulletList', 'orderedList', 'blockquote', 'div'].includes(type)
  const col = columnFor(desk, slot.path)
  const { state, view } = col.editor
  const { schema } = state
  const paragraph = schema.node('paragraph')
  const bid = newId()
  const made = same
    ? node.type.create({ ...node.attrs, bid }, node.content)
    : type === 'paragraph'
      ? paragraph.type.create({ ...paragraph.attrs, bid })
      : type === 'blockquote' || type === 'div'
        ? node.type.create({ ...node.attrs, bid }, [paragraph])
        : node.type.create({ ...node.attrs, bid }, [schema.node('listItem', null, [paragraph])])
  const tr = state.tr.insert(slot.pos, made)
  // 題や説明は、原文を選んだ状態にして、打てば置き換わるようにする。
  const inner = TextSelection.near(tr.doc.resolve(slot.pos + 1))
  tr.setSelection(made.isAtom ? NodeSelection.create(tr.doc, slot.pos) : same && made.isTextblock && made.content.size ? TextSelection.create(tr.doc, slot.pos + 1, slot.pos + 1 + made.content.size) : inner)
  view.dispatch(closeHistory(tr).scrollIntoView())
  if (!same || !hasWords(slot.unit)) desk.project.link(slot.path, slot.from, [{ bid, unit: slot.unit.bid }])
  view.focus()
}

/** 印の付いた段落を、いまの原文どおりだと確かめた。 */
export function confirm(desk: Desk, slot: Slot) {
  const back = desk.recordOf(slot.path, slot.from)
  const said = { extra: t('対応なしにしました'), missing: t('訳さない段落にしました') }[slot.kind as 'extra' | 'missing'] ?? t('確認済みにしました')
  desk.say(said, { name: t('元に戻す'), run: back })
  if (slot.kind === 'extra') desk.project.confirmPair(slot.from, slot.unit.bid, [])
  else if (slot.kind === 'missing') desk.project.skip(slot.path, slot.unit.bid)
  else {
    desk.project.confirmPair(slot.path, slot.unit.bid)
    remark(desk, slot.path)
  }
}

/** 原文が消えた訳を、原稿から消す。 */
export function remove(desk: Desk, slot: Slot) {
  const { editor } = columnFor(desk, slot.path)
  editor.view.dispatch(closeHistory(editor.state.tr.delete(slot.unit.pos, endOf(editor.state.doc, slot.unit))))
}

/** 2つの列の、カーソルのある段落どうしを組にする。 */
export function join(desk: Desk): boolean {
  const p = pairNow(desk)
  if (!p) return false
  const at = (path: string) => hereIn(desk.columns.find((c) => c.path === path)!)
  const [s, t] = [at(p.source), at(p.target)]
  if (!s || !t || !p.sources.some((u) => u.bid === s) || !p.targets.some((u) => u.bid === t)) return false
  desk.project.confirmPair(p.target, t, [s])
  remark(desk, p.target)
  return true
}

/** 次に手を入れる所。訳のない段落、原文が変わった段落、反映していない訳案。 */
export function nextOf(desk: Desk, by: 1 | -1 = 1): Slot | null {
  const p = pairNow(desk)
  if (!p) return null
  const col = desk.columns.find((c) => c.path === p.target)!
  const all = slotsOf(desk, p, col)
  if (!all.length) return null
  const here = desk.path === p.target ? desk.state.selection.from : (() => {
    // 原文の側にいるときは、相手の段落のあたりから探す。
    const bid = hereIn(desk.columns.find((c) => c.path === desk.path)!)
    const i = p.sources.findIndex((s) => s.bid === bid)
    const back = p.sources.slice(0, i + 1).flatMap((s) => p.forth.get(s.bid) ?? [])
    return p.targets.findLast((t) => back.includes(t.bid))?.pos ?? 0
  })()
  const rest = by > 0 ? all.filter((s) => s.pos > here && !s.now) : all.filter((s) => s.pos <= here && !s.now).reverse()
  return rest[0] ?? all[by > 0 ? 0 : all.length - 1]
}
/** 次の所へ移る。訳のない段落なら、原文の側にカーソルを置く。 */
export function goNext(desk: Desk, by: 1 | -1 = 1): boolean {
  const slot = nextOf(desk, by)
  if (!slot) return false
  if (slot.key.startsWith('own:')) desk.reveal(slot.path, { block: slot.unit.bid, quote: null })
  else desk.reveal(slot.from, { block: slot.unit.bid, quote: null })
  return true
}

/** いまの段落の訳案を反映するか、確かめたことにして、次へ進む。することがなければ false。 */
export function settle(desk: Desk): boolean {
  const p = pairNow(desk)
  if (!p) return false
  const now = desk.columns.flatMap((c) => slotsOf(desk, p, c)).find((s) => s.now && (s.proposal || s.kind === 'stale' || s.kind === 'copied'))
  if (!now) return false
  if (now.proposal) accept(desk, now.path, [now.proposal])
  else confirm(desk, now)
  goNext(desk)
  return true
}
