import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Desk } from '../desk'
import { nodeHtml, qmdHtml } from '../editor/render'
import { inFolder, languageName } from '../editions/edition'
import { offTerms } from '../editions/glossary'
import { hasWords, leftOf } from '../editions/pairs'
import { accept, confirm, decoOf, goNext, hereIn, join, paint, pairNow, remove, slotsOf, write, type Pair, type Slot } from '../editions/twins'
import { legible } from '../history/diff'
import { afterPaint, TOUCH } from '../platform/screen'
import type { Proposal } from '../sidecar/types'
import { Pieces } from './Diff'
import { fillImages, useDesk, useGrowing, useOutside } from './hooks'
import { Icon, type IconName } from './icons'
import { t, keys } from '../i18n'

/** 右の列。対になる章を、左と同じ編集画面で出す。 */
export function TwinPane({ folder, close, glossary, survey }: { folder: string; close: () => void; glossary: () => void; survey: () => void }) {
  const desk = useDesk()
  const { project, twin, main } = desk
  const page = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLElement>(null)
  // ほかの欄に替えるときは、書いていたほうの章を左に残す。
  useLayoutEffect(() => {
    desk.openTwin(folder)
    return () => desk.closeTwin(true)
  }, [desk, folder])
  useLayoutEffect(() => {
    if (!twin) return
    page.current!.append(twin.host)
    desk.settle(twin)
  }, [desk, twin])

  // 章を移ったときは、左右の本文を先に画面に出し、対応の印はそのすぐあとに付ける。
  const both = `${main.path} ${twin?.path}`
  const [shownFor, setShownFor] = useState('')
  const ready = shownFor === both
  useEffect(() => {
    if (ready) return
    return afterPaint(() => setShownFor(both))
  }, [both, ready])
  const p = ready ? pairNow(desk) : null
  const slots = p ? desk.columns.map((col) => ({ col, slots: slotsOf(desk, p, col) })) : []
  // 飾りを付け、枠の中を描く。枠は編集画面が作るので、作られたあとにもう一度描く。
  const [, again] = useState(0)
  useLayoutEffect(() => {
    if (!ready) return
    if (!p) return paint(main, { slots: [], blocks: [] })
    for (const x of slots) paint(x.col, decoOf(desk, p, x.col, x.slots))
    again((n) => n + 1)
  }, [desk.version, twin, ready])
  useEffect(() => () => paint(main, { slots: [], blocks: [] }), [main])
  useAligned(desk, p)
  // 次に移りそうな、前後の章の対応を、手の空いたときに調べておく。
  useEffect(() => {
    const timer = setTimeout(() => {
      const { book } = project.editionOf(main.path)
      const at = book.indexOf(main.path)
      const folder = desk.twinFolder
      for (const path of [book[at + 1], book[at - 1]]) {
        const peer = path && project.counterpart(path, folder)
        if (peer) project.pairing(path, peer)
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [desk, main.path, twin?.path, desk.version])

  const drawn = useGrowing(Math.max(0, ...slots.map((x) => x.slots.length)), `${main.path} ${twin?.path}`, 12, 40)
  const left = p && leftOf(p)
  const shown = project.editionOf(twin?.path || inFolder(main.path, project.editionOf(main.path).folder, desk.twinFolder)).lang
  const proposals = p ? desk.columns.flatMap((c) => slots.find((x) => x.col === c)!.slots.flatMap((s) => (s.proposal ? [{ path: c.path, proposal: s.proposal }] : []))) : []
  const off = useMemo(() => (p ? offTerms(p, desk.glossary) : []), [p?.targets, p?.sources, desk.glossary, desk.version])
  return (
    <section className="pane twin-pane" aria-label={t('対訳')}>
      <header>
        <b className="lang">{languageName(shown)}</b>
        {left && (
          <span className="left num" role="status">
            {left.missing + left.stale === 0 ? <span className="quiet">{t('翻訳は最新です')}</span> : null}
            {left.missing > 0 && <span>{t('未訳 {n}', { n: left.missing })}</span>}
            {left.stale > 0 && <span className="is-stale">{t('要更新 {n}', { n: left.stale })}</span>}
          </span>
        )}
        {left && left.missing + left.stale + proposals.length > 0 && (
          <button type="button" className="btn is-small" title={`${t('次の未訳か要更新の段落へ移動')} ${keys('⌘J')}`} onClick={() => goNext(desk)}>
            {t('次へ')}
          </button>
        )}
        <span className="grow" />
        {desk.translating ? (
          <span className="running" role="status">
            {t('翻訳中… {done}/{all}', { done: desk.translating.done, all: desk.translating.all })}
            <button type="button" className="btn is-small" onClick={() => desk.stopTranslating()}>
              {t('キャンセル')}
            </button>
          </span>
        ) : proposals.length > 1 ? (
          <>
            <button type="button" className="btn is-small is-on" onClick={() => acceptAll(desk, proposals)}>
              {t('すべて反映（{n}件）', { n: proposals.length })}
            </button>
            <button type="button" className="btn is-small" onClick={() => proposals.forEach((x) => project.dropProposals(x.path, [x.proposal.id]))}>
              {t('すべて無視')}
            </button>
          </>
        ) : (
          p && <Ask p={p} />
        )}
        <Menu p={p} glossary={glossary} survey={survey} />
        <button type="button" className="icon is-small" aria-label={t('対訳を閉じる')} title={`${t('対訳を閉じる')} ${keys('⌥⌘T')}`} onClick={close}>
          <Icon name="x" />
        </button>
      </header>
      {desk.translateError && (
        <p className="alert" role="alert">
          {desk.translateError}
          <button type="button" className="icon is-small" aria-label={t('閉じる')} onClick={() => ((desk.translateError = ''), desk.changed())}>
            <Icon name="x" />
          </button>
        </p>
      )}
      <main className={`sheet twin-sheet${twin?.path ? '' : ' is-empty'}`} ref={sheet} lang={shown}>
        <div className="page" ref={page} />
        {twin && !twin.path && !desk.arriving && <NoChapter lang={shown} />}
      </main>
      {off.length > 0 && <OffTerms desk={desk} p={p!} list={off} />}
      {slots.map(({ col, slots }) => {
        const boxes = new Map([...col.host.querySelectorAll<HTMLElement>('[data-slot]')].map((b) => [b.dataset.slot, b]))
        // カーソルに近い枠から描き、残りは画面に出たあとで足す。
        const at = col.editor.state.selection.head
        const near = slots.length > drawn ? new Set([...slots].sort((a, b) => Math.abs(a.pos - at) - Math.abs(b.pos - at)).slice(0, drawn)) : null
        return slots.map((s) => {
          if (near && !near.has(s)) return null
          const box = boxes.get(s.key)
          return box && createPortal(<SlotView slot={s} />, box, `${col === main ? 'l' : 'r'}:${s.key}`)
        })
      })}
    </section>
  )
}

function acceptAll(desk: Desk, list: { path: string; proposal: Proposal }[]) {
  let n = 0
  for (const [path, own] of Map.groupBy(list, (x) => x.path)) n += accept(desk, path, own.map((x) => x.proposal))
  desk.sayUndoable(t('訳案を{n}件反映しました', { n }))
}

function SlotView({ slot: s }: { slot: Slot }) {
  const desk = useDesk()
  const { project } = desk
  const { proposal } = s
  const box = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState(false)
  const html = useMemo(() => (proposal ? project.speaking(s.path, () => qmdHtml(proposal.text)) : s.key.startsWith('new:') ? project.speaking(s.from, () => nodeHtml(s.unit.node)) : ''), [proposal, s.unit.node, s.key])
  useEffect(() => fillImages(box.current, (src) => desk.image(src, s.from)), [html])
  const ai = !desk.translating
  const ask = () => void desk.translate({ path: s.path, from: s.from, only: s.key.startsWith('new:') ? [s.unit.bid] : pairNow(desk)?.back.get(s.unit.bid) })
  const act = (name: string, run: () => void, main = false, key = '') => (
    <button type="button" className={`btn is-small${main ? ' is-on' : ''}`} onClick={run}>
      {name}
      {key && !TOUCH && <span className="key">{key}</span>}
    </button>
  )
  const acts = (...list: ReactNode[]) => createElement('div', { className: 'acts' }, ...list)

  if (proposal) {
    const old = proposal.block && s.unit.type !== 'div' && s.kind !== 'copied' ? [proposal.block, ...(proposal.also ?? [])].map((b) => project.qmdOf(s.path, b)).join('\n\n') : null
    return (
      <div className={`twin-draft${s.now ? ' is-now' : ''}`} role="group" aria-label={t('訳案')}>
        {old && ['paragraph', 'heading'].includes(s.unit.type) ? <Pieces type={s.unit.type} pieces={legible(old, proposal.text)} /> : <div ref={box} className="reading" dangerouslySetInnerHTML={{ __html: html }} />}
        <Warnings list={proposal.warnings ?? []} />
        {acts(
          <span>{t('訳案')}</span>,
          act(t('反映'), () => (accept(desk, s.path, [proposal]), undefined), true, s.now ? keys('⌘↩') : ''),
          act(t('無視'), () => project.dropProposals(s.path, [proposal.id])),
        )}
      </div>
    )
  }
  if (s.key.startsWith('new:')) {
    const same = !hasWords(s.unit)
    return (
      <div className={`twin-ghost${s.now ? ' is-now' : ''}`} onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)}>
        <button type="button" className="words" aria-label={same ? t('原文と同じものを挿入') : t('訳を書く')} title={same ? t('原文と同じものを挿入') : t('クリックして訳を書く')} onClick={() => write(desk, s)}>
          <div ref={box} className={`reading is-${s.unit.type}${s.unit.type === 'heading' ? s.unit.node.attrs.level : ''}`} dangerouslySetInnerHTML={{ __html: html }} />
        </button>
        {(s.now || over || TOUCH) &&
          acts(
            s.kind === 'extra' && <span>{t('{lang}だけにある段落', { lang: languageName(project.editionOf(s.from).lang) })}</span>,
            ai && !same && <Act name={t('AI で翻訳')} run={ask} />,
            <Act name={s.kind === 'extra' ? t('対応なしにする') : t('訳さない')} run={() => confirm(desk, s)} />,
          )}
      </div>
    )
  }
  if (!s.now) return null
  const said = { stale: t('原文が変わりました'), copied: t('まだ訳していません'), gone: t('対応する原文がありません') }[s.kind as 'stale' | 'copied' | 'gone']
  return (
    <div className="twin-note" role="group" aria-label={said}>
      {s.change && <Pieces type={s.change.type} pieces={legible(s.change.before, s.change.after)} />}
      {acts(
        <span>{said}</span>,
        ai && s.kind !== 'gone' && act(s.kind === 'copied' ? t('AI で翻訳') : t('AI で訳案を作成'), ask, true),
        s.kind === 'gone' ? act(t('削除'), () => remove(desk, s)) : null,
        act(s.kind === 'stale' ? t('確認済みにする') : t('このままにする'), () => confirm(desk, s), false, s.kind === 'gone' ? '' : keys('⌘↩')),
      )}
    </div>
  )
}
const Act = ({ name, run }: { name: string; run: () => void }) => (
  <button type="button" className="btn is-small" onClick={run}>
    {name}
  </button>
)

/** 訳で抜けたり増えたりした、参照や式。 */
function Warnings({ list }: { list: string[] }) {
  const of = (sign: string) => list.filter((x) => x.startsWith(sign)).map((x) => x.slice(2))
  const [lost, added] = [of('-'), of('+')]
  return (
    <>
      {lost.length > 0 && <p className="warn">{t('原文にあって、訳にないもの: {list}', { list: lost.join(t('、')) })}</p>}
      {added.length > 0 && <p className="warn">{t('原文になく、訳にあるもの: {list}', { list: added.join(t('、')) })}</p>}
    </>
  )
}

/** AI に頼む範囲を選ぶ。 */
function Ask({ p }: { p: Pair }) {
  const desk = useDesk()
  const [open, setOpen] = useState(false)
  const box = useOutside<HTMLDivElement>(open, () => setOpen(false))
  // 本全体を数えるので、メニューを開いたときだけにする。
  const n = open ? desk.untranslated(p) : 0
  const active = desk.columns.find((c) => c.path === desk.path)!
  const here = hereIn(active)
  const own = active.path === p.source ? here : here && p.back.get(here)?.[0]
  const rest = open ? desk.restOfBook() : 0
  const item = (name: string, off: boolean, run: () => void) => (
    <button type="button" role="menuitem" disabled={off} onClick={() => (setOpen(false), run())}>
      {name}
    </button>
  )
  return (
    <div className="ask-ai" ref={box}>
      <button type="button" className="btn is-small" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('AI で翻訳')}
      </button>
      {open && (
        <div className="float pulldown" role="menu" aria-label={t('AI で翻訳')}>
          {item(t('この段落'), !own || !p.sources.some((s) => s.bid === own), () => void desk.translate({ path: p.target, from: p.source, only: [own!] }))}
          {item(t('この章の未訳と要更新（{n}段落）', { n }), !n, () => void desk.translate({ path: p.target, from: p.source }))}
          {item(t('本全体の未訳と要更新（{n}段落）', { n: rest }), !rest, () => void desk.translateBook())}
          <p className="quiet">{t('訳案は、「反映」を押すまで原稿に入りません。')}</p>
        </div>
      )}
    </div>
  )
}

function Menu({ p, glossary, survey }: { p: Pair | null; glossary: () => void; survey: () => void }) {
  const desk = useDesk()
  const [open, setOpen] = useState(false)
  const box = useOutside<HTMLDivElement>(open, () => setOpen(false))
  const { project } = desk
  const { editions } = project
  const skipped = (p && project.chapter(p.target).sidecar.skipped) ?? []
  const item = (icon: IconName | null, name: string, run: () => void, off = false) => (
    <button key={name} type="button" role="menuitem" disabled={off} onClick={() => (setOpen(false), run())}>
      <span className="tick">{icon && <Icon name={icon} />}</span>
      {name}
    </button>
  )
  return (
    <div className="ask-ai" ref={box}>
      <button type="button" className="icon is-small" aria-label={t('対訳の操作')} title={t('対訳の操作')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="dots" />
      </button>
      {open && (
        <div className="float pulldown" role="menu" aria-label={t('対訳の操作')}>
          {item('bars', t('章ごとの翻訳状況…'), survey)}
          {item('list', t('訳語集…'), glossary)}
          <hr />
          {item('graph', t('カーソルのある段落どうしを対応付ける'), () => (join(desk) ? desk.say(t('左右の段落を対応付けました')) : desk.say(t('左右の両方で、対応付ける段落にカーソルを置いてください'))), !p)}
          {item('swap', t('左右を入れ替える'), () => desk.swapTwin(), !desk.twin?.path)}
          {skipped.length > 0 && item('restore', t('訳さない段落を元に戻す（{n}件）', { n: skipped.length }), () => project.unskip(p!.target))}
          {editions.length > 2 && (
            <>
              <hr />
              {editions.slice(1).map((e) => item(e.folder === (desk.twinFolder || project.editionOf(desk.main.path).folder) ? 'check' : null, languageName(e.lang), () => desk.openTwin(e.folder)))}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** 対になる章がまだない。 */
function NoChapter({ lang }: { lang: string }) {
  const desk = useDesk()
  const [busy, setBusy] = useState(false)
  const make = async () => {
    setBusy(true)
    try {
      await desk.makeCounterpart()
    } catch (e) {
      desk.say(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }
  return (
    <div className="no-chapter">
      <p>{t('この章の{lang}版は、まだありません。', { lang: languageName(lang) })}</p>
      <button type="button" className="btn is-main" disabled={busy} onClick={() => void make()}>
        {t('この章を作成')}
      </button>
    </div>
  )
}

/** 訳語集と違う訳。間違いとは限らないので、下に小さく出す。 */
function OffTerms({ desk, p, list }: { desk: Desk; p: Pair; list: ReturnType<typeof offTerms> }) {
  const [open, setOpen] = useState(false)
  return (
    <footer className="off-terms">
      <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'down' : 'right'} />
        {t('訳語集と違う訳 {n}件', { n: list.length })}
      </button>
      {open && (
        <div>
          {list.map(({ block, term }) => (
            <button key={`${block}${term[0]}`} type="button" onClick={() => desk.reveal(p.target, { block, quote: null })}>
              {t('{from} → {to}', { from: term[0], to: term[1] })}
              <span className="quiet">{p.targets.find((u) => u.bid === block)?.text.slice(0, 60)}</span>
            </button>
          ))}
        </div>
      )}
    </footer>
  )
}

// ───── 左右の高さをそろえる ─────

/** 送ったほうの列に、もう片方を合わせる。組になる段落の上端どうしを目印に、あいだは比例で決める。 */
function useAligned(desk: Desk, p: Pair | null) {
  const pair = useRef(p)
  pair.current = p
  const { main, twin } = desk
  // 対応は、左右の本文より遅れて分かる。分かったときに、もう一度合わせる。
  const paired = !!p
  useEffect(() => {
    if (!twin) return
    const cols = [main, twin]
    const sheets = cols.map((c) => c.host.closest<HTMLElement>('.sheet'))
    if (!sheets[0] || !sheets[1]) return
    let driver = 0
    let frame = 0
    const follow = (y?: number) => align(desk, pair.current, driver, sheets as HTMLElement[], y)
    const offs = sheets.map((sheet, i) => {
      const take = () => void (driver = i)
      const scroll = () => {
        if (driver !== i) return
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => follow())
      }
      for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown', 'focusin']) sheet!.addEventListener(type, take, { passive: true, capture: true })
      sheet!.addEventListener('scroll', scroll, { passive: true })
      return () => {
        for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown', 'focusin']) sheet!.removeEventListener(type, take, true)
        sheet!.removeEventListener('scroll', scroll)
      }
    })
    /** カーソルが別の段落に移ったら、その段落の高さで合わせる。 */
    let last = ''
    const stop = desk.subscribe(() => {
      const col = desk.columns.find((c) => c.path === desk.path)
      if (!col || !twin.path) return
      const key = `${desk.path}#${hereIn(col)}`
      if (key === last) return
      last = key
      driver = cols.indexOf(col)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => col.editor.view.hasFocus() && follow(col.editor.view.coordsAtPos(col.editor.state.selection.head).top))
    })
    const start = requestAnimationFrame(() => follow())
    return () => (offs.forEach((f) => f()), stop(), cancelAnimationFrame(frame), cancelAnimationFrame(start))
  }, [desk, main, twin, main.path, twin?.path, paired])
}

/**
 * 長さ `a` の段落を `t` だけ進んだとき、長さ `b` の相手をどれだけ進めるか。
 * 段落の頭がそろって見えるように、まずは同じだけ進める。相手が短ければ終わりで待ち、長ければ後ろの4割で追い付く。
 */
export function along(t: number, a: number, b: number): number {
  if (a >= b) return Math.min(t, b)
  const same = a * 0.6
  return t <= same ? t : same + ((t - same) * (b - same)) / Math.max(1, a - same)
}

function align(desk: Desk, p: Pair | null, driver: number, sheets: HTMLElement[], at?: number) {
  if (!p || !desk.twin?.path) return
  const cols = [desk.main, desk.twin]
  const [a, b] = [driver, 1 - driver]
  const [from, to] = [sheets[a], sheets[b]]
  const [ra, rb] = [from.getBoundingClientRect(), to.getBoundingClientRect()]
  // 章の頭と終わりでは、そこまで送れるように、合わせる高さを端に寄せる。
  const y = at ?? ra.top + Math.min(from.scrollTop, ra.height * 0.35)
  const places = cols.map((col) => {
    const { doc } = col.editor.state
    const map = new Map<string, Element>()
    doc.forEach((n, pos) => {
      const dom = col.editor.view.nodeDOM(pos)
      if (dom instanceof HTMLElement && !map.has(n.attrs.bid)) map.set(n.attrs.bid, dom)
    })
    // 訳のない所では、枠のほうに合わせる。
    for (const slot of col.host.querySelectorAll<HTMLElement>('[data-slot^="new:"]')) map.set(slot.dataset.slot!.slice(4), slot)
    return map
  })
  const top = (i: number, bid: string) => places[i].get(bid)?.getBoundingClientRect().top
  const rails: [number, number][] = []
  const add = (s: string, u: string) => {
    const left = cols[0].path === p.source
    const [m, n] = left ? [s, u] : [u, s]
    const [x, z] = [top(a, a ? n : m), top(b, b ? n : m)]
    // 2つの段落と組になっているときは、1つ目の頭に合わせる。
    if (x !== undefined && z !== undefined && x > (rails.at(-1)?.[0] ?? -Infinity) && z >= (rails.at(-1)?.[1] ?? -Infinity)) rails.push([x, z])
  }
  for (const s of p.sources) add(s.bid, p.forth.get(s.bid)?.[0] ?? s.bid)
  if (!rails.length) return
  const i = rails.findLastIndex(([x]) => x <= y)
  const [x0, z0] = rails[Math.max(i, 0)]
  const next = rails[i + 1]
  const goal = z0 + (i < 0 || !next ? y - x0 : along(y - x0, next[0] - x0, next[1] - z0))
  const by = goal - rb.top - (y - ra.top)
  if (Math.abs(by) > 1) to.scrollBy({ top: by, behavior: 'instant' })
}

