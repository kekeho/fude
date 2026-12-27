import { Extension, InputRule, Node as TiptapNode, markInputRule, textblockTypeInputRule, wrappingInputRule, type AnyExtension } from '@tiptap/core'
import { dropCursor } from '@tiptap/pm/dropcursor'
import { gapCursor } from '@tiptap/pm/gapcursor'
import { history, redo, undo } from '@tiptap/pm/history'
import { Fragment, Slice, type Node, type NodeType } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { isBlockType, isUnnamed, retype, typeName } from '../qmd/attrs'
import { parse, type Json } from '../qmd/parse'
import { inlineToQmd, toQmd } from '../qmd/serialize'
import { EMPTY_TABLE, writeTable } from '../qmd/table'
import { annotationsPlugin } from './annotations'
import { editField, field, fieldPlugin } from './field'
import { idPlugin } from './idPlugin'
import { joinListsPlugin } from './joinLists'
import { askPlugin } from './ask'
import { twinPlugin } from './twin'
import { pastedPlugin } from './pasted'
import { openAfter, roomPlugin } from './room'
import { steadyPlugin } from './steady'
import { enterBlock, headingAttrsPlugin, inlineRules } from './typed'
import { base } from './schema'
import { views } from './views'
import { fromAozora } from '../qmd/ruby'
import { getBookLang, t } from '../i18n'

/** いまいる段落に印を付ける（Zen でほかを薄くするのに使う）。空の文書には書き出しの案内を出す。 */
const herePlugin = () =>
  new Plugin({
    key: new PluginKey('here'),
    props: {
      decorations({ doc, selection }) {
        const first = doc.firstChild
        if (doc.childCount === 1 && first?.type.name === 'paragraph' && !first.content.size) {
          return DecorationSet.create(doc, [Decoration.node(0, first.nodeSize, { class: 'is-here is-blank', 'data-placeholder': t('ここに本文を入力') })])
        }
        const list: Decoration[] = []
        doc.nodesBetween(selection.from, Math.max(selection.to, selection.from), (node, pos, parent) => {
          if (parent !== doc) return false
          list.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-here' }))
          return false
        })
        return DecorationSet.create(doc, list)
      },
    },
  })

const inlineOnly = (slice: Slice) => slice.content.childCount === 1 && !!slice.content.firstChild?.isTextblock

/** 書き写しと貼り付けは、原稿の書き方（Markdown）で行う。 */
const clipboardPlugin = () =>
  new Plugin({
    props: {
      clipboardTextSerializer(slice) {
        const first = slice.content.firstChild
        if (!first) return ''
        if (first.isInline || (inlineOnly(slice) && slice.openStart > 0)) {
          const holder = first.isInline ? (slice.content.toJSON() as Json[]) : ((first.toJSON() as Json).content ?? [])
          return inlineToQmd(holder)
        }
        const nodes: Node[] = []
        slice.content.forEach((n) => void nodes.push(n))
        const { schema } = first.type
        const blocks = nodes.flatMap((n) => (n.type.name === 'listItem' ? [schema.node('bulletList', null, [n])] : [n]))
        return toQmd(schema.node('doc', null, blocks))
      },
      clipboardTextParser(text, $context, plain): Slice {
        const { schema } = $context.doc.type
        const paragraphs = () => text.split(/\n{2,}/).map((t) => schema.node('paragraph', null, t ? [schema.text(t.replace(/\n/g, ' '))] : []))
        let nodes: Node[]
        if (plain) nodes = paragraphs()
        else {
          // 投稿サイトや青空文庫の書き方の原稿からは、ルビも一緒に移す。
          const content = parse(getBookLang() === 'ja' ? fromAozora(text) : text).doc.content!.filter((n) => n.type !== 'frontmatter')
          nodes = content.map((n) => schema.nodeFromJSON(n))
        }
        const open = nodes.length && nodes[0].type.name === 'paragraph' ? 1 : 0
        const close = nodes.length && nodes.at(-1)!.type.name === 'paragraph' ? 1 : 0
        return new Slice(Fragment.fromArray(nodes), open, close)
      },
    },
  })

const PSEUDO = `#| label: alg-

\\begin{algorithm}
\\caption{}
\\begin{algorithmic}
\\Procedure{Name}{$x$}
  \\State $y \\gets x$
\\EndProcedure
\\end{algorithmic}
\\end{algorithm}`

export interface Insert {
  key: string
  name: string
  /** 検索用のローマ字や、前の版での名前など */
  words: string
  /** `/` だけでは一覧に出さず、検索語を打ったときだけ候補に出す。 */
  onlyWhenTyped?: boolean
}

/** 行の頭の `/` で出る一覧。どの本でも使うものを先に、学術書のものを後に置く。 */
export const INSERTS: Insert[] = [
  { key: 'h2', name: '見出し', words: 'midashi heading h2 ##' },
  { key: 'h3', name: '小見出し', words: 'komidashi midashi subheading h3 ###' },
  { key: 'ul', name: '箇条書き', words: 'kajougaki bullet list' },
  { key: 'ol', name: '番号付きリスト', words: 'bangou risuto numbered list' },
  { key: 'quote', name: '引用|文章', words: 'inyou quote' },
  { key: 'table', name: '表', words: 'hyou table' },
  { key: 'draw', name: '図を描く', words: 'zu wo kaku gazou figure image draw diagram' },
  { key: 'figure', name: '画像', words: 'gazou zu shashin figure image photo svg png' },
  { key: 'callout-note', name: 'ノート', words: 'nooto note hosoku 補足 callout koramu' },
  { key: 'callout-tip', name: 'ヒント', words: 'hinto tip callout' },
  { key: 'callout-warning', name: '警告', words: 'keikoku warning chuui 注意 callout' },
  { key: 'hr', name: '区切り線', words: 'kugiri sen rule line divider hr' },
  { key: 'math', name: '数式', words: 'suushiki math equation' },
  { key: 'code', name: 'コード', words: 'koodo code' },
  { key: 'pseudocode', name: '擬似コード', words: 'gijikoodo algorithm pseudocode' },
  { key: 'def', name: '定義', words: 'teigi definition' },
  { key: 'thm', name: '定理', words: 'teiri theorem' },
  { key: 'lem', name: '補題', words: 'hodai lemma' },
  { key: 'cor', name: '系', words: 'kei corollary' },
  { key: 'prp', name: '命題', words: 'meidai proposition' },
  { key: 'proof', name: '証明', words: 'shoumei proof' },
  { key: 'exm', name: '例', words: 'rei example' },
  { key: 'exr', name: '練習', words: 'renshuu enshuu 演習 exercise' },
  { key: 'chem', name: '化学式', words: 'kagakushiki kagaku chem ce mhchem formula', onlyWhenTyped: true },
  { key: 'qty', name: '単位付きの数値', words: 'tani suuchi unit qty siunitx', onlyWhenTyped: true },
  { key: 'raw', name: 'Markdown ソース', words: 'genbun raw soosu source html' },
]

/** 囲みの種類。`/` の一覧にあるものと、いまの種類。 */
export const blockTypes = (now: string): { key: string; name: string }[] => {
  const all = INSERTS.filter((i) => isBlockType(i.key))
  return all.some((i) => i.key === now) ? all : [{ key: now, name: typeName(now) }, ...all]
}

/** 文の途中の `/` で出る一覧。 */
export const INLINE_INSERTS: Insert[] = [
  { key: 'footnote', name: '脚注', words: 'kyakuchuu chuu footnote' },
  { key: 'mathInline', name: '文中の数式', words: 'suushiki math inline' },
  { key: 'chemInline', name: '文中の化学式', words: 'kagakushiki kagaku chem ce mhchem formula', onlyWhenTyped: true },
  { key: 'qtyInline', name: '単位付きの数値', words: 'tani suuchi unit qty siunitx', onlyWhenTyped: true },
]
export function insertInline(view: EditorView, key: string, from: number, to: number) {
  const { schema } = view.state
  const node =
    key === 'footnote'
      ? schema.node('rawInline', { raw: '^[]' })
      : key === 'chemInline'
        ? schema.node('mathInline', { tex: '\\ce{}' })
        : key === 'qtyInline'
          ? schema.node('mathInline', { tex: '\\qty{}{}' })
          : schema.node('mathInline')
  view.dispatch(view.state.tr.replaceWith(from, to, node))
  editField(view, from, key === 'footnote' ? 'raw' : 'tex')
}

/** カーソルのある段落を置き換えて、ブロックを入れる。 */
export function insertBlock(view: EditorView, key: string, from: number, to: number) {
  const { state } = view
  const { schema } = state
  const paragraph = schema.node('paragraph')
  const make = (): { node: Node; edit: string | null } => {
    switch (key) {
      case 'math':
        return { node: schema.node('mathBlock'), edit: 'tex' }
      case 'chem':
        return { node: schema.node('mathBlock', { tex: '\\ce{}' }), edit: 'tex' }
      case 'qty':
        return { node: schema.node('mathBlock', { tex: '\\qty{}{}' }), edit: 'tex' }
      case 'pseudocode':
        return { node: schema.node('pseudocode', { text: PSEUDO }), edit: 'text' }
      case 'code':
        return { node: schema.node('codeBlock'), edit: null }
      case 'figure':
        return { node: schema.node('figure', { attrs: '{#fig-}' }), edit: 'src' }
      case 'table':
        return { node: schema.node('rawBlock', { text: writeTable(EMPTY_TABLE) }), edit: 'text' }
      case 'raw':
        return { node: schema.node('rawBlock', { text: '' }), edit: 'text' }
      case 'h2':
      case 'h3':
        return { node: schema.node('heading', { level: Number(key[1]) }), edit: null }
      case 'ul':
      case 'ol':
        return { node: schema.node(key === 'ul' ? 'bulletList' : 'orderedList', null, [schema.node('listItem', null, [paragraph])]), edit: null }
      case 'quote':
        return { node: schema.node('blockquote', null, [paragraph]), edit: null }
      case 'hr':
        return { node: schema.node('horizontalRule'), edit: null }
      default: {
        const attrs = retype('', key)
        return { node: schema.node('div', { attrs }, [paragraph]), edit: isUnnamed(attrs) ? 'attrs' : null }
      }
    }
  }
  const { node, edit } = make()
  const tr = state.tr.delete(from, to)
  const $at = tr.doc.resolve(from)
  const empty = $at.parent.type.name === 'paragraph' && !$at.parent.content.size
  const start = empty ? $at.before() : $at.after()
  tr.replaceWith(start, empty ? $at.after() : start, node)
  if (!node.isAtom) tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)))
  if (key === 'hr') return void (view.dispatch(tr), openAfter(view, start))
  view.dispatch(tr.scrollIntoView())
  if (edit) editField(view, start, edit, key === 'table' ? [0, 0] : undefined)
  else view.focus()
}

/** 図を、`pos` のある段落の後ろに入れる変更と、図の場所。空の段落なら置き換える。続けて説明を書けるように、説明にカーソルを置く。 */
export function figureAt(state: EditorState, src: string, label: string, pos: number) {
  const $at = state.doc.resolve(Math.min(pos, state.doc.content.size))
  const node = state.schema.node('figure', { src, attrs: `{#${label}}` })
  const inText = $at.parent.isTextblock
  const empty = inText && $at.parent.type.name === 'paragraph' && !$at.parent.content.size
  const start = empty ? $at.before() : inText ? $at.after() : $at.pos
  const tr = state.tr.replaceWith(start, empty ? $at.after() : start, node)
  return { tr: tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1))).scrollIntoView(), start }
}

export function insertFigure(view: EditorView, src: string, label: string, pos: number) {
  const { tr, start } = figureAt(view.state, src, label, pos)
  view.dispatch(tr)
  return start
}

export function insertInlineMath(view: EditorView) {
  const { state } = view
  const { from, to } = state.selection
  if (!state.selection.$from.parent.inlineContent || state.selection.$from.parent.type.spec.code) return false
  const tex = state.doc.textBetween(from, to)
  view.dispatch(state.tr.replaceWith(from, to, state.schema.node('mathInline', { tex })))
  editField(view, from, 'tex')
  return true
}

const atomRule = (find: RegExp, type: (s: EditorState) => NodeType, attrs: (m: string[]) => Record<string, unknown>) =>
  new InputRule({
    find,
    handler: ({ state, range, match }) => void state.tr.replaceWith(range.from, range.to, type(state).create(attrs(match))),
  })

/** カード内エディタが空のときだけ案内を出す。 */
const cardPlaceholderPlugin = () =>
  new Plugin({
    key: new PluginKey('cardPlaceholder'),
    props: {
      decorations({ doc }) {
        const first = doc.firstChild
        if (doc.childCount === 1 && first?.type.name === 'paragraph' && !first.content.size) {
          return DecorationSet.create(doc, [Decoration.node(0, first.nodeSize, { class: 'is-blank', 'data-placeholder': t('ここに書く…') })])
        }
        return DecorationSet.empty
      },
    },
  })

const sharedInputRules = (editor: { schema: EditorState['schema']; view: EditorView; chain: () => any }) => {
  const { nodes, marks } = editor.schema
  return [
    textblockTypeInputRule({ find: /^([#＃]{1,6})[\s\u3000]$/, type: nodes.heading, getAttributes: (m) => ({ level: m[1].length }) }),
    wrappingInputRule({ find: /^\s*[-+*]\s$/, type: nodes.bulletList }),
    wrappingInputRule({ find: /^(\d+)\.\s$/, type: nodes.orderedList, getAttributes: (m) => ({ start: Number(m[1]) }), joinPredicate: (m, n) => n.childCount + n.attrs.start === Number(m[1]) }),
    wrappingInputRule({ find: /^\s*>\s$/, type: nodes.blockquote }),
    new InputRule({
      find: /^```([\w{}.+-]*)\s$/,
      handler: ({ range, match }) => {
        const view = editor.view
        if (match[1] === 'pseudocode') return void queueMicrotask(() => insertBlock(view, 'pseudocode', range.from, range.from + match[0].length - 1))
        editor.chain().deleteRange(range).setNode('codeBlock', { info: match[1] }).run()
      },
    }),
    new InputRule({
      find: /^\$\$\s$/,
      handler: ({ range }) => void queueMicrotask(() => insertBlock(editor.view, 'math', range.from, range.from + 2)),
    }),
    atomRule(/(?<![\\$])\$([^\s$](?:[^$]*[^\s$])?)\$$/, (s) => s.schema.nodes.mathInline, (m) => ({ tex: m[1] })),
    new InputRule({
      find: /(?<!!)\[([^[\]]+)\]\(([^()\s]+)\)$/,
      handler: ({ state, range, match }) => {
        state.tr.replaceWith(range.from, range.to, state.schema.text(match[1], [marks.link.create({ href: match[2] })])).removeStoredMark(marks.link)
      },
    }),
    markInputRule({ find: /\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/, type: marks.bold }),
    markInputRule({ find: /(?<!\*)\*([^\s*](?:[^*]*[^\s*])?)\*$/, type: marks.italic }),
    markInputRule({ find: /~~([^\s~](?:[^~]*[^\s~])?)~~$/, type: marks.strike }),
    markInputRule({ find: /`([^`]+)`$/, type: marks.code }),
    ...inlineRules,
  ]
}

const sharedKeyboardShortcuts = (e: any) => {
  const inside = (name: string) => e.isActive(name)
  const level = (n: number) => () => e.commands.setNode('heading', { level: n })
  return {
    'Mod-b': () => e.commands.toggleMark('bold'),
    'Mod-i': () => e.commands.toggleMark('italic'),
    'Mod-e': () => e.commands.toggleMark('code'),
    'Mod-z': () => undo(e.state, e.view.dispatch),
    'Shift-Mod-z': () => redo(e.state, e.view.dispatch),
    'Mod-Alt-0': () => e.commands.setNode('paragraph'),
    'Mod-Alt-1': level(1),
    'Mod-Alt-2': level(2),
    'Mod-Alt-3': level(3),
    'Mod-Alt-4': level(4),
    'Ctrl-m': () => insertInlineMath(e.view),
    Tab: () => (inside('codeBlock') ? e.commands.insertContent('  ') : inside('listItem') ? (e.commands.sinkListItem('listItem'), true) : false),
    'Shift-Tab': () => inside('listItem') && (e.commands.liftListItem('listItem'), true),
    Enter: () => {
      const { $from } = e.state.selection
      if ($from.parent.textContent === '```pseudocode') return void insertBlock(e.view, 'pseudocode', $from.start(), $from.end()), true
      if (enterBlock(e.view)) return true
      if ($from.parent.type.name === 'figure') {
        const at = $from.after()
        e.view.dispatch(e.state.tr.insert(at, e.schema.node('paragraph')))
        return e.commands.setTextSelection(at + 1)
      }
      return $from.node(-1)?.type.name === 'listItem' && e.commands.splitListItem('listItem')
    },
    'Shift-Enter': () => !inside('codeBlock') && e.commands.insertContent({ type: 'hardBreak' }),
  }
}

const Writing = Extension.create({
  name: 'writing',
  addProseMirrorPlugins: () => [
    fieldPlugin(),
    idPlugin(),
    joinListsPlugin(),
    annotationsPlugin(),
    herePlugin(),
    roomPlugin(),
    steadyPlugin(),
    askPlugin(),
    twinPlugin(),
    clipboardPlugin(),
    pastedPlugin(),
    headingAttrsPlugin(),
    history({ newGroupDelay: 600 }),
    nativeUndoPlugin(),
    dropCursor({ class: 'drop-cursor', width: 2 }),
    gapCursor(),
  ],
  addInputRules() {
    return sharedInputRules(this.editor)
  },
  addKeyboardShortcuts() {
    return sharedKeyboardShortcuts(this.editor)
  },
})

const CardWriting = Extension.create({
  name: 'cardWriting',
  addProseMirrorPlugins: () => [
    fieldPlugin(),
    joinListsPlugin(),
    cardPlaceholderPlugin(),
    askPlugin(),
    clipboardPlugin(),
    pastedPlugin(),
    headingAttrsPlugin(),
    history({ newGroupDelay: 600 }),
    nativeUndoPlugin(),
    dropCursor({ class: 'drop-cursor', width: 2 }),
    gapCursor(),
  ],
  addInputRules() {
    return sharedInputRules(this.editor)
  },
  addKeyboardShortcuts() {
    return sharedKeyboardShortcuts(this.editor)
  },
})

/** ブラウザの取り消しが直に届いても、原稿の履歴で受ける。 */
const nativeUndoPlugin = () =>
  new Plugin({
    props: {
      handleDOMEvents: {
        beforeinput(view, e) {
          const run = e.inputType === 'historyUndo' ? undo : e.inputType === 'historyRedo' ? redo : null
          if (!run) return false
          e.preventDefault()
          run(view.state, view.dispatch)
          return true
        },
      },
    },
  })

const baseNodes = (): AnyExtension[] =>
  Object.values(base).map((ext): AnyExtension => {
    const view = views[ext.name]
    if (!view) return ext
    return (ext as TiptapNode).extend({ addNodeView: () => (p) => view(p.node, p.view, p.getPos as () => number | undefined, [], p.innerDecorations) })
  })

/** 表示と操作まで含めた一式。 */
export const extensions = (): AnyExtension[] => [...baseNodes(), Writing]

/** キャンバスのカード内エディタ用。原稿と同じ QMD の表示・入力・`/` コマンドが使える。 */
export const cardExtensions = (): AnyExtension[] => [...baseNodes(), CardWriting]

export const editing = (state: EditorState) => field.getState(state) ?? null
