import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { readable, slipsOf, TERMS_FILE, type Slip, type Term } from '../review/terms'
import type { Project } from '../project'
import { useDesk, useOutside } from './hooks'
import { Icon } from './icons'
import { Dialog } from './Sync'
import { tall } from '../platform/screen'
import { t } from '../i18n'

export interface Variant {
  now: string
  fixed: string
  note: string
  places: { path: string; block: string; from: number; to: number }[]
}

/** 本全体の、表記ルールと違う書き方。同じ書き方ごとにまとめ、多い順に。 */
export function variantsOf(project: Project): Variant[] {
  const all = new Map<string, Variant>()
  for (const path of project.book) {
    for (const s of slipsOf(project.chapter(path).doc, project.terms)) {
      const key = `${s.now}\0${s.fixed}`
      if (!all.has(key)) all.set(key, { now: s.now, fixed: s.fixed, note: s.term.note, places: [] })
      all.get(key)!.places.push({ path, block: s.block ?? '', from: s.from, to: s.to })
    }
  }
  return [...all.values()].sort((a, b) => b.places.length - a.places.length)
}

/** 打つ手が止まってから数え直す。 */
export function useVariants(): Variant[] {
  const { project, state } = useDesk()
  const [found, setFound] = useState<Variant[]>([])
  useEffect(() => {
    const timer = setTimeout(() => setFound(project.terms.length ? variantsOf(project) : []), 500)
    return () => clearTimeout(timer)
  }, [project, project.version, project.terms, state.doc])
  return found
}

/** 表記をまとめて直し、取り消すボタンを付けて知らせる。 */
function useCorrect() {
  const desk = useDesk()
  return (now: string, fixed: string) => {
    const done = desk.correct(desk.project.book, (s) => s.now === now && s.fixed === fixed)
    const undo = () => {
      const kept = desk.unamend(done)
      desk.say(kept ? t('修正を取り消しました（その後に編集した{n}章は変更していません）', { n: kept }) : t('修正を取り消しました'))
    }
    if (done.length) desk.say(t('「{now}」をすべて「{fixed}」に修正しました', { now, fixed }), { name: t('取り消す'), run: undo }, 30_000)
  }
}

/** 原稿の中の、表記ルールと違う書き方に線を引く。押すと、直し方を出す。 */
export function TermMarks({ variants }: { variants: Variant[] }) {
  const desk = useDesk()
  const { state, view, project, path, on } = desk
  const { doc, selection } = state
  const correct = useCorrect()
  const slips = useMemo(() => slipsOf(doc, project.terms), [doc, project.terms])
  const caret = selection.empty ? selection.head : -1
  const [asked, setAsked] = useState<{ doc: typeof doc; at: number } | null>(null)

  // 打っている途中の言葉には、まだ線を引かない。
  const typing = asked?.doc === doc ? null : slips.find((s) => s.to === caret)
  useEffect(() => {
    if (!CSS.highlights) return
    if (!slips.length) return void CSS.highlights.delete('term')
    return on.near.color(() => {
      if (view.state.doc !== doc) return
      const ranges = slips
        .filter((s) => s !== typing && !on.near.isFarAt(s.from))
        .slice(0, 1500)
        .flatMap((s) => {
          const [a, b] = [view.domAtPos(s.from, 1), view.domAtPos(s.to, -1)]
          const range = new Range()
          try {
            range.setStart(a.node, a.offset)
            range.setEnd(b.node, b.offset)
          } catch {
            return []
          }
          return [range]
        })
      CSS.highlights.set('term', new Highlight(...ranges))
    })
  }, [slips, typing, view, path])
  useEffect(() => () => void CSS.highlights?.delete('term'), [])

  useEffect(() => {
    const click = () =>
      requestAnimationFrame(() => {
        const now = desk.state
        if (now.selection.empty && !desk.reading) setAsked({ doc: now.doc, at: now.selection.head })
      })
    const { host } = desk
    host.addEventListener('click', click)
    return () => host.removeEventListener('click', click)
  }, [desk, desk.host])

  const hit = asked && asked.doc === doc && asked.at === caret ? slips.find((s) => s.from <= caret && s.to >= caret) : undefined
  if (!hit) return null
  const same = variants.find((v) => v.now === hit.now && v.fixed === hit.fixed)?.places.length ?? 1
  return <Hint slip={hit} same={same} close={() => setAsked(null)} fix={() => (desk.correct([path], (s) => s.from === hit.from && s.now === hit.now), setAsked(null), desk.focus())} fixAll={() => (correct(hit.now, hit.fixed), setAsked(null))} />
}

function Hint({ slip, same, fix, fixAll, close }: { slip: Slip; same: number; fix: () => void; fixAll: () => void; close: () => void }) {
  const desk = useDesk()
  const box = useOutside<HTMLDivElement>(true, close)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const a = desk.view.coordsAtPos(slip.from)
      const r = box.current!.getBoundingClientRect()
      const below = a.bottom + 8 + r.height < tall() - 60
      setAt({ left: Math.max(8, Math.min(a.left - 6, innerWidth - r.width - 8)), top: below ? a.bottom + 6 : a.top - r.height - 6 })
    }
    place()
    const { sheet } = desk
    sheet?.addEventListener('scroll', place)
    return () => sheet?.removeEventListener('scroll', place)
  }, [desk, slip])
  return (
    <div ref={box} className="float term-hint" role="dialog" aria-label={t('表記の修正')} style={at ?? { left: 0, top: 0, visibility: 'hidden' }} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" className="btn is-on" onClick={fix}>
        {t('「{x}」に修正', { x: slip.fixed })}
      </button>
      {same > 1 && (
        <button type="button" className="btn" onClick={fixAll}>
          {t('本全体で修正（{n}か所）', { n: same })}
        </button>
      )}
      {slip.term.note && <p>{slip.term.note}</p>}
    </div>
  )
}

const SHOWN = 60
/** 「校正」に出す、本全体の表記のまとめ。 */
export function TermGroups({ variants, add }: { variants: Variant[]; add: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const correct = useCorrect()
  const [open, setOpen] = useState<string | null>(null)
  const total = variants.reduce((n, v) => n + v.places.length, 0)
  const [listed, setListed] = useState(false)
  /** 1つのルールに、いくつも書き方が並んでいるものは、1行にまとめる。 */
  const rules = useMemo(() => [...Map.groupBy(project.terms, (x) => `${x.file}#${x.at}`).values()].map((same) => ({ ...same[0], words: same.flatMap((x) => readable(x.from)) })), [project.terms])
  const drop = async (r: Term) => {
    try {
      const back = await project.dropTerm(r)
      desk.say(t('ルール「{x}」を削除しました', { x: r.expected }), { name: t('元に戻す'), run: () => void back().catch((e) => desk.say(String(e))) }, 10_000)
    } catch (e) {
      desk.say(e instanceof Error ? e.message : String(e))
    }
  }
  const around = (p: Variant['places'][number]) => {
    const $at = project.chapter(p.path).doc.resolve(p.from)
    const before = $at.parent.textBetween(0, $at.parentOffset, '', '□')
    const rest = $at.parent.textBetween($at.parentOffset + (p.to - p.from), $at.parent.content.size, '', '□')
    return { before: (before.length > 12 ? '…' : '') + before.slice(-12), after: rest.slice(0, 30) }
  }
  return (
    <section aria-label={t('表記の問題')}>
      {total > 0 && <div className="group">{t('表記の問題 {n}件', { n: total })}</div>}
      <div className="group">
        <button type="button" className="fold" aria-expanded={listed} disabled={!rules.length} onClick={() => setListed(!listed)}>
          <Icon name={listed ? 'down' : 'right'} />
          {t('表記ルール {n}件', { n: rules.length })}
        </button>
        <button type="button" className="btn is-small" style={{ marginLeft: 'auto' }} title={t('統一する表記を {file} に登録します。textlint も同じファイルを使います', { file: TERMS_FILE })} onClick={add}>
          {t('ルールを追加…')}
        </button>
      </div>
      {listed && (
        <ul className="rules">
          {rules.map((r) => (
            <li key={`${r.file}#${r.at}`}>
              <span className="now">{r.words.length ? r.words.join(t('、')) : t('全角と半角、大文字と小文字の違い')}</span>
              <span aria-hidden="true">→</span>
              <b>{r.expected}</b>
              {r.note && <small className="quiet">{r.note}</small>}
              <button type="button" className="icon is-small" aria-label={t('ルール「{x}」を削除', { x: r.expected })} title={t('ルールを削除')} onClick={() => void drop(r)}>
                <Icon name="x" />
              </button>
            </li>
          ))}
          <li className="quiet">{t('違う書き方が原稿にあると、下線を引いて知らせます。{file} に保存されています。', { file: rules[0]?.file ?? TERMS_FILE })}</li>
        </ul>
      )}
      {variants.map((v) => {
        const key = `${v.now}→${v.fixed}`
        return (
          <article key={key} className="finding is-term">
            <header>
              <button type="button" className="fold" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                <Icon name={open === key ? 'down' : 'right'} />
                <del>{v.now}</del> → <ins>{v.fixed}</ins>
                <span className="num">{t('{n}か所', { n: v.places.length })}</span>
              </button>
              <button type="button" className="btn is-small is-on" onClick={() => correct(v.now, v.fixed)}>
                {t('すべて修正')}
              </button>
            </header>
            {v.note && <p>{v.note}</p>}
            {open === key && (
              <ul>
                {v.places.slice(0, SHOWN).map((p, i) => {
                  const { before, after } = around(p)
                  return (
                    <li key={i}>
                      {p.path !== v.places[i - 1]?.path && <small>{project.title(p.path)}</small>}
                      <button
                        type="button"
                        onClick={() => desk.reach(p.path, p.block, p.to)}
                      >
                        {before}
                        <mark>{v.now}</mark>
                        {after}
                      </button>
                    </li>
                  )
                })}
                {v.places.length > SHOWN && <li className="quiet">{t('ほか{n}か所', { n: v.places.length - SHOWN })}</li>}
              </ul>
            )}
          </article>
        )
      })}
    </section>
  )
}

/** 表記のルールを1つ登録する。 */
export function TermDialog({ word, close }: { word: string; close: () => void }) {
  const desk = useDesk()
  const [from, setFrom] = useState(word)
  const [to, setTo] = useState('')
  const [error, setError] = useState('')
  const second = useRef<HTMLInputElement>(null)
  useEffect(() => void (word && second.current?.focus()), [])
  const ready = from.trim() && to.trim() && from.trim() !== to.trim()
  const save = async () => {
    try {
      await desk.project.addTerm(to.trim(), from.trim())
      close()
      desk.say(t('表記ルールを追加しました（{from} → {to}）', { from: from.trim(), to: to.trim() }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <Dialog name={t('表記ルールを追加')} close={close}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) void save()
        }}
      >
        <p>{t('本の中で統一する表記を登録します。違う表記には下線が付き、まとめて修正できます。')}</p>
        <input type="text" aria-label={t('使わない表記')} placeholder={t('使わない表記（例: コンセンサス）')} value={from} onChange={(e) => setFrom(e.target.value)} autoFocus={!word} />
        <input ref={second} type="text" aria-label={t('統一する表記')} placeholder={t('統一する表記（例: 合意）')} value={to} onChange={(e) => setTo(e.target.value)} />
        <p className="quiet">{t('{file} に保存されます。', { file: TERMS_FILE })}</p>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={!ready}>
            {t('追加')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
