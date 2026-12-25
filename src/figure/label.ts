import type { Macros } from '../qmd/macros'

/** 図の中の文字。`$…$` の簡単な数式を、SVG の文字として書く。 */
export interface Run {
  text: string
  italic: boolean
  /** 1なら上付き、-1なら下付き。 */
  shift: -1 | 0 | 1
}

const SIGNS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', mapsto: '↦',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', equiv: '≡', approx: '≈', sim: '∼', prec: '≺', preceq: '⪯', succ: '≻', parallel: '∥', ll: '≪', gg: '≫',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅', forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨', vee: '∨',
  bot: '⊥', top: '⊤', infty: '∞', cdot: '·', cdots: '⋯', ldots: '…', dots: '…', times: '×', pm: '±', circ: '∘', ast: '∗', star: '⋆', bullet: '•', oplus: '⊕', sqcup: '⊔', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', prime: '′', ell: 'ℓ', partial: '∂', checkmark: '✓',
  max: 'max', min: 'min', log: 'log', quad: '\u2003', qquad: '\u2003\u2003', ',': '\u2009', ';': '\u2005', ' ': ' ', '{': '{', '}': '}', '%': '%', '&': '&', '#': '#', _: '_', $: '$',
}
/** 前後に少し空きが要る記号。 */
const RELATION = /[→←↔⇒⇐⇔↦≤≥≠≡≈∼≺⪯≻≪≫∈∉⊂⊆⊃⊇=<>:+−]/
const UPRIGHT = /^(text|mathrm|mathsf|mathtt|mathbf|operatorname|textsf|texttt|textrm|textbf)$/

/** 本が決めた、引数のない命令を開く。 */
function expand(tex: string, macros: Macros, depth = 0): string {
  if (depth > 6) return tex
  const next = tex.replace(/\\([A-Za-z]+)/g, (all: string, name: string) => {
    const body = macros[`\\${name}`]
    return typeof body === 'string' && !SIGNS[name] && !/#\d/.test(body) ? `{${body}}` : all
  })
  return next === tex ? tex : expand(next, macros, depth + 1)
}

export function mathRuns(tex: string, macros: Macros = {}): Run[] {
  const out = read(expand(tex, macros))
  if (out[0] && !out[0].shift) out[0].text = out[0].text.trimStart()
  const end = out.at(-1)
  if (end && !end.shift) end.text = end.text.trimEnd()
  return out.filter((r) => r.text)
}

function read(s: string): Run[] {
  const out: Run[] = []
  let i = 0
  const put = (text: string, italic: boolean, shift: Run['shift']) => {
    const last = out.at(-1)
    if (last && last.italic === italic && last.shift === shift) last.text += text
    else out.push({ text, italic, shift })
  }
  const group = (): string => {
    // `{` の次から、対になる `}` まで。
    let depth = 1
    const start = i
    for (; i < s.length; i++) {
      if (s[i] === '\\') i++
      else if (s[i] === '{') depth++
      else if (s[i] === '}' && --depth === 0) break
    }
    return s.slice(start, i++)
  }
  const one = (shift: Run['shift'], upright: boolean) => {
    const c = s[i++]
    if (c === '{') return nested(group(), shift, upright)
    if (c === '\\') {
      const name = /^(?:[A-Za-z]+|.)/.exec(s.slice(i))?.[0] ?? ''
      i += name.length
      if (UPRIGHT.test(name)) {
        while (s[i] === ' ') i++
        if (s[i] === '{') return (i++, nested(group(), shift, true, /^text/.test(name)))
        return
      }
      if (/^(mathcal|mathit|mathbb|boldsymbol|bm|left|right|bigl|bigr|big|displaystyle|textstyle|limits|mathrel|mathbin|mathop|mathord|ensuremath)$/.test(name)) return
      while (/^[A-Za-z]/.test(name) && s[i] === ' ') i++
      const sign = SIGNS[name] ?? name
      return put(RELATION.test(sign) && !shift ? ` ${sign} ` : sign, /^[α-ω]$/.test(sign) && !upright, shift)
    }
    if (c === ' ') return
    if (c === "'") return put('′', false, shift || 1)
    if (c === '-') return put(shift ? '−' : ' − ', false, shift)
    if (RELATION.test(c)) return put(shift ? c : ` ${c} `, false, shift)
    put(c, /[A-Za-z]/.test(c) && !upright, shift)
  }
  const nested = (inner: string, shift: Run['shift'], upright: boolean, literal = false) => {
    if (literal) return put(inner, false, shift)
    const runs = read(inner)
    for (const r of runs) put(shift ? r.text.replace(/ /g, '') : r.text, r.italic && !upright, shift || r.shift)
  }
  while (i < s.length) {
    if (s[i] === '_' || s[i] === '^') {
      const shift = s[i++] === '_' ? -1 : 1
      while (s[i] === ' ') i++
      if (i < s.length) one(shift, false)
    } else one(0, false)
  }
  for (const r of out) r.text = r.text.replace(/ {2,}/g, ' ')
  return out
}

/** `$…$` の外は、そのままの文字。 */
export function labelRuns(label: string, macros: Macros = {}): Run[] {
  const out: Run[] = []
  label.split(/\$([^$]*)\$/).forEach((part, i) => {
    if (!part) return
    if (i % 2) out.push(...mathRuns(part, macros))
    else out.push({ text: part, italic: false, shift: 0 })
  })
  return out
}

const isWideChar = (c: string) => /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(c)
const SMALL = 0.7
/** 文字の幅の見積もり（文字の大きさを1とする）。端末の書体に頼らず、いつも同じ図にするため。 */
export function widthOf(runs: Run[]): number {
  let w = 0
  for (const r of runs) for (const c of r.text) w += (isWideChar(c) ? 1 : /[\s.,:;'′|il!()[\]]/.test(c) ? 0.32 : /[MWmw→←⇒…]/.test(c) ? 0.86 : /[A-Z]/.test(c) ? 0.68 : 0.52) * (r.shift ? SMALL : 1)
  return w
}

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** `<text>` の中身。上付きと下付きは、ずらした分を次の文字で戻す。 */
export function spans(runs: Run[], size: number): string {
  let off = 0
  return runs
    .map((r) => {
      const want = r.shift < 0 ? size * 0.25 : r.shift > 0 ? -size * 0.4 : 0
      const dy = Math.round((want - off) * 10) / 10
      off = want
      const attrs = `${r.italic ? ' font-style="italic"' : ''}${r.shift ? ` font-size="${Math.round(size * SMALL * 10) / 10}"` : ''}${dy ? ` dy="${dy}"` : ''}`
      return attrs ? `<tspan${attrs}>${esc(r.text)}</tspan>` : esc(r.text)
    })
    .join('')
}
