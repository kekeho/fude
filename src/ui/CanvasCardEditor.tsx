import { Editor } from '@tiptap/core'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cardExtensions, editing, insertFigure } from '../editor/extensions'
import { schema } from '../editor/schema'
import { getBookLang } from '../i18n'
import { choose } from '../platform/files'
import { cmdKey } from '../platform/keys'
import { parse } from '../qmd/parse'
import { relativePath, resolvePath } from '../qmd/paths'
import { toQmd } from '../qmd/serialize'
import { FieldPopover } from './FieldPopover'
import { composing, useDesk } from './hooks'
import { SuggestMenu } from './SuggestMenu'

export type CardEditorHost = HTMLElement & { __pmView?: EditorView }

function parseToDocJson(qmd: string) {
  if (!qmd.trim()) return { type: 'doc', content: [{ type: 'paragraph' }] }
  const content = (parse(qmd).doc.content ?? []).filter((n) => n.type !== 'frontmatter')
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}

/**
 * キャンバスカード内に埋め込むフル機能の QMD エディタ。
 * 原稿と同じ TipTap/ProseMirror スキーマ・入力規則・`/` コマンド・数式/表/引用ポップオーバーが使える。
 */
export function CanvasCardEditor({
  initialQmd,
  ariaLabel,
  targetFile,
  onCommit,
  addReference,
  openReferences,
}: {
  initialQmd: string
  ariaLabel: string
  /** 挿入する図の相対パスの基準ファイル（段落カードならその章、カードのみなら現在の章）。 */
  targetFile?: string
  onCommit: (qmd: string, byKeyboard: boolean) => void
  addReference?: (query: string) => void
  openReferences?: (key?: string) => void
}) {
  const desk = useDesk()
  const hostRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<Editor | null>(null)
  const committedRef = useRef(false)
  const pickingRef = useRef(false)
  const onCommitRef = useRef(onCommit)
  onCommitRef.current = onCommit
  const [viewState, setViewState] = useState<EditorState | null>(null)

  const finish = (byKeyboard = false) => {
    if (committedRef.current) return
    committedRef.current = true
    const ed = editorRef.current
    const qmd = ed ? toQmd(ed.state.doc).replace(/\n+$/, '') : initialQmd
    onCommitRef.current(qmd, byKeyboard)
  }

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    committedRef.current = false
    const editor = new Editor({
      element: host,
      extensions: cardExtensions(),
      content: parseToDocJson(initialQmd),
      onBeforeCreate: ({ editor: ed }) => {
        ed.schema = schema
        ed.extensionManager.schema = schema
      },
      editorProps: {
        attributes: {
          class: 'manuscript card-manuscript',
          spellcheck: 'false',
          lang: getBookLang(),
          'aria-label': ariaLabel,
          role: 'textbox',
          'aria-multiline': 'true',
        },
        handleKeyDown: (view, e) => {
          if (composing(e)) return false
          if (e.key === 'Enter' && cmdKey(e)) {
            e.preventDefault()
            e.stopPropagation()
            finish(true)
            return true
          }
          if (e.key === 'Escape') {
            // 数式・表ポップオーバーや `/` メニューが開いていれば、そちらに先に閉じさせる。
            if (editing(view.state) || document.querySelector('.float.menu, .float.field, .float.cite-picker')) return false
            e.preventDefault()
            e.stopPropagation()
            finish(true)
            return true
          }
          return false
        },
      },
    })
    editorRef.current = editor
    desk.registerCardView(editor.view, targetFile ?? desk.path)
    ;(host as CardEditorHost).__pmView = editor.view
    setViewState(editor.state)
    editor.on('transaction', () => setViewState(editor.state))
    requestAnimationFrame(() => editor.commands.focus('end'))

    // カード外（かつポップオーバー外）をクリックしたら確定して編集を終える。
    const onPointerDown = (e: PointerEvent) => {
      if (desk.drawing || pickingRef.current) return
      const target = e.target as HTMLElement | null
      if (!target) return
      const card = host.closest('.canvas-card')
      if (card?.contains(target)) return
      if (target.closest('.float, .menu, .field, .cite-picker, .table-field, .dialog, .pulldown')) return
      finish()
    }
    window.addEventListener('pointerdown', onPointerDown, true)

    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      finish()
      delete (host as CardEditorHost).__pmView
      editor.destroy()
      editorRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const baseFile = targetFile ?? desk.path

  useEffect(() => {
    const ed = editorRef.current
    if (ed) desk.registerCardView(ed.view, baseFile)
  }, [desk, baseFile])

  const pickFigure = async () => {
    const ed = editorRef.current
    if (!ed) return
    pickingRef.current = true
    try {
      const [file] = await choose('image/*')
      if (!file || committedRef.current || !editorRef.current) return
      const path = await desk.keepFigure(file, baseFile)
      const cur = editorRef.current
      if (!cur || committedRef.current) return
      const rel = relativePath(baseFile, path)
      const label = desk.figureLabel(path, cur.state.doc)
      insertFigure(cur.view, rel, label, cur.state.selection.from)
      cur.view.focus()
    } finally {
      pickingRef.current = false
    }
  }

  const drawFigure = () => {
    const ed = editorRef.current
    if (!ed) return
    const pos = ed.state.selection.from
    void desk.drawFigure(null, (src, label) => {
      const cur = editorRef.current
      if (!cur) return
      const resolved = resolvePath(desk.path, src)
      const rel = resolved ? relativePath(baseFile, resolved) : src
      insertFigure(cur.view, rel, label, Math.min(pos, cur.state.doc.content.size))
      cur.view.focus()
    })
  }

  const noop = () => {}
  const addRef = addReference ?? noop
  const openRefs = openReferences ?? noop
  const view = editorRef.current?.view

  return (
    <>
      <div
        ref={hostRef}
        className="canvas-card-prosemirror canvas-card-editor"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      />
      {view &&
        viewState &&
        createPortal(
          <>
            <SuggestMenu
              cardMode
              editorView={view}
              editorState={viewState}
              onPickFigure={() => void pickFigure()}
              onDrawFigure={drawFigure}
              addReference={addRef}
              openReferences={openRefs}
            />
            <FieldPopover editorView={view} editorState={viewState} addReference={addRef} openReferences={openRefs} />
          </>,
          document.body,
        )}
    </>
  )
}
