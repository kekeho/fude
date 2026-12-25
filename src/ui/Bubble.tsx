import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { TextSelection } from '@tiptap/pm/state'
import { useDesk } from './hooks'
import { Icon, type IconName } from './icons'
import { addGloss } from '../editor/field'
import { getBookLang, t, keys } from '../i18n'

export interface BubbleActions {
  note: () => void
  evidence: () => void
  premise: () => void
  past: () => void
  read: () => void
  review: () => void
  term: () => void
  index: () => void
}

/** 文章を選ぶと上に出る道具。 */
export function Bubble({ note, evidence, premise, past, read, review, term, index }: BubbleActions) {
  const desk = useDesk()
  const { view, state, editor } = desk
  const { selection } = state
  const box = useRef<HTMLDivElement>(null)
  const [pressing, setPressing] = useState(false)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const [more, setMore] = useState(false)
  // 用が済んだら引っ込め、選び直すまで出さない。
  const [done, setDone] = useState(false)
  useEffect(() => (setDone(false), setMore(false)), [selection.from, selection.to])

  useEffect(() => {
    const down = (e: MouseEvent) => desk.host.contains(e.target as Node) && setPressing(true)
    const up = () => setPressing(false)
    window.addEventListener('mousedown', down)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('mouseup', up)
    }
  }, [desk])

  const open = !done && selection instanceof TextSelection && !selection.empty && !pressing && view.hasFocus() && !view.composing && !!desk.selectedPlace()
  useLayoutEffect(() => {
    if (!open) return setAt(null)
    const place = () => {
      const a = view.coordsAtPos(selection.from)
      const b = view.coordsAtPos(selection.to, -1)
      const r = box.current!.getBoundingClientRect()
      const middle = a.top === b.top ? (a.left + b.right) / 2 : a.left + r.width / 2
      // サイドバーや余白のメモに重ならないよう、本文の幅の中に置く。
      const page = desk.host.getBoundingClientRect()
      setAt({ left: Math.max(page.left, Math.min(middle - r.width / 2, page.right - r.width)), top: a.top - r.height - 8 > 48 ? a.top - r.height - 8 : b.bottom + 8 })
    }
    place()
    const sheet = desk.host.closest('.sheet')
    sheet?.addEventListener('scroll', place)
    return () => sheet?.removeEventListener('scroll', place)
  }, [open, selection, view, desk])

  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (more) setMore(false)
      else setDone(true)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open, more])

  if (!open) return null
  const gloss = (kind: 'ruby' | 'kenten') => void (addGloss(view, kind) || desk.say(t('ルビと圏点は、1つの段落の中の文字だけを選択して追加してください')))
  const act = (run: () => void) => () => (setDone(true), run())
  const format = (mark: string, name: string, text: React.ReactNode) => (
    <button type="button" className={`btn${editor.isActive(mark) ? ' is-on' : ''}`} aria-label={name} title={name} onClick={() => editor.commands.toggleMark(mark)}>
      {text}
    </button>
  )
  const item = (icon: IconName, name: string, key: string, run: () => void) => (
    <button type="button" role="menuitem" onClick={act(run)}>
      <Icon name={icon} />
      {name}
      <span className="key">{key}</span>
    </button>
  )
  return (
    <div ref={box} role="toolbar" aria-label={t('選択したテキスト')} className="float bubble" style={at ?? { left: 0, top: 0, visibility: 'hidden' }} onMouseDown={(e) => e.preventDefault()}>
      {format('bold', t('太字 ⌘B'), <Icon name="bold" />)}
      {format('code', t('コード ⌘E'), <Icon name="code" />)}
      <span className="sep" />
      <button type="button" className="btn" title={t('メモを追加 ⇧⌘M')} onClick={act(note)}>
        <Icon name="note" />
        {t('メモ')}
      </button>
      <button type="button" className="btn" title={t('根拠となる資料をリンク ⇧⌘E')} onClick={act(evidence)}>
        <Icon name="doc" />
        {t('根拠')}
      </button>
      <span className="sep" />
      <button type="button" className={`btn${more ? ' is-on' : ''}`} aria-label={t('その他の操作')} aria-haspopup="menu" aria-expanded={more} onClick={() => setMore(!more)}>
        <Icon name="dots" />
      </button>
      {more && (
        <div className={`float pulldown${at && at.top > 250 ? ' is-up' : ''}`} role="menu" aria-label={t('その他の操作')}>
          {item('review', t('選択範囲を校正'), '', review)}
          {item('speaker', t('選択範囲を読み上げ'), keys('⇧⌘R'), read)}
          {selection.to - selection.from <= 40 && (
            <>
              <hr />
              {item('check', t('表記ルールに追加…'), '', term)}
              {item('list', t('索引に追加…'), '', index)}
            </>
          )}
          <hr />
          {item('graph', t('前提となる段落を追加'), keys('⇧⌘L'), premise)}
          {item('clock', t('この段落の過去の表現を表示'), keys('⇧⌘H'), past)}
          {item('note', t('原稿から外してメモに残す'), '', () => desk.setAside())}
          <hr />
          {getBookLang() === 'ja' && item('ruby', t('ルビを追加…'), '', () => gloss('ruby'))}
          {getBookLang() === 'ja' && item('kenten', t('圏点を追加'), '', () => gloss('kenten'))}
          {item('italic', t('斜体'), keys('⌘I'), () => editor.commands.toggleMark('italic'))}
        </div>
      )}
    </div>
  )
}
