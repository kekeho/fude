/**
 * 指で軽く押したとき。`run` が真を返したら、ふつうの動きを止める。
 *
 * iOS は、`mousedown` を止めても、押した所のいちばん近い文にあとから自分でカーソルを置く。
 * 書く場所を開くなど、カーソルの行き先をこちらで決めるときは、指を離した時点で受け取る。
 */
export function onTap(el: HTMLElement, run: (e: { target: HTMLElement; clientX: number; clientY: number }) => boolean, capture = false): () => void {
  let start: { x: number; y: number; at: number } | null = null
  const down = (e: TouchEvent) => {
    const [t] = e.touches
    start = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null
  }
  const up = (e: TouchEvent) => {
    const [t] = e.changedTouches
    // 送るときや、長く押して選ぶときの指ではない。
    const light = start && Math.hypot(t.clientX - start.x, t.clientY - start.y) < 10 && e.timeStamp - start.at < 400
    start = null
    if (!light || !run({ target: e.target as HTMLElement, clientX: t.clientX, clientY: t.clientY })) return
    e.preventDefault()
    if (capture) e.stopPropagation()
  }
  el.addEventListener('touchstart', down, { passive: true, capture })
  el.addEventListener('touchend', up, { passive: false, capture })
  return () => {
    el.removeEventListener('touchstart', down, capture)
    el.removeEventListener('touchend', up, capture)
  }
}
