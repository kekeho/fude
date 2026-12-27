import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { TextSelection } from '@tiptap/pm/state'
import { redoDepth, undoDepth } from '@tiptap/pm/history'
import { ask } from '../editor/ask'
import { openAfter } from '../editor/room'
import { useDesk, useOutside } from './hooks'
import { Icon, type IconName } from './icons'
import { covered } from '../platform/screen'
import { addGloss } from '../editor/field'
import { getBookLang, t } from '../i18n'

export interface TouchActions {
  undo: () => void
  redo: () => void
  note: () => void
  evidence: () => void
  premise: () => void
  past: () => void
  reasons: () => void
  read: () => void
  shift: (by: 1 | -1) => void
  term: () => void
  index: () => void
}

/** 画面の中のキーボードが出ているか。 */
const useKeys = () =>
  useSyncExternalStore((f) => {
    const screen = window.visualViewport
    screen?.addEventListener('resize', f)
    return () => screen?.removeEventListener('resize', f)
  }, covered)

/** 指で使う端末で、書いている間だけ下に出る帯。キーボードのすぐ上に付く。文を選んだときの道具も、ここに出す（iOS のメニューが選んだ所の上に出るため）。 */
export function TouchBar({ undo, redo, note, evidence, premise, past, reasons, read, shift, term, index }: TouchActions) {
  const desk = useDesk()
  const { view, state, editor } = desk
  const { selection } = state
  const keys = useKeys()
  const [on, setOn] = useState(false)
  const [more, setMore] = useState(false)
  const box = useOutside<HTMLDivElement>(more, () => setMore(false))
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    // 帯の中を押したときなどに、一瞬だけ焦点が外れる。
    const check = () => {
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setOn(view.hasFocus()), 80)
    }
    check()
    window.addEventListener('focusin', check)
    window.addEventListener('focusout', check)
    return () => {
      clearTimeout(timer.current)
      window.removeEventListener('focusin', check)
      window.removeEventListener('focusout', check)
    }
  }, [view])
  const picked = selection instanceof TextSelection && !selection.empty && !!desk.selectedPlace()
  const { reading } = desk
  // 帯が出て、選んだ所が隠れたら、見える所まで送る。
  useEffect(() => {
    if (!reading || !picked) return
    const timer = setTimeout(() => desk.lookAt(desk.state.selection.to), 60)
    return () => clearTimeout(timer)
  }, [desk, reading, picked])
  if (reading ? !picked : !on) return null

  const act = (run: () => void) => () => (setMore(false), run())
  const button = (icon: IconName, name: string, run: () => void, { word = false, off = false, lit = false } = {}) => (
    <button type="button" className={lit ? 'is-on' : ''} aria-label={name} disabled={off} onClick={act(run)}>
      <Icon name={icon} />
      {word && <span>{name}</span>}
    </button>
  )
  const item = (icon: IconName, name: string, run: () => void) => (
    <button type="button" role="menuitem" onClick={act(run)}>
      <Icon name={icon} />
      {name}
    </button>
  )
  /** 行の頭の `/` で出る一覧を使う。書きかけの段落なら、その下に新しい段落を作る。 */
  const insert = () => {
    const { $from } = selection
    const blank = $from.parent.type.name === 'paragraph' && !$from.parent.content.size
    if (!blank) openAfter(view, $from.depth ? $from.before(1) : $from.pos, true)
    ask(view, '/', !blank)
  }
  const gloss = (kind: 'ruby' | 'kenten') => void (addGloss(view, kind) || desk.say(t('ルビと圏点は、1つの段落の中の文字だけを選択して追加してください')))
  const mark = (name: string) => () => void editor.commands.toggleMark(name)
  return (
    <div ref={box} className="touch-bar" role="toolbar" aria-label={t('編集ツール')} onMouseDown={(e) => e.preventDefault()}>
      <div className="tools-row">
        {!reading && (
          <>
            {button('undo', t('取り消す'), undo, { off: !undoDepth(state) })}
            {button('redo', t('やり直す'), redo, { off: !redoDepth(state) })}
            <span className="sep" />
          </>
        )}
        {reading ? (
          <>
            {button('note', t('メモ'), note, { word: true })}
            {button('doc', t('根拠'), evidence, { word: true })}
            {button('speaker', t('読み上げ'), read, { word: true })}
          </>
        ) : picked ? (
          <>
            {button('note', t('メモ'), note, { word: true })}
            {button('doc', t('根拠'), evidence, { word: true })}
            {button('bold', t('太字'), mark('bold'), { lit: editor.isActive('bold') })}
            {button('code', t('コード'), mark('code'), { lit: editor.isActive('code') })}
          </>
        ) : (
          <>
            {button('plus', t('挿入'), insert, { word: true })}
            {button('at', t('参照'), () => ask(view, '@'), { word: true })}
            {button('note', t('メモ'), note, { word: true })}
          </>
        )}
        <button type="button" className={more ? 'is-on' : ''} aria-label={t('その他の操作')} aria-haspopup="menu" aria-expanded={more} onClick={() => setMore(!more)}>
          <Icon name="dots" />
        </button>
        {keys && (
          <button type="button" className="end" aria-label={t('キーボードを閉じる')} onClick={() => view.dom.blur()}>
            <Icon name="keys" />
          </button>
        )}
      </div>
      {more && (
        <div className="float pulldown is-up" role="menu" aria-label={t('その他の操作')}>
          {picked && !reading && getBookLang() === 'ja' && item('ruby', t('ルビを追加…'), () => gloss('ruby'))}
          {picked && !reading && getBookLang() === 'ja' && item('kenten', t('圏点を追加'), () => gloss('kenten'))}
          {picked && !reading && item('italic', t('斜体'), mark('italic'))}
          {item('speaker', picked ? t('選択範囲を読み上げ') : t('ここから読み上げ'), read)}
          {item('graph', t('前提となる段落を追加'), premise)}
          {item('why', t('この段落について…'), reasons)}
          {item('clock', t('この段落の過去の表現を表示'), past)}
          {picked && !reading && selection.to - selection.from <= 40 && (
            <>
              <hr />
              {item('check', t('表記ルールに追加…'), term)}
              {item('list', t('索引に追加…'), index)}
            </>
          )}
          {!reading && (
            <>
              <hr />
              {picked && item('note', t('原稿から外してメモに残す'), () => desk.setAside())}
              {item('up', t('上へ移動'), () => shift(-1))}
              {item('dn', t('下へ移動'), () => shift(1))}
            </>
          )}
        </div>
      )}
    </div>
  )
}
