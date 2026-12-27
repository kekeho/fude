import type { Node } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'

/**
 * 画面から遠い段落は、近づくまで組まない（`content-visibility`）。長い章でも、見えている所だけの手間で開けて、打てる。
 *
 * 近くの段落には何も付けない。付けたままだと、段落の外にはみ出す印（ラベルや左の線）が切れるため。
 * 遠い段落は、文字数から見積もった高さで場所を取る。近づいて本当の高さと違っていたら、見ている文が動かないように送り直す。
 */

/** これより段落の少ない章では、何もしない。 */
const FEW = Number(globalThis.localStorage?.getItem('fude.near') ?? 60)
/** 画面の高さの何倍先までを、近いとみなすか。 */
const AHEAD = 1

/** 文字数から見積もった、段落の高さ。 */
export function guess(node: Node, size: number, leading: number, chars: number): number {
  const line = size * leading
  switch (node.type.name) {
    case 'heading':
      return size * 2.4
    case 'mathBlock':
      return size * 4
    case 'figure':
      return size * 18
  }
  let lines = 0
  node.descendants((n) => {
    if (!n.isTextblock) return !n.isAtom
    let length = 0
    n.forEach((x) => void (length += x.isText ? x.text!.length : 6))
    lines += Math.max(1, Math.ceil(length / chars))
    return false
  })
  if (node.isTextblock) {
    let length = 0
    node.forEach((x) => void (length += x.isText ? x.text!.length : 6))
    lines = Math.max(1, Math.ceil(length / chars))
  }
  return Math.max(1, lines) * line
}

/** 組むのを後回しにした数式。段落が近づいたら組む。1つの章の数式は、画面の部品を何万個も作るため。 */
const late = new WeakMap<Element, () => void>()
/** 章を入れているあいだに作られた数式なら、後回しにする。後回しにしたら true。 */
export function putOff(view: EditorView, dom: HTMLElement, text: string, draw: () => void): boolean {
  if (!view.dom.classList.contains('is-coming')) return false
  dom.classList.add('is-late')
  dom.textContent = text
  late.set(dom, draw)
  return true
}

type Observed = EditorView & { domObserver: { stop(): void; start(): void } }

export class Near {
  private far = new Set<HTMLElement>()
  private frame = 0
  private sheet: HTMLElement | null = null
  constructor(private readonly view: EditorView) {
    view.dom.addEventListener('focus', this.reseat)
  }

  /** カーソルを置いたあとで、その段落を組んだか。 */
  private stale = false
  /**
   * WebKit は、組んでいない段落にカーソルを置くと、段落の頭に置いたものと覚え、組んだあとも、打った字をそこへ入れる。同じ所に置き直す。
   * 原稿の外で打っているあいだに置き直すと、打つ先が原稿に移ってしまうので、戻ってくるまで待つ。
   */
  private readonly reseat = () => {
    const { view } = this
    const at = getSelection()
    if (!this.stale || view.composing || document.activeElement !== view.dom || !at?.anchorNode || !at.focusNode || !view.dom.contains(at.focusNode)) return
    this.stale = false
    const { anchorNode, anchorOffset, focusNode, focusOffset } = at
    this.quietly(() => at.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset))
  }
  /** カーソルのある段落。見えていなくても、いつ打たれてもよいように組んでおく。 */
  private held(): HTMLElement[] {
    const { selection } = this.view.state
    const doms = [selection.$anchor, selection.$head].map((at) => this.view.nodeDOM(at.depth ? at.before(1) : at.pos))
    return [...new Set(doms)].filter((dom): dom is HTMLElement => dom instanceof HTMLElement && this.far.has(dom))
  }

  /** 編集画面が自分で変えたものと取り違えて、原稿を読み直さないようにする。 */
  private quietly(f: () => void) {
    const { domObserver } = this.view as Observed
    domObserver.stop()
    try {
      f()
    } finally {
      domObserver.start()
    }
  }
  /** 章を入れ替える前に呼ぶ。入れたとたんに全体が組まれるのを防ぐ。 */
  begin(doc: Node) {
    this.far.clear()
    this.stale = false
    this.view.dom.classList.toggle('is-coming', doc.childCount > FEW)
  }
  /** 入れ替えたあと。遠い段落に場所を取らせる。 */
  ready() {
    const { view } = this
    if (!view.dom.classList.contains('is-coming')) return
    const root = getComputedStyle(document.documentElement)
    const size = parseFloat(root.getPropertyValue('--size')) || 17
    const leading = parseFloat(root.getPropertyValue('--leading')) || 1.95
    const chars = Math.max(10, (parseFloat(root.getPropertyValue('--measure')) || size * 36) / size)
    this.quietly(() => {
      view.state.doc.forEach((node, pos) => {
        const dom = view.nodeDOM(pos)
        if (!(dom instanceof HTMLElement)) return
        dom.style.contentVisibility = 'auto'
        dom.style.setProperty('contain-intrinsic-block-size', `auto ${Math.round(guess(node, size, leading, chars))}px`)
        this.far.add(dom)
      })
    })
    view.dom.classList.remove('is-coming')
  }
  /** 画面に近い段落を、ふつうに組む。 */
  update = () => this.around(null)
  /**
   * `dom` へ送る前に呼び、着く所のまわりを先に組む。送っている途中で高さが変わって直すと、滑らかに送る動きがそこで止まり、着かない。
   * まだ組んでいなかった（画面から遠い）なら true。そのあいだの段落は見積もりの高さのままなので、一気に送ること。
   */
  approach(dom: HTMLElement): boolean {
    // 囲みや箇条書きの中の段落なら、それを入れているいちばん外の段落で見る。
    let outer = dom
    while (outer.parentElement && outer.parentElement !== this.view.dom) outer = outer.parentElement
    const far = this.far.has(outer)
    this.around(dom)
    return far
  }
  private around(target: HTMLElement | null) {
    const before = this.far.size
    this.bring(target)
    if (this.far.size !== before) this.released.forEach((f) => f())
    this.reseat()
  }
  private bring(target: HTMLElement | null) {
    cancelAnimationFrame(this.frame)
    this.frame = 0
    const sheet = this.view.dom.closest<HTMLElement>('.sheet')
    if (sheet !== this.sheet) {
      this.sheet?.removeEventListener('scroll', this.soon)
      this.resized.disconnect()
      this.sheet = sheet
      sheet?.addEventListener('scroll', this.soon, { passive: true })
      // 窓を広げると、送らなくても遠い段落が見えてくる。
      if (sheet) this.resized.observe(sheet)
    }
    if (!sheet || !this.far.size) return
    const box = sheet.getBoundingClientRect()
    if (!box.height) return
    const held = this.held()
    // 高さが見積もりと違うと、次の段落が入ってくることがある。落ち着くまで繰り返す。
    for (let i = 0; i < 4; i++) {
      // 送り先が画面の中ほどに来たときに、見える所と、その前後。
      const middle = target?.getBoundingClientRect()
      const from = middle ? middle.top - box.height * (AHEAD + 1) : box.top - box.height * AHEAD
      const to = middle ? middle.bottom + box.height * (AHEAD + 1) : box.bottom + box.height * AHEAD
      const near: HTMLElement[] = i ? [] : [...held]
      let anchor: HTMLElement | null = null
      for (const dom of this.view.dom.children as HTMLCollectionOf<HTMLElement>) {
        const r = dom.getBoundingClientRect()
        if (!anchor && r.bottom > box.top) anchor = dom
        if (r.bottom < from) continue
        if (r.top > to && anchor) break
        if (r.top > to) continue
        if (this.far.has(dom) && !near.includes(dom)) near.push(dom)
      }
      if (!near.length) return
      const was = anchor?.getBoundingClientRect().top
      const caret = getSelection()
      if (near.some((dom) => dom.contains(caret?.anchorNode ?? null) || dom.contains(caret?.focusNode ?? null))) this.stale = true
      this.quietly(() => near.forEach((dom) => this.release(dom)))
      if (anchor && was !== undefined) {
        const by = anchor.getBoundingClientRect().top - was
        if (Math.abs(by) >= 1) sheet.scrollTop += by
      }
    }
  }
  private release(dom: HTMLElement) {
    this.far.delete(dom)
    for (const x of dom.classList.contains('is-late') ? [dom] : dom.querySelectorAll('.is-late')) (x.classList.remove('is-late'), late.get(x)?.(), late.delete(x))
    dom.style.removeProperty('content-visibility')
    dom.style.removeProperty('contain-intrinsic-block-size')
    if (!dom.getAttribute('style')) dom.removeAttribute('style')
  }
  soon = () => {
    this.frame ||= requestAnimationFrame(this.update)
  }
  private readonly resized = new ResizeObserver(() => this.soon())
  isFar = (dom: HTMLElement) => this.far.has(dom)
  /** 文書の `pos` のある段落が、まだ組まれていないか。 */
  isFarAt(pos: number): boolean {
    if (!this.far.size) return false
    const $pos = this.view.state.doc.resolve(pos)
    const dom = this.view.nodeDOM($pos.depth ? $pos.before(1) : pos)
    return dom instanceof HTMLElement && this.far.has(dom)
  }
  /**
   * 文字に色を付ける（`CSS.highlights`）。`draw` は、組んである段落にだけ付けること（`isFarAt`）。段落が近づくたびに、呼び直す。
   * 遠い段落に付けると、WebKit は、そこまですべて組んでしまう。返す関数でやめる。
   */
  color(draw: () => void): () => void {
    draw()
    return this.onRelease(draw)
  }
  /** 遠い段落を組んだら呼ぶ。返す関数でやめる。 */
  onRelease(f: () => void): () => void {
    this.released.add(f)
    return () => void this.released.delete(f)
  }
  private released = new Set<() => void>()
  destroy() {
    cancelAnimationFrame(this.frame)
    this.sheet?.removeEventListener('scroll', this.soon)
    this.resized.disconnect()
    this.view.dom.removeEventListener('focus', this.reseat)
    this.sheet = null
    this.released.clear()
  }
}
