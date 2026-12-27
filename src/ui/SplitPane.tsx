import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import { Tate } from './ChapterPane'
import { useDesk } from './hooks'
import { Icon } from './icons'
import { t, keys } from '../i18n'

/** 2分割の右の列。別の章を、左と同じ編集画面で出す。`tabs` は、上に並ぶタブ、`top` と `foot` は、本文の上と下に出すもの、`onPage` は、紙の上でのマウスの操作。 */
export function SplitPane({ tabs, onPage, top, foot }: { tabs: ReactNode; onPage: HTMLAttributes<HTMLDivElement>; top: ReactNode; foot: ReactNode }) {
  const desk = useDesk()
  const { twin } = desk
  const page = useRef<HTMLDivElement>(null)
  const seat = () => {
    const { twin } = desk
    if (!twin || twin.host.parentElement === page.current) return
    page.current!.append(twin.host)
    desk.settle(twin)
  }
  // ほかの欄に替えるときは、書いていたほうの章を左に残す。
  useLayoutEffect(() => {
    const typing = desk.openBeside()
    seat()
    if (typing) desk.focus()
    return () => desk.foldBeside()
  }, [desk])
  useLayoutEffect(seat, [desk, twin])

  return (
    <section className="pane twin-pane split-pane" aria-label={t('横に表示した章')}>
      {tabs}
      <main className="sheet twin-sheet">
        {top}
        <div className="page" ref={page} {...onPage} />
        {foot}
      </main>
    </section>
  )
}

/** 右の列のタブの右端に置く、列そのものの操作。 */
export function SplitTools({ close, setTate }: { close: () => void; setTate: (on: boolean) => void }) {
  const desk = useDesk()
  return (
    <>
      <Tate on={false} set={() => (desk.closeTwin(), setTate(true), desk.focus())} />
      <button type="button" className="icon is-small" aria-label={t('左右を入れ替える')} title={t('左右を入れ替える')} onClick={() => desk.swapBeside()}>
        <Icon name="swap" />
      </button>
      <button type="button" className="icon is-small" aria-label={t('右の列を閉じる')} title={`${t('右の列を閉じる')} ${keys('⌘5')}`} onClick={close}>
        <Icon name="unsplit" />
      </button>
    </>
  )
}
