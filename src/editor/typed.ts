import { InputRule } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { Node } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { parse, parseInline } from '../qmd/parse'
import { EMPTY_TABLE, readTable, writeTable } from '../qmd/table'
import { AOZORA, readAozora, writeGloss } from '../qmd/ruby'
import { getBookLang } from '../i18n'
import { schema } from './schema'
import { editField } from './field'
import { openAfter } from './room'

/**
 * 手で打った Markdown の記法を、打ち終えた所でその形に変える。
 * 変えないと、書き出すときに「ただの文字」として記号が打ち消され、引用や脚注にならない。
 */

/** 打ち終えた文字が、原稿として読むと1つのもの（引用、脚注など）になるなら、それに替える。 */
const closing = (find: RegExp, kinds: string[]) =>
  new InputRule({
    find,
    handler: ({ state, range, match }) => {
      const [node, ...more] = parseInline(match[0])
      if (!node || more.length || !kinds.includes(node.type)) return null
      state.tr.replaceWith(range.from, range.to, schema.nodeFromJSON(node))
    },
  })

export const inlineRules = [
  // `｜漢字《かんじ》`、`《《文》》`。打ち終えた所で、ルビと圏点にする。
  new InputRule({
    find: new RegExp(`(?:${AOZORA.source})$`, 'u'),
    handler: ({ state, range, match }) => {
      if (getBookLang() !== 'ja' || state.doc.rangeHasMark(range.from, range.to, schema.marks.code)) return null
      // 「`」を打ったあと、まだ閉じていなければ、コードを書いている途中。
      const $from = state.doc.resolve(range.from)
      if ((($from.parent.textBetween(0, $from.parentOffset, undefined, ' ').match(/`/g) ?? []).length) % 2) return null
      state.tr.replaceWith(range.from, range.to, state.schema.node('rawInline', { raw: writeGloss(readAozora(match)) }, undefined, state.doc.resolve(range.to).marks()))
    },
  }),
  closing(/\[[^[\]]*@[^[\]]+\]$/, ['cite']),
  closing(/\^\[[^[\]]+\]$/, ['rawInline']),
  closing(/\[\^[^\s[\]]+\]$/, ['rawInline']),
  closing(/\\index\{[^{}]+\}$/, ['rawInline']),
  // 上付きと下付きは、短い英数字だけ。「3~5個，7~9個」のような範囲を巻き込まないため。`~~取り消し線~~` の途中でも変えない。
  closing(/(?<!~)~[A-Za-z0-9+\-*]{1,8}~$/, ['rawInline']),
  closing(/(?<!\^)\^[A-Za-z0-9+\-*]{1,8}\^$/, ['rawInline']),
]

const plain = (node: Node) => {
  let only = true
  node.forEach((c) => void (only &&= c.isText && !c.marks.length))
  return only ? node.textContent : null
}

/** 段落に、ブロックの記法だけを打って Enter を押したとき。 */
export function enterBlock(view: EditorView): boolean {
  const { state } = view
  const { $from, empty } = state.selection
  const { parent } = $from
  if (!empty || parent.type.name !== 'paragraph' || $from.parentOffset !== parent.content.size || !parent.content.size) return false
  const text = plain(parent)?.trim()
  if (!text) return false
  const [from, to] = [$from.before(), $from.after()]
  const container = $from.node(-1)
  const put = (node: Node) => {
    if (!container.canReplaceWith($from.index(-1), $from.indexAfter(-1), node.type)) return false
    const tr = state.tr.replaceWith(from, to, node)
    if (node.type.name === 'div' || node.type.name === 'codeBlock') tr.setSelection(TextSelection.near(tr.doc.resolve(from + 1)))
    else if (node.isAtom) tr.setSelection(NodeSelection.create(tr.doc, from))
    view.dispatch(tr.scrollIntoView())
    return true
  }
  const fence = /^:{3,}\s*(\{[^{}]+\}|[\w-]+)$/.exec(text)
  if (fence) return put(schema.node('div', { attrs: fence[1] }, [schema.node('paragraph')]))
  const code = /^```([\w{}.+-]*)$/.exec(text)
  if (code && code[1] !== 'pseudocode') return put(schema.node('codeBlock', { info: code[1] }))
  if (text === '$$') return put(schema.node('mathBlock')) && (editField(view, from, 'tex'), true)
  const row = /^\|.+\|$/.test(text) ? readTable(`${text}\n${text.replace(/(\\.)|[^|]/g, (c) => (c.length > 1 ? '--' : '-'))}`) : null
  if (row && row.head.length > 1) {
    const table = { ...EMPTY_TABLE, head: row.head, rows: [row.head.map(() => ''), row.head.map(() => '')], aligns: row.head.map(() => 'left' as const), dashes: row.head.map(() => 3) }
    return put(schema.node('rawBlock', { text: writeTable(table) })) && (editField(view, from, 'text', [1, 0]), true)
  }
  if (!/^(!\[|<!--|<\w|-{3,}$|\*{3,}$|_{3,}$|\{\{<)/.test(text)) return false
  const blocks = (parse(text).doc.content ?? []).filter((n) => n.type !== 'frontmatter')
  if (blocks.length !== 1 || !['figure', 'rawBlock', 'horizontalRule'].includes(blocks[0].type)) return false
  if (!put(schema.nodeFromJSON(blocks[0]))) return false
  // 説明は、もう打ってある。図や線の下から続ける。
  openAfter(view, from)
  return true
}

const ATTRS = /\s*(\{(?:\s*(?:[#.][\w:.-]+|-|[\w-]+=(?:"[^"]*"|[^\s"{}]+)))+\s*\})$/
/** 見出しの後ろに `{#sec-name}` と打ったら、見出しから離れたときにラベルにする。 */
export const headingAttrsPlugin = () =>
  new Plugin({
    key: new PluginKey('headingAttrs'),
    appendTransaction(_trs, old, state) {
      if (old.selection.eq(state.selection) && old.doc.eq(state.doc)) return null
      const here = state.selection.$from.depth ? state.selection.$from.before(1) : -1
      let { tr } = state
      let changed = false
      state.doc.forEach((node, pos) => {
        if (node.type.name !== 'heading' || node.attrs.attrs || pos === here) return
        const last = node.lastChild
        const m = last?.isText && !last.marks.length ? ATTRS.exec(last.text!) : null
        if (!m || m[0].length === node.content.size) return
        const at = tr.mapping.map(pos)
        const end = at + 1 + node.content.size
        tr = tr.delete(end - m[0].length, end).setNodeMarkup(at, undefined, { ...node.attrs, attrs: m[1] })
        changed = true
      })
      return changed ? tr : null
    },
  })
