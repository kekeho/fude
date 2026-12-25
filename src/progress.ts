import type { Node } from '@tiptap/pm/model'
import { countsWords } from './editions/edition'
import type { Project } from './project'
import { glossOf } from './qmd/ruby'
import { draftKind } from './qmd/drafts'

const sizes = { letters: new WeakMap<Node, number>(), words: new WeakMap<Node, number>() }
/** 本文の字数。空白と執筆メモは数えない。数式は1つを1字とする。英語では語を数える。 */
export function lengthOf(doc: Node, words = false): number {
  const known = words ? sizes.words : sizes.letters
  let n = 0
  doc.forEach((node) => {
    if (node.type.name === 'frontmatter' || draftKind(node)) return
    let size = known.get(node)
    if (size === undefined) {
      const text = node.textBetween(0, node.content.size, ' ', (leaf) => (leaf.type.name === 'mathInline' ? (words ? 'x' : '∎') : leaf.type.name === 'rawInline' ? (glossOf(leaf.attrs.raw)?.base ?? ' ') : ' '))
      size = words ? text.split(/\s+/).filter(Boolean).length : [...text.replace(/\s/g, '')].length
      known.set(node, size)
    }
    n += size
  })
  return n
}

/** 日ごとの、その日の終わりの字数。この端末で書いた分だけを覚える。 */
export type Days = Record<string, { from: number; to: number }>
export const dayOf = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

/** いまの字数を、今日の分として記す。初めて開いた日は、そのときの字数から数える。 */
export function mark(days: Days, total: number, now = new Date()): Days {
  const today = dayOf(now)
  const old = days[today]
  if (old?.to === total) return days
  const next = { ...days, [today]: { from: old?.from ?? total, to: total } }
  const keep = Object.keys(next).sort().slice(-400)
  return Object.fromEntries(keep.map((k) => [k, next[k]]))
}
export const wroteOn = (days: Days, day: string) => (days[day] ? days[day].to - days[day].from : 0)

export const totalOf = (project: Project, { lang, book } = project.here) => book.reduce((n, p) => n + lengthOf(project.chapter(p).doc, countsWords(lang)), 0)

/** 400字詰めの原稿用紙に書いたときの枚数。段落ごとに行を替え、空いたマスも数える（公募の「換算枚数」と同じ数え方）。 */
export function sheetsOf(doc: Node): number {
  let lines = 0
  doc.descendants((node) => {
    if (node.type.name === 'frontmatter' || draftKind(node)) return false
    if (!node.isTextblock) return true
    const size = lengthOf(node.type.schema.node('doc', null, [node.type.schema.node('paragraph', null, node.content)]))
    const open = /^[\s\u3000]*[\u300c\u300e\uff08]/.test(node.textContent)
    lines += Math.max(1, Math.ceil((size + (open || node.type.name === 'heading' ? 0 : 1)) / 20))
    return false
  })
  return Math.ceil(lines / 20)
}

/** 本ごとの目標。`by` は締め切りの日（2027-03-31 の形）。 */
export interface Goal {
  size: number
  by: string
}
/** 締め切りまでに終えるための、今日の分。今日書いた分は、残りに足し戻して考える。締め切りを過ぎていれば null。 */
export function paceOf(goal: Goal, total: number, today: number, now = new Date()): { days: number; perDay: number } | null {
  if (!goal.size || !/^\d{4}-\d\d-\d\d$/.test(goal.by)) return null
  const [y, m, d] = goal.by.split('-').map(Number)
  const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000) + 1
  if (days < 1) return null
  return { days, perDay: Math.max(0, Math.ceil((goal.size - total + Math.max(0, today)) / days)) }
}
