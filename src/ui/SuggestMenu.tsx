import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { INLINE_INSERTS, INSERTS, insertBlock, insertInline } from '../editor/extensions'
import { shortCite } from '../qmd/bib'
import { unask } from '../editor/ask'
import { useDesk, useKey } from './hooks'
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

/** `@` で参照と文献、行頭の `/` で定理や数式を選ぶ。 */
export function SuggestMenu({ note, addReference }: { note: () => void; addReference: (query: string) => void }) {
  const desk = useDesk()
  const { state, view, project } = desk
  const { selection } = state
  const [on, setOn] = useState(0)
  const [closed, setClosed] = useState('')
  const box = useRef<HTMLDivElement>(null)

  const trigger = useMemo(() => {
    const { $from, empty } = selection
    if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC')
    const slash = /^[/／]([^\s/]*)$/.exec(before)
    if (slash) return { kind: 'insert' as const, query: slash[1], from: $from.start(), to: $from.pos }
    // 文の切れ目の `/` では、文の中に入れるものを出す。「1.5/2」や「./src」では出さない。
    const mid = /(?:[。．、，」』）]|[.,;:!?”"] )[/／]([^\s/／。、]*)$/.exec(before)
    if (mid) return { kind: 'inline' as const, query: mid[1], from: $from.pos - mid[1].length - 1, to: $from.pos }
    const at = /(?:^|[^\w@＠])[@＠]([^\s@＠\uFFFC。．，、；;:（）()[\]「」]*)$/.exec(before)
    return at ? { kind: 'cite' as const, query: at[1], from: $from.pos - at[1].length - 1, to: $from.pos } : null
  }, [selection])

  const options = useMemo((): Option[] => {
    if (!trigger) return []
    const q = trigger.query.toLowerCase()
    const hit = (...words: string[]) => words.some((w) => w.toLowerCase().includes(q))
    if (trigger.kind === 'inline') return INLINE_INSERTS.filter((i) => hit(i.key, i.name, t(i.name), i.words)).map((i) => ({ key: i.key, kind: '', name: t(i.name), more: '', run: () => insertInline(view, i.key, trigger.from, trigger.to) }))
    if (trigger.kind === 'insert') {
      const blocks = INSERTS.filter((i) => hit(i.key, i.name, t(i.name), i.words)).map((i) => ({ key: i.key, kind: '', name: t(i.name), more: '', run: i.key === 'draw' || i.key === 'figure' ? () => (view.dispatch(state.tr.delete(trigger.from, trigger.to)), i.key === 'draw' ? void desk.drawFigure() : desk.pickFigure()) : () => insertBlock(view, i.key, trigger.from, trigger.to) }))
      const others = [
        { key: '@', kind: '', name: t('参照と文献'), more: '@', words: 'さんしょう ぶんけん いんよう ref cite', run: () => view.dispatch(state.tr.insertText('@', trigger.from, trigger.to)) },
        { key: 'note', kind: '', name: t('この節にメモを追加'), more: TOUCH ? '' : keys('⇧⌘M'), words: 'めも memo note', run: () => (view.dispatch(state.tr.delete(trigger.from, trigger.to)), note()) },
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
    const labels = [...project.labels.values()]
      .filter((l) => hit(l.label, l.title, l.kind))
      .map((l) => ({ key: l.label, kind: l.kind, name: l.title || l.label, more: l.path === desk.path ? l.label : project.title(l.path), run: insert(l.label) }))
    const bib = project.bib
      .filter((b) => hit(b.key, b.title, b.author, b.year))
      .map((b) => ({ key: b.key, kind: t('文献'), name: b.title || b.key, more: shortCite(b), run: insert(b.key) }))
    // 手元にない文献は、その場で調べて足せる。
    const more = { key: '+', kind: '', name: trigger.query ? t('「{x}」を検索して文献を追加…', { x: trigger.query }) : t('文献を追加…'), more: '', run: () => (view.dispatch(state.tr.delete(trigger.from, trigger.to)), addReference(trigger.query)) }
    return [...[...labels, ...bib].slice(0, 40), more]
  }, [trigger, project, project.version, desk.path, state, view, note, addReference])

  const id = trigger ? `${trigger.kind}:${trigger.from}` : ''
  const open = !!trigger && options.length > 0 && closed !== id && view.hasFocus() && !view.composing
  // ほかに候補がないときは、Enter で改行できるように、何も選ばないでおく。
  const nothing = options[0]?.key === '+'
  useEffect(() => setOn(nothing ? -1 : 0), [id, trigger?.query, nothing])
  useEffect(() => {
    if (!trigger) setClosed('')
  }, [trigger])

  useKey((e) => {
    if (!open || e.metaKey) return
    const emacs = APPLE && e.ctrlKey && !e.altKey && !e.shiftKey
    const key = e.key.toLowerCase()
    if (emacs && key === 'n') setOn((on + 1) % options.length)
    else if (emacs && key === 'p') setOn((Math.max(on, 0) - 1 + options.length) % options.length)
    else if (e.ctrlKey || (on < 0 && (e.key === 'Enter' || e.key === 'Tab'))) return
    else if (e.key === 'ArrowDown') setOn((on + 1) % options.length)
    else if (e.key === 'ArrowUp') setOn((Math.max(on, 0) - 1 + options.length) % options.length)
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

  if (!open) return null
  return (
    <div ref={box} className="float menu" role="listbox" aria-label={trigger.kind === 'cite' ? t('参照と文献') : t('挿入')} style={at}>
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
          {o.key === '+' && <Icon name="plus" />}
          {o.kind && <span className="kind">{o.kind}</span>}
          <span className="name">{o.name}</span>
          <span className="more">{o.more}</span>
        </button>
      ))}
    </div>
  )
}
