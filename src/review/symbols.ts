/**
 * 本で使う記号の一覧（.fude/symbols.json）と、同じ記号を別の意味で使っている箇所の検査 (#45)。
 */
import { inBook, t } from '../i18n'
import type { Project } from '../project'
import type { Problem } from './refs'

export const SYMBOLS_FILE = '.fude/symbols.json'

export interface SymbolEntry {
  id: string
  /** 記号の TeX 表記（例: "k", "\\vec{F}", "\\hbar"） */
  symbol: string
  /** 記号の意味（例: "波数", "ボルツマン定数"） */
  meaning: string
  /** 単位（例: "m^{-1}", "J/K"。無次元なら空文字） */
  unit: string
  /** 主に使う章のパス（空文字なら本全体） */
  chapter: string
  /** 意図的な重複として衝突の警告を見送るか */
  allowed?: boolean
}

export interface SymbolConflict {
  symbol: string
  entries: SymbolEntry[]
}

export function readSymbols(json: string | null): SymbolEntry[] {
  if (!json) return []
  try {
    const parsed = JSON.parse(json) as { version?: number; items?: unknown }
    if (!Array.isArray(parsed?.items)) return []
    return parsed.items
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map((x, i) => ({
        id: typeof x.id === 'string' && x.id ? x.id : `sym-${i + 1}`,
        symbol: typeof x.symbol === 'string' ? x.symbol.trim() : '',
        meaning: typeof x.meaning === 'string' ? x.meaning.trim() : '',
        unit: typeof x.unit === 'string' ? x.unit.trim() : '',
        chapter: typeof x.chapter === 'string' ? x.chapter : '',
        ...(x.allowed ? { allowed: true } : {}),
      }))
      .filter((x) => x.symbol && x.meaning)
  } catch {
    return []
  }
}

export function writeSymbols(entries: SymbolEntry[]): string {
  return `${JSON.stringify({ version: 1, items: entries }, null, 2)}\n`
}

/** 同じ記号を異なる意味で使っている箇所を検出する。`allowed: true` は除外する。 */
export function symbolConflicts(entries: SymbolEntry[]): SymbolConflict[] {
  const bySymbol = new Map<string, SymbolEntry[]>()
  for (const e of entries) {
    if (e.allowed) continue
    const list = bySymbol.get(e.symbol) ?? []
    list.push(e)
    bySymbol.set(e.symbol, list)
  }
  const conflicts: SymbolConflict[] = []
  for (const [symbol, list] of bySymbol) {
    const meanings = new Set(list.map((e) => e.meaning))
    if (meanings.size > 1) conflicts.push({ symbol, entries: list })
  }
  return conflicts
}

/** 巻末の「記号一覧」ページ（`.qmd`）を生成する。fude がなくても quarto render で組める普通のパイプ表。 */
export function symbolsMarkdown(entries: SymbolEntry[]): string {
  const title = inBook('記号一覧')
  const colSym = inBook('記号')
  const colMeaning = inBook('意味')
  const colUnit = inBook('単位')
  const lines = [`# ${title} {.unnumbered}`, '', `| ${colSym} | ${colMeaning} | ${colUnit} |`, '| --- | --- | --- |']
  for (const e of entries) {
    const sym = e.symbol.startsWith('$') ? e.symbol : `$${e.symbol}$`
    const unit = e.unit ? (e.unit.startsWith('$') ? e.unit : `$\\mathrm{${e.unit}}$`) : '—'
    lines.push(`| ${sym} | ${e.meaning.replace(/\|/g, '\\|')} | ${unit} |`)
  }
  return `${lines.join('\n')}\n`
}

/** 校正パネルに出す記号の意味の衝突。 */
export function checkSymbolConflicts(project: Project, paths: string[]): Problem[] {
  const conflicts = symbolConflicts(project.symbols)
  if (!conflicts.length) return []
  const out: Problem[] = []
  for (const c of conflicts) {
    const target = c.entries.find((e) => e.chapter && paths.includes(e.chapter))?.chapter ?? paths[0]
    if (!target) continue
    const block = project.chapter(target).doc.firstChild?.attrs.bid ?? ''
    const meanings = [...new Set(c.entries.map((e) => e.meaning))].join(' / ')
    out.push({
      path: target,
      block,
      quote: null,
      message: t('記号 {symbol} に複数の意味（{meanings}）が登録されています。', { symbol: `$${c.symbol}$`, meanings }),
      suggestion: null,
      minor: true,
      kind: 'symbol',
    })
  }
  return out
}
