import { useState } from 'react'
import type { Commands } from './commands'
import { useOutside } from './hooks'
import { Icon, type IconName } from './icons'
import { t } from '../i18n'

/** 指で使う端末の「…」。メニューバーにしかない操作と、狭い画面では帯に入らない操作を集める。 */
export function TouchMenu({ slim, commands, panes, marks, news, editions }: { editions: number; news: boolean; slim: boolean; commands: Commands; panes: { id: string; name: string; icon: IconName; note: string }[]; marks: { margin: boolean; finished: boolean } }) {
  const [open, setOpen] = useState(false)
  const box = useOutside<HTMLDivElement>(open, () => setOpen(false))
  const item = (id: string, icon: IconName, name: string, note = '') => (
    <button key={id} type="button" role="menuitem" onClick={() => (setOpen(false), commands[id]?.())}>
      <Icon name={icon} />
      {name}
      {note && <span className="note">{note}</span>}
    </button>
  )
  const check = (id: string, name: string, on: boolean) => (
    <button type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => (setOpen(false), commands[id]?.())}>
      <span className="tick">{on && <Icon name="check" />}</span>
      {name}
    </button>
  )
  return (
    <div className="touch-menu" ref={box}>
      <button type="button" className={`icon${open ? ' is-on' : ''}`} aria-label={t('その他の操作')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="dots" />
        {news && <i className="news" />}
      </button>
      {open && (
        <div className="float pulldown" role="menu" aria-label={t('その他の操作')}>
          {item('undo', 'undo', t('取り消す'))}
          {item('redo', 'redo', t('やり直す'))}
          <hr />
          {slim && (
            <>
              {panes.map((p) => item(p.id, p.icon, t(p.name), p.note))}
              <hr />
              {item('zen', 'zen', 'Zen')}
              <hr />
            </>
          )}
          {item('find', 'search', t('章内を検索…'))}
          {item('find-all', 'search', t('本全体を検索…'))}
          {item('design', 'bars', t('パラグラフ設計表'))}
          {item('beside', 'half', t('別の章を横に表示'))}
          {commands.tate && item('tate', 'half', t('縦書きで確認'))}
          {item('twin', 'twin', editions > 1 ? t('対訳を並べて編集') : t('言語版を追加…'))}
          {item('next-blank', 'pencil', t('次の未執筆の節へ'))}
          {item('record', 'check', t('コミット…'))}
          <hr />
          {check('margin', t('余白のメモ'), marks.margin)}
          {check('finished', t('解決済みのメモ'), marks.finished)}
          <hr />
          {item('lift-drafts', 'note', t('執筆メモを原稿から移動…'))}
          {item('lower-drafts', 'into', t('執筆メモを原稿に戻す…'))}
        </div>
      )}
    </div>
  )
}
