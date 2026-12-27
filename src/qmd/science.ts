/**
 * 物理・化学の記法（\ce, \pu, \qty, \SI, \unit, \dv, \pdv, \bra, \ket, \braket, \degree）。
 * 画面の KaTeX 表示用の展開と、書き出し用 Lua フィルター（fude-science.lua）の配置を担う。
 */
import { parse } from 'yaml'
import SCIENCE_FILTER from './fude-science.lua?raw'

export { SCIENCE_FILTER }
export const SCIENCE_FILES = { lua: '_filters/fude-science.lua', yml: '_filters/fude-science.yml' } as const
export const SCIENCE_YML = `# fude が作ったファイルです。化学式、単位、微分、ブラケットを書き出すために使います。 (Made by fude. Used to export chemistry, units, derivatives, and bra-ket notation.)
filters:
  - ${SCIENCE_FILES.lua}
`

const CHEM_OR_PHYS = /\\(?:ce|pu|qty|SI|unit|si|num|p?dv|[Bb]ra|[Kk]et|[Bb]raket)\s*\*?\s*(?:\[[^\]]*\]\s*)?\{|\\degree(?![A-Za-z])/
const PDF_FIG = /!\[[^\]]*\]\([^)]+\.pdf\)/i
const HTML_TABLE = /<table\b[\s\S]*?(?:colspan|rowspan|table-notes)/i

export type ScienceReason = 'chem' | 'table' | 'pdf'

/** コードブロックとインラインコードの中身を除いた本文だけを返す。 */
function outsideCode(qmd: string): string {
  return qmd
    .split(/(^(`{3,}|~{3,})[\s\S]*?^\2[^\n]*$|(`+)(?!`)[\s\S]*?[^`]\3(?!`))/m)
    .filter((_, i) => i % 4 < 2)
    .filter((_, i) => i % 2 === 0)
    .join('\n')
}

/** 書き出しに科学記法フィルターが要る理由（コードブロック内は無視）。不要なら null。 */
export function scienceReason(qmd: string): ScienceReason | null {
  const body = outsideCode(qmd)
  if (CHEM_OR_PHYS.test(body)) return 'chem'
  if (HTML_TABLE.test(body)) return 'table'
  if (PDF_FIG.test(body)) return 'pdf'
  return null
}

/** 書き出しに科学記法のフィルターが要る原稿か。 */
export const usesScience = (qmd: string): boolean => scienceReason(qmd) !== null

/** 自分で科学記法のフィルターを組み込んでいる本か。 */
export function ownScience(quarto: string): boolean {
  try {
    const y = parse(quarto) as { filters?: unknown; format?: Record<string, unknown> } | null
    const of = (x: unknown) => [(x as { filters?: unknown } | null)?.filters].flat().map((f) => (typeof f === 'string' ? f : ((f as { path?: unknown } | null)?.path ?? '')))
    return [...of(y), ...Object.values(y?.format ?? {}).flatMap(of)].some((f) => /fude-science/i.test(String(f)))
  } catch {
    return false
  }
}

function readGroup(s: string, from: number): { body: string; end: number } | null {
  let at = from
  while (at < s.length && /\s/.test(s[at])) at++
  if (s[at] !== '{') return null
  let depth = 0
  for (let i = at; i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === '{') depth++
    else if (s[i] === '}' && !--depth) return { body: s.slice(at + 1, i), end: i + 1 }
  }
  return null
}

function readOpt(s: string, from: number): { body: string; end: number } | null {
  let at = from
  while (at < s.length && /\s/.test(s[at])) at++
  if (s[at] !== '[') return null
  let depth = 0
  for (let i = at; i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === '[') depth++
    else if (s[i] === ']' && !--depth) return { body: s.slice(at + 1, i), end: i + 1 }
  }
  return null
}

function formatNum(s: string): string {
  const t = s.trim()
  const m = /^([+-]?\d*\.?\d+)[eE]([+-]?\d+)$/.exec(t)
  if (m) return `${m[1]} \\times 10^{${m[2]}}`
  const e = /^[eE]([+-]?\d+)$/.exec(t)
  if (e) return `10^{${e[1]}}`
  return t
}

const PREFIXES: Record<string, string> = {
  yocto: 'y', zepto: 'z', atto: 'a', femto: 'f', pico: 'p',
  nano: 'n', micro: '\\mu ', milli: 'm', centi: 'c', deci: 'd',
  deca: 'da', hecto: 'h', kilo: 'k', mega: 'M', giga: 'G',
  tera: 'T', peta: 'P', exa: 'E', zetta: 'Z', yotta: 'Y',
  k: 'k', m: 'm', u: '\\mu ', n: 'n', p: 'p', f: 'f',
  c: 'c', d: 'd', M: 'M', G: 'G', T: 'T',
}

const UNITS: Record<string, string> = {
  meter: 'm', metre: 'm', m: 'm',
  gram: 'g', g: 'g', kilogram: 'kg', kg: 'kg',
  second: 's', s: 's',
  ampere: 'A', A: 'A',
  kelvin: 'K', K: 'K',
  mole: 'mol', mol: 'mol',
  candela: 'cd', cd: 'cd',
  newton: 'N', N: 'N',
  joule: 'J', J: 'J',
  watt: 'W', W: 'W',
  pascal: 'Pa', Pa: 'Pa',
  hertz: 'Hz', Hz: 'Hz',
  volt: 'V', V: 'V',
  ohm: '\\Omega ',
  coulomb: 'C', C: 'C',
  farad: 'F', F: 'F',
  tesla: 'T', T: 'T',
  weber: 'Wb', Wb: 'Wb',
  henry: 'H', H: 'H',
  lumen: 'lm', lm: 'lm',
  lux: 'lx', lx: 'lx',
  becquerel: 'Bq', Bq: 'Bq',
  gray: 'Gy', Gy: 'Gy',
  sievert: 'Sv', Sv: 'Sv',
  radian: 'rad', rad: 'rad',
  steradian: 'sr', sr: 'sr',
  degree: '^{\\circ}',
  celsius: '^{\\circ}\\mathrm{C}', degC: '^{\\circ}\\mathrm{C}',
  liter: 'L', litre: 'L', L: 'L', l: 'L',
  electronvolt: 'eV', eV: 'eV',
  angstrom: '\\text{\\AA}',
  bar: 'bar', atm: 'atm',
  minute: 'min', min: 'min',
  hour: 'h', h: 'h',
  day: 'd',
  percent: '\\%',
}

const AMBIGUOUS_UNIT = new Set(['m', 's', 'g', 'd', 'T', 'M', 'G'])

/** siunitx の単位記法を KaTeX で組める標準 LaTeX に直す。 */
export function formatUnit(u: string): string {
  const s = u.trim()
  if (!s.includes('\\')) return s.replace(/[A-Za-z]+/g, (w) => `\\mathrm{${w}}`)
  const parts: string[] = []
  let i = 0
  let perNext = false
  let prefixBuf = ''
  let powerNext: string | null = null

  const flushUnit = (sym: string, isRaw: boolean) => {
    let token = isRaw ? sym : `\\mathrm{${prefixBuf}${sym}}`
    if (isRaw && prefixBuf) token = `\\mathrm{${prefixBuf}}${sym}`
    prefixBuf = ''
    if (powerNext) {
      token += `^{${powerNext}}`
      powerNext = null
    }
    if (perNext) {
      parts.push(`/${token}`)
      perNext = false
    } else {
      if (parts.length) parts.push('\\,')
      parts.push(token)
    }
  }

  while (i < s.length) {
    const c = s[i]
    if (/\s/.test(c)) {
      i++
    } else if (c === '\\') {
      const m = /^\\([A-Za-z]+)/.exec(s.slice(i))
      if (m) {
        const name = m[1]
        i += 1 + name.length
        if (name === 'per') {
          perNext = true
        } else if (name === 'squared') {
          if (parts.length) parts[parts.length - 1] += '^{2}'
        } else if (name === 'cubed') {
          if (parts.length) parts[parts.length - 1] += '^{3}'
        } else if (name === 'tothe') {
          const g = readGroup(s, i)
          if (g) {
            i = g.end
            if (parts.length) parts[parts.length - 1] += `^{${g.body}}`
          }
        } else if (name === 'raiseto') {
          const g = readGroup(s, i)
          if (g) {
            i = g.end
            powerNext = g.body
          }
        } else if (name === 'kilogram' || name === 'kg') {
          flushUnit('kg', false)
        } else if (name === 'micro' || name === 'u') {
          prefixBuf += '\\mu '
        } else if (PREFIXES[name] && /^\s*\\[A-Za-z]+/.test(s.slice(i)) && !AMBIGUOUS_UNIT.has(name)) {
          prefixBuf += PREFIXES[name]
        } else if (UNITS[name]) {
          const val = UNITS[name]
          const isRaw = val.includes('\\') || val.includes('^')
          if (prefixBuf.includes('\\mu ')) {
            const p = prefixBuf.replace('\\mu ', '')
            prefixBuf = ''
            const base = isRaw ? val : `\\mathrm{${val}}`
            flushUnit(`${p ? `\\mathrm{${p}}` : ''}\\mu ${base}`, true)
          } else {
            flushUnit(val, isRaw)
          }
        } else if (PREFIXES[name]) {
          prefixBuf += PREFIXES[name]
        } else {
          flushUnit(`\\${name}`, true)
        }
      } else {
        parts.push(s.slice(i, i + 2))
        i += 2
      }
    } else if (c === '.' || c === '~') {
      parts.push('\\cdot ')
      i++
    } else if (c === '/') {
      perNext = true
      i++
    } else if (c === '^') {
      const g = readGroup(s, i + 1)
      if (g) {
        if (parts.length) parts[parts.length - 1] += `^{${g.body}}`
        i = g.end
      } else {
        if (parts.length) parts[parts.length - 1] += `^{${s[i + 1] ?? ''}}`
        i += 2
      }
    } else {
      const w = /^[A-Za-z]+/.exec(s.slice(i))
      if (w) {
        flushUnit(w[0], false)
        i += w[0].length
      } else {
        parts.push(c)
        i++
      }
    }
  }
  return parts.join('')
}

/**
 * KaTeX が標準では持たない単位（\qty, \SI, \unit, \si, \num）と微分（\dv, \pdv）を展開する。
 * 本の .tex で同じ名前のマクロが定義されている場合は、そちらを優先して展開しない。
 */
export function expandScienceMath(tex: string, macros: Record<string, string> = {}): string {
  if (!/\\(?:qty|SI|unit|si|num|p?dv)(?![A-Za-z])/.test(tex)) return tex
  let out = ''
  let i = 0
  while (i < tex.length) {
    if (tex[i] !== '\\') {
      out += tex[i++]
      continue
    }
    const m = /^\\([A-Za-z]+)/.exec(tex.slice(i))
    if (!m) {
      out += tex.slice(i, i + 2)
      i += 2
      continue
    }
    const name = m[1]
    if (`\\${name}` in macros) {
      out += `\\${name}`
      i += 1 + name.length
      continue
    }
    if (name === 'qty' || name === 'SI') {
      let p = i + 1 + name.length
      const opt = readOpt(tex, p)
      if (opt) p = opt.end
      const val = readGroup(tex, p)
      const u = val ? readGroup(tex, val.end) : null
      if (val && u) {
        out += `${formatNum(val.body)}\\,${formatUnit(u.body)}`
        i = u.end
        continue
      }
    } else if (name === 'unit' || name === 'si') {
      let p = i + 1 + name.length
      const opt = readOpt(tex, p)
      if (opt) p = opt.end
      const u = readGroup(tex, p)
      if (u) {
        out += formatUnit(u.body)
        i = u.end
        continue
      }
    } else if (name === 'num') {
      let p = i + 4
      const opt = readOpt(tex, p)
      if (opt) p = opt.end
      const val = readGroup(tex, p)
      if (val) {
        out += formatNum(val.body)
        i = val.end
        continue
      }
    } else if (name === 'dv' || name === 'pdv') {
      let p = i + 1 + name.length
      const star = tex[p] === '*'
      if (star) p++
      const order = readOpt(tex, p)
      if (order) p = order.end
      const a1 = readGroup(tex, p)
      if (a1) {
        const a2 = readGroup(tex, a1.end)
        const d = name === 'dv' ? '\\mathrm{d}' : '\\partial '
        if (a2) {
          const a3 = name === 'pdv' ? readGroup(tex, a2.end) : null
          if (a3) {
            out += `\\frac{\\partial^{2}${expandScienceMath(a1.body, macros)}}{\\partial ${expandScienceMath(a2.body, macros)}\\partial ${expandScienceMath(a3.body, macros)}}`
            i = a3.end
            continue
          }
          const f = expandScienceMath(a1.body, macros)
          const x = expandScienceMath(a2.body, macros)
          out += star
            ? order ? `${d}^{${order.body}}${f}/${d}${x}^{${order.body}}` : `${d}${f}/${d}${x}`
            : order ? `\\frac{${d}^{${order.body}}${f}}{${d}${x}^{${order.body}}}` : `\\frac{${d}${f}}{${d}${x}}`
          i = a2.end
          continue
        }
        const x = expandScienceMath(a1.body, macros)
        out += star
          ? order ? `${d}^{${order.body}}/${d}${x}^{${order.body}}` : `${d}/${d}${x}`
          : order ? `\\frac{${d}^{${order.body}}}{${d}${x}^{${order.body}}}` : `\\frac{${d}}{${d}${x}}`
        i = a1.end
        continue
      }
    }
    out += `\\${name}`
    i += 1 + name.length
  }
  return out
}

/** `\dv` / `\pdv` だけを標準 LaTeX に展開する（学会 TeX 書き出しで `physics` と `siunitx` の `\qty` 衝突を避けるため）。 */
export function expandDerivatives(tex: string): string {
  if (!/\\p?dv(?![A-Za-z])/.test(tex)) return tex
  let out = ''
  let i = 0
  while (i < tex.length) {
    if (tex[i] !== '\\') {
      out += tex[i++]
      continue
    }
    const m = /^\\(p?dv)(?![A-Za-z])/.exec(tex.slice(i))
    if (!m) {
      out += tex[i++]
      continue
    }
    const name = m[1]
    let p = i + 1 + name.length
    const star = tex[p] === '*'
    if (star) p++
    const order = readOpt(tex, p)
    if (order) p = order.end
    const a1 = readGroup(tex, p)
    if (a1) {
      const a2 = readGroup(tex, a1.end)
      const d = name === 'dv' ? '\\mathrm{d}' : '\\partial '
      if (a2) {
        const a3 = name === 'pdv' ? readGroup(tex, a2.end) : null
        if (a3) {
          out += `\\frac{\\partial^{2}${expandDerivatives(a1.body)}}{\\partial ${expandDerivatives(a2.body)}\\partial ${expandDerivatives(a3.body)}}`
          i = a3.end
          continue
        }
        const f = expandDerivatives(a1.body)
        const x = expandDerivatives(a2.body)
        out += star
          ? order ? `${d}^{${order.body}}${f}/${d}${x}^{${order.body}}` : `${d}${f}/${d}${x}`
          : order ? `\\frac{${d}^{${order.body}}${f}}{${d}${x}^{${order.body}}}` : `\\frac{${d}${f}}{${d}${x}}`
        i = a2.end
        continue
      }
      const x = expandDerivatives(a1.body)
      out += star
        ? order ? `${d}^{${order.body}}/${d}${x}^{${order.body}}` : `${d}/${d}${x}`
        : order ? `\\frac{${d}^{${order.body}}}{${d}${x}^{${order.body}}}` : `\\frac{${d}}{${d}${x}}`
      i = a1.end
      continue
    }
    out += `\\${name}`
    i += 1 + name.length
  }
  return out
}

/**
 * 画面（KaTeX）では出ても、EPUB / Word の書き出し（Pandoc）で変換できない命令を検出する。
 * マクロで定義済みの命令は除外する。
 */
const EXPORT_UNSAFE = ['oiint', 'oiiint', 'dddot', 'ddddot', 'phase', 'ang', 'qtylist', 'qtyrange', 'numlist', 'numrange', 'complexnum', 'complexqty']

export function exportUnsafeCommands(tex: string, macros: Record<string, string> = {}): string[] {
  const found: string[] = []
  for (const cmd of EXPORT_UNSAFE) {
    if (`\\${cmd}` in macros) continue
    if (new RegExp(`\\\\${cmd}(?![A-Za-z])`).test(tex)) found.push(`\\${cmd}`)
  }
  return found
}
