/** 指で使う端末（iPhone と iPad）の、画面とキーボードの具合。 */

/** Mac では、トラックパッドがあっても 0。 */
export const TOUCH = (globalThis.navigator?.maxTouchPoints ?? 0) > 0

/** この幅より狭ければ、右の欄を画面いっぱいに出し、上の帯のボタンを1つにまとめる。 */
export const SLIM = 700

const view = () => window.visualViewport
/** 画面の中のキーボードが出ているか。 */
export const covered = () => TOUCH && !!view() && innerHeight - view()!.height > 120
/** 見えている高さ。キーボードに隠れた分は入れない。 */
export const tall = () => (TOUCH && view() ? view()!.height : innerHeight)

/** 外付けのキーボードで打っているか。画面のキーボードなしでキーが届いたら、そうみなす。 */
let hard = false
/** 打鍵を原稿に戻してよいか。読んでいるだけのときにキーボードを出すと、画面の半分が隠れる。 */
export const typing = () => !TOUCH || hard || covered()

/** 画面の高さを、いつも見えている所に合わせる。iOS は、キーボードが出ても画面の高さを変えず、全体を上にずらす。 */
export function fitScreen() {
  if (!TOUCH) return
  const root = document.documentElement
  root.dataset.touch = ''
  const fit = () => {
    root.style.setProperty('--tall', `${tall()}px`)
    root.toggleAttribute('data-keys', covered())
    if (scrollY || scrollX) scrollTo(0, 0)
  }
  fit()
  view()?.addEventListener('resize', fit)
  view()?.addEventListener('scroll', fit)
  window.addEventListener('scroll', fit)
  window.addEventListener('keydown', () => (hard = !covered()), true)
  settleComposition()
}

/** 変換を終わらせるためだけの、見えない欄。焦点がここへ移っても、欄を離れたことにはしない。 */
export const isDecoy = (el: EventTarget | null) => el instanceof HTMLElement && el.dataset.decoy !== undefined

/**
 * 変換の途中でほかの所を押したら、先に確定させる。
 * iOS は、ボタンを押しても焦点を移さず、変換も終えない。そのまま原稿や欄を書き換えると、打ちかけの文字がもう一度入る。
 * 焦点を外してすぐ戻すだけでは、キーボードは変換を続ける。見えない欄をいちど挟む。
 */
function settleComposition() {
  const decoy = document.createElement('input')
  decoy.dataset.decoy = ''
  decoy.setAttribute('aria-hidden', 'true')
  decoy.tabIndex = -1
  Object.assign(decoy.style, { position: 'fixed', top: '0', left: '0', width: '1px', height: '1px', opacity: '0', border: '0', padding: '0', pointerEvents: 'none' })
  document.body.append(decoy)
  let composing = false
  window.addEventListener('compositionstart', () => (composing = true), true)
  window.addEventListener('compositionend', () => (composing = false), true)
  window.addEventListener(
    'touchend',
    (e) => {
      const el = document.activeElement
      if (!composing || !(el instanceof HTMLElement) || el === decoy || el.contains(e.target as Node)) return
      decoy.focus({ preventScroll: true })
      // 押した先の仕事が終わったら、続けて打てるように戻す。ほかへ焦点が移っていれば、そのままにする。
      setTimeout(() => {
        decoy.value = ''
        if (document.activeElement === decoy) el.focus({ preventScroll: true })
      }, 60)
    },
    true,
  )
}

/** いまの変化が画面に出てから `f` を呼ぶ。返す関数でやめる。窓が隠れていると描かれないので、そのときは少し待って呼ぶ。 */
export function afterPaint(f: () => void): () => void {
  let done = false
  const run = () => void (done || ((done = true), clearTimeout(late), f()))
  const late = setTimeout(run, 120)
  const frame = requestAnimationFrame(() => void setTimeout(run, 0))
  return () => ((done = true), clearTimeout(late), cancelAnimationFrame(frame))
}
