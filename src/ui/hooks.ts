import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Desk } from '../desk'
import { onTap } from '../editor/tap'
import { TOUCH } from '../platform/screen'
import { remember } from '../settings'

export const DeskContext = createContext<Desk | null>(null)

/** 机の変化に合わせて描き直す。 */
export function useDesk(): Desk {
  const desk = useContext(DeskContext)!
  useSyncExternalStore(desk.subscribe, () => desk.version)
  return desk
}

/** 日本語入力の変換中か。Safari は変換を確定した Enter を変換後の扱いで送るので、keyCode も見る。 */
export const composing = (e: { nativeEvent?: { isComposing: boolean; keyCode: number }; isComposing?: boolean; keyCode?: number }) => {
  const n = e.nativeEvent ?? (e as { isComposing: boolean; keyCode: number })
  return n.isComposing || n.keyCode === 229
}

export function useKey(handler: (e: KeyboardEvent) => void, capture = false) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const f = (e: KeyboardEvent) => !composing(e) && ref.current(e)
    window.addEventListener('keydown', f, capture)
    return () => window.removeEventListener('keydown', f, capture)
  }, [capture])
}

/** 要素の大きさが変わるたびに描き直す。 */
export function useResize(el: HTMLElement) {
  const [, redraw] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(() => redraw((n) => n + 1))
    observer.observe(el)
    return () => observer.disconnect()
  }, [el])
}

/** 長い一覧を、まず見える分だけ出し、残りは画面に出たあとで少しずつ足す。いま描いてよい数を返す。 */
export function useGrowing(count: number, key: unknown, first = 40, step = 80): number {
  const [grown, setGrown] = useState({ key, n: first })
  const n = grown.key === key ? grown.n : first
  useEffect(() => {
    if (n >= count) return
    const timer = setTimeout(() => setGrown({ key, n: n + step }), 60)
    return () => clearTimeout(timer)
  }, [key, n, count, step])
  return Math.min(n, count)
}

/** 画像の置き場所に、読み込んだ画像を入れる。 */
export function fillImages(root: HTMLElement | null, load: (src: string) => Promise<string | null>) {
  root?.querySelectorAll<HTMLElement>('figure[data-src]').forEach((f) => {
    if (f.querySelector('img')) return
    void load(f.dataset.src!).then((url) => {
      if (!url || f.querySelector('img')) return
      const img = document.createElement('img')
      img.src = url
      f.prepend(img)
    })
  })
}

/** 開いているあいだ、外を押すか Esc で閉じる。 */
export function useOutside<T extends HTMLElement>(open: boolean, close: () => void) {
  const box = useRef<T>(null)
  const ref = useRef(close)
  ref.current = close
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && ref.current()
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || composing(e)) return
      e.stopPropagation()
      // 止めないと、Mac のフルスクリーンまで一緒に終わる。
      e.preventDefault()
      ref.current()
    }
    // 指の端末では、外を押した最初の一押しは、閉じるだけに使う。下の原稿には届かせない。
    const untap = TOUCH ? onTap(document.documentElement, (e) => !box.current?.contains(e.target) && (ref.current(), true), true) : null
    if (!TOUCH) window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      untap?.()
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [open])
  return box
}

/** 画面の幅。`innerWidth` は、中身がはみ出したときに広がることがあるので使わない。 */
export function useWidth(): number {
  return useSyncExternalStore(
    (f) => (window.addEventListener('resize', f), () => window.removeEventListener('resize', f)),
    () => document.documentElement.clientWidth || innerWidth,
  )
}

/** 端末に覚えておく状態。 */
export function useStored<T>(key: string, fallback: T): [T, (v: T) => void] {
  const [store] = useState(() => remember(key, fallback))
  const [value, set] = useState(store.get)
  return [value, (v) => (store.set(v), set(v))]
}
