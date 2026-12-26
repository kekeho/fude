import { parse as parseYaml } from 'yaml'

/** 省略可能な第1引数を持つマクロの定義。 */
export interface OptionalMacro {
  args: number
  defaultVal: string
  body: string
}

/** 読み取れなかったマクロ定義の知らせ。 */
export interface MacroWarning {
  name: string
  raw: string
}

/** `readMacros` の結果に紐づける省略可能引数マクロの表。 */
const OPT_MAP = new WeakMap<Record<string, string>, Record<string, OptionalMacro>>()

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

/** `[` から、対になる `]` の次まで。 */
function bracket(text: string, from: number): { body: string; end: number } | null {
  let at = from
  while (/\s/.test(text[at] ?? '')) at++
  if (text[at] !== '[') return null
  let depth = 0
  for (let i = at; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '[') depth++
    else if (text[i] === ']' && !--depth) return { body: text.slice(at + 1, i), end: i + 1 }
  }
  return null
}

/** `\newcommand` などの定義を、KaTeX に渡す形にする。省略できる引数 `[n][default]` も読む。 */
export function readMacros(tex: string): Record<string, string> {
  const text = tex.replace(/(?<!\\)%.*$/gm, '')
  const macros: Record<string, string> = {}
  const opt: Record<string, OptionalMacro> = {}
  for (const m of text.matchAll(/\\(newcommand|renewcommand|providecommand|DeclareMathOperator)(\*?)\s*(?:\{\s*(\\[A-Za-z@]+|\\.)\s*\}|(\\[A-Za-z@]+))\s*(?:\[(\d)\])?/g)) {
    const name = m[3] ?? m[4]
    let pos = m.index + m[0].length
    const argCount = m[5] ? Number(m[5]) : 0
    const optDefault = m[1] !== 'DeclareMathOperator' && argCount > 0 ? bracket(text, pos) : null
    if (optDefault) pos = optDefault.end
    const body = group(text, pos)
    if (!body) continue
    const expanded = m[1] === 'DeclareMathOperator' ? `\\operatorname${m[2]}{${body.body}}` : body.body
    macros[name] = expanded
    if (optDefault) opt[name] = { args: argCount, defaultVal: optDefault.body, body: expanded }
  }
  if (Object.keys(opt).length) OPT_MAP.set(macros, opt)
  return macros
}

/** 複数のマクロ表を1つにまとめる（省略可能引数の情報も引き継ぐ）。 */
export function mergeMacros(list: Record<string, string>[]): Record<string, string> {
  const macros: Record<string, string> = {}
  const opt: Record<string, OptionalMacro> = {}
  for (const item of list) {
    Object.assign(macros, item)
    const o = OPT_MAP.get(item)
    if (o) Object.assign(opt, o)
  }
  if (Object.keys(opt).length) OPT_MAP.set(macros, opt)
  return macros
}

/** 省略可能引数を持つマクロの定義表を取り出す。 */
export function optionalMacrosOf(macros: Record<string, string>): Record<string, OptionalMacro> {
  return OPT_MAP.get(macros) ?? {}
}

/** KaTeX に直接渡せるマクロだけを残したコピー（省略可能引数マクロは事前に展開するため除外する）。 */
export function katexMacros(macros: Record<string, string>): Record<string, string> {
  const opt = OPT_MAP.get(macros)
  if (!opt) return { ...macros }
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(macros)) {
    if (!(k in opt)) out[k] = v
  }
  return out
}

/** 省略可能引数を持つマクロを、KaTeX に渡す前に展開する。 */
export function expandOptionalMacros(tex: string, macros: Record<string, string>, depth = 0): string {
  const opt = OPT_MAP.get(macros)
  if (!opt || depth > 8) return tex
  let out = ''
  let i = 0
  let changed = false
  while (i < tex.length) {
    if (tex[i] !== '\\') {
      out += tex[i++]
      continue
    }
    const m = /^\\(?:[A-Za-z@]+|.)/.exec(tex.slice(i))
    if (!m) {
      out += tex[i++]
      continue
    }
    const cmd = m[0]
    const def = opt[cmd]
    if (!def) {
      out += cmd
      i += cmd.length
      continue
    }
    let pos = i + cmd.length
    const optArg = bracket(tex, pos)
    const args: string[] = [optArg ? optArg.body : def.defaultVal]
    if (optArg) pos = optArg.end
    let ok = true
    for (let k = 1; k < def.args; k++) {
      let at = pos
      while (/\s/.test(tex[at] ?? '')) at++
      const g = group(tex, at)
      if (g) {
        args.push(g.body)
        pos = g.end
      } else if (at < tex.length) {
        if (tex[at] === '\\') {
          const tok = /^\\(?:[A-Za-z@]+|.)/.exec(tex.slice(at))
          if (tok) {
            args.push(tok[0])
            pos = at + tok[0].length
            continue
          }
        }
        args.push(tex[at])
        pos = at + 1
      } else {
        ok = false
        break
      }
    }
    if (!ok) {
      out += cmd
      i += cmd.length
      continue
    }
    const replaced = def.body.replace(/#([1-9])/g, (_, d) => args[Number(d) - 1] ?? '')
    out += replaced
    i = pos
    changed = true
  }
  return changed ? expandOptionalMacros(out, macros, depth + 1) : out
}

/** `.tex` の中から、読み取れなかったマクロ定義を拾う。 */
export function readMacroWarnings(tex: string): MacroWarning[] {
  const text = tex.replace(/(?<!\\)%.*$/gm, '')
  const out: MacroWarning[] = []
  for (const m of text.matchAll(/\\(newcommand|renewcommand|providecommand|DeclareMathOperator)(\*?)\s*(?:\{\s*(\\[A-Za-z@]+|\\.)\s*\}|(\\[A-Za-z@]+))\s*(?:\[(\d)\])?/g)) {
    const name = m[3] ?? m[4]
    let pos = m.index + m[0].length
    const argCount = m[5] ? Number(m[5]) : 0
    const optDefault = m[1] !== 'DeclareMathOperator' && argCount > 0 ? bracket(text, pos) : null
    if (optDefault) pos = optDefault.end
    const body = group(text, pos)
    if (!body) out.push({ name, raw: m[0].trim() })
  }
  // \def や \NewDocumentCommand など、fude が読めない定義も知らせる。
  for (const m of text.matchAll(/\\(NewDocumentCommand|RenewDocumentCommand|ProvideDocumentCommand)\s*\{\s*(\\[A-Za-z@]+)\s*\}/g)) {
    out.push({ name: m[2], raw: m[0].trim() })
  }
  return out
}
