import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { INLINE_INSERTS, INSERTS, insertBlock, insertInline } from '../editor/extensions'
import { shortCite } from '../qmd/bib'
import { plainTex } from '../qmd/bibfile'
import { unask } from '../editor/ask'
import { composing, useDesk, useKey } from './hooks'
import { Icon } from './icons'
import { tall, TOUCH } from '../platform/screen'
import { APPLE } from '../platform/keys'
import { t, keys } from '../i18n'

interface Option {
  key: string
  kind: string
  name: string
  more: string
  run: () => void
}

/** `@` で章・節・図表などの参照、`/` で要素や文献メニューを選ぶ。 */
export function SuggestMenu({
  note,
  addReference,
  openReferences,
  editorView,
  editorState,
  onPickFigure,
  onDrawFigure,
  cardMode = false,
}: {
  note?: () => void
  addReference: (query: string) => void
  openReferences: (key?: string) => void
  editorView?: EditorView
  editorState?: EditorState
  onPickFigure?: () => void
  onDrawFigure?: () => void
  cardMode?: boolean
}) {
  const desk = useDesk()
  const { project } = desk
  const view = editorView ?? desk.view
  const state = editorState ?? desk.state
  const { selection } = state
  const [on, setOn] = useState(0)
  const [closed, setClosed] = useState('')
  const [pickingBib, setPickingBib] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)

  const trigger = useMemo(() => {
    const { $from, empty } = selection
    if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC')
    const slash = /^[/／]([^\s/]*)$/.exec(before)
    if (slash) return { kind: 'insert' as const, query: slash[1], from: $from.start(), to: $from.pos }
    // 文の切れ目や空白のあとの `/` では、文の中に入れるものを出す。「1.5/2」や「./src」では出さない。
    const mid = /(?:[。．、，」』）]|[\s\u3000])[/／]([^\s/／。、]*)$/.exec(before)
    if (mid) return { kind: 'inline' as const, query: mid[1], from: $from.pos - mid[1].length - 1, to: $from.pos }
    const at = /(?:^|[^\w@＠])[@＠]([^\s@＠\uFFFC。．，、；;:（）()[\]「」]*)$/.exec(before)
    return at ? { kind: 'ref' as const, query: at[1], from: $from.pos - at[1].length - 1, to: $from.pos } : null
  }, [selection])

  const options = useMemo((): Option[] => {
    if (!trigger) return []
    const q = trigger.query.toLowerCase()
    const hit = (...words: string[]) => words.some((w) => w.toLowerCase().includes(q))
    const openBibPicker = () => {
      const pos = trigger.from
      view.dispatch(state.tr.delete(trigger.from, trigger.to))
      setPickingBib(pos)
    }
    if (trigger.kind === 'inline') {
      const inlines = INLINE_INSERTS.filter((i) => (!i.onlyWhenTyped || q.length > 0) && hit(i.key, i.name, t(i.name), i.words)).map((i) => ({ key: i.key, kind: '', name: t(i.name), more: '', run: () => insertInline(view, i.key, trigger.from, trigger.to) }))
      const bib = { key: 'bib', kind: '', name: t('文献'), more: '', words: 'ぶんけん いんよう bib cite ref literature', run: openBibPicker }
      return [...inlines, ...(hit(bib.name, bib.words) ? [bib] : [])]
    }
    if (trigger.kind === 'insert') {
      const blocks = INSERTS.filter((i) => (!i.onlyWhenTyped || q.length > 0) && hit(i.key, i.name, t(i.name), i.words, i.key === 'draw' ? t('画像') : ''))
        .sort((a, b) => {
          const exactA = a.name.toLowerCase() === q || t(a.name).toLowerCase() === q ? 0 : 1
          const exactB = b.name.toLowerCase() === q || t(b.name).toLowerCase() === q ? 0 : 1
          return exactA - exactB
        })
        .map((i) => ({
        key: i.key,
        kind: '',
        name: t(i.name),
        more: i.key === 'draw' ? t('作図ツール') : i.key === 'figure' ? t('ファイルを選ぶ') : '',
        run:
          i.key === 'draw' || i.key === 'figure'
            ? () => (
                view.dispatch(state.tr.delete(trigger.from, trigger.to)),
                i.key === 'draw'
                  ? cardMode && onDrawFigure
                    ? onDrawFigure()
                    : void desk.drawFigure()
                  : cardMode && onPickFigure
                    ? onPickFigure()
                    : desk.pickFigure()
              )
            : () => insertBlock(view, i.key, trigger.from, trigger.to),
      }))
      const others = [
        { key: 'bib', kind: '', name: t('文献'), more: '', words: 'ぶんけん いんよう bib cite literature', run: openBibPicker },
        { key: '@', kind: '', name: t('参照'), more: '@', words: 'さんしょう ref', run: () => view.dispatch(state.tr.insertText('@', trigger.from, trigger.to)) },
        { key: 'refs', kind: '', name: t('文献一覧を開く'), more: '', words: 'ぶんけん いちらん かんり bib ref references list literature', run: () => (view.dispatch(state.tr.delete(trigger.from, trigger.to)), openReferences()) },
        ...(!cardMode && note ? [{ key: 'note', kind: '', name: t('この節にメモを追加'), more: TOUCH ? '' : keys('⇧⌘M'), words: 'めも memo note', run: () => (view.dispatch(state.tr.delete(trigger.from, trigger.to)), note()) }] : []),
      ]
      return [...blocks, ...others.filter((o) => hit(o.name, o.words))]
    }
    // `[@` と打っていたら、括弧ごと置き換える。
    const { parent } = selection.$from
    const [a, b] = [trigger.from - selection.$from.start(), trigger.to - selection.$from.start()]
    const wrapped = a > 0 && parent.textBetween(a - 1, a, '', '\uFFFC') === '['
    const closed = wrapped && b < parent.content.size && parent.textBetween(b, b + 1, '', '\uFFFC') === ']'
    const insert = (key: string) => () => {
      view.dispatch(state.tr.replaceWith(trigger.from - (wrapped ? 1 : 0), trigger.to + (closed ? 1 : 0), state.schema.node('cite', { raw: `[@${key}]` })))
      view.focus()
    }
    return [...project.labels.values()]
      .filter((l) => hit(l.label, l.title, l.kind))
      .slice(0, 40)
      .map((l): Option => ({ key: l.label, kind: l.kind, name: l.title || l.label, more: l.path === desk.path ? l.label : project.title(l.path), run: insert(l.label) }))
  }, [trigger, project, project.version, desk.path, state, view, note, openReferences])

  const id = trigger ? `${trigger.kind}:${trigger.from}` : ''
  const open = pickingBib === null && !!trigger && options.length > 0 && closed !== id && view.hasFocus() && !view.composing
  useEffect(() => setOn(0), [id, trigger?.query])
  useEffect(() => {
    if (!trigger) setClosed('')
  }, [trigger])
  useEffect(() => setPickingBib(null), [desk.path])

  useKey((e) => {
    if (!open || e.metaKey) return
    const emacs = APPLE && e.ctrlKey && !e.altKey && !e.shiftKey
    const key = e.key.toLowerCase()
    if (emacs && key === 'n') setOn((on + 1) % options.length)
    else if (emacs && key === 'p') setOn((on - 1 + options.length) % options.length)
    else if (e.ctrlKey) return
    else if (e.key === 'ArrowDown') setOn((on + 1) % options.length)
    else if (e.key === 'ArrowUp') setOn((on - 1 + options.length) % options.length)
    else if (e.key === 'Enter' || e.key === 'Tab') options[on]?.run()
    else if (e.key === 'Escape') (setClosed(id), unask(view))
    else return
    e.preventDefault()
    e.stopPropagation()
  }, true)

  const [at, setAt] = useState({ left: 0, top: 0 })
  useLayoutEffect(() => {
    if (!open || !box.current) return
    const place = () => {
      const c = view.coordsAtPos(trigger.from)
      const b = box.current!.getBoundingClientRect()
      setAt({ left: Math.min(c.left, innerWidth - b.width - 12), top: c.bottom + 6 + b.height < tall() ? c.bottom + 6 : c.top - b.height - 6 })
    }
    place()
    box.current.querySelector('.is-on')?.scrollIntoView({ block: 'nearest' })
    // 原稿が動いたら、打っている所に付いていく。
    const sheet = view.dom.closest('.sheet')
    sheet?.addEventListener('scroll', place, { passive: true })
    return () => sheet?.removeEventListener('scroll', place)
  }, [open, on, options.length, trigger?.from, view])

  if (pickingBib !== null) {
    return (
      <CitePicker
        pos={pickingBib}
        view={view}
        cardMode={cardMode}
        close={(focus = true) => (setPickingBib(null), focus && view.focus())}
        add={(query) => (setPickingBib(null), addReference(query))}
      />
    )
  }
  if (!open) return null
  return (
    <div ref={box} className="float menu" role="listbox" aria-label={trigger.kind === 'ref' ? t('参照') : t('挿入')} style={at}>
      {TOUCH && (
        <button type="button" className="icon close" aria-label={t('閉じる')} onMouseDown={(e) => (e.preventDefault(), setClosed(id), unask(view))}>
          <Icon name="x" />
        </button>
      )}
      {options.map((o, i) => (
        <button
          key={o.key}
          type="button"
          role="option"
          aria-selected={i === on}
          className={i === on ? 'is-on' : ''}
          onMouseMove={() => !TOUCH && i !== on && setOn(i)}
          onMouseDown={(e) => (e.preventDefault(), o.run())}
        >
          {o.kind && <span className="kind">{o.kind}</span>}
          <span className="name">{o.name}</span>
          <span className="more">{o.more}</span>
        </button>
      ))}
    </div>
  )
}

/** `/` の「文献」から開く文献ピッカー。既存の文献を絞り込んで引用するか、その場で検索・追加する。 */
function CitePicker({ pos, view, cardMode, close, add }: { pos: number; view: EditorView; cardMode: boolean; close: (focus?: boolean) => void; add: (query: string) => void }) {
  const desk = useDesk()
  const { project } = desk
  const [query, setQuery] = useState('')
  const [on, setOn] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: 0, top: 0 })

  useEffect(() => {
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close(false)
    window.addEventListener('pointerdown', down, true)
    return () => window.removeEventListener('pointerdown', down, true)
  }, [close])

  const options = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const bib = project.bib
      .filter((b) => {
        if (!words.length) return true
        const hay = `${b.key} ${b.title} ${plainTex(b.title)} ${b.author} ${plainTex(b.author)} ${b.year} ${shortCite({ ...b, author: plainTex(b.author) })}`.toLowerCase()
        return words.every((w) => hay.includes(w))
      })
      .slice(0, 40)
      .map((b) => ({
        key: `bib:${b.key}`,
        name: plainTex(b.title) || b.key,
        more: shortCite({ ...b, author: plainTex(b.author) }),
        run: () => {
          if (cardMode) {
            const { from, to } = view.state.selection
            view.dispatch(view.state.tr.replaceWith(from, to, view.state.schema.node('cite', { raw: `[@${b.key}]` })).scrollIntoView())
          } else {
            desk.cite(b.key)
          }
          close(true)
        },
      }))
    const trimmed = query.trim()
    const more = {
      key: '+',
      name: trimmed ? t('「{x}」を検索して文献を追加…', { x: trimmed }) : t('文献を追加…'),
      more: '',
      run: () => add(trimmed),
    }
    return [...bib, more]
  }, [project.bib, project.version, query, desk, close, add])

  useEffect(() => setOn(0), [query])
  const active = Math.min(on, options.length - 1)

  useLayoutEffect(() => {
    if (!box.current) return
    const place = () => {
      const safe = Math.min(pos, view.state.doc.content.size)
      const c = view.coordsAtPos(safe)
      const b = box.current!.getBoundingClientRect()
      setAt({ left: Math.min(c.left, innerWidth - b.width - 12), top: c.bottom + 6 + b.height < tall() ? c.bottom + 6 : c.top - b.height - 6 })
    }
    place()
    box.current.querySelector('.is-on')?.scrollIntoView({ block: 'nearest' })
    const sheet = view.dom.closest('.sheet')
    sheet?.addEventListener('scroll', place, { passive: true })
    return () => sheet?.removeEventListener('scroll', place)
  }, [on, options.length, pos, view])

  return (
    <div ref={box} className="float menu cite-picker" role="dialog" aria-label={t('文献を引用')} style={at}>
      <div className="cite-picker-find">
        <Icon name="search" />
        <input
          type="text"
          aria-label={t('文献を絞り込む')}
          placeholder={t('著者、題名、年で絞り込む')}
          spellCheck={false}
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return
            if (e.key === 'ArrowDown') setOn((active + 1) % options.length)
            else if (e.key === 'ArrowUp') setOn((active - 1 + options.length) % options.length)
            else if (e.key === 'Enter' || e.key === 'Tab') options[active]?.run()
            else if (e.key === 'Escape') close(true)
            else return
            e.preventDefault()
            e.stopPropagation()
          }}
        />
      </div>
      <div className="cite-picker-list" role="listbox" aria-label={t('文献')}>
        {options.map((o, i) => (
          <button
            key={o.key}
            type="button"
            role="option"
            aria-selected={i === active}
            className={[i === active && 'is-on', o.key === '+' && options.length > 1 && 'is-sticky'].filter(Boolean).join(' ')}
            onMouseMove={() => !TOUCH && i !== active && setOn(i)}
            onMouseDown={(e) => (e.preventDefault(), o.run())}
          >
            {o.key === '+' && <Icon name="plus" />}
            <span className="name">{o.name}</span>
            <span className="more">{o.more}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
