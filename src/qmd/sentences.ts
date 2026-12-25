/** 段落の中の、文にならない要素（数式や引用）の代わりに置く文字。 */
export const ATOM = '\uFFFC'

// 閉じ括弧の前の句点（「…。」と言った）や、数字の間の点（３．１）では切らない。数字で始まる次の文（「…か．1台の…」）の前では切る。
const JA_END = /[。．！？](?![。．！？!?」』）)\]】〉》”’])(?<![\d０-９][．](?=[\d０-９]))/g
const EN_END = /[a-z0-9)\]”’"'$\uFFFC][.!?](?=\s+[A-Z$\uFFFC\u3041-\u9FFF])/g
const EN_ABBR = /(?:\b(?:e\.g|i\.e|cf|etc|al|vs|Fig|Eq|Sec|Thm|Def|Dr|Prof|No))\.$/

/** 文の終わりの位置（句点の直後）。末尾は、句点がなくても必ず含める。 */
export function sentenceEnds(text: string): number[] {
  const ends = new Set<number>()
  for (const m of text.matchAll(JA_END)) ends.add(m.index + 1)
  for (const m of text.matchAll(EN_END)) {
    const end = m.index + m[0].length
    if (!EN_ABBR.test(text.slice(0, end))) ends.add(end)
  }
  if (text.trimEnd().length > 0) ends.add(text.length)
  return [...ends].sort((a, b) => a - b)
}

export interface Span {
  from: number
  to: number
}

/** 文ごとの範囲。前後の空白は含めない。 */
export function sentences(text: string): Span[] {
  const out: Span[] = []
  let start = 0
  for (const end of sentenceEnds(text)) {
    let from = start
    let to = end
    while (from < to && /\s/.test(text[from])) from++
    while (to > from && /\s/.test(text[to - 1])) to--
    if (to > from) out.push({ from, to })
    start = end
  }
  return out
}
