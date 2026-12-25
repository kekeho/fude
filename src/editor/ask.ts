import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

/** 帯のボタンから入れて、まだ何も選んでいない `/` か `@`。 */
interface Asked {
  from: number
  to: number
  /** このために段落を作った。 */
  fresh: boolean
  /** 続けて、探す言葉を打った。 */
  typed: boolean
}
const asked = new PluginKey<Asked | null>('asked')

/** 一覧を出すための文字を入れる。 */
export function ask(view: EditorView, char: '/' | '@', fresh = false) {
  const { from } = view.state.selection
  view.dispatch(view.state.tr.insertText(char).setMeta(asked, { from, to: from + 1, fresh, typed: false }))
}

function drop(state: EditorState, { from, to, fresh, typed }: Asked) {
  const tr = state.tr.setMeta(asked, null).setMeta('addToHistory', false)
  if (typed) return tr
  const $from = state.doc.resolve(from)
  const alone = $from.parent.content.size === to - from
  return fresh && alone && $from.depth === 1 && state.doc.childCount > 1 ? tr.delete($from.before(), $from.after()) : tr.delete(from, to)
}

/** 選ぶのをやめた。入れた文字を消す。 */
export function unask(view: EditorView) {
  const now = asked.getState(view.state)
  if (now) view.dispatch(drop(view.state, now))
}

/** 一覧から選ばずに離れたら、入れた文字を残さない。画面のキーボードには Esc がなく、`/` だけの段落が残ってしまうため。 */
export const askPlugin = () =>
  new Plugin<Asked | null>({
    key: asked,
    state: {
      init: () => null,
      apply(tr, value) {
        const next = tr.getMeta(asked) as Asked | null | undefined
        if (next !== undefined) return next
        if (!value || !tr.docChanged) return value
        const [a, b] = [tr.mapping.mapResult(value.from, 1), tr.mapping.mapResult(value.to, -1)]
        return a.deleted || b.deleted || a.pos >= b.pos ? null : { ...value, from: a.pos, to: b.pos, typed: true }
      },
    },
    appendTransaction(_trs, _old, state) {
      const now = asked.getState(state)
      if (!now) return null
      const { $from, from } = state.selection
      const here = $from.sameParent(state.doc.resolve(now.from)) && from >= now.to
      return here ? null : drop(state, now)
    },
    props: {
      handleDOMEvents: {
        blur(view) {
          // 変換を確定させるときなど、一瞬だけ外れることがある。
          setTimeout(() => !view.isDestroyed && !view.hasFocus() && unask(view), 300)
          return false
        },
      },
    },
  })
