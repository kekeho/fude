import { TOUCH } from '../platform/screen'
import { t } from '../i18n'
import { countDrafts } from '../qmd/drafts'
import { DRAFT_NAMES, outlineOf, sections, UNLISTED, type Part, type Progress, type Section } from '../book'
import type { Node } from '@tiptap/pm/model'
import type { Note } from '../sidecar/types'

/** 本全体の木を、画面に並ぶ行にする。 */

/** `auto` は、いまの章だけを一文目まで開き、ほかの章は閉じる。 */
export type Depth = 'auto' | 'chapters' | 'sections' | 'lines'
/** まだ書いていない節だけ、未決だけに絞る。 */
export type Only = 'unwritten' | 'todo' | null

export type Row =
  /** `fold` は、閉じておける部の章の数。目次にない原稿（訳した版など）は、ふだんは畳んでおく。 */
  | { kind: 'part'; key: string; title: string; fold?: { open: boolean; count: number } }
  | { kind: 'chapter'; key: string; path: string; number: string; title: string; written: number; total: number; open: boolean; more: boolean }
  | { kind: 'section'; key: string; path: string; item: Section; indent: number }
  | { kind: 'line'; key: string; path: string; item: Section }
  | { kind: 'note'; key: string; path: string; note: Note; at: string }

export const HEIGHTS: Record<Row['kind'], number> = TOUCH ? { part: 40, chapter: 40, section: 38, line: 34, note: 34 } : { part: 30, chapter: 27, section: 27, line: 24, note: 24 }

export interface ChapterInfo {
  path: string
  title: string
  doc: Node
  notes: Note[]
}

/** 下の節だけを持つ見出しは、それ自体に本文がなくてよい。下が書けていれば書けたものとみなす。 */
export function headings(items: Section[]): { item: Section; counts: boolean; progress: Progress }[] {
  const heads = items.filter((i) => i.kind === 'heading')
  // 章の題。ファイルの頭の見出しがいちばん浅ければ、節には数えない。
  const top = heads.length && heads.slice(1).every((h) => h.level > heads[0].level) ? heads[0] : null
  return heads
    .filter((h) => h !== top)
    .map((item) => {
      const inner = heads.filter((h) => h.pos > item.pos && h.pos < item.end)
      const own = item.progress!
      if (own === 'written' || !inner.length) return { item, counts: true, progress: own }
      return { item, counts: false, progress: inner.some((h) => h.progress === 'written') ? 'written' : own }
    })
}

export function progressOf(chapters: ChapterInfo[]) {
  let written = 0
  let total = 0
  let todo = 0
  for (const c of chapters) {
    for (const h of headings(sections(c.doc, open(c.notes)))) {
      if (!h.counts) continue
      total++
      if (h.progress === 'written') written++
    }
    // まだ移していない `::: todo` も数える。
    todo += open(c.notes).filter((n) => n.kind === 'todo').length + countDrafts(c.doc, 'todo')
  }
  return { written, total, todo }
}

/** 片付けていないメモ。 */
export const open = (notes: Note[]) => notes.filter((n) => !n.done)

const has = (text: string, q: string) => text.toLowerCase().includes(q)

export interface Look {
  current: string
  /** 2分割で、もう片方の列に出している章。 */
  beside?: string
  depth: Depth
  /** 章ごとに、手で開け閉めしたもの。 */
  opened: Record<string, boolean>
  /** いまの章だけを出す。 */
  alone: boolean
  only: Only
  query: string
}

export function treeRows(parts: Part[], chapter: (path: string) => ChapterInfo, number: Map<string, string>, look: Look): Row[] {
  const q = look.query.trim().toLowerCase()
  const rows: Row[] = []
  const isShown = (path: string) => path === look.current || path === look.beside
  for (const part of parts) {
    const inside: Row[] = []
    const aside = part.title === UNLISTED
    const shown = !aside || !!q || !!look.only || (look.opened[UNLISTED] ?? part.chapters.some(isShown))
    if (!shown && !look.alone) {
      rows.push({ kind: 'part', key: `part:${part.title}`, title: part.title, fold: { open: false, count: part.chapters.length } })
      continue
    }
    for (const path of part.chapters) {
      if (look.alone && !isShown(path) && !q) continue
      const info = chapter(path)
      const notes = open(info.notes)
      const items = sections(info.doc, notes)
      const heads = headings(items)
      const byHead = new Map(heads.map((h) => [h.item.bid, h]))
      const counted = heads.filter((h) => h.counts)
      const isOpen = look.opened[path] ?? (look.depth === 'auto' ? isShown(path) : look.depth !== 'chapters')
      const row: Row = {
        kind: 'chapter',
        key: path,
        path,
        number: number.get(path) ?? '',
        title: info.title,
        written: counted.filter((h) => h.progress === 'written').length,
        total: counted.length,
        open: isOpen,
        more: items.length > 1,
      }
      const below = q ? found(items, notes, byHead, q) : look.only ? narrowed(items, notes, byHead, look.only) : isOpen ? whole(items, byHead, look.depth === 'sections') : []
      if ((q || look.only) && !below.length && !(q && has(info.title, q))) continue
      inside.push({ ...row, open: q || look.only ? below.length > 0 : isOpen })
      inside.push(...below.map((b): Row => ({ ...b, path }) as Row))
    }
    if (!inside.length) continue
    if (part.title) rows.push({ kind: 'part', key: `part:${part.title}`, title: part.title, ...(aside && !q && !look.only && { fold: { open: true, count: part.chapters.length } }) })
    rows.push(...inside)
  }
  return rows
}

type Heads = Map<string, { item: Section; counts: boolean; progress: Progress }>
type Below = { kind: 'section'; key: string; item: Section; indent: number } | { kind: 'line'; key: string; item: Section } | { kind: 'note'; key: string; note: Note; at: string }

const section = (h: { item: Section; progress: Progress }, least: number): Below => ({
  kind: 'section',
  key: h.item.bid,
  item: { ...h.item, progress: h.progress },
  indent: h.item.level - least,
})
const leastOf = (heads: Heads) => Math.min(...[...heads.values()].map((h) => h.item.level))

function whole(items: Section[], heads: Heads, headsOnly: boolean): Below[] {
  const least = leastOf(heads)
  return items.flatMap((item): Below[] => {
    const h = heads.get(item.bid)
    if (h) {
      // 本文のない節には、何を書くかを出す。木がそのまま、これから書くことの一覧になる。
      const plans = !headsOnly && h.progress !== 'written' ? item.notes.map((note): Below => ({ kind: 'note', key: note.id, note, at: item.bid })) : []
      return [section(h, least), ...plans]
    }
    if (item.kind === 'heading' || item.guide || headsOnly) return []
    return [{ kind: 'line', key: item.bid, item }]
  })
}

function narrowed(items: Section[], notes: Note[], heads: Heads, only: 'unwritten' | 'todo'): Below[] {
  const least = leastOf(heads)
  if (only === 'unwritten') {
    return [...heads.values()].filter((h) => h.counts && h.progress !== 'written').flatMap((h) => [section(h, least), ...h.item.notes.map((note): Below => ({ kind: 'note', key: note.id, note, at: h.item.bid }))])
  }
  return grouped(items, heads, notes.filter((n) => n.kind === 'todo'), new Set())
}

/** 選んだメモと行を、その節の見出しとともに出す。 */
function grouped(items: Section[], heads: Heads, notes: Note[], hits: Set<string>): Below[] {
  const least = leastOf(heads)
  const out: Below[] = []
  let head: { item: Section; progress: Progress } | null = null
  let shown = false
  const need = () => {
    if (head && !shown) out.push(section(head, least))
    shown = true
  }
  for (const item of items) {
    const h = heads.get(item.bid)
    if (h) [head, shown] = [h, false]
    if (h && hits.has(item.bid)) need()
    const own = notes.filter((n) => n.block === item.bid)
    if (!own.length && !(hits.has(item.bid) && !h && item.kind !== 'heading')) continue
    need()
    if (!h && item.kind !== 'heading' && hits.has(item.bid)) out.push({ kind: 'line', key: item.bid, item })
    out.push(...own.map((note): Below => ({ kind: 'note', key: note.id, note, at: item.bid })))
  }
  // 囲みの中の段落など、木に出ない所に付いたもの。
  const listed = new Set(items.map((i) => i.bid))
  out.push(...notes.filter((n) => !listed.has(n.block)).map((note): Below => ({ kind: 'note', key: note.id, note, at: note.block })))
  return out
}

function found(items: Section[], notes: Note[], heads: Heads, q: string): Below[] {
  const hits = new Set(items.filter((i) => !i.guide && has(`${i.label} ${i.text}`, q)).map((i) => i.bid))
  return grouped(items, heads, notes.filter((n) => has(`${n.kind ? t(DRAFT_NAMES[n.kind]) : ''} ${n.body}`, q)), hits)
}

/** 絞り込んだときに、探しているものそのものの行。 */
export function isHit(row: Row, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return false
  if (row.kind === 'chapter') return has(row.title, q)
  if (row.kind === 'note') return true
  return row.kind !== 'part' && has(`${row.item.label} ${row.item.text}`, q)
}

/** カーソルの位置がある節。 */
export function sectionAt(doc: Node, pos: number): string | null {
  return outlineOf(doc).findLast((i) => i.kind === 'heading' && i.pos <= pos)?.bid ?? null
}

/** 次の、まだ書いていない節。いまの所より後ろから探し、なければ本の頭に戻る。 */
export function nextUnwritten(chapters: ChapterInfo[], current: string, pos: number): { path: string; block: string } | null {
  const all = chapters.flatMap((c, i) => headings(sections(c.doc, open(c.notes))).filter((h) => h.counts && h.progress !== 'written').map((h) => ({ path: c.path, block: h.item.bid, i, pos: h.item.pos })))
  const at = chapters.findIndex((c) => c.path === current)
  const next = all.find((x) => x.i > at || (x.i === at && x.pos > pos)) ?? all[0]
  return next ? { path: next.path, block: next.block } : null
}
