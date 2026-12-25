import { useLayoutEffect, useRef, useState } from 'react'
import type { DraftKind, Place } from '../sidecar/types'
import { useDesk } from './hooks'
import { Icon } from './icons'
import { Field } from './Margin'
import { tall, TOUCH } from '../platform/screen'
import { t } from '../i18n'

export interface Noting {
  place: Place
  /** 見出しに付けるときは、その節の覚え書きになる。 */
  section: boolean
  /** 結ぶ文の、画面での場所。 */
  from: number
  to: number
}

/**
 * 新しいメモの欄。結ぶ文のそばに出す。
 * 余白や Zen には頼らない。欄にフォーカスが移るまで何も打てないように、描いたその場で移す。
 */
export function NoteField({ noting, close }: { noting: Noting; close: () => void }) {
  const desk = useDesk()
  const box = useRef<HTMLDivElement>(null)
  const [todo, setTodo] = useState(false)
  const [at, setAt] = useState({ left: 0, top: 0 })
  useLayoutEffect(() => {
    const { view } = desk
    const size = view.state.doc.content.size
    const a = view.coordsAtPos(Math.min(noting.from, size))
    const b = view.coordsAtPos(Math.min(noting.to, size), -1)
    const r = box.current!.getBoundingClientRect()
    const below = b.bottom + 8 + r.height < tall() - 12
    setAt({ left: Math.max(12, Math.min(a.left, innerWidth - r.width - 12)), top: Math.max(12, below ? b.bottom + 8 : a.top - r.height - 8) })
    // 欄に移ると選択の色が消えるので、結ぶ文に別の色を付けておく。
    if (!noting.place.quote) return
    const [start, end] = [view.domAtPos(noting.from), view.domAtPos(noting.to)]
    const range = document.createRange()
    range.setStart(start.node, start.offset)
    range.setEnd(end.node, end.offset)
    CSS.highlights?.set('noting', new Highlight(range))
    return () => void CSS.highlights?.delete('noting')
  }, [desk, noting])
  const kind: DraftKind | undefined = todo ? 'todo' : noting.section ? 'memo' : undefined
  return (
    <div ref={box} className="float note-field" role="dialog" aria-label={t('メモを追加')} style={at}>
      <Field
        label={t('新しいメモ')}
        placeholder={noting.section ? t('この節に書く内容') : t('メモ')}
        value=""
        close={(text) => {
          if (text?.trim()) desk.addNote(noting.place, text.trim(), kind)
          close()
          desk.focus()
        }}
      />
      <div className="foot">
        <button type="button" className={`btn is-small${todo ? ' is-on' : ''}`} aria-pressed={todo} title={t('後で決める事項として記録します。サイドバーの旗のアイコンから一覧できます')} onMouseDown={(e) => e.preventDefault()} onClick={() => setTodo(!todo)}>
          <Icon name="flag" />
          {t('未決事項')}
        </button>
        {!TOUCH && <span>{t('⌘↩ で追加、Esc でキャンセル')}</span>}
      </div>
    </div>
  )
}
