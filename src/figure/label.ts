/** 図の中の文字。`$…$` の数式を、SVG の文字として書く。 */
export interface Run {
  text: string
  italic: boolean
  /** 1なら上付き、-1なら下付き。 */
  shift: -1 | 0 | 1
  /** 対応していない命令。 */
  unknown?: boolean
  /** ベクトル矢印（SVG の線で文字の上に描く。フォントの結合矢印 U+20D7 はトーフになる環境があるため使わない）。 */
  vec?: boolean
  /** 分数。 */
  frac?: { num: Run[]; den: Run[] }
}

const SIGNS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  hbar: 'ℏ', nabla: '∇', degree: '°', dagger: '†', oint: '∮', int: '∫', sum: '∑', prod: '∏', mp: '∓', div: '÷', propto: '∝', simeq: '≃', mid: '∣', perp: '⊥', angle: '∠', triangle: '△', AA: 'Å', otimes: '⊗', rightleftharpoons: '⇌', uparrow: '↑', downarrow: '↓',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', Rightarrow: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', mapsto: '↦',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', equiv: '≡', approx: '≈', sim: '∼', prec: '≺', preceq: '⪯', succ: '≻', parallel: '∥', ll: '≪', gg: '≫',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇', cup: '∪', cap: '∩', setminus: '∖', emptyset: '∅', varnothing: '∅', forall: '∀', exists: '∃', neg: '¬', lnot: '¬', land: '∧', wedge: '∧', lor: '∨', vee: '∨',
  bot: '⊥', top: '⊤', infty: '∞', cdot: '·', cdots: '⋯', ldots: '…', dots: '…', times: '×', pm: '±', circ: '∘', ast: '∗', star: '⋆', bullet: '•', oplus: '⊕', sqcup: '⊔', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', prime: '′', ell: 'ℓ', partial: '∂', checkmark: '✓',
  max: 'max', min: 'min', log: 'log', sin: 'sin', cos: 'cos', tan: 'tan', exp: 'exp', ln: 'ln', lim: 'lim',
  quad: '\u2003', qquad: '\u2003\u2003', ',': '\u2009', ';': '\u2005', ' ': ' ', '{': '{', '}': '}', '%': '%', '&': '&', '#': '#', _: '_', $: '$',
}
/** 結合文字で表すアクセント命令（`\vec` はフォント非依存の SVG 矢印で描く）。 */
const ACCENTS: Record<string, string> = {
  dot: '\u0307',
  ddot: '\u0308',
  hat: '\u0302',
  bar: '\u0304',
  overline: '\u0304',
  tilde: '\u0303',
}
/** 前後に少し空きが要る記号。 */
const RELATION = /[→←↔⇒⇐⇔↦⇌≤≥≠≡≈∼≃∝≺⪯≻≪≫∈∉⊂⊆⊃⊇=<>:+−]/
const UPRIGHT = /^(text|mathrm|mathsf|mathtt|mathbf|operatorname|textsf|texttt|textrm|textbf)$/

/** 本が決めた、引数のない命令を開く。 */
function expand(tex: string, macros: Record<string, string>, depth = 0): string {
  if (depth > 6) return tex
  const next = tex.replace(/\\([A-Za-z]+)/g, (all: string, name: string) => {
    const body = macros[`\\${name}`]
    return body !== undefined && !SIGNS[name] && !/#\d/.test(body) ? `{${body}}` : all
  })
  return next === tex ? tex : expand(next, macros, depth + 1)
}

/** 化学式 `\ce{...}` を SVG 用の Run に変換する。 */
function ceRuns(src: string, shift: Run['shift']): Run[] {
  const out: Run[] = []
  const put = (text: string, s: Run['shift']) => {
    const last = out.at(-1)
    if (last && !last.italic && last.shift === s && !last.unknown && !last.frac) last.text += text
    else out.push({ text, italic: false, shift: s })
  }
  let i = 0
  let afterSpecies = false
  while (i < src.length) {
    const rest = src.slice(i)
    if (/^\s/.test(rest)) {
      i++
      afterSpecies = false
    } else if (rest.startsWith('<=>')) {
      put(' ⇌ ', shift)
      i += 3
      afterSpecies = false
    } else if (rest.startsWith('<->')) {
      put(' ↔ ', shift)
      i += 3
      afterSpecies = false
    } else if (rest.startsWith('->')) {
      put(' → ', shift)
      i += 2
      afterSpecies = false
    } else if (rest.startsWith('<-')) {
      put(' ← ', shift)
      i += 2
      afterSpecies = false
    } else if (rest[0] === '+') {
      if (afterSpecies && (i + 1 === src.length || /[\s),;]/.test(src[i + 1]))) put('+', shift || 1)
      else {
        put(' + ', shift)
        afterSpecies = false
      }
      i++
    } else if (rest[0] === '-') {
      if (afterSpecies && (i + 1 === src.length || /[\s),;]/.test(src[i + 1]))) put('−', shift || 1)
      else if (afterSpecies && /[A-Za-z]/.test(src[i + 1] ?? '')) {
        put('−', shift)
        afterSpecies = false
      } else {
        put(' − ', shift)
        afterSpecies = false
      }
      i++
    } else if (rest[0] === '^') {
      const m = /^\^(?:\{([^}]*)\}|([0-9]*[+-]|[0-9]+))/.exec(rest)
      if (m) {
        put((m[1] ?? m[2]).replace(/-/g, '−'), shift || 1)
        i += m[0].length
      } else i++
    } else if (rest[0] === '_') {
      const m = /^_(?:\{([^}]*)\}|([0-9]+))/.exec(rest)
      if (m) {
        put(m[1] ?? m[2], shift || -1)
        i += m[0].length
      } else i++
    } else if (/^\d/.test(rest)) {
      const m = /^\d+(?:\.\d+)?/.exec(rest)!
      put(m[0], afterSpecies ? shift || -1 : shift)
      i += m[0].length
      afterSpecies = false
    } else if (/^[A-Za-z]/.test(rest)) {
      const m = /^[A-Za-z]+/.exec(rest)!
      put(m[0], shift)
      i += m[0].length
      afterSpecies = true
    } else if (rest[0] === ')' || rest[0] === ']') {
      put(rest[0], shift)
      i++
      afterSpecies = true
    } else {
      put(rest[0], shift)
      i++
      afterSpecies = false
    }
  }
  return out
}

export function mathRuns(tex: string, macros: Record<string, string> = {}): Run[] {
  const out = read(expand(tex, macros))
  if (out[0] && !out[0].shift && !out[0].frac) out[0].text = out[0].text.trimStart()
  const end = out.at(-1)
  if (end && !end.shift && !end.frac) end.text = end.text.trimEnd()
  return out.filter((r) => r.text || r.frac)
}

function read(s: string): Run[] {
  const out: Run[] = []
  let i = 0
  const put = (text: string, italic: boolean, shift: Run['shift'], unknown = false, vec = false) => {
    const last = out.at(-1)
    if (last && !last.frac && !last.vec && !vec && last.italic === italic && last.shift === shift && !!last.unknown === unknown) last.text += text
    else out.push({ text, italic, shift, ...(unknown ? { unknown: true } : {}), ...(vec ? { vec: true } : {}) })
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
  const readArg = (): string | null => {
    while (s[i] === ' ') i++
    if (i >= s.length) return null
    if (s[i] === '{') {
      i++
      return group()
    }
    if (s[i] === '\\') {
      const m = /^\\(?:[A-Za-z]+|.)/.exec(s.slice(i))
      if (!m) return null
      i += m[0].length
      return m[0]
    }
    return s[i++]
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
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        const num = readArg()
        const den = readArg()
        if (num !== null && den !== null) {
          const nRuns = read(num)
          const dRuns = read(den)
          const plain = `${nRuns.map((r) => r.text).join('')}/${dRuns.map((r) => r.text).join('')}`
          if (shift) {
            put(plain, false, shift)
          } else {
            out.push({ text: plain, italic: false, shift: 0, frac: { num: nRuns, den: dRuns } })
          }
          return
        }
      }
      if (name === 'sqrt') {
        const arg = readArg()
        if (arg !== null) {
          put('√', false, shift)
          return nested(arg, shift, upright)
        }
      }
      if (name === 'ce') {
        const arg = readArg()
        if (arg !== null) {
          for (const r of ceRuns(arg, shift)) out.push(r)
          return
        }
      }
      if (name === 'vec') {
        const arg = readArg()
        if (arg !== null) {
          const inner = read(arg)
          for (const r of inner) put(r.text, r.italic && !upright, shift || r.shift, !!r.unknown, !shift)
          return
        }
      }
      if (ACCENTS[name]) {
        const mark = ACCENTS[name]
        const arg = readArg()
        if (arg !== null) {
          const inner = read(arg)
          if (inner.length) {
            for (let k = 0; k < inner.length; k++) {
              const r = inner[k]
              const text = k === inner.length - 1 && r.text ? r.text + mark : r.text
              put(text, r.italic && !upright, shift || r.shift, !!r.unknown)
            }
          }
          return
        }
      }
      if (/^(mathcal|mathit|mathbb|boldsymbol|bm|left|right|bigl|bigr|big|displaystyle|textstyle|limits|mathrel|mathbin|mathop|mathord|ensuremath)$/.test(name)) return
      while (/^[A-Za-z]/.test(name) && s[i] === ' ') i++
      const sign = SIGNS[name]
      if (sign !== undefined) {
        return put(RELATION.test(sign) && !shift ? ` ${sign} ` : sign, /^[α-ω]$/.test(sign) && !upright, shift)
      }
      // 未対応の命令は、別の文字にせず `\` 付きのまま分かるように残す。
      return put(`\\${name}`, false, shift, true)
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
    for (const r of runs) {
      if (r.frac && !shift) out.push(r)
      else put(shift ? r.text.replace(/ /g, '') : r.text, r.italic && !upright, shift || r.shift, !!r.unknown)
    }
  }
  while (i < s.length) {
    if (s[i] === '_' || s[i] === '^') {
      const shift = s[i++] === '_' ? -1 : 1
      while (s[i] === ' ') i++
      if (i < s.length) one(shift, false)
    } else one(0, false)
  }
  for (const r of out) if (!r.frac) r.text = r.text.replace(/ {2,}/g, ' ')
  return out
}

/** `$…$` の外は、そのままの文字。 */
export function labelRuns(label: string, macros: Record<string, string> = {}): Run[] {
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
/** 結合文字は幅を取らない。 */
const COMBINING = /[\u0300-\u036f\u20D0-\u20FF]/
/** 文字の幅の見積もり（文字の大きさを1とする）。端末の書体に頼らず、いつも同じ図にするため。 */
export function widthOf(runs: Run[]): number {
  let w = 0
  for (const r of runs) {
    if (r.frac) {
      w += Math.max(widthOf(r.frac.num), widthOf(r.frac.den)) * 0.8 + 0.3
      continue
    }
    for (const c of r.text) {
      if (COMBINING.test(c)) continue
      w += (isWideChar(c) ? 1 : /[\s.,:;'′|il!()[\]]/.test(c) ? 0.32 : /[MWmw→←⇒⇌…]/.test(c) ? 0.86 : /[A-Z]/.test(c) ? 0.68 : 0.52) * (r.shift ? SMALL : 1)
    }
  }
  return w
}

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** ラベルに含まれる未対応の TeX 命令一覧（編集画面で案内を出す用）。 */
export function unknownCommands(label: string, macros: Record<string, string> = {}): string[] {
  const out = new Set<string>()
  const collect = (runs: Run[]) => {
    for (const r of runs) {
      if (r.unknown) out.add(r.text)
      if (r.frac) (collect(r.frac.num), collect(r.frac.den))
    }
  }
  collect(labelRuns(label, macros))
  return [...out]
}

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
