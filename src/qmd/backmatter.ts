/**
 * 巻末のページ。参考文献の一覧と索引。
 * どちらも、題の下に決まった囲みを置いた、ふつうの原稿として本に載せる。中身は書き出すときに組まれる。
 * 参考文献は Quarto の仕組み（`#refs`）、索引は本に置くフィルター（fude-index.lua）が受け持ち、`makeindex` などの道具は使わない。
 */
import type { Node } from '@tiptap/pm/model'
import { isMap, isScalar, parse, parseDocument } from 'yaml'
import FILTER from './fude-index.lua?raw'
import { parseAttrs } from './attrs'

export type BackPage = 'references' | 'index'
export const DIVS: Record<BackPage, string> = { references: 'refs', index: 'index-terms' }
/** 原稿のファイル名。 */
export const PAGE_FILES: Record<BackPage, string> = { references: 'references.qmd', index: 'term-index.qmd' }
export const INDEX_FILES = { lua: '_filters/fude-index.lua', yml: '_filters/fude-index.yml' } as const
export const INDEX_FILTER = FILTER
export const INDEX_YML = `# fude が作ったファイルです。索引のページを組むために使います。 (Made by fude. Used to typeset the index page.)
filters:
  - ${INDEX_FILES.lua}
`

const TITLES: Record<BackPage, Record<string, string>> = {
  references: { ja: '参考文献', en: 'References', zh: '参考文献', 'zh-TW': '參考文獻', ko: '참고문헌', fr: 'Références', de: 'Literatur', es: 'Referencias', pt: 'Referências', it: 'Riferimenti bibliografici', nl: 'Literatuur', pl: 'Bibliografia', ru: 'Литература', uk: 'Література' },
  index: { ja: '索引', en: 'Index', zh: '索引', 'zh-TW': '索引', ko: '찾아보기', fr: 'Index', de: 'Register', es: 'Índice alfabético', pt: 'Índice remissivo', it: 'Indice analitico', nl: 'Register', pl: 'Indeks', ru: 'Предметный указатель', uk: 'Предметний покажчик' },
}
export const titleIn = (kind: BackPage, lang: string) => TITLES[kind][lang] ?? TITLES[kind][lang.split('-')[0]] ?? TITLES[kind].en
export const pageText = (kind: BackPage, lang: string) => `# ${titleIn(kind, lang)} {.unnumbered}\n\n::: {#${DIVS[kind]}}\n:::\n`

/** 巻末のページの囲みか。 */
export const backPageOf = (attrs: string): BackPage | null => {
  const { id } = parseAttrs(attrs)
  return id === DIVS.references ? 'references' : id === DIVS.index ? 'index' : null
}
/** 章の中の、巻末のページの囲み。 */
export function backPageIn(doc: Node): BackPage | null {
  let hit: BackPage | null = null
  doc.forEach((n) => void (n.type.name === 'div' && (hit ??= backPageOf(n.attrs.attrs))))
  return hit
}

const yaml = (quarto: string | null) => {
  try {
    return (parse(quarto ?? '') ?? {}) as Record<string, any>
  } catch {
    return {}
  }
}
/** 専用の拡張（`textbook-pdf` など）で組む本か。文献の一覧や索引は、その拡張が受け持つことが多い。 */
export const usesExtension = (quarto: string | null) => {
  const { format } = yaml(quarto)
  return (typeof format === 'string' ? [format] : Object.keys(format ?? {})).some((f) => /^[a-z][\w]*-(?:html|pdf|epub|docx|typst|latex)$/.test(f))
}
export const citesAll = (quarto: string | null) => {
  const all = yaml(quarto).nocite
  return typeof all === 'string' && all.includes('@*')
}

/** いちばん上の項目を1つ消す。ほかの行と注釈には触らない。 */
function without(quarto: string, key: string): string {
  const doc = parseDocument(quarto)
  if (doc.errors.length || !isMap(doc.contents)) return quarto
  const own = doc.contents.items.find((p) => isScalar(p.key) && p.key.value === key)
  const [from] = (own?.key as { range?: [number, number, number] } | undefined)?.range ?? []
  const value = own?.value as { range?: [number, number, number] } | null
  if (from === undefined || !isScalar(own!.value)) return quarto
  const end = quarto.indexOf('\n', value?.range?.[1] ?? from)
  const after = quarto.slice(0, quarto.lastIndexOf('\n', from - 1) + 1) + (end < 0 ? '' : quarto.slice(end + 1))
  const { [key]: _, ...rest } = yaml(quarto)
  return JSON.stringify(yaml(after)) === JSON.stringify(rest) ? after : quarto
}
/** 一覧のページには自分の題がある。各章の終わりに題だけが残らないよう、`reference-section-title` は外す。 */
export const dropRefTitle = (quarto: string) => without(quarto, 'reference-section-title')
/** 本文で引用していない文献も、一覧に載せるか。 */
export function setCitesAll(quarto: string, on: boolean): string {
  if (on === citesAll(quarto)) return quarto
  const base = without(quarto, 'nocite')
  return on ? `${base}${base.endsWith('\n') ? '' : '\n'}nocite: "@*"\n` : base
}
