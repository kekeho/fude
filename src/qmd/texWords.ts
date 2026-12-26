/** 数式と擬似コードの入力の補助。`\` のあとに打った字から、命令の候補を出す。 */
export interface TexWord {
  /** `\` を除いた名前。 */
  name: string
  /** 入れる形。`‸` の所にカーソルを置く。 */
  put: string
  /** 何を表すか。本が決めた命令では、定義の行の注。 */
  note: string
  /** 見本に組む数式。擬似コードの命令にはない。 */
  sample: string | null
}

const CARET = '‸'
const args = (n: number) => (n ? `{${CARET}}${'{}'.repeat(n - 1)}` : '')
const FILL = ['x', 'y', 'z', 'w']

/** 引数の数と、省略できる引数、同じ行にある注。 */
export function readNotes(tex: string): Record<string, { args: number; optional?: string; note: string }> {
  const out: Record<string, { args: number; optional?: string; note: string }> = {}
  for (const line of tex.split('\n')) {
    const m = /^\s*\\(?:newcommand|renewcommand|providecommand|DeclareMathOperator)\*?\s*\{?\s*\\([A-Za-z]+)\s*\}?\s*(?:\[(\d)\])?/.exec(line)
    if (!m) continue
    const total = Number(m[2] ?? 0)
    const rest = line.slice(m[0].length).replace(/(?<!\\)%.*$/, '')
    const hasOpt = total > 0 && /^\s*\[/.test(rest)
    const note = /(?<!\\)%\s*(.*?)\s*$/.exec(line)?.[1] ?? ''
    if (hasOpt) {
      const optMatch = /^\s*\[([^\]]*)\]/.exec(rest)
      out[m[1]] = { args: total, optional: optMatch?.[1] ?? '', note }
    } else {
      out[m[1]] = { args: total, note }
    }
  }
  return out
}

const plain = (names: string): TexWord[] => names.split(/\s+/).map((name) => ({ name, put: `\\${name}`, note: '', sample: `\\${name}` }))
const form = (name: string, put: string, sample: string): TexWord => ({ name, put, note: '', sample })

/** よく使うものを先に。 */
export const MATH: TexWord[] = [
  form('frac', `\\frac{${CARET}}{}`, '\\frac{a}{b}'),
  form('sum', `\\sum_{${CARET}}^{}`, '\\sum_{i}^{n}'),
  form('prod', `\\prod_{${CARET}}^{}`, '\\prod_{i}^{n}'),
  form('sqrt', `\\sqrt{${CARET}}`, '\\sqrt{x}'),
  form('mathit', `\\mathit{${CARET}}`, '\\mathit{val}'),
  form('mathrm', `\\mathrm{${CARET}}`, '\\mathrm{val}'),
  form('mathsf', `\\mathsf{${CARET}}`, '\\mathsf{val}'),
  form('mathcal', `\\mathcal{${CARET}}`, '\\mathcal{P}'),
  form('mathbb', `\\mathbb{${CARET}}`, '\\mathbb{N}'),
  form('text', `\\text{${CARET}}`, '\\text{text}'),
  form('operatorname', `\\operatorname{${CARET}}`, '\\operatorname{op}'),
  form('overline', `\\overline{${CARET}}`, '\\overline{x}'),
  form('hat', `\\hat{${CARET}}`, '\\hat{x}'),
  form('bar', `\\bar{${CARET}}`, '\\bar{x}'),
  form('vec', `\\vec{${CARET}}`, '\\vec{x}'),
  form('binom', `\\binom{${CARET}}{}`, '\\binom{n}{k}'),
  form('lim', `\\lim_{${CARET}}`, '\\lim_{n}'),
  form('begin', `\\begin{aligned}\n${CARET}\n\\end{aligned}`, '\\text{aligned}'),
  form('begincases', `\\begin{cases}\n${CARET}\n\\end{cases}`, '\\text{cases}'),
  form('left', `\\left(${CARET}\\right)`, '\\left(x\\right)'),
  form('stackrel', `\\stackrel{${CARET}}{=}`, '\\stackrel{a}{=}'),
  form('xrightarrow', `\\xrightarrow{${CARET}}`, '\\xrightarrow{m}'),
  form('ce', `\\ce{${CARET}}`, '\\ce{H2O}'),
  form('pu', `\\pu{${CARET}}`, '\\pu{123 kJ/mol}'),
  form('qty', `\\qty{${CARET}}{}`, '\\qty{9.8}{m/s^2}'),
  form('unit', `\\unit{${CARET}}`, '\\unit{m/s}'),
  form('SI', `\\SI{${CARET}}{}`, '\\SI{300}{K}'),
  form('dv', `\\dv{${CARET}}{}`, '\\dv{f}{x}'),
  form('pdv', `\\pdv{${CARET}}{}`, '\\pdv{f}{x}'),
  form('bra', `\\bra{${CARET}}`, '\\bra{\\psi}'),
  form('ket', `\\ket{${CARET}}`, '\\ket{\\psi}'),
  form('braket', `\\braket{${CARET}|}`, '\\braket{\\phi|\\psi}'),
  form('dot', `\\dot{${CARET}}`, '\\dot{x}'),
  form('ddot', `\\ddot{${CARET}}`, '\\ddot{x}'),
  ...plain('to rightarrow Rightarrow leftarrow Leftarrow leftrightarrow Leftrightarrow mapsto implies iff gets'),
  ...plain('le leq ge geq ne neq equiv approx sim simeq prec preceq succ succeq ll gg parallel nparallel mid nmid'),
  ...plain('in notin ni subset subseteq supset supseteq cup cap setminus emptyset varnothing bigcup bigcap uplus sqcup sqcap sqsubseteq sqsupseteq'),
  ...plain('forall exists nexists neg land lor wedge vee top bot vdash models Box Diamond'),
  ...plain('alpha beta gamma delta epsilon varepsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi varphi chi psi omega'),
  ...plain('Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega'),
  ...plain('cdot cdots ldots dots vdots ddots times div pm mp circ ast star oplus otimes bullet infty partial nabla ell hbar oint int dagger degree'),
  ...plain('max min sup inf log exp Pr bmod langle rangle lfloor rfloor lceil rceil lvert rvert lVert rVert quad qquad'),
]

const block = (name: string, put: string, note: string): TexWord => ({ name, put, note, sample: null })
/** 擬似コードの命令。閉じるほうまで一緒に入れる。 */
export const PSEUDO: TexWord[] = [
  block('State', `\\State ${CARET}`, '1つの文'),
  block('Statex', `\\Statex ${CARET}`, '番号のない行'),
  block('If', `\\If{${CARET}}\n  \\State \n\\EndIf`, 'もし…なら'),
  block('ElsIf', `\\ElsIf{${CARET}}`, 'そうでなく、もし…なら'),
  block('Else', `\\Else\n  \\State ${CARET}`, 'そうでなければ'),
  block('For', `\\For{${CARET}}\n  \\State \n\\EndFor`, '繰り返す'),
  block('ForAll', `\\ForAll{${CARET}}\n  \\State \n\\EndFor`, 'すべてについて繰り返す'),
  block('While', `\\While{${CARET}}\n  \\State \n\\EndWhile`, '…のあいだ繰り返す'),
  block('Repeat', `\\Repeat\n  \\State ${CARET}\n\\Until{}`, '…まで繰り返す'),
  block('Upon', `\\Upon{${CARET}}\n  \\State \n\\EndUpon`, '…が起きたとき'),
  block('Procedure', `\\Procedure{${CARET}}{}\n  \\State \n\\EndProcedure`, '手続き'),
  block('Function', `\\Function{${CARET}}{}\n  \\State \n\\EndFunction`, '関数'),
  block('Return', `\\Return ${CARET}`, '値を返す'),
  block('Call', `\\Call{${CARET}}{}`, '呼び出し'),
  block('Comment', `\\Comment{${CARET}}`, '注釈'),
  block('Require', `\\Require ${CARET}`, '事前条件'),
  block('Ensure', `\\Ensure ${CARET}`, '事後条件'),
  block('Trigger', `\\Trigger ${CARET}`, 'イベントを起こす'),
  block('label', `\\label{ln-${CARET}}`, '行のラベル'),
  ...['EndIf', 'EndFor', 'EndWhile', 'EndUpon', 'EndProcedure', 'EndFunction'].map((name) => block(name, `\\${name}`, '')),
]

export function ofBook(notes: Record<string, { args: number; optional?: string; note: string }>): TexWord[] {
  return Object.entries(notes).map(([name, n]) => {
    const hasOpt = n.optional !== undefined
    const req = hasOpt ? Math.max(0, n.args - 1) : n.args
    const sample = hasOpt
      ? `\\${name}[${FILL[0]}]${FILL.slice(1, req + 1).map((x) => `{${x}}`).join('')}`
      : `\\${name}${FILL.slice(0, req).map((x) => `{${x}}`).join('')}`
    return { name, put: `\\${name}${args(req)}`, note: n.note, sample }
  })
}

/** カーソルの前の `\abc`。 */
export const wordBefore = (text: string, at: number) => /(?<!\\)(?:\\\\)*\\([A-Za-z]*)$/.exec(text.slice(0, at))?.[1] ?? null

const LIMIT = 8
/** 頭から合うものを先に、本が決めたものをその中でも先に。大文字と小文字は、打ったとおりのものを先に。 */
export function suggest(query: string, lists: TexWord[][]): TexWord[] {
  const q = query.toLowerCase()
  const seen = new Set<string>()
  const all = lists.flatMap((list, l) => list.map((w, i) => ({ w, l, i }))).filter(({ w }) => !seen.has(w.name) && seen.add(w.name))
  const rank = (name: string, note: string) => (name === query ? 0 : name.startsWith(query) ? 1 : name.toLowerCase().startsWith(q) ? 2 : q.length > 1 && (name.toLowerCase().includes(q) || note.toLowerCase().includes(q)) ? 3 : 9)
  return all
    .map((x) => ({ ...x, r: rank(x.w.name, x.w.note) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.l - b.l || a.i - b.i)
    .slice(0, LIMIT)
    .map((x) => x.w)
}

/** 候補を入れたあとの文字と、カーソルの位置。`indent` は、いまの行の字下げ。 */
export function accept(text: string, at: number, word: TexWord): { text: string; at: number } {
  const start = at - (wordBefore(text, at)?.length ?? 0) - 1
  const indent = /[^\n]*$/.exec(text.slice(0, start))![0].match(/^\s*/)![0]
  const put = word.put.replace(/\n/g, `\n${indent}`)
  const caret = put.indexOf(CARET)
  const body = put.replace(CARET, '')
  // 命令のすぐ後ろに字が続くと、別の命令になってしまう。
  const gap = caret < 0 && /[A-Za-z]$/.test(body) && /^[A-Za-z]/.test(text.slice(at)) ? ' ' : ''
  return { text: text.slice(0, start) + body + gap + text.slice(at), at: start + (caret < 0 ? body.length + gap.length : caret) }
}
