/** 表紙を本に組み込む。`_quarto.yml` に足すのは1行だけで、ほかの設定は `cover/` に置く。 */
import { isMap, isScalar, isSeq, parse, parseDocument } from 'yaml'
import { inBook } from '../i18n'

export const FILES = { svg: 'cover/cover.svg', pdf: 'cover/cover.pdf', png: 'cover/cover.png', yml: 'cover/cover.yml', tex: 'cover/cover.tex', css: 'cover/cover.css' } as const

const files = (quarto: string): unknown[] => {
  try {
    const list = (parse(quarto) as { 'metadata-files'?: unknown } | null)?.['metadata-files']
    return Array.isArray(list) ? list : list ? [list] : []
  } catch {
    return []
  }
}
export const isWired = (quarto: string | null, file: string = FILES.yml) => files(quarto ?? '').includes(file)

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** 足した1行のほかは、何も変わっていないことを確かめる。 */
const checked = (before: string, after: string, want: unknown[]) => {
  const [a, b] = [parse(before) ?? {}, parse(after)] as Record<string, unknown>[]
  const rest = ({ 'metadata-files': _, ...r }: Record<string, unknown>) => r
  if (!same(rest(a), rest(b)) || !same(files(after), want)) throw new Error('unexpected _quarto.yml')
  return after
}

/** 書き方と注釈を保ったまま、`metadata-files` に1行足す。 */
export function wire(quarto: string, file: string = FILES.yml): string {
  if (isWired(quarto, file)) return quarto
  const want = [...files(quarto), file]
  const doc = parseDocument(quarto)
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) throw new Error('unreadable _quarto.yml')
  const list = doc.get('metadata-files', true)
  const eol = quarto.includes('\r\n') ? '\r\n' : '\n'
  if (list === undefined || (isScalar(list) && list.value === null)) {
    if (list) throw new Error('empty metadata-files')
    const tail = quarto === '' || quarto.endsWith('\n') ? '' : eol
    return checked(quarto, `${quarto}${tail}${eol}metadata-files:${eol}  - ${file}${eol}`, want)
  }
  if (!isSeq(list) || !list.items.length) throw new Error('unexpected metadata-files')
  const last = (list.items.at(-1) as { range: [number, number, number] }).range[1]
  if (list.flow) return checked(quarto, `${quarto.slice(0, last)}, ${file}${quarto.slice(last)}`, want)
  const start = quarto.lastIndexOf('\n', last - 1) + 1
  const indent = /^\s*/.exec(quarto.slice(start))![0]
  const end = quarto.indexOf('\n', last)
  const at = end < 0 ? quarto.length : end + 1
  return checked(quarto, `${quarto.slice(0, at)}${end < 0 ? eol : ''}${indent}- ${file}${eol}${quarto.slice(at)}`, want)
}

/** 足した行を消す。 */
export function unwire(quarto: string): string {
  if (!isWired(quarto)) return quarto
  const want = files(quarto).filter((f) => f !== FILES.yml)
  const own = new RegExp(`^[ \\t]*-[ \\t]*(['"]?)${FILES.yml.replace(/[./]/g, '\\$&')}\\1[ \\t]*(#.*)?\\r?\\n?`, 'm')
  let after = quarto.replace(own, '')
  if (after === quarto) after = quarto.replace(new RegExp(`,?\\s*${FILES.yml.replace(/[./]/g, '\\$&')}`), '')
  // 1つも残らなければ、見出しも消す。
  if (!want.length) after = after.replace(/\r?\n?^metadata-files:[ \t]*(\[\s*\])?[ \t]*(\r?\n|$)/m, '')
  return checked(quarto, after, want)
}

const HEAD = '# fude が作ったファイルです。表紙のデザインは cover.svg にあります。 (Made by fude. The design is in cover.svg.)\n'

/** 本が使っている形式ごとに、表紙の置き方を決める。形式そのものは増やさない。 */
export function coverYml(quarto: string): string {
  const formats = (parse(quarto) as { format?: unknown } | null)?.format
  const names = typeof formats === 'string' ? [formats] : formats && typeof formats === 'object' ? Object.keys(formats) : []
  const of = (name: string) => {
    if (/pdf$/.test(name)) return `    include-in-header: ${FILES.tex}`
    if (/epub$/.test(name)) return `    epub-cover-image: ${FILES.png}`
    if (/html$/.test(name)) return `    css: ${FILES.css}`
  }
  const own = names.flatMap((name) => (of(name) ? [`  ${name}:\n${of(name)}`] : []))
  return `${HEAD}book:\n  cover-image: ${FILES.svg}\n  cover-image-alt: ${inBook('表紙')}\n${own.length ? `format:\n${own.join('\n')}\n` : ''}`
}

/** 1ページ目の全体に置く。ページ番号には数えない。 */
export const COVER_TEX = `% fude が作ったファイルです。表紙を、最初の1ページの全体に置きます。 (Made by fude. Puts the cover on the whole first page.)
\\AddToHook{begindocument/end}{%
  \\begingroup\\hypersetup{pageanchor=false}\\thispagestyle{empty}%
  \\AddToHookNext{shipout/background}{\\put(0pt,-\\paperheight){\\includegraphics[width=\\paperwidth,height=\\paperheight,keepaspectratio=false]{${FILES.pdf}}}}%
  \\null\\clearpage\\endgroup}
`

export const coverCss = (page: { width: number; height: number }) => `/* fude が作ったファイルです。表紙を、最初のページの題の横に置きます。 (Made by fude. Puts the cover beside the title on the first page.) */
main:has(.quarto-cover-image) { position: relative; --cover: 210px; }
#quarto-content .quarto-cover-image { position: absolute; top: 0; right: 0; float: none; width: var(--cover); max-width: none; margin: 0; box-shadow: 0 0 0 1px rgb(0 0 0 / 8%), 0 6px 20px rgb(0 0 0 / 18%); }
p:has(> .quarto-cover-image) { margin: 0; }
main:has(.quarto-cover-image) #title-block-header { min-height: calc(var(--cover) * ${(page.height / page.width).toFixed(4)} + 2rem); padding-right: calc(var(--cover) + 1.5rem); }
@media (max-width: 575px) {
  main:has(.quarto-cover-image) { --cover: 160px; }
  #quarto-content .quarto-cover-image { left: 0; right: auto; }
  main:has(.quarto-cover-image) #title-block-header { min-height: 0; padding: calc(var(--cover) * ${(page.height / page.width).toFixed(4)} + 1.5rem) 0 0; }
}
`

const LINE = /^(#.*|book:|  cover-image: cover\/cover\.svg|  cover-image-alt: (表紙|Cover)|format:|  [\w-]+:|    (include-in-header|epub-cover-image|css): cover\/cover\.(tex|png|css)|)$/
/** fude が書いたままのファイルか。人が手を入れたものは、作り直さない。 */
export const isOurs = (path: string, text: string): boolean =>
  path === FILES.yml ? text.split(/\r?\n/).every((l) => LINE.test(l)) : path === FILES.css ? text.replace(/\) \* [\d.]+/g, '') === coverCss({ width: 1, height: 1 }).replace(/\) \* [\d.]+/g, '') : text === COVER_TEX

/** 紙の大きさ（mm）。 */
export const PAPERS = [
  { name: 'B5', width: 176, height: 250 },
  { name: 'B5（JIS）', width: 182, height: 257 },
  { name: 'A5', width: 148, height: 210 },
  { name: 'A4', width: 210, height: 297 },
  { name: '四六判', width: 127, height: 188 },
  { name: '文庫判', width: 105, height: 148 },
  { name: 'US Letter', width: 215.9, height: 279.4 },
  { name: 'Kindle', width: 160, height: 256 },
]

/** 本の設定にある判型（mm）。まだ PDF がなくても、表紙をその大きさで始められる。fude のひな形の書き方だけを見る。 */
export function trimSize(quarto: string | null): { width: number; height: number } | null {
  const m = /\bpaper=\{([\d.]+)mm\s*,\s*([\d.]+)mm\}/.exec(quarto ?? '') ?? /\bpaperwidth=([\d.]+)mm\b[\s\S]{0,40}?\bpaperheight=([\d.]+)mm\b/.exec(quarto ?? '')
  return m && { width: Number(m[1]), height: Number(m[2]) }
}

/** 本の設定にある題と著者、書き出した PDF の場所。 */
export function bookInfo(quarto: string | null) {
  let y: { project?: { 'output-dir'?: string }; book?: Record<string, unknown> } = {}
  try {
    y = parse(quarto ?? '') ?? {}
  } catch {
    // 書きかけの設定ファイル。
  }
  const text = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(text).filter(Boolean).join(inBook('　|著者')) : v && typeof v === 'object' ? text((v as { name?: unknown }).name) : '')
  const book = y.book ?? {}
  return {
    title: text(book.title),
    subtitle: text(book.subtitle),
    author: text(book.author),
    pdf: `${y.project?.['output-dir'] ?? '_book'}/${text(book['output-file']) || text(book.title)}.pdf`,
  }
}
