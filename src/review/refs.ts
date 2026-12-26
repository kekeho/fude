import type { Node } from '@tiptap/pm/model'
import { flatten } from '../editor/flatten'
import type { Project } from '../project'
import { inBook, t } from '../i18n'
import { parseAttrs, REF_KINDS } from '../qmd/attrs'
import { parseCite } from '../qmd/markdown'
import { mathTrouble } from './math'
import { checkSymbolConflicts } from './symbols'
import { checkUnitProblems } from './units'
import { exportUnsafeCommands } from '../qmd/science'
import { resolvePath } from '../qmd/paths'
import type { Json } from '../qmd/parse'
import { labelOf, quoteAt } from '../sidecar/match'
import type { Place } from '../sidecar/types'

export interface Problem extends Place {
  path: string
  message: string
  /** `quote.exact` を置き換える Markdown。 */
  suggestion: string | null
  /** 組版は通るもの。書きかけのうちは、よくある。 */
  minor: boolean
  /** `minor` な指摘の分類。校正パネルで別の見出しに分ける。 */
  kind?: 'unreferenced' | 'unit' | 'symbol' | 'macro' | 'export'
}

/** 原稿のブロックを、囲みの中まで順に見る。 */
function blocks(doc: Node, f: (node: Node, pos: number) => void) {
  doc.descendants((node, pos) => {
    if (!node.attrs.bid) return true
    f(node, pos)
    return !node.isTextblock
  })
}
const CITED = /\[[^\][]*@[^\][]*\]/g
/** ブロックの中の参照と引用。表などのソースの中は、角括弧で書いたものだけを拾う。 */
export function cited(node: Node): string[] {
  if (node.type.name === 'rawBlock') return (node.attrs.text as string).match(CITED) ?? []
  const out: string[] = []
  if (node.isTextblock && !node.type.spec.code) node.descendants((n) => void (n.type.name === 'cite' && out.push(n.attrs.raw)))
  return out
}

/** 本の中で、どのキーをどこで引いているか。 */
export function citedIn(project: Project): Map<string, { path: string; block: string; text: string }[]> {
  const out = new Map<string, { path: string; block: string; text: string }[]>()
  for (const path of project.order)
    blocks(project.chapter(path).doc, (node) => {
      const keys = new Set(cited(node).flatMap((raw) => parseCite(raw).items.map((i) => i.key)))
      for (const key of keys) {
        if (!out.has(key)) out.set(key, [])
        out.get(key)!.push({ path, block: node.attrs.bid, text: node.type.name === 'rawBlock' ? t('（表の中）') : sentences(node, key) })
      }
    })
  return out
}
/** 引いている所の前後。 */
function sentences(node: Node, key: string): string {
  const { text } = flatten(node, 0)
  const at = text.indexOf(`@${key}`)
  const from = Math.max(0, text.lastIndexOf('[', at) - 24)
  return (from ? '…' : '') + text.slice(from, at + 60).replace(/\s+/g, ' ')
}

/** 打ち間違いとみなせる、いちばん近い名前。2つ以上あれば選ばない。 */
export function nearest(key: string, names: Iterable<string>): string | null {
  const limit = key.length < 6 ? 1 : 2
  let best = limit + 1
  let hits: string[] = []
  for (const name of names) {
    if (Math.abs(name.length - key.length) > limit) continue
    const d = distance(key, name)
    if (d < best) [best, hits] = [d, [name]]
    else if (d === best) hits.push(name)
  }
  return best <= limit && hits.length === 1 ? hits[0] : null
}
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]
}

/**
 * 本の中のつじつまを調べる。組版まで待たずに分かる誤りだけを挙げる。
 * - 参照先や文献がない、脚注の中身がない
 * - 同じラベルが2か所にある
 * - 図のファイルがない
 * - 波括弧の数が合わないなど、書き出すと必ず失敗する式
 * - 番号の付く図と表が、本文のどこからも参照されていない
 */
export async function checkRefs(project: Project, paths = project.book, there = (file: string) => project.backend.readBytes(file).then(() => true, () => false)): Promise<Problem[]> {
  const out: Problem[] = []
  const add = (path: string, node: Node, message: string, part = '', suggestion: string | null = null, minor = false, kind?: Problem['kind']) => {
    const text = part ? flatten(node, 0).text : ''
    const at = part ? text.indexOf(part) : -1
    out.push({ path, block: node.attrs.bid, quote: at >= 0 ? quoteAt(text, at, at + part.length) : null, message, suggestion: at >= 0 ? suggestion : null, minor, ...(kind && { kind }) })
  }

  // 参照先は本全体から探す。擬似コードの行のように、ブロックの中に書くラベルもある。
  const defined = new Map<string, { path: string; node: Node }[]>()
  const inner = new Set<string>()
  const used = new Set<string>()
  const notes = new Map<string, Set<string>>()
  const book = project.book.includes(paths[0]) ? project.book : paths
  for (const path of new Set([...book, ...paths])) {
    const { doc, disk } = project.chapter(path)
    blocks(doc, (node) => {
      const label = labelOf(node.toJSON() as Json)
      if (label) defined.set(label, [...(defined.get(label) ?? []), { path, node }])
      for (const raw of cited(node)) for (const i of parseCite(raw).items) used.add(i.key)
    })
    for (const m of disk.matchAll(/\\label\{([^{}\s]+)\}|\{[^{}\n]*?#([\p{L}\p{N}_:.-]+)[^{}\n]*\}/gu)) inner.add(m[1] ?? m[2])
    notes.set(path, new Set([...disk.matchAll(/^\[\^([^\]\s]+)\]:/gm)].map((m) => m[1])))
  }
  const bib = new Set(project.bib.map((b) => b.key))
  const prefix = (key: string) => /^([a-z]+)-/.exec(key)?.[1] ?? ''
  const prefixes = new Set([...Object.keys(REF_KINDS), ...[...defined.keys()].map(prefix)].filter(Boolean))
  const known = (key: string) => defined.has(key) || inner.has(key) || bib.has(key)

  // 読み取れなかったマクロ定義があれば、最初の章に紐づけて知らせる。
  if (project.macroWarnings.length && paths[0]) {
    const firstBlock = project.chapter(paths[0]).doc.firstChild?.attrs.bid ?? ''
    for (const w of project.macroWarnings) {
      out.push({ path: paths[0], block: firstBlock, quote: null, message: t('{file}（{line}行目）のマクロ定義 {name} を読み取れませんでした。', { file: w.file, line: w.line, name: `\`${w.name}\`` }), suggestion: null, minor: true, kind: 'macro' })
    }
  }

  let since = performance.now()
  for (const path of paths) {
    // 数式の多い本では、初めの1回に時間がかかる。打鍵やスクロールを止めないよう、章の切れ目で順番を譲る。
    if (performance.now() - since > 12) {
      await new Promise((r) => setTimeout(r))
      since = performance.now()
    }
    const figures: { node: Node; src: string; file: string }[] = []
    blocks(project.chapter(path).doc, (node) => {
      for (const raw of cited(node)) {
        for (const { key } of parseCite(raw).items) {
          if (known(key)) continue
          const isLabel = prefixes.has(prefix(key))
          const near = nearest(key, isLabel ? defined.keys() : bib)
          add(path, node, isLabel ? t('参照先のラベル {key} が、本の中にありません。', { key: `\`${key}\`` }) : t('文献 {key} が、文献リストにありません。', { key: `\`${key}\`` }), raw, near && raw.replace(`@${key}`, `@${near}`))
        }
      }
      if (node.isTextblock && !node.type.spec.code)
        node.descendants((n) => {
          const key = n.type.name === 'rawInline' && /^\[\^([^\]]+)\]$/.exec(n.attrs.raw)?.[1]
          if (key && !notes.get(path)!.has(key)) add(path, node, t('脚注 {key} の内容が、この章にありません。', { key: `\`${key}\`` }), n.attrs.raw)
          const trouble = n.type.name === 'mathInline' && mathTrouble(n.attrs.tex, project.macros)
          if (trouble) add(path, node, trouble, `$${n.attrs.tex}$`)
          else if (n.type.name === 'mathInline') {
            const unsafe = exportUnsafeCommands(n.attrs.tex, project.macros)
            if (unsafe.length) add(path, node, t('数式の中の {cmds} は、EPUB や Word への書き出しで表示できないことがあります。', { cmds: unsafe.join('、') }), `$${n.attrs.tex}$`, null, true, 'export')
          }
        })
      if (node.type.name === 'mathBlock') {
        const trouble = mathTrouble(node.attrs.tex, project.macros)
        if (trouble) add(path, node, trouble)
        else {
          const unsafe = exportUnsafeCommands(node.attrs.tex, project.macros)
          if (unsafe.length) add(path, node, t('数式の中の {cmds} は、EPUB や Word への書き出しで表示できないことがあります。', { cmds: unsafe.join('、') }), '', null, true, 'export')
        }
      }
      if (node.type.name === 'figure') {
        const { src } = node.attrs
        if (!src) add(path, node, t('図のファイルが指定されていません。'))
        else if (!/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) figures.push({ node, src, file: resolvePath(path, src) ?? src })
      }
      if (node.type.name === 'div') {
        const to = parseAttrs(node.attrs.attrs).values.to
        if (to && !known(to)) add(path, node, t('案内先のラベル {key} が、本の中にありません。', { key: `\`${to}\`` }))
      }
      const label = labelOf(node.toJSON() as Json)
      if (!label) return
      const all = defined.get(label)!
      if (all.length > 1 && all[0].node !== node) add(path, node, t('ラベル {key} は、「{title}」でも使われています。', { key: `\`${label}\``, title: project.title(all[0].path) }))
      if (/^(fig|tbl)-./.test(label) && !used.has(label)) add(path, node, t('この{kind}は、本文から参照されていません。', { kind: inBook(REF_KINDS[label.slice(0, 3)]) }), '', null, true, 'unreferenced')
    })
    for (const f of figures) if (!(await there(f.file))) add(path, f.node, t('図のファイル {file} が見つかりません。', { file: `\`${f.src}\`` }))
  }
  out.push(...checkSymbolConflicts(project, paths))
  out.push(...checkUnitProblems(project, paths))
  return out
}
