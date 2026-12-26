import { stringify } from 'yaml'
import type { Backend } from './platform/backend'
import EN_STORY from './en-story.lua?raw'
import JA_PDF from './ja-pdf.lua?raw'
import JA_REFS from './ja-refs.lua?raw'
import JA_STORY from './ja-story.lua?raw'

/** 新しい本・論文のひな形。Quarto プロジェクトとして、そのまま PDF・EPUB・Web・Word に書き出せる形で作る。 */
export type Kind = 'story' | 'practical' | 'paper'
export interface Plan {
  title: string
  author: string
  kind: Kind
  lang: 'ja' | 'en'
  /** 縦書き。日本語の読み物だけ。 */
  vertical: boolean
  paper: string
}

export interface Paper {
  id: string
  name: string
  /** mm */
  width: number
  height: number
}
const JA: Paper[] = [
  { id: 'bunko', name: '文庫判', width: 105, height: 148 },
  { id: 'shiroku', name: '四六判', width: 127, height: 188 },
  { id: 'a5', name: 'A5', width: 148, height: 210 },
  { id: 'b5', name: 'B5', width: 182, height: 257 },
  { id: 'a4', name: 'A4', width: 210, height: 297 },
]
const EN: Paper[] = [
  { id: 'digest', name: '5.5 × 8.5 in', width: 139.7, height: 215.9 },
  { id: 'trade', name: '6 × 9 in', width: 152.4, height: 228.6 },
  { id: 'a5', name: 'A5', width: 148, height: 210 },
  { id: 'letter', name: 'US Letter', width: 215.9, height: 279.4 },
  { id: 'a4', name: 'A4', width: 210, height: 297 },
]
export const papersOf = (lang: Plan['lang']) => (lang === 'ja' ? JA : EN)
export const usualPaper = (lang: Plan['lang'], kind: Kind) => (lang === 'ja' ? (kind === 'story' ? 'shiroku' : kind === 'paper' ? 'a4' : 'a5') : kind === 'story' ? 'digest' : kind === 'paper' ? 'letter' : 'trade')

const EPUB_TATE = `/* 縦書き */
html { -epub-writing-mode: vertical-rl; -webkit-writing-mode: vertical-rl; writing-mode: vertical-rl; }
body { font-family: serif; line-height: 1.8; }
p { margin: 0; }
.tcy { -webkit-text-combine: horizontal; -epub-text-combine: horizontal; text-combine-upright: all; }
`
const EPUB_STORY = `body { font-family: serif; line-height: 1.8; }
p { margin: 0; }
`
const EPUB_STORY_EN = `body { font-family: serif; line-height: 1.6; }
p { margin: 0; text-indent: 1.5em; }
h1 + p, h2 + p, hr + p { text-indent: 0; }
hr { border: 0; margin: 1.6em 0; text-align: center; }
hr::before { content: "*\\2003*\\2003*"; }
`

/** フォルダの名前にできる形。 */
export const folderName = (title: string) =>
  title
    .normalize('NFC')
    .replace(/[/\\:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 60)
    .trim()

/** 短い表が、1行だけ次のページに送られないようにする。日本語の本では ja-pdf.lua が受け持つ。 */
const TABLES = String.raw`\IfFileExists{needspace.sty}{\usepackage{needspace}\AddToHook{env/longtable/before}{\Needspace{9\baselineskip}}}{}`

/** 本のフォルダに置くファイル。 */
export function newBook(plan: Plan): Record<string, string> {
  const { kind, lang } = plan
  const ja = lang === 'ja'
  const vertical = ja && kind === 'story' && plan.vertical
  const paper = papersOf(lang).find((p) => p.id === plan.paper) ?? papersOf(lang).find((p) => p.id === usualPaper(lang, kind))!

  if (kind === 'paper') {
    const pdf = ja
      ? {
          documentclass: 'jlreq',
          classoption: ['article', `\`paper={${paper.width}mm,${paper.height}mm}\`{=latex}`, 'fontsize=10pt'],
          'pdf-engine': 'lualatex',
          indent: true,
        }
      : { documentclass: 'article', geometry: [`paperwidth=${paper.width}mm`, `paperheight=${paper.height}mm`, 'margin=25mm'], 'include-in-header': [{ text: TABLES }] }
    const quarto = {
      project: { 'output-dir': '_output' },
      lang,
      bibliography: 'bib/references.bib',
      'reference-section-title': ja ? '参考文献' : 'References',
      'number-sections': true,
      ...(ja && { language: { 'crossref-sec-prefix': '節' } }),
      ...(ja && { filters: ['_filters/ja-pdf.lua', 'quarto', '_filters/ja-refs.lua'] }),
      format: {
        pdf: { ...pdf, colorlinks: false },
        html: 'default',
        docx: 'default',
      },
    }
    const fm: Record<string, unknown> = { title: plan.title.trim() }
    if (plan.author.trim()) fm.author = [{ name: plan.author.trim() }]
    const intro = ja ? 'はじめに' : 'Introduction'
    const note = ja ? '# 論文の設定。\n' : '# Paper settings.\n'
    return {
      '_quarto.yml': note + stringify(quarto, { lineWidth: 0 }),
      'paper.qmd': `---\n${stringify(fm, { lineWidth: 0 })}---\n\n# ${intro} {#sec-intro}\n`,
      'bib/references.bib': '',
      ...(ja && { '_filters/ja-pdf.lua': JA_PDF, '_filters/ja-refs.lua': JA_REFS }),
      '.gitignore': '_output/\n_tex/\n.quarto/\nrebuttal-*.md\ndiff-*.html\n.DS_Store\n',
    }
  }

  const words = ja ? { preface: 'はじめに', first: kind === 'story' ? '第一章' : '最初の章' } : { preface: 'Preface', first: kind === 'story' ? 'Chapter One' : 'First Chapter' }

  const pdf = ja
    ? {
        documentclass: 'jlreq',
        // 紙の大きさの波括弧は、そのままでは打ち消されるので、LaTeX の原文として渡す。
        classoption: ['book', ...(vertical ? ['tate'] : []), `\`paper={${paper.width}mm,${paper.height}mm}\`{=latex}`, `fontsize=${paper.width < 130 ? '9pt' : '10pt'}`],
        'pdf-engine': 'lualatex',
        indent: true,
      }
    : { documentclass: 'scrbook', geometry: [`paperwidth=${paper.width}mm`, `paperheight=${paper.height}mm`, 'margin=20mm'], ...(kind === 'story' ? { indent: true } : { 'include-in-header': [{ text: TABLES }] }) }
  const quarto = {
    project: { type: 'book', 'output-dir': '_book' },
    lang,
    book: { title: plan.title.trim(), ...(plan.author.trim() && { author: plan.author.trim() }), chapters: ['index.qmd', 'chapters/chapter-1.qmd'] },
    ...(kind === 'practical' && { bibliography: 'bib/references.bib', 'reference-section-title': ja ? '参考文献' : 'References' }),
    'number-sections': kind === 'practical',
    // Quarto の日本語では「チャプター」「セクション」になる。
    ...(ja && { language: { 'crossref-ch-prefix': '章', 'crossref-sec-prefix': '節' } }),
    ...(ja && { filters: ['_filters/ja-pdf.lua', ...(kind === 'story' ? ['_filters/ja-story.lua'] : []), 'quarto', '_filters/ja-refs.lua'] }),
    ...(!ja && kind === 'story' && { filters: ['_filters/en-story.lua'] }),
    format: {
      pdf: { ...pdf, 'toc-depth': kind === 'story' ? 1 : 2, colorlinks: false },
      epub: kind === 'story' ? { css: 'styles/epub.css', ...(vertical && { 'page-progression-direction': 'rtl' }) } : 'default',
      html: 'default',
      docx: 'default',
    },
  }
  const note = ja ? '# 本の設定。章の並びもここで決まる。\n' : '# Book settings. The chapter order is also set here.\n'
  return {
    '_quarto.yml': note + stringify(quarto, { lineWidth: 0 }),
    'index.qmd': `# ${words.preface} {.unnumbered}\n`,
    'chapters/chapter-1.qmd': `# ${words.first}\n`,
    ...(kind === 'practical' && { 'bib/references.bib': '' }),
    ...(ja && { '_filters/ja-pdf.lua': JA_PDF, '_filters/ja-refs.lua': JA_REFS }),
    ...(ja && kind === 'story' && { '_filters/ja-story.lua': JA_STORY }),
    ...(!ja && kind === 'story' && { '_filters/en-story.lua': EN_STORY }),
    ...(kind === 'story' && { 'styles/epub.css': vertical ? EPUB_TATE : ja ? EPUB_STORY : EPUB_STORY_EN }),
    '.gitignore': '_book/\n.quarto/\n.DS_Store\n',
  }
}

/** 縦書きと横書きを替えたとき、電子書籍の体裁も替える。fude が書いたままのファイルだけ。 */
export async function verticalCss(backend: Pick<Backend, 'readText' | 'writeText'>, vertical: boolean) {
  const path = 'styles/epub.css'
  const now = await backend.readText(path)
  const [from, to] = vertical ? [EPUB_STORY, EPUB_TATE] : [EPUB_TATE, EPUB_STORY]
  if (now === from) await backend.writeText(path, to, from)
}
