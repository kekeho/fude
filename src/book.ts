import type { Node } from '@tiptap/pm/model'
import { parse as parseYaml } from 'yaml'
import { buildOutline, type OutlineItem } from './editor/outline'
import { parseAttrs } from './qmd/attrs'
import type { DraftKind, Note } from './sidecar/types'
import { inBook, t, type Lang } from './i18n'

/** 本の「部」。部に入っていない章は、題のない部にまとめる。 */
export interface Part {
  title: string
  chapters: string[]
}

/** 目次にない原稿をまとめる部。題は、出すときに画面の言葉にする。 */
export const UNLISTED = '目次に含まれていない原稿'
const APPENDIX = '付録'

/** `_quarto.yml` に章として載っている原稿を、部ごとに、その順で。 */
export function bookParts(files: string[], quarto: string | null): Part[] {
  const parts: Part[] = []
  const seen = new Set<string>()
  let current: Part | null = null
  const add = (file: string) => {
    if (!files.includes(file) || seen.has(file)) return
    seen.add(file)
    if (!current) parts.push((current = { title: '', chapters: [] }))
    current.chapters.push(file)
  }
  const inPart = (title: string, walk: () => void) => {
    parts.push((current = { title, chapters: [] }))
    walk()
    current = null
  }
  const collect = (x: unknown): void => {
    if (typeof x === 'string') return add(x)
    if (Array.isArray(x)) return x.forEach(collect)
    if (!x || typeof x !== 'object') return
    const o = x as Record<string, unknown>
    const inner = () => {
      collect(o.href ?? o.file)
      collect(o.chapters ?? o.contents)
    }
    const title = o.part ?? o.section
    if (typeof title !== 'string') return inner()
    // 部の扉が原稿のときは、題を持たない。扉を先頭の章として出す。
    inPart(files.includes(title) ? '' : title, () => {
      collect(title)
      inner()
    })
  }
  try {
    const y = parseYaml(quarto ?? '') as { book?: { chapters?: unknown; appendices?: unknown }; website?: { sidebar?: unknown } } | null
    collect(y?.book?.chapters)
    if (y?.book?.appendices) inPart(APPENDIX, () => collect(y.book!.appendices))
    collect(y?.website?.sidebar)
  } catch {
    // 書きかけの設定ファイル。名前の順でよい。
  }
  return parts.filter((p) => p.chapters.length)
}

/** 本の言語の符号。`_quarto.yml` になければ、そこから読み込む設定ファイルを見る。どこにもなければ null。 */
export async function langOf(quarto: string | null, read: (path: string) => Promise<string | null>): Promise<string | null> {
  const parse = (text: string | null) => {
    try {
      return (parseYaml(text ?? '') ?? {}) as { lang?: unknown; 'metadata-files'?: unknown }
    } catch {
      return {} // 書きかけの設定ファイル
    }
  }
  const top = parse(quarto)
  const files = [top['metadata-files']].flat().filter((f): f is string => typeof f === 'string')
  const found = [top.lang, ...(await Promise.all(files.map(async (f) => parse(await read(f)).lang)))].find((l) => typeof l === 'string')
  return typeof found === 'string' && found.trim() ? found.trim() : null
}
/** 本の言葉。どこにも書いていなければ日本語。 */
export async function bookLang(quarto: string | null, read: (path: string) => Promise<string | null>): Promise<Lang> {
  const lang = await langOf(quarto, read)
  return !lang || lang.toLowerCase().startsWith('ja') ? 'ja' : 'en'
}

/** 節がどこまで書けているか。本文がある、覚え書きだけある、何もない。 */
export type Progress = 'written' | 'planned' | 'blank'

export interface Section extends OutlineItem {
  progress: Progress | null
  notes: Note[]
}

const outlines = new WeakMap<Node, OutlineItem[]>()
/** 章のアウトライン。文書が同じなら作り直さない。 */
export function outlineOf(doc: Node): OutlineItem[] {
  let items = outlines.get(doc)
  if (!items) outlines.set(doc, (items = buildOutline(doc)))
  return items
}

/** 見出しに、その節の覚え書きと進み具合を添える。節は次の見出しまで。下の節の本文は数えない。 */
export function sections(doc: Node, notes: Note[]): Section[] {
  const items = outlineOf(doc)
  const owner = new Map<string, string>()
  const written = new Set<string>()
  let head = ''
  for (const item of items) {
    if (item.kind === 'heading') head = item.bid
    else if (head && !item.guide) written.add(head)
    owner.set(item.bid, head)
  }
  const drafts = new Map<string, Note[]>()
  for (const note of notes) {
    if (!note.kind) continue
    const at = owner.get(note.block) || note.block
    drafts.set(at, [...(drafts.get(at) ?? []), note])
  }
  return items.map((item) => {
    if (item.kind !== 'heading') return { ...item, progress: null, notes: [] }
    const own = drafts.get(item.bid) ?? []
    return { ...item, notes: own, progress: written.has(item.bid) ? 'written' : own.length ? 'planned' : 'blank' }
  })
}

/** `fude` が付けた部の題を、画面と本の言葉に直す。 */
export const partTitle = (title: string) => (title === UNLISTED ? t(title) : title === APPENDIX ? inBook(title) : title)

export const DRAFT_NAMES: Record<DraftKind, string> = { plan: '章の構成案', memo: '構想メモ', todo: '未決事項' }

/** 章に番号を付ける本か。`number-sections: false` の本では付けない。 */
export function isNumbered(quarto: string | null): boolean {
  try {
    return (parseYaml(quarto ?? '') as { 'number-sections'?: unknown } | null)?.['number-sections'] !== false
  } catch {
    return true // 書きかけの設定ファイル
  }
}

/** Quarto と同じ番号。付録は A, B, C。`{.unnumbered}` の章には付けない。 */
export function numbers(parts: Part[], plain: (path: string) => boolean): Map<string, string> {
  const out = new Map<string, string>()
  let n = 0
  let a = 0
  for (const p of parts) {
    if (p.title === UNLISTED) continue
    for (const path of p.chapters) if (!plain(path)) out.set(path, p.title === APPENDIX ? String.fromCharCode(65 + a++) : String(++n))
  }
  return out
}

/** 番号の付かない章。 */
export function plainHead(doc: Node): boolean {
  let attrs: string | null = null
  doc.forEach((n) => void (attrs === null && n.type.name === 'heading' && (attrs = String(n.attrs.attrs ?? ''))))
  return attrs !== null && (parseAttrs(attrs).classes.includes('unnumbered') || String(attrs).trim() === '{-}')
}

/** 本の設定にある、書き出しの形式。拡張の形式（`textbook-pdf` など）も、中身の種類で見分ける。`extra` は原稿先頭の YAML など。 */
export async function bookFormats(quarto: string | null, read: (path: string) => Promise<string | null>, extra: (string | null)[] = []): Promise<{ id: string; name: string }[]> {
  const out: { id: string; name: string }[] = []
  const collect = (yaml: string | null): string[] => {
    try {
      const o = parseYaml(yaml ?? '') as { format?: unknown; 'metadata-files'?: string[] } | null
      const f = o?.format
      for (const id of typeof f === 'string' ? [f] : f && typeof f === 'object' ? Object.keys(f) : []) if (!out.some((x) => x.id === id)) out.push({ id, name: formatName(id) })
      return Array.isArray(o?.['metadata-files']) ? o['metadata-files'].filter((x) => typeof x === 'string') : []
    } catch {
      return []
    }
  }
  for (const file of collect(quarto)) collect(await read(file).catch(() => null))
  for (const yaml of extra) collect(yaml)
  // 形式の決まりがなければ、Quarto の標準のものから選べるようにする。
  return out.length ? out : ['html', 'pdf', 'epub'].map((id) => ({ id, name: formatName(id) }))
}
const formatName = (id: string) => {
  const kind = id.split('-').at(-1)!
  return { html: t('Web ページ'), pdf: 'PDF', typst: 'PDF (Typst)', epub: 'EPUB', epub3: 'EPUB', docx: 'Word', latex: 'LaTeX', gfm: 'Markdown' }[kind] ?? id
}
