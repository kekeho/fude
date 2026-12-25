/** 投稿前の点検：ページ数の超過と、匿名投稿での身元の漏れを調べる（#52）。 */
import type { Node } from '@tiptap/pm/model'
import { flatten } from '../editor/flatten'
import { openPdf, pageTexts } from '../evidence/pdf'
import { t } from '../i18n'
import type { Project } from '../project'
import { readFrontmatter } from '../qmd/frontmatter'
import { resolvePath } from '../qmd/paths'
import { quoteAt } from '../sidecar/match'
import type { Place } from '../sidecar/types'

export interface PageCountReport {
  totalPages: number
  bodyPages: number
  refsStartPage: number | null
  pdfAuthor: string
}

const REFS_HEADING = /(?:^|\n)\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:References|REFERENCES|Bibliography|BIBLIOGRAPHY|参考文献|引用文献)(?=$|\s|[:：])/

/** 各ページのテキストから、全体ページ数と参考文献を除いた本文ページ数を推定する。 */
export function countBodyPages(pages: string[]): Omit<PageCountReport, 'pdfAuthor'> {
  const totalPages = pages.length
  if (!totalPages) return { totalPages: 0, bodyPages: 0, refsStartPage: null }
  for (let i = pages.length - 1; i >= 0; i--) {
    const text = pages[i]
    const m = REFS_HEADING.exec(text)
    if (!m) continue
    const before = text.slice(0, m.index).trim()
    // ページの先頭付近から参考文献が始まるなら、その前のページまでを本文とみなす。
    const refsStartPage = i + 1
    const bodyPages = before.length < 120 && i > 0 ? i : i + 1
    return { totalPages, bodyPages, refsStartPage }
  }
  return { totalPages, bodyPages: totalPages, refsStartPage: null }
}

/** 書き出された PDF ファイルを pdf.js で読み、ページ数と文書情報（Author）を調べる。 */
export async function inspectPdf(data: Uint8Array): Promise<PageCountReport> {
  const pdf = await openPdf(data)
  try {
    const pages = await pageTexts(pdf)
    const meta = await pdf.getMetadata().catch(() => null)
    const info = (meta?.info ?? {}) as Record<string, unknown>
    const pdfAuthor = typeof info.Author === 'string' ? info.Author.trim() : ''
    return { ...countBodyPages(pages), pdfAuthor }
  } finally {
    await pdf.cleanup().catch(() => {})
  }
}

export type LeakKind = 'author' | 'affiliation' | 'ack' | 'url' | 'custom' | 'figure' | 'pdf-meta'

export interface LeakHit extends Place {
  path: string
  kind: LeakKind
  term: string
  message: string
}

export interface AnonymityReport {
  /** 実際に調べた項目。0件でも「匿名です」とは断定せず、この一覧を示す。 */
  checkedItems: string[]
  hits: LeakHit[]
}

const ACK_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\b(?:acknowledg(?:e)?ments?|funded\s+by|supported\s+by|grant\s+(?:no\.?|number|#)?\s*[A-Z0-9-]+)\b/i, label: '謝辞・助成金' },
  { re: /\b(?:JSPS|KAKENHI|CREST|PRESTO|NSF|NIH|ERC)\s*(?:Grant\s*)?(?:No\.?\s*)?[A-Z0-9-]{3,}\b/i, label: '助成金番号' },
  { re: /(?:謝辞|科研費|科学研究費|助成を受け|の支援を受け)/, label: '謝辞・助成金' },
]

const URL_PATTERN = /\b(?:https?:\/\/)?(?:github\.com|gitlab\.com|bitbucket\.org)\/[\w.-]+\/[\w.-]+|https?:\/\/[\w.-]+\.(?:edu|ac\.jp)\/~[\w.-]+/gi

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function matchTerm(text: string, term: string): { start: number; end: number } | null {
  const trimmed = term.trim()
  if (trimmed.length < 2) return null
  const ascii = /^[A-Za-z0-9._@+\-\s]+$/.test(trimmed)
  const re = new RegExp(ascii ? `(?<![A-Za-z0-9_])${escapeRe(trimmed)}(?![A-Za-z0-9_])` : escapeRe(trimmed), ascii ? 'i' : '')
  const m = re.exec(text)
  return m ? { start: m.index, end: m.index + m[0].length } : null
}

/** プロジェクトの frontmatter・追加語・SVG 図・PDF 文書情報から、匿名投稿の身元漏れ候補を調べる。 */
export async function checkAnonymity(
  project: Project,
  paths = project.book,
  extraTerms: string[] = [],
  pdfAuthor: string | null = null,
): Promise<AnonymityReport> {
  const authorTerms = new Set<string>()
  const affiliationTerms = new Set<string>()
  const customTerms = new Set(extraTerms.map((s) => s.trim()).filter((s) => s.length >= 2))
  const addWithCompact = (set: Set<string>, raw: string) => {
    const v = raw.trim()
    if (v.length < 2) return
    set.add(v)
    // 日本語名「田中 太郎」は空白なしの「田中太郎」も調べる。
    if (/[\u3040-\u9fff]/.test(v) && /\s/.test(v)) {
      const compact = v.replace(/\s+/g, '')
      if (compact.length >= 2) set.add(compact)
    }
  }

  // frontmatter から著者名・所属・連絡先を自動収集する。
  for (const path of paths) {
    const fm = project.chapter(path)?.doc.firstChild
    if (fm?.type.name !== 'frontmatter') continue
    const data = readFrontmatter(String(fm.attrs.text ?? ''))
    if (!data) continue
    for (const a of data.authors) {
      addWithCompact(authorTerms, a.name)
      if (a.email.trim().length >= 2) authorTerms.add(a.email.trim())
      addWithCompact(affiliationTerms, a.affiliation)
    }
  }

  const checkedItems = [
    ...(authorTerms.size ? [t('著者名・連絡先（{n}件）', { n: authorTerms.size })] : []),
    ...(affiliationTerms.size ? [t('所属（{n}件）', { n: affiliationTerms.size })] : []),
    ...(customTerms.size ? [t('追加した語（{n}件）', { n: customTerms.size })] : []),
    t('謝辞・助成金番号'),
    t('リポジトリ・個人ページの URL'),
    t('SVG 図の中の文字'),
    ...(pdfAuthor !== null ? [t('PDF の文書情報（作者名）')] : []),
  ]

  const hits: LeakHit[] = []
  const svgTargets: { path: string; block: string; file: string }[] = []

  const scanText = (path: string, bid: string, text: string) => {
    if (!text.trim()) return
    for (const term of authorTerms) {
      const hit = matchTerm(text, term)
      if (hit) hits.push({ path, block: bid, quote: quoteAt(text, hit.start, hit.end), kind: 'author', term, message: t('著者情報「{term}」が本文に含まれています。', { term }) })
    }
    for (const term of affiliationTerms) {
      const hit = matchTerm(text, term)
      if (hit) hits.push({ path, block: bid, quote: quoteAt(text, hit.start, hit.end), kind: 'affiliation', term, message: t('所属「{term}」が本文に含まれています。', { term }) })
    }
    for (const term of customTerms) {
      const hit = matchTerm(text, term)
      if (hit) hits.push({ path, block: bid, quote: quoteAt(text, hit.start, hit.end), kind: 'custom', term, message: t('指定した語「{term}」が本文に含まれています。', { term }) })
    }
    for (const { re, label } of ACK_PATTERNS) {
      const m = re.exec(text)
      if (m) {
        hits.push({ path, block: bid, quote: quoteAt(text, m.index, m.index + m[0].length), kind: 'ack', term: m[0], message: t('{label}に関する記述「{term}」があります。', { label: t(label), term: m[0] }) })
        break
      }
    }
    for (const m of text.matchAll(URL_PATTERN)) {
      const start = m.index ?? 0
      hits.push({ path, block: bid, quote: quoteAt(text, start, start + m[0].length), kind: 'url', term: m[0], message: t('身元の手がかりになりうる URL「{term}」があります。', { term: m[0] }) })
    }
  }

  const scanBlock = (path: string, node: Node) => {
    const bid = String(node.attrs.bid ?? '')
    if (!bid) return
    if (node.type.name === 'frontmatter') {
      // frontmatter 内の author 定義自体は除外しつつ、要旨（abstract）の身元漏れは点検する。
      const fm = readFrontmatter(String(node.attrs.text ?? ''))
      if (fm?.abstract) scanText(path, bid, fm.abstract)
      return
    }
    if (node.type.name === 'figure') {
      const src = String(node.attrs.src ?? '')
      if (/\.svg$/i.test(src)) {
        const file = resolvePath(path, src) ?? src
        svgTargets.push({ path, block: bid, file })
      }
    }
    const { text } = flatten(node, 0)
    scanText(path, bid, text)

    // Markdown リンク `[text](https://github.com/...)` のリンク先 href も点検する。
    if (node.isTextblock) {
      node.descendants((child) => {
        if (!child.isText) return true
        for (const mark of child.marks) {
          if (mark.type.name !== 'link') continue
          const href = String(mark.attrs.href ?? '')
          if (!href) continue
          for (const m of href.matchAll(URL_PATTERN)) {
            const visible = child.text ?? ''
            const at = visible ? text.indexOf(visible) : -1
            hits.push({
              path,
              block: bid,
              quote: at >= 0 ? quoteAt(text, at, at + visible.length) : null,
              kind: 'url',
              term: m[0],
              message: t('身元の手がかりになりうる URL「{term}」があります。', { term: m[0] }),
            })
          }
        }
        return false
      })
    }
  }

  for (const path of paths) {
    const doc = project.chapter(path)?.doc
    if (!doc) continue
    doc.descendants((node) => {
      if (!node.attrs.bid) return true
      scanBlock(path, node)
      return !node.isTextblock
    })
  }

  // fude で描いた SVG 図の中の <text> も調べる。
  const allTerms = [...authorTerms, ...affiliationTerms, ...customTerms]
  if (allTerms.length) {
    for (const target of svgTargets) {
      const svg = await project.backend.readText(target.file).catch(() => null)
      if (!svg) continue
      const texts = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)].map((m) => m[1].replace(/<[^>]+>/g, '')).join(' ')
      if (!texts.trim()) continue
      for (const term of allTerms) {
        if (matchTerm(texts, term)) {
          hits.push({ path: target.path, block: target.block, quote: null, kind: 'figure', term, message: t('図（{file}）の中に「{term}」が含まれています。', { file: target.file, term }) })
        }
      }
    }
  }

  if (pdfAuthor) {
    hits.push({ path: paths[0] ?? '', block: '', quote: null, kind: 'pdf-meta', term: pdfAuthor, message: t('PDF の文書情報に作者名「{term}」が残っています。', { term: pdfAuthor }) })
  }

  return { checkedItems, hits }
}
