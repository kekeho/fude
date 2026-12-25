import { useLayoutEffect, useRef, useState } from 'react'
import { blockTypes } from '../editor/extensions'
import { t } from '../i18n'
import { TOUCH } from '../platform/screen'
import { useKey } from './hooks'
import { Icon } from './icons'

/** 囲みの種類の一覧。いまの種類に印を付ける。矢印と Enter でも選べる。`edit` は、属性を直接書く欄を開く。 */
export function TypeMenu({ now, room, pick, edit, close }: { now: string; room: number; pick: (key: string) => void; edit?: () => void; close: () => void }) {
  const types = blockTypes(now)
  const rows = types.length + (edit ? 1 : 0)
  const [on, setOn] = useState(() => types.findIndex((x) => x.key === now))
  const box = useRef<HTMLDivElement>(null)
  /** 開いたときに選ばれていたもの。ここに留まっているあいだは、Enter で一覧から選ぶ。 */
  const home = useRef(document.activeElement)
  const run = (i: number) => (i < types.length ? pick(types[i].key) : edit?.())

  useKey((e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'ArrowDown') setOn((on + 1) % rows)
    else if (e.key === 'ArrowUp') setOn((on - 1 + rows) % rows)
    else if (e.key === 'Home') setOn(0)
    else if (e.key === 'End') setOn(rows - 1)
    else if (e.key === 'Enter') {
      // Tab で一覧の外のボタンに移っていたら、そのボタンを押す。
      const at = document.activeElement
      if (at instanceof HTMLButtonElement && at !== home.current && !box.current!.contains(at)) return
      run(on)
    }
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopPropagation()
  }, true)
  // `scrollIntoView` は、原稿まで動かすことがある。
  useLayoutEffect(() => {
    const list = box.current!
    const button = list.querySelector<HTMLElement>('.is-on')!
    if (list.contains(document.activeElement)) button.focus({ preventScroll: true })
    const row = button.getBoundingClientRect()
    const { top, bottom } = list.getBoundingClientRect()
    list.scrollTop += Math.min(0, row.top - top) + Math.max(0, row.bottom - bottom)
  }, [on, room])

  const row = (i: number, name: string, checked?: boolean) => (
    <button
      key={i}
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      className={i === on ? 'is-on' : ''}
      onFocus={() => setOn(i)}
      onMouseMove={() => !TOUCH && i !== on && setOn(i)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => run(i)}
    >
      <span className="tick">{checked && <Icon name="check" />}</span>
      {name}
    </button>
  )
  return (
    <div ref={box} className="types" role="group" aria-label={t('ブロックの種類')} style={{ maxHeight: room }}>
      {types.map((x, i) => row(i, t(x.name), x.key === now))}
      {edit && (
        <>
          <hr />
          {row(types.length, t('ラベルと属性を編集…'))}
        </>
      )}
    </div>
  )
}
