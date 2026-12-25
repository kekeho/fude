/** 言語版をつくる。元の本の章立てを写し、その言語で組める設定と、題だけの原稿を置く。 */
import { parse, stringify } from 'yaml'
import { readBook, setPaper } from '../bookSettings'
import { newBook } from '../newbook'
import type { Project } from '../project'
import { isWired } from '../cover/wiring'
import { INDEX_FILES, INDEX_FILTER, INDEX_YML, titleIn } from '../qmd/backmatter'
import { texFiles } from '../qmd/macros'
import { inFolder, wordsFor } from './edition'

/** 選べる言語。ほかの言語は、符号を入れて選ぶ。 */
export const LANGUAGES = ['en', 'ja', 'zh', 'zh-TW', 'ko', 'fr', 'de', 'es', 'pt', 'it', 'nl', 'pl', 'ru', 'uk', 'tr', 'vi', 'id']

export interface EditionPlan {
  /** 言語の符号。フォルダの名前にもなる。 */
  lang: string
  title: string
  subtitle: string
  author: string
  /** 部の題。元の本の並びと同じ順。 */
  parts: string[]
}

type Yaml = Record<string, any>
const yaml = (text: string | null): Yaml => {
  try {
    return (parse(text ?? '') ?? {}) as Yaml
  } catch {
    return {}
  }
}
/** `_quarto.yml` にある部の題。 */
export function partTitles(quarto: string | null): string[] {
  const out: string[] = []
  const walk = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(walk)
    if (!x || typeof x !== 'object') return
    const { part, chapters } = x as { part?: unknown; chapters?: unknown }
    if (typeof part === 'string' && !/\.qmd$/.test(part)) out.push(part)
    walk(chapters)
  }
  const { book } = yaml(quarto)
  walk(book?.chapters)
  walk(book?.appendices)
  return out
}

/** その言語の字を組めるようにする。TeX の標準の書体にない字だけ、Mac の書体を指定する。 */
function fonts(lang: string): Yaml {
  if (/^zh\b/i.test(lang)) {
    const old = /-(TW|HK|MO|Hant)/i.test(lang) ? 'TC' : 'SC'
    return { 'pdf-engine': 'xelatex', CJKmainfont: `Songti ${old}`, CJKsansfont: `Heiti ${old}` }
  }
  if (/^ko\b/i.test(lang)) return { 'pdf-engine': 'xelatex', CJKmainfont: 'AppleMyungjo', CJKsansfont: 'Apple SD Gothic Neo', CJKoptions: ['AutoFakeBold=1.5'], 'include-in-header': [{ text: '\\xeCJKsetup{CJKspace=true}' }] }
  if (/^(ru|uk|be|bg|sr|mk|el|kk)\b/i.test(lang)) return { 'pdf-engine': 'lualatex', mainfont: 'Times New Roman', sansfont: 'Helvetica Neue', monofont: 'Menlo' }
  return {}
}

/** 言語版の設定と、組むのに要るファイル。`root` は元の本の `_quarto.yml`。 */
export function editionFiles(root: string, plan: EditionPlan): Record<string, string> {
  const [y, now] = [yaml(root), readBook(root)]
  const words = wordsFor(plan.lang)
  const base = newBook({ title: plan.title, author: plan.author, kind: y['number-sections'] === false ? 'story' : 'practical', lang: words, vertical: false, paper: '' })
  const quarto = yaml(base['_quarto.yml'])
  const up = (x: unknown): unknown => (typeof x === 'string' ? (/^([a-z]+:|\/)/i.test(x) ? x : `../${x}`) : Array.isArray(x) ? x.map(up) : x)
  const titles = [...plan.parts]
  const named = (x: any): any => {
    if (Array.isArray(x)) return x.map(named)
    if (!x || typeof x !== 'object') return x
    const own = typeof x.part === 'string' && !/\.qmd$/.test(x.part)
    const part = own ? titles.shift()?.trim() || x.part : x.part
    return { ...x, ...(x.part !== undefined && { part }), ...(x.chapters && { chapters: named(x.chapters) }) }
  }
  const { chapters, appendices } = y.book ?? {}
  quarto.project = { type: 'book', 'output-dir': `../${typeof y.project?.['output-dir'] === 'string' ? y.project['output-dir'].replace(/^\.\//, '') : '_book'}/${plan.lang}` }
  quarto.lang = plan.lang
  quarto.book = { title: plan.title.trim(), ...(plan.subtitle.trim() && { subtitle: plan.subtitle.trim() }), ...(plan.author.trim() ? { author: plan.author.trim() } : y.book?.author && { author: y.book.author }), chapters: named(chapters), ...(appendices && { appendices: named(appendices) }) }
  delete quarto.bibliography
  delete quarto['reference-section-title']
  if (y.bibliography) Object.assign(quarto, { bibliography: up(y.bibliography) })
  if (y.csl) quarto.csl = up(y.csl)
  if (y.nocite) quarto.nocite = y.nocite
  // 一覧のページを持つ本では、題はそのページにある。
  if (y['reference-section-title'] !== undefined) quarto['reference-section-title'] = titleIn('references', plan.lang)
  const { pdf } = quarto.format as { pdf: Yaml }
  const face = fonts(plan.lang)
  const head = [...(pdf['include-in-header'] ?? []), ...(face['include-in-header'] ?? []), ...texFiles(root).map((file) => ({ file: `../${file}` }))]
  Object.assign(pdf, face, head.length && { 'include-in-header': head })
  const files: Record<string, string> = {}
  if (isWired(root, INDEX_FILES.yml)) {
    quarto['metadata-files'] = [INDEX_FILES.yml]
    Object.assign(files, { [INDEX_FILES.lua]: INDEX_FILTER, [INDEX_FILES.yml]: INDEX_YML })
  }
  for (const [path, text] of Object.entries(base)) if (/^(_filters|styles)\//.test(path)) files[path] = text
  const note = words === 'ja' ? '# 言語版の設定。章の並びは、元の本の ../_quarto.yml と同じにする。\n' : '# Settings for this language edition. Keep the chapter order the same as in ../_quarto.yml.\n'
  let text = note + stringify(quarto, { lineWidth: 0 })
  if (now.paper) text = setPaper(text, now.paper)
  return { '_quarto.yml': text, ...files }
}

/** 言語版をつくる。もうあるファイルは上書きしない。章は、題だけを原文のまま入れておく。 */
export async function createEdition(project: Project, plan: EditionPlan): Promise<string> {
  const folder = plan.lang
  const files = editionFiles(project.editions[0].quarto ?? '', plan)
  const { [`_quarto.yml`]: quarto, ...rest } = files
  await project.found(folder, Object.fromEntries(Object.entries(rest).map(([p, text]) => [inFolder(p, '', folder), text])), quarto)
  return folder
}
