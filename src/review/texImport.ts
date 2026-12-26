/**
 * #50 で書き出した本文 `.tex`（body.tex）を共著者が修正して戻したときに、
 * 変わった箇所をいまの `.qmd` 原稿への「提案（Finding）」と「メモ」として取り込む（#55）。
 * 双方向の同期はしない。原本は `.qmd` のまま。
 */
import type { Node } from '@tiptap/pm/model'
import { flatten } from '../editor/flatten'
import { newId } from '../editor/ids'
import { legible } from '../history/diff'
import { t } from '../i18n'
import type { Project } from '../project'
import { quoteAt, similarity } from '../sidecar/match'
import type { Finding, Place } from '../sidecar/types'

export interface TexImportResult {
  findings: { path: string; finding: Finding }[]
  unmatched: { path: string; place: Place; body: string }[]
}

/** LaTeX のインライン記法を素直な QMD / Markdown に戻す。ネストした装飾にも対応する。 */
export function texToQmd(tex: string): string {
  let s = tex
  for (let pass = 0; pass < 4; pass++) {
    const next = s
      .replace(/\\textbf\{([^{}]*)\}/g, '**$1**')
      .replace(/\\(?:emph|textit)\{([^{}]*)\}/g, '*$1*')
      .replace(/\\texttt\{([^{}]*)\}/g, '`$1`')
      .replace(/\\sout\{([^{}]*)\}/g, '~~$1~~')
      .replace(/\\href\{([^{}]*)\}\{([^{}]*)\}/g, '[$2]($1)')
      .replace(/\\footnote\{([^{}]*)\}/g, '^[$1]')
    if (next === s) break
    s = next
  }
  return s
    .replace(/\\cite\[([^\]]*)\]\{([^{}]*)\}/g, (_, loc: string, keys: string) => `[${keys.split(',').map((k) => `@${k.trim()}`).join('; ')}, ${loc.trim()}]`)
    .replace(/\\cite\{([^{}]*)\}/g, (_, keys: string) => `[${keys.split(',').map((k) => `@${k.trim()}`).join('; ')}]`)
    .replace(/\\(?:eq)?ref\{([^{}]*)\}/g, '[@$1]')
    .replace(/\\(?:sub)*section\*?\{([^{}]*)\}(?:\\label\{[^{}]*\})?/g, '$1')
    .replace(/\\label\{[^{}]*\}/g, '')
    .replace(/\\([#$%&_{}])/g, '$1')
    .replace(/\\textasciitilde\{\}/g, '~')
    .replace(/\\textasciicircum\{\}/g, '^')
    .replace(/\\textbackslash\{\}/g, '\\')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 書き出した `body.tex` から、コメントや図表フロートを除いた本文段落を抽出する。 */
export function splitTexParagraphs(tex: string): string[] {
  const noComments = tex
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/(?<!\\)%.*$/, ''))
    .join('\n')
    .replace(/\\begin\{(figure\*?|table\*?|algorithm|verbatim|equation)\}[\s\S]*?\\end\{\1\}/g, '\n\n')
    .replace(/\\\[[\s\S]*?\\\]/g, '\n\n')

  return noComments
    .split(/\n[ \t]*\n+/)
    .map((p) => p.trim())
    .filter((p) => p && !/^\\(?:begin|end|item|bibliographystyle|bibliography|documentclass|usepackage)\b/.test(p))
}

interface BlockTarget {
  path: string
  bid: string
  text: string
}

function collectBlocks(project: Project, paths: string[]): BlockTarget[] {
  const out: BlockTarget[] = []
  for (const path of paths) {
    const doc = project.chapter(path)?.doc
    if (!doc) continue
    doc.descendants((node: Node) => {
      const bid = String(node.attrs.bid ?? '')
      if (!bid || node.type.name === 'frontmatter') return true
      if (node.isTextblock) {
        const text = flatten(node, 0).text.trim()
        if (text) out.push({ path, bid, text })
        return false
      }
      return true
    })
  }
  return out
}

/** 書き出したときの `exportedTex` と、共著者が直して戻した `returnedTex` を比べ、変更を提案とメモにする。 */
export function importTexEdits(project: Project, paths: string[], exportedTex: string, returnedTex: string): TexImportResult {
  const oldParas = splitTexParagraphs(exportedTex).map(texToQmd).filter(Boolean)
  const newParas = splitTexParagraphs(returnedTex).map(texToQmd).filter(Boolean)
  const blocks = collectBlocks(project, paths)
  const findings: { path: string; finding: Finding }[] = []
  const unmatched: { path: string; place: Place; body: string }[] = []
  const fallbackTarget = blocks[0]

  const matchedOld = new Set<number>()
  for (const fresh of newParas) {
    // 完全に一致する段落は変更なし。
    const exactIdx = oldParas.findIndex((o, idx) => !matchedOld.has(idx) && o === fresh)
    if (exactIdx >= 0) {
      matchedOld.add(exactIdx)
      continue
    }
    // 最も近い元の段落を探す。
    let bestOldIdx = -1
    let bestOldSim = 0
    oldParas.forEach((o, idx) => {
      if (matchedOld.has(idx)) return
      const sim = similarity(o, fresh)
      if (sim > bestOldSim) {
        bestOldSim = sim
        bestOldIdx = idx
      }
    })

    const oldText = bestOldIdx >= 0 && bestOldSim >= 0.4 ? oldParas[bestOldIdx] : null
    if (oldText !== null) matchedOld.add(bestOldIdx)

    // いまの .qmd 原稿の中で該当段落を探す。
    const probe = oldText ?? fresh
    let bestBlock: BlockTarget | null = null
    let bestBlockSim = 0
    for (const b of blocks) {
      const sim = similarity(b.text, probe)
      if (sim > bestBlockSim) {
        bestBlockSim = sim
        bestBlock = b
      }
    }

    if (bestBlock && bestBlockSim >= 0.45 && bestBlock.text !== fresh) {
      const pieces = legible(bestBlock.text, fresh)
      let at = 0
      let emitted = false
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i]
        if (p.kind === '=') {
          at += p.text.length
          continue
        }
        let del = ''
        let ins = ''
        while (i < pieces.length && pieces[i].kind !== '=') {
          if (pieces[i].kind === '-') del += pieces[i].text
          else ins += pieces[i].text
          i++
        }
        i--
        const from = at
        const to = at + del.length
        at = to
        findings.push({
          path: bestBlock.path,
          finding: {
            id: newId(),
            by: 'word',
            category: t('TeX の修正'),
            block: bestBlock.bid,
            quote: quoteAt(bestBlock.text, from, to),
            message: t('書き出した TeX に加えられた修正です。'),
            suggestion: ins,
          },
        })
        emitted = true
      }
      if (!emitted) {
        findings.push({
          path: bestBlock.path,
          finding: {
            id: newId(),
            by: 'word',
            category: t('TeX の修正'),
            block: bestBlock.bid,
            quote: quoteAt(bestBlock.text, 0, bestBlock.text.length),
            message: t('書き出した TeX に加えられた修正です。'),
            suggestion: fresh,
          },
        })
      }
    } else if (fallbackTarget) {
      unmatched.push({
        path: fallbackTarget.path,
        place: { block: fallbackTarget.bid, quote: null },
        body: t('TeX で場所を特定できなかった変更:\n{text}', { text: fresh }),
      })
    }
  }

  // 共著者によって削除された段落も、削除の提案（またはメモ）として取り込む。
  oldParas.forEach((oldText, idx) => {
    if (matchedOld.has(idx)) return
    let bestBlock: BlockTarget | null = null
    let bestBlockSim = 0
    for (const b of blocks) {
      const sim = similarity(b.text, oldText)
      if (sim > bestBlockSim) {
        bestBlockSim = sim
        bestBlock = b
      }
    }
    if (bestBlock && bestBlockSim >= 0.45) {
      findings.push({
        path: bestBlock.path,
        finding: {
          id: newId(),
          by: 'word',
          category: t('TeX の修正'),
          block: bestBlock.bid,
          quote: quoteAt(bestBlock.text, 0, bestBlock.text.length),
          message: t('書き出した TeX から削除された段落です。'),
          suggestion: '',
        },
      })
    } else if (fallbackTarget) {
      unmatched.push({
        path: fallbackTarget.path,
        place: { block: fallbackTarget.bid, quote: null },
        body: t('TeX から削除された箇所（場所不明）:\n{text}', { text: oldText }),
      })
    }
  })

  return { findings, unmatched }
}
