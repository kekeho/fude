import { cmdKey } from '../platform/keys'
import type { Node, ResolvedPos } from '@tiptap/pm/model'
import { redoDepth } from '@tiptap/pm/history'
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { draftKind } from '../qmd/drafts'
import { isGuide } from './outline'
import { refs } from './render'
import { onTap } from './tap'

/**
 * 書く場所。見出しの下など、まだ段落のない所にも、押せば書けるようにする。
 * 空の段落は原稿に書き出されないので、何も書かずに離れたら画面からも消す。
 */

/** 書くために足して、まだ何も打っていない段落の位置。 */
const room = new PluginKey<number | null>('room')

const isEmpty = (n: Node | null | undefined) => n?.type.name === 'paragraph' && !n.content.size
/** 段落、箇条書き、引用。隙間を押したら、その終わりにカーソルを置けるもの。 */
const isProse = (n: Node) => ['paragraph', 'bulletList', 'orderedList', 'blockquote'].includes(n.type.name)

/** `pos` にあるブロックの直後に、書く場所を作ってカーソルを移す。すぐ下が段落なら、その頭に移る。 */
export function openAfter(view: EditorView, pos: number, fresh = false) {
  if (!view.editable) refs.write()
  const { state } = view
  const block = state.doc.nodeAt(pos)
  if (!block) return false
  const at = pos + block.nodeSize
  const next = state.doc.resolve(at).nodeAfter
  const { tr } = state
  if (!(isEmpty(next) || (!fresh && next?.type.name === 'paragraph'))) {
    tr.insert(at, state.schema.node('paragraph')).setMeta('addToHistory', false).setMeta(room, at)
  }
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView())
  view.focus()
  return true
}

/** カーソルのある、最上位のブロックの位置。 */
const topAt = ($pos: ResolvedPos) => ($pos.depth ? $pos.before(1) : $pos.pos)

/** 見出しの下に、本文がまだないか。下の節がすぐ始まるときは、書かなくてよいものとみなす。 */
function wantsText(doc: Node, index: number): boolean {
  const heading = doc.child(index)
  for (let i = index + 1; i < doc.childCount; i++) {
    const n = doc.child(i)
    if (n.type.name === 'heading') return n.attrs.level <= heading.attrs.level
    if (!isEmpty(n) && !draftKind(n) && !isGuide(n)) return false
  }
  return true
}

// 上の文が増減すると位置がずれる。線は描き直されずに残るので、押したときの位置を使う。
const line = (view: EditorView, getPos: () => number | undefined) => {
  const dom = document.createElement('div')
  dom.className = 'room'
  dom.contentEditable = 'false'
  const open = () => {
    const at = getPos()
    const heading = at === undefined ? null : view.state.doc.resolve(at).nodeBefore
    return !!heading && openAfter(view, at! - heading.nodeSize)
  }
  dom.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    open()
  })
  onTap(dom, open)
  return dom
}

/** 段落の中の、すぐ後ろに句読点か閉じ括弧のある式。段落が変わらなければ、数え直さない。 */
const tights = new WeakMap<Node, { at: number; size: number }[]>()
function tightIn(block: Node): { at: number; size: number }[] {
  let list = tights.get(block)
  if (!list) {
    tights.set(block, (list = []))
    block.forEach((n, at, i) => {
      if (n.type.name === 'mathInline' && /^[,.;:!?)\]}’”、。，．・：；！？）」』】]/.test(block.maybeChild(i + 1)?.text ?? '')) list!.push({ at, size: n.nodeSize })
    })
  }
  return list
}

function drawRooms(doc: Node): DecorationSet {
  const list: Decoration[] = []
  // 式と句読点のあいだで行が変わらないようにする。
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return !node.isLeaf
    for (const { at, size } of tightIn(node)) list.push(Decoration.node(pos + 1 + at, pos + 1 + at + size, { class: 'is-tight' }))
    return false
  })
  doc.forEach((node, pos, index) => {
    if (node.type.name !== 'heading' || !wantsText(doc, index)) return
    const at = pos + node.nodeSize
    const next = doc.maybeChild(index + 1)
    if (isEmpty(next)) list.push(Decoration.node(at, at + next!.nodeSize, { class: 'room' }))
    else list.push(Decoration.widget(at, line, { side: -1, key: `room-${node.attrs.bid}`, stopEvent: () => true, ignoreSelection: true }))
  })
  return DecorationSet.create(doc, list)
}

/** 縦の隙間を押したとき、そのすぐ上にあるブロック。 */
function blockAbove(view: EditorView, parent: Node, start: number, y: number): { node: Node; pos: number; last: boolean } | null {
  let hit: { node: Node; pos: number; last: boolean } | null = null
  parent.forEach((node, offset, index) => {
    const dom = view.nodeDOM(start + offset)
    if (dom instanceof HTMLElement && dom.getBoundingClientRect().bottom <= y) hit = { node, pos: start + offset, last: index === parent.childCount - 1 }
  })
  return hit
}

/** 隙間は、上のブロックのもの。次の見出しの頭には入れない。 */
function clickGap(view: EditorView, event: { target: EventTarget | null; clientY: number }): boolean {
  const target = event.target as HTMLElement
  let parent = view.state.doc
  let start = 0
  if (target !== view.dom) {
    if (!target.matches('.div > .content')) return false
    const pos = view.posAtDOM(target, 0)
    const $pos = view.state.doc.resolve(pos)
    parent = $pos.parent
    start = $pos.start()
  }
  const above = blockAbove(view, parent, start, event.clientY)
  if (!above) return false
  const { node, pos, last } = above
  if (isProse(node) && !(last && parent === view.state.doc && !isEmpty(node))) {
    const end = Selection.near(view.state.doc.resolve(pos + node.nodeSize - 1), -1)
    view.dispatch(view.state.tr.setSelection(end))
    view.focus()
    return true
  }
  return openAfter(view, pos)
}

/** カーソルが離れた空の段落。 */
function left(before: EditorState, state: EditorState): string | null {
  const { $from, empty } = before.selection
  return empty && isEmpty($from.parent) && !before.selection.eq(state.selection) ? $from.parent.attrs.bid : null
}

/** 書かずに離れた空の段落を消す。 */
function sweep(bid: string, state: EditorState): Transaction | null {
  // 位置は変わっているかもしれないので、IDで探す。
  let hit: { pos: number; parent: Node } | null = null
  state.doc.descendants((n, pos, parent) => {
    if (hit || n.isTextblock || n.type.name === 'div') {
      if (n.attrs.bid === bid && isEmpty(n)) hit = { pos, parent: parent! }
      return !hit && n.type.name === 'div'
    }
    return false
  })
  if (!hit) return null
  const { pos, parent } = hit as { pos: number; parent: Node }
  const { from, to } = state.selection
  if (parent.childCount === 1 || (from <= pos + 2 && to >= pos)) return null
  const untouched = room.getState(state) === pos
  // やり直しが残っているあいだは、履歴を書き換えない。
  if (!untouched && redoDepth(state) > 0) return null
  const tr = state.tr.delete(pos, pos + 2)
  return untouched ? tr.setMeta('addToHistory', false) : tr
}

/** 並べた対訳の、もう片方の列へ移る。何も書いていない段落に居たら、消しておく。 */
export function leaveRoom(view: EditorView) {
  const { state } = view
  const { $from, empty } = state.selection
  if (!empty || $from.depth !== 1 || !isEmpty($from.parent) || state.doc.childCount === 1) return
  const pos = $from.before(1)
  const untouched = room.getState(state) === pos
  if (!untouched && redoDepth(state) > 0) return
  const tr = state.tr.delete(pos, pos + 2)
  view.dispatch(untouched ? tr.setMeta('addToHistory', false) : tr)
}

export function roomPlugin() {
  // マウスを押しているあいだに段落を消すと、下の文が指の下で動いて、選ぶ所がずれる。離してから消す。
  let pressed = false
  let waiting: string | null = null
  // 押した所。押しているあいだに画面が動くと、離した所は別の場所になる。文を押したのに、隙間を押したことにしない。
  let origin: EventTarget | null = null
  return new Plugin<number | null>({
    key: room,
    view(view) {
      const down = (e: MouseEvent) => {
        origin = e.target
        pressed = true
        waiting = null
      }
      const up = () => {
        if (!pressed) return
        pressed = false
        const tr = waiting && sweep(waiting, view.state)
        waiting = null
        if (!tr) return
        // 上の段落が消えた分だけ巻いて、押した行を画面の同じ高さに残す。
        const y = () => view.coordsAtPos(view.state.selection.head).top
        const before = y()
        view.dispatch(tr)
        view.dom.closest('.sheet')?.scrollBy({ top: y() - before, behavior: 'instant' })
      }
      view.dom.addEventListener('mousedown', down, true)
      window.addEventListener('mouseup', up)
      const untap = onTap(view.dom, (e) => view.editable && !e.target.closest('.room') && clickGap(view, e))
      return {
        destroy() {
          untap()
          view.dom.removeEventListener('mousedown', down, true)
          window.removeEventListener('mouseup', up)
        },
      }
    },
    state: {
      init: () => null,
      apply(tr, value) {
        const next = tr.getMeta(room) as number | undefined
        if (next !== undefined) return next
        if (value === null || !tr.docChanged) return value
        const { pos, deleted } = tr.mapping.mapResult(value)
        return !deleted && isEmpty(tr.doc.nodeAt(pos)) ? pos : null
      },
    },
    appendTransaction(trs, before, state) {
      const bid = trs.some((t) => t.selectionSet || t.docChanged) ? left(before, state) : null
      if (!bid) return null
      if (!pressed) return sweep(bid, state)
      waiting = bid
      return null
    },
    props: {
      decorations: (() => {
        let drawn: { doc: Node; set: DecorationSet } | null = null
        return ({ doc }: EditorState) => {
          if (drawn?.doc !== doc) drawn = { doc, set: drawRooms(doc) }
          return drawn.set
        }
      })(),
      handleClick: (view, _pos, event) => event.button === 0 && !event.shiftKey && !event.metaKey && event.target === origin && clickGap(view, event),
      handleKeyDown(view, event) {
        if (event.isComposing || event.keyCode === 229) return false
        const { selection, doc } = view.state
        const { $from, $to, empty } = selection
        if (event.key === 'Enter' && cmdKey(event)) return openAfter(view, topAt($to), true)
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !empty) return false
        if (event.key === 'Enter' && isEmpty($from.parent)) {
          // 空の段落を重ねても原稿には残らない。囲みの終わりなら外へ出る。
          if ($from.depth === 1) return doc.childCount > 1
          const box = $from.node(-1)
          if (box.type.name !== 'div' || box.childCount === 1) return false
          return $from.index(-1) === box.childCount - 1 ? openAfter(view, $from.before(-1)) : true
        }
        if (event.key === 'ArrowDown' && $from.depth && view.endOfTextblock('down')) {
          const top = $from.node(1)
          const last = $from.depth === 1 || ($from.index(1) === top.childCount - 1 && $from.after() >= $from.end(1))
          const next = doc.resolve($from.after(1)).nodeAfter
          if ((top.type.name === 'heading' || top.type.name === 'div') && last && (!next || !isProse(next))) return openAfter(view, $from.before(1))
        }
        return false
      },
    },
  })
}
