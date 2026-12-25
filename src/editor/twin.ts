import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * 対訳を並べたときの飾り。まだ訳のない所、原文が変わった段落、いまの段落の相手を示す。
 * 中身（文やボタン）は画面の側（`ui/Twin.tsx`）が `data-slot` の付いた枠に描く。原稿には何も足さない。
 */
export interface TwinDeco {
  /** 段落のあいだの枠。`pos` は最上位の境目。 */
  slots: { key: string; pos: number }[]
  /** 段落に付ける印。 */
  blocks: { from: number; to: number; class: string; hint?: string }[]
}

export const twins = new PluginKey<DecorationSet>('twins')

export const twinPlugin = () =>
  new Plugin<DecorationSet>({
    key: twins,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, old) {
        const next = tr.getMeta(twins) as TwinDeco | undefined
        if (!next) return tr.docChanged ? old.map(tr.mapping, tr.doc) : old
        return DecorationSet.create(tr.doc, [
          ...next.blocks.map((b) => Decoration.node(b.from, b.to, { class: b.class, ...(b.hint && { 'data-placeholder': b.hint }) })),
          ...next.slots.map(({ key, pos }, i) =>
            Decoration.widget(
              pos,
              () => {
                const dom = document.createElement('div')
                dom.className = 'twin-slot'
                dom.contentEditable = 'false'
                dom.dataset.slot = key
                return dom
              },
              // 見出しの下の「書く場所」の線より後ろに、原文の順で並べる。
              { key: `slot-${key}`, side: 1 + i / 1e4, stopEvent: () => true, ignoreSelection: true },
            ),
          ),
        ])
      },
    },
    props: { decorations: (state) => twins.getState(state) },
  })
