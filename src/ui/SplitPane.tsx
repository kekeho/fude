import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import { Choose, Tate } from './ChapterPane'
import { useDesk } from './hooks'
import { Icon } from './icons'
import { t, keys } from '../i18n'

/** 2分割の右の列。別の章を、左と同じ編集画面で出す。`top` と `foot` は、本文の上と下に出すもの、`onPage` は、紙の上でのマウスの操作。 */
export function SplitPane({ close, setTate, onPage, top, foot }: { close: () => void; setTate: (on: boolean) => void; onPage: HTMLAttributes<HTMLDivElement>; top: ReactNode; foot: ReactNode }) {
  const desk = useDesk()
  const { twin, main } = desk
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
    <section className={`pane twin-pane split-pane${desk.on === main ? '' : ' is-here'}`} aria-label={t('横に表示した章')}>
      <header>
        <Choose path={desk.aside} set={(path) => desk.putBeside(path)} beside={main.path} />
        <Tate on={false} set={() => (desk.closeTwin(), setTate(true), desk.focus())} />
        <button type="button" className="icon is-small" aria-label={t('左右を入れ替える')} title={t('左右を入れ替える')} onClick={() => desk.swapBeside()}>
          <Icon name="swap" />
        </button>
        <button type="button" className="icon is-small" aria-label={t('閉じる')} title={`${t('閉じる')} ${keys('⌘5')}`} onClick={close}>
          <Icon name="x" />
        </button>
      </header>
      <main className="sheet twin-sheet">
        {top}
        <div className="page" ref={page} {...onPage} />
        {foot}
      </main>
    </section>
  )
}
