import { NodeSelection, Plugin, Selection, type EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { APPLE } from '../platform/keys'

/**
 * カーソルを動かしても、打っても、画面を飛ばさない。画面の端まで来たら、要る分だけ送る。
 * WebKit は、カーソルが見えない行に移ると、その行を画面の中央まで送る。描かれる前に元の高さへ戻し、送り直す。
 */

/** 図のような大きなものを選んだとき、1回に送る行数。 */
const STEP = 3
/** 1行ずつ上下に動かすキーと、そのほかの、カーソルを動かすキー。Home と End は、Windows と Linux では行の端へ移る。Mac の ⌃N などは OS の割り当て。 */
const DOWN = ['ArrowDown', '^n']
const UP = ['ArrowUp', '^p']
const SIDE = ['ArrowRight', 'ArrowLeft', 'Home', 'End', '^f', '^b', '^a', '^e']

type Way = 1 | -1 | 0
/** キーで動く向き。上下でなければ 0、カーソルを動かすキーでなければ null。 */
function way(e: KeyboardEvent): Way | null {
  const key = APPLE && e.ctrlKey && !e.metaKey && e.key.length === 1 ? `^${e.key.toLowerCase()}` : e.key
  return DOWN.includes(key) ? 1 : UP.includes(key) ? -1 : SIDE.includes(key) ? 0 : null
}

type Before = { sheet: HTMLElement; top: number; node: Node | null; offset: number; state: EditorState; way: Way | null }

export function steadyPlugin() {
  // 押したものは、もう見えている。図を押しただけで、全体を見せようと画面を送らない。
  let pressed = false
  return new Plugin({
    props: { handleScrollToSelection: (view) => pressed && view.state.selection instanceof NodeSelection },
    view(view) {
      let before: Before | null = null
      let frame = 0
      /** 組まれて高さが変わるのを待って、合わせ直すところ。 */
      let later = 0
      const soon = new MessageChannel()
      soon.port1.onmessage = () => settle()
      const arm = (to: Way | null) => {
        const sheet = view.dom.closest<HTMLElement>('.sheet')
        // 描くより速く次が来たら、最初の高さから数える。
        if (!sheet || before) return
        const caret = getSelection()
        cancelAnimationFrame(later)
        before = { sheet, top: sheet.scrollTop, node: caret?.focusNode ?? null, offset: caret?.focusOffset ?? 0, state: view.state, way: to }
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(settle)
        // 飛ぶのは、キーを受けたその場でだけ。すぐに見て、あとからほかの理由で動いた画面は、戻さない。
        soon.port2.postMessage(0)
      }
      const settle = () => {
        cancelAnimationFrame(frame)
        if (!before) return
        const { sheet, top, node, offset, state, way } = before
        before = null
        const caret = getSelection()
        if (view.isDestroyed || !caret?.focusNode || !view.dom.contains(caret.focusNode)) return
        // 候補の一覧で選んでいるときなど、カーソルが動いていなければ、何もしない。
        if (caret.focusNode === node && caret.focusOffset === offset && view.state.selection.eq(state.selection) && view.state.doc === state.doc) return
        if (!way && sheet.scrollTop === top) return
        if (sheet.scrollTop !== top) sheet.scrollTop = top
        const by = beyond(view, sheet, way)
        if (!by) return
        sheet.scrollTop += by
        // 遠い段落は見積もりの高さで置いてある（near.ts）。組まれて高さが変わったら、合わせ直す。
        if (Math.abs(by) > sheet.clientHeight) later = requestAnimationFrame(() => again(sheet, 3))
      }
      const again = (sheet: HTMLElement, times: number) => {
        if (view.isDestroyed) return
        sheet.scrollTop += beyond(view, sheet, null)
        if (times > 1) later = requestAnimationFrame(() => again(sheet, times - 1))
      }
      const key = (e: KeyboardEvent) => {
        const to = way(e)
        if (to === null || e.target !== view.dom) return
        const sheet = view.dom.closest<HTMLElement>('.sheet')
        const plain = !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || e.keyCode === 229)
        if (sheet && to && plain && through(view, sheet, to)) {
          e.preventDefault()
          return e.stopImmediatePropagation()
        }
        arm(to)
      }
      const input = () => arm(null)
      // 自分で送り始めたら、カーソルの所へ引き戻さない。忙しくて後始末がまだなら、送る前に済ませる。あとに回すと、自分で送った分まで戻してしまう。
      const leave = () => {
        settle()
        cancelAnimationFrame(later)
      }
      const down = () => void (pressed = true)
      const up = () => void (pressed = false)
      // 並べた対訳が、飛んだ先に合わせて動く前に直す。
      const scrolled = (e: Event) => void (before && e.target === before.sheet && settle())
      view.dom.addEventListener('keydown', key, true)
      view.dom.addEventListener('beforeinput', input, true)
      view.dom.addEventListener('mousedown', down, true)
      window.addEventListener('mouseup', up)
      document.addEventListener('scroll', scrolled, true)
      for (const type of ['wheel', 'touchmove', 'mousedown']) document.addEventListener(type, leave, { capture: true, passive: true })
      return {
        destroy() {
          cancelAnimationFrame(frame)
          cancelAnimationFrame(later)
          soon.port1.close()
          view.dom.removeEventListener('keydown', key, true)
          view.dom.removeEventListener('beforeinput', input, true)
          view.dom.removeEventListener('mousedown', down, true)
          window.removeEventListener('mouseup', up)
          document.removeEventListener('scroll', scrolled, true)
          for (const type of ['wheel', 'touchmove', 'mousedown']) document.removeEventListener(type, leave, true)
        },
      }
    },
  })
}

const lineOf = (view: EditorView) => parseFloat(getComputedStyle(view.dom).lineHeight) || 30

/** 丸ごと選んでいるもの（図、擬似コード、数式）の、画面での場所。 */
function picked(view: EditorView): DOMRect | null {
  const { selection } = view.state
  const dom = selection instanceof NodeSelection ? view.nodeDOM(selection.from) : null
  return dom instanceof HTMLElement ? dom.getBoundingClientRect() : null
}

/** 選んだものの、進む側の端が見えるまで。一度には、数行しか送らない。 */
function rest(view: EditorView, sheet: HTMLElement, { top, bottom }: DOMRect, way: Way): number {
  const box = sheet.getBoundingClientRect()
  const line = lineOf(view)
  return way > 0 ? Math.min(STEP * line, Math.max(0, bottom + line - box.bottom)) : Math.max(-STEP * line, Math.min(0, top - line - box.top))
}

/** 先にあるものが大きくて、まだ見えていなければ、カーソルは動かさずに、数行だけ送る。送ったら true。 */
function through(view: EditorView, sheet: HTMLElement, way: 1 | -1): boolean {
  return view.state.selection instanceof NodeSelection ? pastPicked(view, sheet, way) : pastPicture(view, sheet, way)
}

/** 画像の向こうの行（キャプションなど）へ移るところ。いまの行が見えているあいだは、少しずつ送る。 */
function pastPicture(view: EditorView, sheet: HTMLElement, way: 1 | -1): boolean {
  const { selection, doc } = view.state
  const { $head, empty } = selection
  if (!empty || !$head.parent.isTextblock) return false
  const next = Selection.findFrom(doc.resolve(way > 0 ? $head.after() : $head.before()), way)
  if (!next || next instanceof NodeSelection) return false
  const box = sheet.getBoundingClientRect()
  const line = lineOf(view)
  const step = STEP * line
  const there = view.coordsAtPos(next.head)
  const need = way > 0 ? there.bottom + line - box.bottom : box.top - (there.top - line)
  if (need <= step) return false
  const here = view.coordsAtPos($head.pos)
  if (way > 0 ? here.top - step < box.top : here.bottom + step > box.bottom) return false
  if (!view.endOfTextblock(way > 0 ? 'down' : 'up')) return false
  const { scrollTop } = sheet
  sheet.scrollTop += way * step
  return sheet.scrollTop !== scrollTop
}

/** 選んでいる図の先がまだ見えていなければ、次へ移らずに、その分だけ送る。 */
function pastPicked(view: EditorView, sheet: HTMLElement, way: 1 | -1): boolean {
  const rect = picked(view)
  const box = sheet.getBoundingClientRect()
  if (!rect || !(view.state.selection as NodeSelection).node.isBlock || rect.bottom <= box.top || rect.top >= box.bottom) return false
  const { scrollTop } = sheet
  sheet.scrollTop += rest(view, sheet, rect, way)
  return sheet.scrollTop !== scrollTop
}

/** カーソルの行と、その先の1行が見えるまでに、あとどれだけ送るか。 */
function beyond(view: EditorView, sheet: HTMLElement, way: Way | null): number {
  const block = picked(view)
  if (block && way) return rest(view, sheet, block, way)
  const caret = getSelection()
  if (!block && !(caret?.focusNode && view.dom.contains(caret.focusNode))) return 0
  const { top, bottom } = block ?? view.coordsAtPos(view.posAtDOM(caret!.focusNode!, caret!.focusOffset))
  const box = sheet.getBoundingClientRect()
  const line = lineOf(view)
  if (top - line < box.top) return top - line - box.top
  return Math.max(0, bottom + line - box.bottom)
}
