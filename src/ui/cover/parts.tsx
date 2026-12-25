import { useEffect, useRef, useState } from 'react'
import { t } from '../../i18n'
import { composing, useOutside } from '../hooks'
import { Icon } from '../icons'

/** 数の欄。打っているあいだは自由に書け、数として読めるたびに反映する。 */
export function Num({ name, value, unit, step = 1, least = -Infinity, most = Infinity, digits = 1, set, wide, short = name }: { name: string; short?: string; value: number; unit?: string; step?: number; least?: number; most?: number; digits?: number; set: (v: number) => void; wide?: boolean }) {
  const shown = String(Math.round(value * 10 ** digits) / 10 ** digits || 0)
  const [draft, setDraft] = useState<string | null>(null)
  const put = (v: number) => Number.isFinite(v) && set(Math.max(least, Math.min(most, Math.round(v * 1e4) / 1e4)))
  return (
    <label className={`num-field${wide ? ' is-wide' : ''}`}>
      <span aria-hidden="true">{short}</span>
      <input
        type="text"
        inputMode="decimal"
        aria-label={name}
        value={draft ?? shown}
        onFocus={(e) => (setDraft(shown), e.target.select())}
        onBlur={() => setDraft(null)}
        onChange={(e) => {
          setDraft(e.target.value)
          const v = Number(e.target.value.normalize('NFKC'))
          if (e.target.value.trim() && Number.isFinite(v) && v >= least && v <= most) put(v)
        }}
        onKeyDown={(e) => {
          if (composing(e)) return
          const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0
          if (by) {
            put(Number(shown) + by * step * (e.shiftKey ? 10 : 1))
            setDraft(null)
          } else if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      />
      {unit && <small>{unit}</small>}
    </label>
  )
}

export function Slide({ name, value, least, most, step = 1, show = String, set }: { name: string; value: number; least: number; most: number; step?: number; show?: (v: number) => string; set: (v: number) => void }) {
  return (
    <label className="slide">
      <span>{name}</span>
      <input type="range" aria-label={name} min={least} max={most} step={step} value={value} onChange={(e) => set(Number(e.target.value))} />
      <small className="num">{show(value)}</small>
    </label>
  )
}

export function Seg<T extends string>({ name, options, on, choose }: { name: string; options: { id: T; name: string }[]; on: T; choose: (v: T) => void }) {
  return (
    <span className="seg" role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === on} className={o.id === on ? 'is-on' : ''} onClick={() => choose(o.id)}>
          {o.name}
        </button>
      ))}
    </span>
  )
}

/** 紙に刷って落ち着く色。 */
const INKS = ['#ffffff', '#fbfaf7', '#f3eee3', '#d9d4c7', '#9aa0a6', '#474d53', '#1b1d1f', '#000000', '#16314b', '#1f4e79', '#4d86b0', '#9fc3dd', '#1d3b34', '#3f7a63', '#a9c9b4', '#d9b25f', '#b3541e', '#a53a2c', '#6e2435', '#5b4a78']

const hex = (v: string | undefined): string | null => {
  const s = (v ?? '').trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(s)) return s
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${[...s.slice(1)].map((c) => c + c).join('')}`
  return null
}

export function Colour({ name, value, used, none, set }: { name: string; value: string | undefined; used: string[]; none?: boolean; set: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const box = useOutside<HTMLDivElement>(open, () => setOpen(false))
  const now = value === 'none' || value === undefined ? null : value
  const code = hex(now ?? undefined)
  const [draft, setDraft] = useState<string | null>(null)
  const swatch = (c: string) => <button key={c} type="button" className={`ink${c === code ? ' is-on' : ''}`} style={{ background: c }} aria-label={c} title={c} onClick={() => set(c)} />
  return (
    <div className="colour" ref={box}>
      <span>{name}</span>
      <button type="button" className={`ink${now ? '' : ' is-none'}`} style={now ? { background: now } : undefined} aria-label={`${name}: ${now ?? t('なし')}`} aria-expanded={open} onClick={() => setOpen(!open)} />
      <small>{now ?? t('なし')}</small>
      {open && (
        <div className="float inks" role="dialog" aria-label={t('{name}を選択', { name })}>
          {used.length > 0 && (
            <>
              <h4>{t('この表紙で使用中の色')}</h4>
              <div>{used.map(swatch)}</div>
            </>
          )}
          <h4>{t('色見本')}</h4>
          <div>{INKS.map(swatch)}</div>
          <div className="more">
            <input type="color" aria-label={t('その他の色')} value={code ?? '#000000'} onChange={(e) => set(e.target.value)} />
            <input
              type="text"
              aria-label={t('カラーコード')}
              value={draft ?? code ?? ''}
              placeholder="#1f4e79"
              onFocus={(e) => (setDraft(code ?? ''), e.target.select())}
              onBlur={() => setDraft(null)}
              onChange={(e) => {
                setDraft(e.target.value)
                const c = hex(e.target.value.normalize('NFKC').replace(/^#?/, '#'))
                if (c) set(c)
              }}
            />
            {none && (
              <button type="button" className="btn is-small" onClick={() => set('none')}>
                {t('なし')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** 重ねて出す窓。Esc か外を押すと閉じる。 */
export function Dialog({ name, className = '', close, children }: { name: string; className?: string; close: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    box.current!.focus()
    return () => back?.focus()
  }, [])
  return (
    <>
      <div className="scrim" onMouseDown={close} />
      <div
        ref={box}
        className={`dialog ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={name}
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape' && !composing(e)) close()
        }}
      >
        {children}
      </div>
    </>
  )
}
export { Icon }
