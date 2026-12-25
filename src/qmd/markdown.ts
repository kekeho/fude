import MarkdownIt, { type StateBlock, type StateInline } from 'markdown-it'
import { charAfter, charBefore } from './chars'

/**
 * markdown-it を pandoc の markdown に寄せたもの。
 * 食い違うと原稿の意味が変わるので、差は tests/pandoc.test.ts で本物の pandoc と突き合わせる。
 */

const isWord = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch)
const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch)

/** `open` の位置から始まる括弧の、対応する閉じ括弧の位置。なければ -1。 */
export function matching(src: string, open: number, max = src.length): number {
  const o = src[open]
  const c = o === '[' ? ']' : o === '{' ? '}' : ')'
  let depth = 0
  for (let i = open; i < max; i++) {
    const ch = src[i]
    if (ch === '\\') i++
    else if (ch === '`') {
      const run = /^`+/.exec(src.slice(i, max))![0]
      const end = src.indexOf(run, i + run.length)
      i = end >= 0 && end < max ? end + run.length - 1 : i + run.length - 1
    } else if (ch === o) depth++
    else if (ch === c && --depth === 0) return i
  }
  return -1
}

const KEY = String.raw`(?:\{[^{}\s]+\}|[\p{L}\p{N}_](?:[\p{L}\p{N}_]|[:.#$%&\-+?<>~/](?=[\p{L}\p{N}_]))*)`
const BARE_CITE = new RegExp(String.raw`^-?@(${KEY})`, 'u')
const CITE_ITEM = new RegExp(String.raw`(?:^|[^\p{L}\p{N}])-?@${KEY}`, 'u')

export interface CiteItem {
  key: string
  prefix: string
  suffix: string
  suppress: boolean
}

/** `[@a, p. 3; -@b]` や `@a` を分解する。 */
export function parseCite(raw: string): { items: CiteItem[]; textual: boolean } {
  const textual = !raw.startsWith('[')
  const body = textual ? raw : raw.slice(1, -1)
  const re = new RegExp(String.raw`^([\s\S]*?)(-?)@(${KEY})([\s\S]*)$`, 'u')
  const items = body.split(';').flatMap((part) => {
    const m = re.exec(part)
    if (!m) return []
    return [{ prefix: m[1].trim(), suppress: m[2] === '-', key: m[3].replace(/^\{|\}$/g, ''), suffix: m[4].replace(/^\s*,?\s*/, '').trim() }]
  })
  return { items, textual }
}

/** 参照と引用の中のキーを替える。ほかのキーには触らない。 */
export const renameKey = (raw: string, from: string, to: string) => raw.replace(new RegExp(String.raw`(@\{?)(${KEY})`, 'gu'), (all: string, at: string, key: string) => (key.replace(/^\{|\}$/g, '') === from ? at + key.replace(from, to) : all))

function push(state: StateInline, type: string, raw: string, silent: boolean) {
  if (!silent) state.push(type, '', 0).content = raw
  state.pos += raw.length
  return true
}

function mathInline(state: StateInline, silent: boolean) {
  const { src, pos, posMax } = state
  if (src[pos] !== '$') return false
  if (src[pos + 1] === '$') {
    const end = src.indexOf('$$', pos + 2)
    return end > pos + 2 && end + 2 <= posMax ? push(state, 'raw_inline', src.slice(pos, end + 2), silent) : false
  }
  if (isSpace(src[pos + 1]) || pos + 1 >= posMax) return false
  for (let i = pos + 1; i < posMax; i++) {
    if (src[i] === '\\') i++
    else if (src[i] === '$') {
      if (isSpace(src[i - 1]) || /\d/.test(src[i + 1] ?? '')) return false
      if (!silent) state.push('math_inline', '', 0).content = src.slice(pos + 1, i)
      state.pos = i + 1
      return true
    }
  }
  return false
}

/** `[@key]`、`[^1]`、`[文]{.class}`。リンクより先に見る。 */
function bracket(state: StateInline, silent: boolean) {
  const { src, pos, posMax } = state
  if (src[pos] !== '[') return false
  const end = matching(src, pos, posMax)
  if (end < 0) return false
  const inner = src.slice(pos + 1, end)
  const next = src[end + 1]
  if (/^\^[^\s\]]+$/.test(inner)) return push(state, 'raw_inline', src.slice(pos, end + 1), silent)
  if (next === '{' && end + 1 < posMax) {
    const close = matching(src, end + 1, posMax)
    if (close > 0) return push(state, 'raw_inline', src.slice(pos, close + 1), silent)
  }
  // `[@a][@b]` の1つ目は、本では文献にならず、括弧が文字として残る。画面にも、そのとおりに出す。
  if (next === '[' && src[end + 2] !== '^' && src[pos - 1] !== ']' && matching(src, end + 1, posMax) > 0) return false
  if (next !== '(' && inner.split(';').every((part) => CITE_ITEM.test(part))) {
    return push(state, 'cite', src.slice(pos, end + 1), silent)
  }
  return false
}

/** 直前の `*` の並びが、強調を閉じるものか。開いている強調を、内側から順に閉じて確かめる。 */
function closesEmphasis(src: string, pos: number) {
  if (src[pos - 1] !== '*') return false
  const before = src.slice(0, pos).replace(/\\[\s\S]/g, 'x')
  if (!before.endsWith('*')) return false
  const open: number[] = []
  let closed = false
  for (const m of before.matchAll(/\*+/g)) {
    let n = m[0].length
    closed = false
    while (n > 0 && open.length && open.at(-1)! <= n && /\S/.test(before[m.index - 1] ?? ' ')) {
      n -= open.pop()!
      closed = true
    }
    if (n >= 2) open.push(2)
    if (n % 2) open.push(1)
    if (n > 0) closed = false
  }
  return closed
}

function bareCite(state: StateInline, silent: boolean) {
  const { src, pos, posMax } = state
  if (src[pos] !== '@' && !(src[pos] === '-' && src[pos + 1] === '@')) return false
  // 直前が文字だと引用にならない（仮名も文字）。
  // 「.」と、強調を閉じた直後も同じ（`**重要**@key`）。強調の始まりの直後は、引用になる。
  if (isWord(charBefore(src, pos)) || src[pos - 1] === '.' || closesEmphasis(src, pos)) return false
  const m = BARE_CITE.exec(src.slice(pos, posMax))
  if (!m) return false
  let raw = m[0]
  const tail = /^ ?\[[^\]\n]*\]/.exec(src.slice(pos + raw.length, posMax))
  if (tail && src[pos + raw.length + tail[0].length] !== '(') raw += tail[0]
  return push(state, 'cite', raw, silent)
}

/** 画像、属性つきのコードやリンク、脚注、ショートコード、生の TeX。原文のまま持つ。 */
function rawInline(state: StateInline, silent: boolean) {
  const { src, pos, posMax } = state
  const rest = () => src.slice(pos, posMax)
  switch (src[pos]) {
    case '!': {
      if (src[pos + 1] !== '[') return false
      const label = matching(src, pos + 1, posMax)
      if (label < 0 || src[label + 1] !== '(') return false
      let end = matching(src, label + 1, posMax)
      if (end < 0) return false
      if (src[end + 1] === '{') end = Math.max(end, matching(src, end + 1, posMax))
      return push(state, 'raw_inline', src.slice(pos, end + 1), silent)
    }
    case '[': {
      const label = matching(src, pos, posMax)
      if (label < 0 || src[label + 1] !== '(') return false
      const dest = matching(src, label + 1, posMax)
      if (dest < 0 || src[dest + 1] !== '{') return false
      const end = matching(src, dest + 1, posMax)
      return end > 0 ? push(state, 'raw_inline', src.slice(pos, end + 1), silent) : false
    }
    case '`': {
      const code = /^(`+)(?!`)[\s\S]*?[^`]\1(?!`)/.exec(rest())?.[0]
      const attrs = code && /^\{[^{}\n]*\}/.exec(src.slice(pos + code.length, posMax))
      return attrs ? push(state, 'raw_inline', code + attrs[0], silent) : false
    }
    case '{': {
      const m = /^\{\{<[\s\S]*?>\}\}/.exec(rest())
      return m ? push(state, 'raw_inline', m[0], silent) : false
    }
    case '^': {
      // 文字の `^` に続くもの（`^^2^` や `^^[注]`）は、本では上付きや脚注にならない。
      if (state.pending.endsWith('^')) return false
      if (src[pos + 1] === '[') {
        const end = matching(src, pos + 1, posMax)
        // `^[注][@key]`、`^[注][^1]`、`^[注](…)` は、本では脚注にならず、文字として残る。
        if (src[end + 1] === '(' || src[end + 1] === '[') return false
        return end > 0 ? push(state, 'raw_inline', src.slice(pos, end + 1), silent) : false
      }
      const m = /^\^(?:[^\s^\\]|\\.)+\^/.exec(rest())
      return m ? push(state, 'raw_inline', m[0], silent) : false
    }
    case '~': {
      if (src[pos + 1] === '~') return false
      const m = /^~(?:[^\s~\\]|\\.)+~/.exec(rest())
      return m ? push(state, 'raw_inline', m[0], silent) : false
    }
    case '\\': {
      const m = /^\\\p{L}+\*?/u.exec(rest())
      if (!m) return false
      let end = pos + m[0].length
      // `\index{…}[@key]` の角括弧は、引数ではない。角括弧の引数は、波括弧の前にだけ置ける。
      while (end < posMax && (src[end] === '{' || (src[end] === '[' && src[end - 1] !== '}'))) {
        const close = matching(src, end, posMax)
        // 閉じていない括弧は、本では後ろの段落まで飲み込む。引数とも文字ともみなさない。
        if (close < 0) return false
        end = close + 1
      }
      return push(state, 'raw_inline', src.slice(pos, end), silent)
    }
  }
  return false
}

const lineAt = (state: StateBlock, line: number) => state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])

/** `$$ … $$ {#eq-x}` */
function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean) {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  const first = lineAt(state, startLine)
  if (!first.startsWith('$$')) return false
  const TAIL = /^([\s\S]*?)\$\$[ \t]*(\{[^{}]*\})?[ \t]*$/
  const body: string[] = []
  let attrs = ''
  let next = startLine
  let line = first.slice(2)
  for (;;) {
    const m = TAIL.exec(line)
    if (m) {
      body.push(m[1])
      attrs = m[2] ?? ''
      break
    }
    if (line.includes('$$')) return false
    body.push(line)
    next++
    if (next >= endLine || state.isEmpty(next)) return false
    line = state.getLines(next, next + 1, state.blkIndent, false)
  }
  const tex = body.join('\n').replace(/^\s*\n|\n\s*$/g, '').trim()
  // 書き始めたばかりの、空の式もある。1行の `$$$$` は式ではない。
  if (!tex && next === startLine) return false
  if (silent) return true
  const token = state.push('math_block', '', 0)
  token.content = tex
  token.info = attrs
  token.markup = next === startLine ? 'line' : 'block'
  token.map = [startLine, next + 1]
  state.line = next + 1
  return true
}

const DIV_OPEN = /^(:{3,})[ \t]*(\{.*\}|[^\s{}:]+)[ \t]*:*[ \t]*$/
const DIV_CLOSE = /^:{3,}[ \t]*$/

/** `::: {#thm-x} … :::` */
function fencedDiv(state: StateBlock, startLine: number, endLine: number, silent: boolean) {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  const open = DIV_OPEN.exec(lineAt(state, startLine))
  if (!open) return false
  let depth = 1
  let fence: string | null = null
  let close = startLine + 1
  for (; close < endLine; close++) {
    const line = lineAt(state, close)
    if (fence) {
      if (line.startsWith(fence) && /^(`+|~+)\s*$/.test(line)) fence = null
      continue
    }
    const code = /^(`{3,}|~{3,})/.exec(line)
    if (code) fence = code[1]
    else if (DIV_OPEN.test(line)) depth++
    else if (DIV_CLOSE.test(line) && --depth === 0) break
  }
  if (close >= endLine) return false
  if (silent) return true
  const token = state.push('div_open', 'div', 1)
  token.info = open[2]
  token.markup = open[1]
  token.map = [startLine, close + 1]
  const { parentType, lineMax } = state
  state.parentType = 'blockquote'
  state.lineMax = close
  state.md.block.tokenize(state, startLine + 1, close)
  state.parentType = parentType
  state.lineMax = lineMax
  state.push('div_close', 'div', -1)
  state.line = close + 1
  return true
}

export const md = new MarkdownIt({ html: true, linkify: false, typographer: false })

// 強調の開閉は pandoc の決まりにする。CommonMark の決まりだと「**重要。**次」が太字にならない。
const Base = md.inline.State
md.inline.State = class extends Base {
  scanDelims(start: number, canSplitWord: boolean) {
    const marker = this.src[start]
    let end = start
    while (end < this.posMax && this.src[end] === marker) end++
    const before = charBefore(this.src, start)
    const after = end < this.posMax ? charAfter(this.src, end) : undefined
    let can_open = !isSpace(after)
    let can_close = !isSpace(before)
    if (!canSplitWord) {
      if (isWord(before)) can_open = false
      if (isWord(after)) can_close = false
    }
    return { can_open, can_close, length: end - start }
  }
}

const TERMINATES = ['paragraph', 'blockquote', 'list']
md.block.ruler.before('fence', 'math_block', mathBlock, { alt: TERMINATES })
md.block.ruler.before('fence', 'fenced_div', fencedDiv, { alt: TERMINATES })
md.block.ruler.disable(['code', 'lheading'])
// `[@key]: …` は、リンクの宛先の定義ではなく、文献から始まる段落。
type BlockRule = (state: StateBlock, start: number, end: number, silent: boolean) => boolean
const { fn: reference } = (md.block.ruler as unknown as { __rules__: { name: string; fn: BlockRule }[] }).__rules__.find((r) => r.name === 'reference')!
md.block.ruler.at('reference', (state, start, end, silent) => !/^\[[^\]]*@/.test(lineAt(state, start)) && reference(state, start, end, silent))
// `\ ` は、切れない空白。
md.inline.ruler.before('escape', 'nbsp', (state, silent) => {
  if (!state.src.startsWith('\\ ', state.pos)) return false
  if (!silent) state.pending += '\u00a0'
  state.pos += 2
  return true
})
md.inline.ruler.before('escape', 'raw_inline', rawInline)
md.inline.ruler.before('escape', 'math_inline', mathInline)
md.inline.ruler.before('raw_inline', 'cite_bracket', bracket)
md.inline.ruler.before('escape', 'cite_bare', bareCite)
