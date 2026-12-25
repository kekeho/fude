/** 訳語の決まりごと。言語版ごとに `.fude/<言語>/glossary.json` に置く。AI の翻訳と、訳語のチェックに使う。 */
import type { Project } from '../project'
import type { Pair } from './twins'

/** 元の本の言葉、訳語、補足。 */
export type Term = [string, string, string?]

export const glossaryPath = (folder: string) => `.fude/${folder}/glossary.json`

export function readGlossary(text: string | null): Term[] {
  try {
    const data = JSON.parse(text ?? '') as { terms?: unknown }
    return Array.isArray(data.terms) ? (data.terms as unknown[]).filter((x): x is Term => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string') : []
  } catch {
    return []
  }
}
export const writeGlossary = (terms: Term[]) => `${JSON.stringify({ version: 1, terms: terms.map((x) => x.map((s) => (s ?? '').trim())).filter(([a, b]) => a && b).map(([a, b, c]) => (c ? [a, b, c] : [a, b])) }, null, 1)}\n`

const flat = (s: string) => s.normalize('NFKC').toLowerCase()
/** 欧文は語の切れ目で探す（`node` を `nodejs` の中に見つけない）。複数形や語形の変化は許す。 */
function holds(text: string, word: string): boolean {
  const w = flat(word).trim()
  if (!w) return false
  if (/[^\x00-\u024f]/.test(w)) return text.includes(w)
  const stem = w.length > 4 ? w.replace(/(?:e|y|es|s)$/, '') : w
  return new RegExp(`(?<![\\p{L}\\p{N}])${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}`, 'u').test(text)
}

/** この文に出てくる言葉。`into` でなければ、訳から元の本へ向かう。 */
export function termsIn(terms: Term[], text: string, into = true): Term[] {
  const all = flat(text)
  return terms.filter(([a, b]) => holds(all, into ? a : b)).map(([a, b, c]) => (into ? [a, b, c] : [b, a, c]))
}

/** 原文にある言葉が、決めた訳語になっていない段落。長い言葉の一部になっているものは数えない。 */
export function offTerms(p: Pair, terms: Term[]): { block: string; term: Term }[] {
  if (!terms.length) return []
  const out: { block: string; term: Term }[] = []
  const unit = new Map(p.targets.map((x) => [x.bid, x]))
  for (const s of p.sources) {
    const ts = (p.forth.get(s.bid) ?? []).flatMap((b) => unit.get(b) ?? [])
    if (!ts.length || ts.some((x) => p.copied.has(x.bid) || p.stale.has(x.bid))) continue
    let text = flat(s.text)
    const said = flat(ts.map((x) => x.text).join('\n'))
    for (const term of terms.toSorted((a, b) => b[0].length - a[0].length)) {
      if (!holds(text, term[0])) continue
      if (/[^\x00-\u024f]/.test(term[0])) text = text.replaceAll(flat(term[0]), ' ')
      if (!term[1].split(/[/／、,]/).some((w) => holds(said, w))) out.push({ block: ts[0].bid, term })
    }
  }
  return out
}

export async function loadGlossary(project: Project, folder: string): Promise<{ terms: Term[]; disk: string | null }> {
  const disk = await project.backend.readText(glossaryPath(folder)).catch(() => null)
  return { terms: readGlossary(disk), disk }
}
