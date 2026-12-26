/** 引用の形式（著者と年 / 番号 / 右肩の番号）と、画面表示用の番号割り当て・標準 CSL ファイル（#51）。 */
import type { Node } from '@tiptap/pm/model'
import { refKind } from './attrs'
import { parseCite } from './markdown'

export type CiteStyle = 'author-year' | 'numeric' | 'superscript'

export const NUMERIC_CSL_PATH = '_styles/numeric.csl'
export const SUPERSCRIPT_CSL_PATH = '_styles/superscript.csl'

/** 登場順の番号式（[1]）CSL 1.0.2。 */
export const NUMERIC_CSL = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0" demote-non-dropping-particle="sort-only">
  <info>
    <title>Numeric (fude)</title>
    <id>https://fude.app/csl/numeric</id>
    <category citation-format="numeric"/>
    <updated>2026-01-01T00:00:00+00:00</updated>
  </info>
  <citation collapse="citation-number">
    <sort><key variable="citation-number"/></sort>
    <layout prefix="[" suffix="]" delimiter=", ">
      <text variable="citation-number"/>
    </layout>
  </citation>
  <bibliography entry-spacing="0" second-field-align="flush">
    <layout suffix=".">
      <text variable="citation-number" prefix="[" suffix="] "/>
      <names variable="author" suffix=", "><name initialize-with=". " delimiter=", " and="text"/></names>
      <text variable="title" quotes="true" suffix=", "/>
      <text variable="container-title" font-style="italic" suffix=", "/>
      <date variable="issued"><date-part name="year"/></date>
    </layout>
  </bibliography>
</style>
`

/** 登場順の右肩番号式（¹）CSL 1.0.2。 */
export const SUPERSCRIPT_CSL = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0" demote-non-dropping-particle="sort-only">
  <info>
    <title>Superscript Numeric (fude)</title>
    <id>https://fude.app/csl/superscript</id>
    <category citation-format="numeric"/>
    <updated>2026-01-01T00:00:00+00:00</updated>
  </info>
  <citation collapse="citation-number">
    <sort><key variable="citation-number"/></sort>
    <layout vertical-align="sup" delimiter=",">
      <text variable="citation-number"/>
    </layout>
  </citation>
  <bibliography entry-spacing="0" second-field-align="flush">
    <layout suffix=".">
      <text variable="citation-number" suffix=". "/>
      <names variable="author" suffix=" "><name initialize-with=". " delimiter=", " and="text"/></names>
      <text variable="title" suffix=". "/>
      <text variable="container-title" font-style="italic" suffix=" "/>
      <date variable="issued"><date-part name="year"/></date>
    </layout>
  </bibliography>
</style>
`

/** CSL ファイルの中身やパスから、画面表示に使う引用形式を判定する。 */
export function detectCiteStyle(cslXml: string | null, cslPath: string | null): CiteStyle {
  if (cslXml) {
    if (/citation-format\s*=\s*["']numeric["']/i.test(cslXml)) {
      const citationBlock = /<citation\b[\s\S]*?<\/citation>/i.exec(cslXml)?.[0] ?? ''
      if (/vertical-align\s*=\s*["']sup["']/i.test(citationBlock)) return 'superscript'
      return 'numeric'
    }
    return 'author-year'
  }
  if (!cslPath) return 'author-year'
  if (/superscript|nature|ama|vancouver-superscript/i.test(cslPath)) return 'superscript'
  if (/numeric|ieee|vancouver|acm/i.test(cslPath)) return 'numeric'
  return 'author-year'
}

/** 原稿の並び順に文献引用を集め、初出順に 1, 2, 3... の番号を振る。相互参照や未登録キーは含めない。 */
export function citeNumbersOf(docs: Iterable<Node>, knownKeys?: ReadonlySet<string>): Map<string, number> {
  const map = new Map<string, number>()
  let next = 1
  for (const doc of docs) {
    doc.descendants((node) => {
      if (node.type.name !== 'cite') return true
      const { items } = parseCite(String(node.attrs.raw ?? ''))
      for (const item of items) {
        if (refKind(item.key)) continue
        if (knownKeys && knownKeys.size > 0 && !knownKeys.has(item.key)) continue
        if (!map.has(item.key)) map.set(item.key, next++)
      }
      return false
    })
  }
  return map
}

/** 連続する番号をまとめる（例: [1, 2, 3, 5] -> "1–3, 5"）。 */
export function formatNumericList(nums: number[]): string {
  const sorted = [...new Set(nums)].sort((a, b) => a - b)
  if (!sorted.length) return ''
  const parts: string[] = []
  let start = sorted[0]
  let end = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i]
    } else {
      parts.push(end - start >= 2 ? `${start}–${end}` : end > start ? `${start}, ${end}` : String(start))
      start = end = sorted[i]
    }
  }
  parts.push(end - start >= 2 ? `${start}–${end}` : end > start ? `${start}, ${end}` : String(start))
  return parts.join(', ')
}
