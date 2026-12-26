/** 定義していない略語・重複定義・正式名称の揺れを検出する（#53）。 */
import type { Node } from '@tiptap/pm/model'
import { flatten } from '../editor/flatten'
import { t } from '../i18n'
import type { Project } from '../project'
import { quoteAt } from '../sidecar/match'
import type { Place } from '../sidecar/types'

export type AcronymIssueKind = 'undefined' | 'duplicate' | 'conflict'

export interface AcronymIssue extends Place {
  path: string
  acronym: string
  kind: AcronymIssueKind
  message: string
}

/** 定義なしで広く通じる一般的な略語。 */
export const COMMON_ACRONYMS = new Set([
  'CPU', 'GPU', 'RAM', 'ROM', 'SSD', 'HDD', 'USB', 'OS', 'UI', 'UX',
  'API', 'SDK', 'CLI', 'GUI', 'URL', 'URI', 'HTTP', 'HTTPS', 'HTML', 'CSS', 'XML', 'JSON', 'YAML', 'SQL', 'CSV',
  'PDF', 'PNG', 'SVG', 'JPEG', 'JPG', 'GIF', 'UTF', 'ASCII',
  'IP', 'TCP', 'UDP', 'DNS', 'TLS', 'SSL', 'SSH', 'VPN', 'LAN', 'WAN',
  'DNA', 'RNA', 'ATP', 'MRI', 'CT', 'WHO', 'FDA',
  'AI', 'ML', 'IT', 'PC', 'ID', 'OK', 'VS', 'AM', 'PM', 'AD', 'BC',
  'UK', 'US', 'USA', 'EU', 'UN', 'ISO', 'RFC', 'IEEE', 'ACM', 'USENIX', 'MIT', 'BSD', 'GPL',
  'EPUB', 'ISBN', 'DOI', 'ISSN', 'ORCID', 'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII',
])

const ACRONYM_RE = /(?<![A-Za-z0-9_])[A-Z][A-Z0-9]{1,7}(?![A-Za-z0-9_])/g

/**
 * テキスト中の略語定義を拾う:
 * - `Network Time Protocol (NTP)` / `ネットワーク時刻プロトコル（NTP）`
 * - `NTP (Network Time Protocol)` / `NTP（ネットワーク時刻プロトコル）`
 */
function findDefinitionNear(text: string, start: number, end: number, acronym: string): string | null {
  const before = text.slice(Math.max(0, start - 90), start)
  const after = text.slice(end, Math.min(text.length, end + 90))

  // パターン1: 括弧内に略語があり、直前に正式名称がある — `Full Name (ABC)` / `正式名称（ABC）`
  const openParen = /[（(]\s*$/.exec(before)
  const closeParen = /^\s*[）)]/.exec(after)
  if (openParen && closeParen) {
    const prefix = before.slice(0, openParen.index).trimEnd()
    // 英文の正式名称（末尾から最短で略語の先頭文字に一致する語を探す。例: "New Network Time Protocol (NTP)" -> "Network Time Protocol"）
    const enWords = prefix.match(/[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z][A-Za-z0-9-]*){0,9}$/)
    if (enWords) {
      const words = enWords[0].trim().split(/\s+/)
      const maxSpan = Math.min(words.length, acronym.length + 3)
      const tail = words.slice(words.length - maxSpan)
      for (let i = tail.length - acronym.length; i >= 0; i--) {
        if (tail[i][0].toUpperCase() === acronym[0] && tail.length - i >= 2) {
          return tail.slice(i).join(' ')
        }
      }
      const fallback = tail.findIndex((w) => w[0].toUpperCase() === acronym[0])
      if (fallback >= 0 && tail.length - fallback >= 2) return tail.slice(fallback).join(' ')
    }
    // 日本語の正式名称（直前の句読点・空白から括弧まで）
    const jaPhrase = prefix.match(/([^\s、。,.「」（）()：:]{2,30})$/)
    if (jaPhrase && /[\u3040-\u9fff]/.test(jaPhrase[1])) return jaPhrase[1].trim()
  }

  // パターン2: 略語の直後に括弧で正式名称がある — `ABC (Full Name)` / `ABC（正式名称）`
  const afterParen = /^\s*[（(]([^）)]{3,80})[）)]/.exec(after)
  if (afterParen) {
    const inside = afterParen[1].trim()
    // 単なる年号や短い注記は定義とみなさない
    if (!/^\d{4}$/.test(inside) && (inside.includes(' ') || /[\u3040-\u9fff]{2,}/.test(inside))) {
      return inside
    }
  }

  return null
}

/** テキストから URL・インライン数式・引用キーを伏せて、本文の略語だけ検査対象にする。 */
function maskNonProse(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, (m) => ' '.repeat(m.length))
    .replace(/\$[^$\n]+\$/g, (m) => ' '.repeat(m.length))
    .replace(/\[[^\][]*@[^\][]*\]/g, (m) => ' '.repeat(m.length))
}

function normalizeExpansion(s: string): string {
  return s.toLowerCase().replace(/[\s-]+/g, ' ').trim()
}

/** プロジェクト全体から、未定義の略語・重複定義・正式名称の揺れを検出する。 */
export function checkAcronyms(project: Project, paths = project.book, ignored: ReadonlySet<string> = new Set()): AcronymIssue[] {
  const issues: AcronymIssue[] = []
  const seen = new Set<string>()
  const defs = new Map<string, { expansion: string; norm: string; count: number }>()

  const visit = (path: string, node: Node) => {
    const bid = String(node.attrs.bid ?? '')
    if (!bid || node.type.name === 'frontmatter' || node.type.name === 'codeBlock' || node.type.name === 'pseudocode' || node.type.name === 'mathBlock' || node.type.name === 'rawBlock') return
    const { text } = flatten(node, 0)
    if (!text.trim()) return
    const masked = maskNonProse(text)

    for (const m of masked.matchAll(ACRONYM_RE)) {
      const acro = m[0]
      if (COMMON_ACRONYMS.has(acro) || ignored.has(acro)) continue
      // 数字だけのものや 1文字+数字（例: H2, P1）は除外
      if (/^[A-Z]\d+$/.test(acro)) continue
      const start = m.index ?? 0
      const end = start + acro.length
      const expansion = findDefinitionNear(text, start, end, acro)
      const firstTime = !seen.has(acro)
      seen.add(acro)

      if (expansion) {
        const norm = normalizeExpansion(expansion)
        const prev = defs.get(acro)
        if (!prev) {
          defs.set(acro, { expansion, norm, count: 1 })
        } else {
          prev.count++
          if (prev.norm !== norm) {
            issues.push({
              path,
              block: bid,
              quote: quoteAt(text, start, end),
              acronym: acro,
              kind: 'conflict',
              message: t('略語「{acro}」に異なる正式名称（「{first}」と「{second}」）が使われています。', { acro, first: prev.expansion, second: expansion }),
            })
          } else {
            issues.push({
              path,
              block: bid,
              quote: quoteAt(text, start, end),
              acronym: acro,
              kind: 'duplicate',
              message: t('略語「{acro}」が{n}回定義されています。', { acro, n: prev.count }),
            })
          }
        }
      } else if (firstTime) {
        issues.push({
          path,
          block: bid,
          quote: quoteAt(text, start, end),
          acronym: acro,
          kind: 'undefined',
          message: t('略語「{acro}」が初出で定義されていません。', { acro }),
        })
      }
    }
  }

  for (const path of paths) {
    const doc = project.chapter(path)?.doc
    if (!doc) continue
    doc.descendants((node) => {
      if (!node.attrs.bid) return true
      visit(path, node)
      return !node.isTextblock
    })
  }

  return issues
}
