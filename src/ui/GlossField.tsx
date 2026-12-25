import { useEffect, useRef, useState } from 'react'
import { matching } from '../qmd/markdown'
import { writeGloss, type Gloss } from '../qmd/ruby'
import { TOUCH } from '../platform/screen'
import { composing, useDesk } from './hooks'
import { t } from '../i18n'

const enter = (close: () => void) => (e: React.KeyboardEvent) => {
  if (composing(e) || (e.key !== 'Escape' && e.key !== 'Enter')) return
  e.preventDefault()
  e.stopPropagation()
  close()
}

/** ルビと圏点の欄。Markdown は見せず、文字と読みだけを直す。 */
export function GlossField({ gloss, set, close, strip }: { gloss: Gloss; set: (raw: string) => void; close: () => void; strip: () => void }) {
  const desk = useDesk()
  const reading = useRef<HTMLInputElement>(null)
  const base = useRef<HTMLInputElement>(null)
  const typed = useRef(false)
  // 打っている途中の文字は、読みに使えない文字を落とす前のまま見せる。
  const [text, setText] = useState(gloss)
  const put = (next: Gloss) => {
    typed.current = true
    setText(next)
    set(writeGloss(next))
  }
  useEffect(() => {
    const el = reading.current ?? base.current
    el?.focus()
    el?.select()
    if (gloss.reading !== '') return
    // 付けたばかりなら、読みを入れておく。違っていれば、そのまま打ち直せる。
    let live = true
    void desk.project.backend.kana(gloss.base).then(
      (yomi) => {
        if (!live || typed.current || !yomi || yomi === gloss.base) return
        const next = { ...gloss, reading: yomi }
        setText(next)
        set(writeGloss(next))
        requestAnimationFrame(() => live && reading.current?.select())
      },
      () => {},
    )
    return () => void (live = false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="gloss" onKeyDown={enter(close)}>
      <label>
        <span>{t('文字|ルビ')}</span>
        <input ref={base} type="text" value={text.base} onChange={(e) => put({ ...text, base: e.target.value })} />
      </label>
      {text.reading !== null && (
        <label>
          <span>{t('ルビ')}</span>
          <input ref={reading} type="text" value={text.reading} onChange={(e) => put({ ...text, reading: e.target.value })} />
        </label>
      )}
      <div className="foot">
        <button type="button" className="btn is-small" onClick={strip}>
          {gloss.reading === null ? t('圏点を削除') : t('ルビを削除')}
        </button>
        <button type="button" className="btn is-small" onClick={close}>
          {TOUCH ? t('完了') : t('完了 ↩')}
        </button>
      </div>
    </div>
  )
}

/** 脚注の欄。`^[…]` の中身だけを直す。 */
export const footnoteText = (raw: string) => (/^\^\[[\s\S]*\]$/.test(raw) ? raw.slice(2, -1) : null)
export function writeFootnote(text: string): string {
  const raw = `^[${text}]`
  // 括弧の数が合わないあいだは、脚注がそこで切れないように、ただの文字にしておく。
  return matching(raw, 1) === raw.length - 1 ? raw : `^[${text.replace(/\\?([[\]])/g, '\\$1')}]`
}
export function FootnoteField({ text, set, close }: { text: string; set: (raw: string) => void; close: () => void }) {
  const input = useRef<HTMLTextAreaElement>(null)
  const [now, setNow] = useState(text)
  useEffect(() => {
    input.current?.focus()
    input.current?.setSelectionRange(text.length, text.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="gloss" onKeyDown={enter(close)}>
      <textarea
        ref={input}
        className="words"
        aria-label={t('脚注')}
        rows={2}
        value={now}
        onChange={(e) => {
          const value = e.target.value.replace(/\n/g, ' ')
          setNow(value)
          set(writeFootnote(value))
        }}
      />
      <div className="foot">
        <span>{t('脚注')}</span>
        <button type="button" className="btn is-small" onClick={close}>
          {TOUCH ? t('完了') : t('完了 ↩')}
        </button>
      </div>
    </div>
  )
}
