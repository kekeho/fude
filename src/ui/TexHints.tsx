import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { mathHtml } from '../editor/render'
import { accept, MATH, ofBook, PSEUDO, suggest, wordBefore, type TexWord } from '../qmd/texWords'
import { TOUCH } from '../platform/screen'
import { useDesk } from './hooks'
import { t } from '../i18n'

/**
 * `\` のあとに出す、命令の候補。Tab で入れる。
 * 命令は最後まで自分で打つ人も多いので、矢印で選ぶまでは、Enter をここで受け取らない。
 */
export function useTexHints(input: RefObject<HTMLTextAreaElement | null>, kind: 'math' | 'pseudo' | null, value: string, set: (text: string) => void) {
  const { project } = useDesk()
  const [at, setAt] = useState<number | null>(null)
  const [on, setOn] = useState(-1)
  const [shut, setShut] = useState(false)
  const word = kind && at !== null ? wordBefore(value, at) : null
  const book = useMemo(() => ofBook(project.notation), [project.notation])
  /** 擬似コードの中でも、`$…$` の中では数式の候補を出す。 */
  const inMath = kind === 'math' || (kind === 'pseudo' && at !== null && (value.slice(value.lastIndexOf('\n', at - 1) + 1, at).match(/(?<!\\)\$/g)?.length ?? 0) % 2 === 1)
  const list = useMemo(() => (word === null || shut ? [] : suggest(word, inMath ? [book, MATH] : [PSEUDO])), [word, shut, inMath, book])
  // 最後まで打ち終えた命令だけが残ったら、もう出さない。
  const open = list.length > 0 && !(list.length === 1 && list[0].name === word && !list[0].put.includes('‸')) && word !== ''
  useEffect(() => setOn(-1), [word])
  useEffect(() => void (word === null && setShut(false)), [word])

  const pending = useRef<number | null>(null)
  const put = (w: TexWord) => {
    const el = input.current!
    const next = accept(value, el.selectionStart, w)
    pending.current = next.at
    set(next.text)
    setAt(next.at)
  }
  // 描き直したその場でカーソルを置く。遅らせると、続けて打った字が後ろに入る。
  useLayoutEffect(() => {
    if (pending.current === null) return
    input.current?.focus()
    input.current?.setSelectionRange(pending.current, pending.current)
    pending.current = null
  }, [value])
  return {
    /** 入力欄に渡す。 */
    track: { onSelect: (e: React.SyntheticEvent<HTMLTextAreaElement>) => setAt(e.currentTarget.selectionStart === e.currentTarget.selectionEnd ? e.currentTarget.selectionStart : null), onKeyUp: (e: React.KeyboardEvent<HTMLTextAreaElement>) => setAt(e.currentTarget.selectionStart) },
    /** 打ったとき。予測変換などでは、キーの知らせが来ない。 */
    typed: (el: HTMLTextAreaElement) => setAt(el.selectionStart),
    /** 候補の操作なら true。 */
    key(e: React.KeyboardEvent): boolean {
      if (!open) return false
      if (e.key === 'ArrowDown') setOn((on + 1) % list.length)
      else if (e.key === 'ArrowUp' && on >= 0) setOn(on - 1)
      else if (e.key === 'Tab') put(list[Math.max(on, 0)])
      else if (e.key === 'Enter' && on >= 0 && !e.metaKey && !e.ctrlKey) put(list[on])
      else if (e.key === 'Escape') setShut(true)
      else return false
      e.preventDefault()
      e.stopPropagation()
      return true
    },
    list: open ? <Hints list={list} on={on} put={put} /> : null,
  }
}

function Hints({ list, on, put }: { list: TexWord[]; on: number; put: (w: TexWord) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => void box.current?.querySelector('.is-on')?.scrollIntoView({ block: 'nearest' }), [on])
  return (
    <div ref={box} className="tex-hints" role="listbox" aria-label={t('命令の候補')}>
      {list.map((w, i) => (
        <button key={w.name} type="button" role="option" aria-selected={i === on} className={i === on ? 'is-on' : ''} tabIndex={-1} onMouseDown={(e) => (e.preventDefault(), put(w))}>
          {w.sample && <span className="sample-math" dangerouslySetInnerHTML={{ __html: mathHtml(w.sample, false) }} />}
          <code>\{w.name}</code>
          <span className="note">{w.note && (w.sample ? w.note : t(w.note))}</span>
          {i === Math.max(on, 0) && !TOUCH && <span className="key">Tab</span>}
        </button>
      ))}
    </div>
  )
}
