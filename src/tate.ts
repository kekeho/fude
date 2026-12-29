/**
 * 縦書きで、横に倒さず立てて組むもの（縦中横）。書き出すときの ja-story.lua と同じ決まり。
 * 1、2字の数字、1桁どうしの小数、「!?」、1字だけの欧字を立てる。欧文の単語、桁の多い数、長い式は、横に倒したままにする。
 */
const RUN = /[\w.,/:%+\-!?'\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u0370-\u03ff\u0400-\u04ff]+/g
const SHORT = /^(?:\d{1,2}|\d\.\d|[!?]{1,2})$/
const LETTER = /^[A-Za-z\u0391-\u03a9\u03b1-\u03c9\u03d1\u03d5\u03d6\u03f0\u03f1\u03f5]$/

/** 和文の側の字か。 */
const isWa = (c: string | undefined) => c !== undefined && c > '\x7f' && !/[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u0370-\u03ff\u0400-\u04ff]/.test(c)
/** 前後の字 `before` と `after` のあいだで、`run` を立てるか。端は undefined。添え字の付いた字は、離れて見えるので立てない。 */
function stands(run: string, before: string | undefined, after: string | undefined): boolean {
  if (before === SCRIPT || after === SCRIPT || (!isWa(before) && !isWa(after))) return false
  // 1字の欧字は、英文の中の「I」や「a」を立てないように、両側とも見る。
  const open = (c: string | undefined) => c === undefined || (isWa(c) && !/[\u2018\u2019]/.test(c))
  return SHORT.test(run) || (LETTER.test(run) && open(before) && open(after))
}

const SCRIPT = '^'
/** `at` から `step` の向きに見て、最初の空白でない字。 */
function near(said: string, at: number, step: 1 | -1): string | undefined {
  while (/[ \t\n\u00a0\u3000]/.test(said[at] ?? '')) at += step
  return said[at]
}
/** 立てるものに付けるクラス。小数は3字並ぶので、漢字の幅に収まるように小さくする（style.css）。 */
const classes = (run: string) => (run.includes('.') ? ['tcy', 'is-decimal'] : ['tcy'])

/** 隣の要素との境目の、空白でない字。 */
function edge(node: ChildNode | null, step: 1 | -1): string | undefined {
  for (; node instanceof Text; node = step > 0 ? node.nextSibling : node.previousSibling) {
    const c = near(node.data, step > 0 ? 0 : node.length - 1, step)
    if (c) return c
  }
  return node instanceof Element && node.matches('.raw-sub, .raw-sup') ? SCRIPT : undefined
}

/** 本文の中の数式。1字だけなら立てる。それより長ければ、倒したまま、字の前に空く余白を詰める。 */
function formula(el: Element) {
  const shown = el.querySelector('.katex-html')
  if (!shown || el.closest('.katex-display')) return
  const said = shown.textContent ?? ''
  const leaves = [...shown.querySelectorAll('*')].filter((e) => !e.childElementCount)
  const leaf = leaves.find((e) => e.textContent === said)
  const [before, after] = [edge(el.previousSibling, -1), edge(el.nextSibling, 1)]
  // 表のます目のように、数式だけが置いてあるところでも立てる。
  if (leaf && stands(said, before ?? (after ? undefined : '、'), after)) {
    // 書体の指定は、字を包む要素のクラスにある。高さをそろえるための空の要素は要らない。
    leaf.classList.add(...classes(said))
    shown.replaceChildren(leaf)
    return
  }
  // KaTeX は行の高さを、height を持つ空の要素（.katex-strut）で作る。縦書きでは、これが字送りの向きの余白になる。
  // 添え字や分数などの位置を合わせる .vlist-t の中の要素（.pstrut など）には触らない。
  for (const e of shown.querySelectorAll('.katex-strut')) {
    const style = e.textContent ? null : e.getAttribute('style')
    if (style) e.setAttribute('style', style.replace(/(^|;)\s*height:/g, '$1block-size:'))
  }
}

export function upright(html: string): string {
  if (!/[\w!?\u0370-\u03ff]/.test(html)) return html
  const box = document.createElement('template')
  box.innerHTML = html
  const walk = document.createTreeWalker(box.content, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walk.nextNode()) if (!walk.currentNode.parentElement?.closest('.katex, code, pre, svg')) texts.push(walk.currentNode as Text)
  // 数式の前後の字を見るので、本文を分ける前に済ませる。
  box.content.querySelectorAll('.katex').forEach(formula)
  for (const text of texts) {
    const said = text.data
    const parts: (string | HTMLElement)[] = []
    let at = 0
    for (const m of said.matchAll(RUN)) {
      const end = m.index + m[0].length
      if (!stands(m[0], near(said, m.index - 1, -1) ?? edge(text.previousSibling, -1), near(said, end, 1) ?? edge(text.nextSibling, 1))) continue
      const span = document.createElement('span')
      span.classList.add(...classes(m[0]))
      span.textContent = m[0]
      parts.push(said.slice(at, m.index), span)
      at = end
    }
    if (parts.length) text.replaceWith(...parts, said.slice(at))
  }
  return box.innerHTML
}
