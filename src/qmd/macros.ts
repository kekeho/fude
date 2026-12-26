import { parse as parseYaml } from 'yaml'

/** 省略可能な第1引数を持つマクロの定義。 */
export interface OptionalMacro {
  args: number
  defaultVal: string
  body: string
}

/** 読み取れなかったマクロ定義の知らせ。 */
export interface MacroWarning {
  /** 1始まりの行番号。 */
  line: number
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

/** `[` から、対になる `]` の次まで。波括弧の中の `]` は無視する（TeX の区切り引数規則）。 */
function bracket(text: string, from: number): { body: string; end: number } | null {
  let at = from
  while (/\s/.test(text[at] ?? '')) at++
  if (text[at] !== '[') return null
  let braceDepth = 0
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '{') braceDepth++
    else if (text[i] === '}' && braceDepth > 0) braceDepth--
    else if (text[i] === ']' && braceDepth === 0) return { body: text.slice(at + 1, i), end: i + 1 }
  }
  return null
}

/** 全体が1組の `{…}` で囲まれていれば外す（TeX の区切り引数の規則）。 */
function unwrap(s: string): string {
  const inner = s.startsWith('{') ? group(s, 0) : null
  return inner && inner.end === s.length ? inner.body : s
}

const DEF_HEAD = /(?<!\\)(?:\\\\)*\\(newcommand|renewcommand|providecommand|DeclareMathOperator|DeclareRobustCommand|NewDocumentCommand|RenewDocumentCommand|ProvideDocumentCommand|DeclareDocumentCommand|gdef|edef|xdef|def)(?![A-Za-z@])(\*?)/g
const NAME_AT = /^\s*(?:\{\s*(\\[A-Za-z@]+|\\.)\s*\}|(\\[A-Za-z@]+|\\.))/
const ARGS_AT = /^\s*\[\s*(\d+)\s*\]/

/** `\newcommand` などの定義と、読めなかった定義の一覧を同時に読む。 */
function parseAll(tex: string): { macros: Record<string, string>; opt: Record<string, OptionalMacro>; warnings: MacroWarning[] } {
  const lines = tex.split('\n')
  const text = tex.replace(/(?<!\\)%.*$/gm, '')
  const macros: Record<string, string> = {}
  const opt: Record<string, OptionalMacro> = {}
  const warnings: MacroWarning[] = []
  const lineOf = (at: number) => text.slice(0, at).split('\n').length
  const warn = (at: number, name: string) => {
    const line = lineOf(at)
    warnings.push({ line, name, raw: (lines[line - 1] ?? '').trim() })
  }
  let lastEnd = 0
  for (const m of text.matchAll(DEF_HEAD)) {
    // `\\\\` を先頭に含んだ場合はコマンド本体の `\` の位置に合わせる。
    const cmdOffset = m[0].lastIndexOf('\\')
    const start = m.index + cmdOffset
    if (start < lastEnd) continue
    const cmd = m[1]
    const star = m[2]
    let pos = m.index + m[0].length
    const nm = NAME_AT.exec(text.slice(pos))
    const name = nm ? (nm[1] ?? nm[2]) : ''
    if (cmd !== 'newcommand' && cmd !== 'renewcommand' && cmd !== 'providecommand' && cmd !== 'DeclareMathOperator') {
      warn(start, name || `\\${cmd}`)
      continue
    }
    if (!nm) {
      warn(start, `\\${cmd}${star}`)
      continue
    }
    pos += nm[0].length
    if (cmd === 'DeclareMathOperator') {
      const body = group(text, pos)
      if (!body) {
        warn(start, name)
        continue
      }
      macros[name] = `\\operatorname${star}{${body.body}}`
      lastEnd = body.end
      continue
    }
    let argc = 0
    let optDefault: { body: string; end: number } | null = null
    const am = ARGS_AT.exec(text.slice(pos))
    if (am) {
      argc = Number(am[1])
      pos += am[0].length
      if (argc > 9) {
        warn(start, name)
        continue
      }
      let next = pos
      while (/\s/.test(text[next] ?? '')) next++
      if (text[next] === '[') {
        optDefault = bracket(text, next)
        if (!optDefault || argc < 1) {
          warn(start, name)
          continue
        }
        pos = optDefault.end
      }
    }
    const body = group(text, pos)
    if (!body) {
      warn(start, name)
      continue
    }
    macros[name] = body.body
    if (optDefault) opt[name] = { args: argc, defaultVal: unwrap(optDefault.body), body: body.body }
    lastEnd = body.end
  }
  return { macros, opt, warnings }
}

/** `\newcommand` などの定義を、KaTeX に渡す形にする。省略できる引数 `[n][default]` も読む。 */
export function readMacros(tex: string): Record<string, string> {
  const { macros, opt } = parseAll(tex)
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
    const args: string[] = [optArg ? unwrap(optArg.body) : def.defaultVal]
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

/** `.tex` の中から、読み取れなかったマクロ定義を行番号付きで拾う。 */
export function readMacroWarnings(tex: string): MacroWarning[] {
  return parseAll(tex).warnings
}
