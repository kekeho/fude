import { useState } from 'react'
import { annotations } from '../editor/annotations'
import type { Evidence } from '../sidecar/types'
import { useDesk } from './hooks'
import { Icon } from './icons'
import { cardsOf, Entry, Finished, type Card } from './Margin'
import { targetName } from '../evidence/name'
import type { BibEntry } from '../qmd/bib'
import { t } from '../i18n'

const plain = (text: string) => text.replace(/^\s*(?:[-+*]|\d+\.)\s+/gm, '').replace(/[*`$]/g, '').replace(/\s*\n\s*/g, ' ').trim()
const words = (c: Card, bib: BibEntry[]) => (c.evidence ? [targetName(c.evidence, bib), c.evidence.comment].filter(Boolean).join(t('　')) : plain(c.note!.body))

/** 余白のない幅で、いまの節のメモを1行だけ見せる。押すと、全文と操作がシートで開く。 */
export function NotesLine({ open, setOpen, openEvidence }: { open: boolean; setOpen: (on: boolean) => void; openEvidence: (e: Evidence) => void }) {
  const desk = useDesk()
  const [editing, setEditing] = useState<string | null>(null)
  const { active } = annotations.getState(desk.state)!
  const all = cardsOf(desk)
  const plans = all.filter((c) => c.note?.kind === 'plan')
  const here = all.filter((c) => c.now && c.note?.kind !== 'plan')
  const [first] = here.length ? here : plans.filter((c) => c.now)
  const rest = here.length - 1
  const finished = desk.project.chapter(desk.path).sidecar.notes.some((n) => n.done)
  const cards = [...plans, ...here]
  return (
    <>
      {first && !open && (
        <button type="button" className={`notes-line is-${first.note?.kind ?? (first.evidence ? 'evidence' : 'plain')}`} aria-haspopup="dialog" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
          <Icon name={first.evidence ? 'doc' : first.note!.kind === 'todo' ? 'flag' : first.note!.kind === 'plan' ? 'plan' : 'note'} />
          <span className="words-line">{words(first, desk.project.bib)}</span>
          {rest > 0 && <span className="more-count">{t('ほか{n}', { n: rest })}</span>}
          <Icon name="up" />
        </button>
      )}
      {open && (
        <>
          <div className="veil is-low" onClick={() => setOpen(false)} />
          <section className="notes-sheet" role="dialog" aria-label={t('この節のメモ')}>
            <header className="cover-head">
              <h2>{t('この節のメモ')}</h2>
              <button type="button" className="icon" aria-label={t('閉じる')} onClick={() => setOpen(false)}>
                <Icon name="x" />
              </button>
            </header>
            <div className="sheet-body">
              {!cards.length && <p className="empty">{t('この節にメモはまだありません。')}</p>}
              {cards.map((c) => (
                <Entry key={c.id} card={c} whole active={active === c.id} editing={editing === c.id} edit={(on) => setEditing(on ? c.id : null)} openEvidence={(e) => (setOpen(false), openEvidence(e))} done={() => setOpen(false)} />
              ))}
              {finished && <Finished />}
            </div>
          </section>
        </>
      )}
    </>
  )
}
