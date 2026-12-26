/**
 * 単位の表記の乱れを校正で知らせる (#46)。
 * - `10kg` と `10 kg` の混在
 * - 数式内の斜体の単位（`$9.8 m/s^2$` → `$9.8\,\mathrm{m/s^2}$`）
 * - `m/s` と `m s⁻¹`（負べき表記）の混在
 * 単位を使わない本では何も出さず、`$2N$`・`2020s`・`4K`・`3F` のような誤検知を避ける。
 */
import type { Node } from '@tiptap/pm/model'
import { flatten } from '../editor/flatten'
import { t } from '../i18n'
import type { Project } from '../project'
import { quoteAt } from '../sidecar/match'
import type { Problem } from './refs'

/** 単独出現でも変数・年代・階数・解像度と紛れにくい2文字以上の明確な単位。 */
const MULTI_UNITS = 'kg|mg|μg|ug|km|cm|mm|μm|nm|pm|mL|μL|kPa|MPa|GPa|hPa|Pa|kJ|MJ|eV|MeV|GeV|kW|MW|mW|Hz|kHz|MHz|GHz|mV|kV|mA|μA|mol|mmol|cal|kcal|atm|bar|rad|sr|cd|lm|lx|Bq|Gy|Sv|Wb'
/** 複合単位（割り算や負べき）の構成要素に使える単位。 */
const COMP_PART = `${MULTI_UNITS}|m|g|s|A|K|N|J|W|V|C|F|T|H|L|Ω`

const TIGHT_UNIT = new RegExp(`(?<![A-Za-z0-9_.-])(\\d+(?:\\.\\d+)?)(${MULTI_UNITS})(?![A-Za-z0-9_])`, 'g')
const SPACED_UNIT = new RegExp(`(?<![A-Za-z0-9_.-])(\\d+(?:\\.\\d+)?) (${MULTI_UNITS})(?![A-Za-z0-9_])`, 'g')
const SLASH_UNIT = new RegExp(`(?<![A-Za-z0-9_/])(${COMP_PART})\\/(${COMP_PART})(?:\\^?([23]))?(?![A-Za-z0-9_/])`, 'g')
const NEG_POW_UNIT = new RegExp(`(?<![A-Za-z0-9_])(${COMP_PART})\\s+(${COMP_PART})(⁻¹|⁻²|⁻³|\\^\\{-?[123]\\}|\\^-[123])`, 'g')

/** 数式内の斜体単位：2文字以上の明確な単位か、割り算・負べきを含む複合単位のみ対象（`$2N$` や `$2L$` は誤検知しない）。 */
const ITALIC_MATH_UNIT = new RegExp(
  `^([+-]?\\d+(?:\\.\\d+)?)\\s*((?:${MULTI_UNITS})(?:\\^\\d|[²³])?|(?:${COMP_PART})(?:\\s*\\/\\s*(?:${COMP_PART})(?:\\^?\\d|[²³])?|\\s*[·\\s](?:${COMP_PART})(?:\\^\\{-?\\d\\}|\\^-?\\d|[⁻¹⁻²⁻³])))$`,
)

interface Hit {
  path: string
  node: Node
  exact: string
  suggestion: string
  message: string
}

function walkBlocks(doc: Node, f: (node: Node) => void) {
  doc.descendants((node) => {
    if (!node.attrs.bid) return true
    f(node)
    return !node.isTextblock
  })
}

/** 単位の表記の乱れを検出し、修正案付きの Problem 一覧を返す。 */
export function checkUnitProblems(project: Project, paths = project.book): Problem[] {
  const tightHits: Hit[] = []
  const spacedHits: Hit[] = []
  const slashHits: Hit[] = []
  const negPowHits: Hit[] = []
  const italicMathHits: Hit[] = []

  for (const path of paths) {
    walkBlocks(project.chapter(path).doc, (node) => {
      if (!node.isTextblock || node.type.spec.code) return
      let plain = ''
      node.forEach((child) => {
        if (child.isText && !child.marks.some((m) => m.type.name === 'code')) plain += child.text!
        else plain += ' '
        if (child.type.name === 'mathInline') {
          const tex = String(child.attrs.tex ?? '').trim()
          const m = ITALIC_MATH_UNIT.exec(tex)
          if (m && !/\\(?:mathrm|unit|qty|SI|ce|pu|text)\b/.test(tex)) {
            italicMathHits.push({
              path,
              node,
              exact: `$${tex}$`,
              suggestion: `$${m[1]}\\,\\mathrm{${m[2]}}$`,
              message: t('数式の中の単位 {unit} が斜体になっています。立体にするか \\qty を使ってください。', { unit: `\`${m[2]}\`` }),
            })
          }
        }
      })

      for (const m of plain.matchAll(TIGHT_UNIT)) {
        tightHits.push({
          path,
          node,
          exact: m[0],
          suggestion: `${m[1]} ${m[2]}`,
          message: t('数値と単位のあいだの空き（`10kg` と `10 kg`）が混在しています。'),
        })
      }
      for (const m of plain.matchAll(SPACED_UNIT)) {
        spacedHits.push({
          path,
          node,
          exact: m[0],
          suggestion: `${m[1]}${m[2]}`,
          message: t('数値と単位のあいだの空き（`10kg` と `10 kg`）が混在しています。'),
        })
      }
      for (const m of plain.matchAll(SLASH_UNIT)) {
        // W/H や A/B のような英大文字1文字同士の比率は除外
        if (/^[A-Z]$/.test(m[1]) && /^[A-Z]$/.test(m[2])) continue
        const exp = m[3] ? (m[3] === '2' ? '⁻²' : '⁻³') : '⁻¹'
        slashHits.push({
          path,
          node,
          exact: m[0],
          suggestion: `${m[1]} ${m[2]}${exp}`,
          message: t('単位の割り算（`m/s`）と負のべき（`m s⁻¹`）が混在しています。'),
        })
      }
      for (const m of plain.matchAll(NEG_POW_UNIT)) {
        const exp = m[3].includes('2') ? '^2' : m[3].includes('3') ? '^3' : ''
        negPowHits.push({
          path,
          node,
          exact: m[0],
          suggestion: `${m[1]}/${m[2]}${exp}`,
          message: t('単位の割り算（`m/s`）と負のべき（`m s⁻¹`）が混在しています。'),
        })
      }
    })
  }

  const hits: Hit[] = [...italicMathHits]
  if (tightHits.length > 0 && spacedHits.length > 0) {
    hits.push(...(tightHits.length <= spacedHits.length ? tightHits : spacedHits))
  }
  if (slashHits.length > 0 && negPowHits.length > 0) {
    hits.push(...(slashHits.length <= negPowHits.length ? slashHits : negPowHits))
  }

  const out: Problem[] = []
  for (const h of hits) {
    const { text } = flatten(h.node, 0)
    const at = text.indexOf(h.exact)
    if (at < 0) continue
    out.push({
      path: h.path,
      block: h.node.attrs.bid,
      quote: quoteAt(text, at, at + h.exact.length),
      message: h.message,
      suggestion: h.suggestion,
      minor: true,
      kind: 'unit',
    })
  }
  return out
}
