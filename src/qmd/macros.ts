import { parse as parseYaml } from 'yaml'

/** 本の設定に名前の出てくる `.tex`。記号の命令が書いてある。 */
export function texFiles(quarto: string | null): string[] {
  const out = new Set<string>()
  const walk = (x: unknown) => {
    if (typeof x === 'string') void (/^[^\s\\{}]+\.tex$/.test(x) && out.add(x))
    else if (x && typeof x === 'object') Object.values(x).forEach(walk)
  }
  try {
    walk(parseYaml(quarto ?? ''))
  } catch {
    // 書きかけの設定ファイル
  }
  return [...out]
}

/** `{` から、対になる `}` の次まで。 */
function group(text: string, from: number): { body: string; end: number } | null {
  let at = from
  while (/\s/.test(text[at] ?? '')) at++
  if (text[at] !== '{') return null
  let depth = 0
  for (let i = at; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '{') depth++
    else if (text[i] === '}' && !--depth) return { body: text.slice(at + 1, i), end: i + 1 }
  }
  return null
}

/** `\newcommand` などの定義を、KaTeX に渡す形にする。 */
export function readMacros(tex: string): Record<string, string> {
  const text = tex.replace(/(?<!\\)%.*$/gm, '')
  const macros: Record<string, string> = {}
  for (const m of text.matchAll(/\\(newcommand|renewcommand|providecommand|DeclareMathOperator)(\*?)\s*(?:\{\s*(\\[A-Za-z@]+|\\.)\s*\}|(\\[A-Za-z@]+))\s*(?:\[\d\])?/g)) {
    const body = group(text, m.index + m[0].length)
    if (!body) continue
    macros[m[3] ?? m[4]] = m[1] === 'DeclareMathOperator' ? `\\operatorname${m[2]}{${body.body}}` : body.body
  }
  return macros
}
