import type { Node } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { findQuote } from '../sidecar/match'
import type { Place } from '../sidecar/types'
import { blockAt, findBlock, flatten, quoteIn, rangeIn } from './flatten'

/** 段落に結んだメモ、根拠、指摘の、いまの場所。編集に合わせて動く。 */
export type Kind = 'note' | 'evidence' | 'finding'

export interface Pin extends Place {
  id: string
  kind: Kind
  from: number
  to: number
  /** 段落か引用が見つからない。 */
  lost: boolean
}

interface State {
  pins: Map<string, Pin>
  active: string | null
  deco: DecorationSet
}

type Action =
  | { type: 'reset'; items: (Place & { id: string; kind: Kind })[] }
  | { type: 'add'; item: Place & { id: string; kind: Kind } }
  | { type: 'remove'; id: string }
  | { type: 'active'; id: string | null }

export const annotations = new PluginKey<State>('annotations')

export function locate(doc: Node, place: Place): { from: number; to: number } | null {
  const hit = findBlock(doc, place.block)
  if (!hit) return null
  if (!place.quote) return { from: hit.pos, to: hit.pos + hit.node.nodeSize }
  const flat = flatten(hit.node, hit.pos)
  const range = findQuote(flat.text, place.quote)
  return range && rangeIn(flat, range.from, range.to)
}

const pinAt = (doc: Node, item: Place & { id: string; kind: Kind }): Pin => {
  const range = locate(doc, item)
  return { ...item, from: range?.from ?? 0, to: range?.to ?? 0, lost: !range }
}

function draw(doc: Node, pins: Map<string, Pin>, active: string | null) {
  const list: Decoration[] = []
  for (const p of pins.values()) {
    if (p.lost) continue
    const attrs = { class: `pin pin-${p.kind}${p.id === active ? ' is-active' : ''}`, 'data-pin': p.id }
    list.push(p.quote ? Decoration.inline(p.from, p.to, attrs) : Decoration.node(p.from, p.to, attrs))
  }
  return DecorationSet.create(doc, list)
}

function follow(pin: Pin, tr: Transaction): Pin {
  if (!pin.lost && pin.quote) {
    const from = tr.mapping.map(pin.from, 1)
    const to = tr.mapping.map(pin.to, -1)
    if (to > from) {
      const block = blockAt(tr.doc, from)
      // 段落が割れて引用がまたがったら、始まりのある段落に残す。
      const end = block ? Math.min(to, block.pos + block.node.nodeSize - (block.node.isLeaf ? 0 : 1)) : to
      if (block && end > from) return { ...pin, from, to: end, block: block.node.attrs.bid ?? pin.block }
    }
  }
  // 段落全体に結んだもの、消えたもの、動いたものは、IDと引用から探し直す。取り消しで戻ったときもここで見つかる。
  return pinAt(tr.doc, pin)
}

export const annotationsPlugin = () =>
  new Plugin<State>({
    key: annotations,
    state: {
      init: () => ({ pins: new Map(), active: null, deco: DecorationSet.empty }),
      apply(tr, old) {
        const action = tr.getMeta(annotations) as Action | undefined
        if (!tr.docChanged && !action) return old
        let { pins, active } = old
        if (tr.docChanged) pins = new Map([...pins].map(([id, p]) => [id, follow(p, tr)]))
        if (action) {
          pins = new Map(action.type === 'reset' ? action.items.map((i) => [i.id, pinAt(tr.doc, i)]) : pins)
          if (action.type === 'add') pins.set(action.item.id, pinAt(tr.doc, action.item))
          if (action.type === 'remove') pins.delete(action.id)
          if (action.type === 'active') active = action.id
        }
        return { pins, active, deco: draw(tr.doc, pins, active) }
      },
    },
    props: { decorations: (state) => annotations.getState(state)?.deco },
  })

/** 保存用に、いまの場所を段落IDと引用に直す。見失ったものは前の値のまま残す。 */
export function currentPlace(state: EditorState, id: string): Place | null {
  const pin = annotations.getState(state)?.pins.get(id)
  if (!pin) return null
  if (pin.lost || !pin.quote) return { block: pin.block, quote: pin.quote }
  const block = blockAt(state.doc, pin.from)
  if (!block) return { block: pin.block, quote: pin.quote }
  return { block: block.node.attrs.bid, quote: quoteIn(flatten(block.node, block.pos), pin.from, pin.to) ?? pin.quote }
}
