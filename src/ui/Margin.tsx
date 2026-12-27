import { cmdKey } from '../platform/keys'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DRAFT_NAMES } from '../book'
import type { Desk } from '../desk'
import { annotations } from '../editor/annotations'
import { qmdHtml } from '../editor/render'
import type { DraftKind, Evidence, Note } from '../sidecar/types'
import { composing, useDesk, useResize } from './hooks'
import { Icon, type IconName } from './icons'
import { sectionAt } from './tree'
import { isDecoy, TOUCH } from '../platform/screen'
import { t } from '../i18n'
import { targetName } from '../evidence/name'


export type Card = { id: string; from: number; to: number; now: boolean } & ({ note: Note; evidence?: undefined } | { evidence: Evidence; note?: undefined })
interface Spot {
  top: number
  /** いまの節のメモが、画面の上に貼り付いたまま下がれる所。 */
  end: number
}

const GAP = 6
const KIND_ICONS: Record<DraftKind, IconName> = { plan: 'plan', memo: 'note', todo: 'flag' }

/** 開いている章の、メモと根拠。`now` は、いまの節のもの。 */
export function cardsOf(desk: Desk): Card[] {
  const { state } = desk
  const { pins } = annotations.getState(state)!
  const { sidecar } = desk.project.chapter(desk.path)
  const here = sectionAt(state.doc, state.selection.from)
  return [...sidecar.notes.map((note) => ({ id: note.id, note })), ...sidecar.evidence.map((evidence) => ({ id: evidence.id, evidence }))]
    .flatMap((x): Card[] => {
      const pin = pins.get(x.id)
      return pin && !pin.lost ? [{ ...x, from: pin.from, to: pin.to, now: sectionAt(state.doc, pin.from) === here }] : []
    })
    .sort((a, b) => a.from - b.from)
}

export function Entry({ card: c, active, editing, edit, openEvidence, placeOnCanvas, whole = false, done }: { card: Card; active: boolean; editing: boolean; edit: (on: boolean) => void; openEvidence: (e: Evidence) => void; placeOnCanvas?: (c: Card) => void; whole?: boolean; done?: () => void }) {
  const desk = useDesk()
  return (
    <NoteCard
      id={c.id}
      kind={c.note?.kind}
      icon={c.evidence ? 'doc' : c.note!.kind && KIND_ICONS[c.note!.kind]}
      name={c.evidence ? targetName(c.evidence, desk.project.bib) : c.note!.kind && c.note!.kind !== 'memo' ? t(DRAFT_NAMES[c.note!.kind]) : ''}
      open={c.evidence && (() => openEvidence(c.evidence!))}
      body={c.evidence ? c.evidence.comment : c.note!.body}
      now={c.now || whole}
      whole={whole}
      active={active}
      editing={editing}
      edit={edit}
      write={(text) => {
        if (c.evidence) c.evidence.comment = text
        else c.note!.body = text
        desk.project.touch(desk.path)
      }}
      hover={(on) => desk.activate(on ? c.id : null)}
    >
      {c.note ? (
        <>
          <Act icon="pencil" name={t('編集')} run={() => edit(true)} />
          <Act icon="into" name={t('本文に挿入')} run={() => (done?.(), desk.copyIntoText(c.note!))} />
          {placeOnCanvas && <Act icon="canvas" name={t('キャンバスに置く')} run={() => placeOnCanvas(c)} />}
          <Act icon="check" name={t('解決')} run={() => desk.finishNote(desk.path, c.id)} />
        </>
      ) : (
        <>
          <Act icon="pencil" name={t('コメント')} run={() => edit(true)} />
          {placeOnCanvas && <Act icon="canvas" name={t('キャンバスに置く')} run={() => placeOnCanvas(c)} />}
          <Act icon="x" name={t('解除')} run={() => desk.dropEvidence(c.id)} />
        </>
      )}
    </NoteCard>
  )
}

/** 原稿の右の余白。メモと根拠を、結んだ見出しや文の高さに並べる。いま書いている節のものだけを濃く、全文で出す。 */
export function Margin({ openEvidence, placeOnCanvas, nowOnly, done }: { openEvidence: (e: Evidence) => void; placeOnCanvas?: (c: Card) => void; nowOnly: boolean; done: boolean }) {
  const desk = useDesk()
  const box = useRef<HTMLElement>(null)
  const { state } = desk
  const pins = annotations.getState(state)!
  const [spots, setSpots] = useState<Record<string, Spot>>({})
  const [editing, setEditing] = useState<string | null>(null)
  useResize(desk.host)
  // 遠い段落を組むと、結んだ文の高さが分かる。段落の高さが変わらなくても、置き直す。
  const { near } = desk.on
  const [, again] = useState(0)
  useEffect(() => near.onRelease(() => again((n) => n + 1)), [near])

  const cards = cardsOf(desk)
  const shown = cards.filter((c) => !nowOnly || (c.now && c.note))

  // 結んだ所の高さに置き、重なるときは下へずらす。いまの節のものは、なるべく動かさずにほかをよける。
  useLayoutEffect(() => {
    if (!box.current) return
    const base = box.current.getBoundingClientRect().top
    const size = state.doc.content.size
    const height = (id: string) => box.current!.querySelector<HTMLElement>(`[data-card="${id}"]`)?.offsetHeight ?? 40
    const want = shown.map((c) => desk.topOf(Math.min(c.from + (pins.pins.get(c.id)!.quote ? 0 : 1), size)) - base - 4)
    const tops = [...want]
    for (let i = 1; i < tops.length; i++) tops[i] = Math.max(want[i], tops[i - 1] + height(shown[i - 1].id) + GAP)
    const first = shown.findIndex((c) => c.now)
    if (first > 0 && tops[first] > want[first]) {
      // 前の節のメモを上へ詰めて、いまの節のものを見出しの横に戻す。
      let floor = want[first]
      const up = [...tops]
      for (let i = first - 1; i >= 0 && up[i] + height(shown[i].id) + GAP > floor; i--) floor = up[i] = floor - height(shown[i].id) - GAP
      if (up[0] >= 0) {
        up[first] = want[first]
        for (let i = first + 1; i < up.length; i++) up[i] = Math.max(want[i], up[i - 1] + height(shown[i - 1].id) + GAP)
        tops.splice(0, tops.length, ...up)
      }
    }
    const bottom = box.current.offsetHeight
    const next = Object.fromEntries(shown.map((c, i) => [c.id, { top: tops[i], end: i + 1 < tops.length ? tops[i + 1] - GAP : bottom }]))
    setSpots((old) => (same(old, next) ? old : next))
  })

  return (
    <aside className="margin" ref={box} aria-label={t('余白のメモ')}>
      {shown.map((c) => {
        const spot = spots[c.id]
        return (
          // 置く所が長いとき、中身は画面の上に貼り付いて残る。
          <div key={c.id} className={`rail${c.now ? ' is-now' : ''}`} style={{ top: spot?.top ?? 0, height: c.now && spot ? spot.end - spot.top : undefined }}>
            <Entry card={c} active={pins.active === c.id} editing={editing === c.id} edit={(on) => setEditing(on ? c.id : null)} openEvidence={openEvidence} placeOnCanvas={placeOnCanvas} />
          </div>
        )
      })}
      {done && <Finished />}
    </aside>
  )
}

const same = (a: Record<string, Spot>, b: Record<string, Spot>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([k, v]) => a[k] && Math.abs(a[k].top - v.top) < 1 && Math.abs(a[k].end - v.end) < 1)

const Act = ({ icon, name, run }: { icon: IconName; name: string; run: () => void }) => (
  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={run}>
    <Icon name={icon} />
    {name}
  </button>
)

/** メモの中身。`short` なら数行で切り、続きがあることを薄さで見せる。`more` を渡すと「続き」も出す。 */
function Body({ text, short, edit, more }: { text: string; short: boolean; edit?: () => void; more?: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const html = useMemo(() => qmdHtml(text), [text])
  const [cut, setCut] = useState(false)
  useLayoutEffect(() => {
    const el = box.current!
    setCut(short && el.scrollHeight > el.clientHeight + 4)
  })
  return (
    <>
      <div
        ref={box}
        className={`body${short ? ' is-clamped' : ''}${cut ? ' is-cut' : ''}`}
        // 文を選んで写すときは、直す欄にしない。
        onClick={edit && (() => getSelection()?.isCollapsed !== false && edit())}
        title={edit && t('クリックして編集')}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {cut && more && (
        <button type="button" className="more" onMouseDown={(e) => e.preventDefault()} onClick={more}>
          {t('続きを表示')}
        </button>
      )}
    </>
  )
}

interface CardProps {
  id: string
  kind?: DraftKind
  icon?: IconName
  name: string
  open?: () => void
  body: string
  now: boolean
  active: boolean
  editing: boolean
  /** 切らずに、全文を出す。 */
  whole: boolean
  edit: (on: boolean) => void
  write: (text: string) => void
  hover: (on: boolean) => void
  children: ReactNode
}

function NoteCard({ id, kind, icon, name, open, body, now, whole, active, editing, edit, write, hover, children }: CardProps) {
  const desk = useDesk()
  // 章の設計は長い。全文を出すと、次の節のメモが見出しから離れるので、押したときだけ広げる。
  const [full, setFull] = useState(false)
  const short = !whole && (!now || (kind === 'plan' && !full))
  return (
    <div
      data-card={id}
      className={`memo is-${kind ?? (open ? 'evidence' : 'plain')}${now ? ' is-now' : ''}${active ? ' is-active' : ''}`}
      onMouseEnter={() => !TOUCH && hover(true)}
      onMouseLeave={() => !TOUCH && hover(false)}
    >
      {name && (
        <div className="kind">
          {icon && <Icon name={icon} />}
          {open ? (
            <button type="button" className="source" onClick={open}>
              {name}
            </button>
          ) : (
            name
          )}
        </div>
      )}
      {editing ? (
        <Field
          label={open ? t('根拠についてのコメント') : t('メモ')}
          value={body}
          close={(text) => {
            if (text !== null && text !== body && (text.trim() || open)) write(text)
            edit(false)
            desk.focus()
          }}
        />
      ) : (
        body && <Body text={body} short={short} edit={() => edit(true)} more={now ? () => setFull(true) : undefined} />
      )}
      {!editing && <div className="acts">{children}</div>}
    </div>
  )
}

/** 書いた分だけ伸びる欄。⌘Return か外を押して終え、Esc は元に戻す。 */
export function Field({ label, value, placeholder, close }: { label: string; value: string; placeholder?: string; close: (text: string | null) => void }) {
  const [text, setText] = useState(value)
  const ref = useRef<HTMLTextAreaElement>(null)
  const closed = useRef(false)
  const finish = (result: string | null) => {
    if (closed.current) return
    closed.current = true
    close(result)
  }
  useLayoutEffect(() => {
    ref.current!.focus()
    ref.current!.setSelectionRange(value.length, value.length)
  }, [])
  useLayoutEffect(() => {
    const el = ref.current!
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [text])
  const press = (e: React.MouseEvent) => e.preventDefault()
  return (
    <>
      <textarea
        ref={ref}
        rows={1}
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => !isDecoy(e.relatedTarget) && finish(text)}
        onKeyDown={(e) => {
          if (composing(e)) return
          // ⌘S は、欄の中身を付けてから、そのまま保存へ渡す。
          if (e.key === 's' && cmdKey(e)) return finish(text)
          if (e.key === 'Escape') finish(null)
          else if (e.key === 'Enter' && cmdKey(e)) finish(text)
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      />
      {TOUCH && (
        <div className="field-acts">
          <button type="button" className="btn is-small" onMouseDown={press} onClick={() => finish(null)}>
            {t('キャンセル')}
          </button>
          <button type="button" className="btn is-small is-main" onMouseDown={press} onClick={() => finish(text)}>
            {t('追加')}
          </button>
        </div>
      )}
    </>
  )
}

/** いまの節の覚え書きと根拠。余白が出せないときに、右の欄や原稿の下に添える。 */
export function SectionNotes({ openEvidence }: { openEvidence: (e: Evidence) => void }) {
  const desk = useDesk()
  const { state } = desk
  const pins = annotations.getState(state)!
  const here = sectionAt(state.doc, state.selection.from)
  const { sidecar } = desk.project.chapter(desk.path)
  const isHere = (id: string) => {
    const pin = pins.pins.get(id)
    return !!pin && !pin.lost && sectionAt(state.doc, pin.from) === here
  }
  const notes = sidecar.notes.filter((n) => n.kind !== 'plan' && isHere(n.id))
  const evidence = sidecar.evidence.filter((e) => isHere(e.id))
  if (!notes.length && !evidence.length) return null
  return (
    <div className="section-notes" role="note" aria-label={t('この節の構想メモ')}>
      {notes.map((n) => (
        <div key={n.id} className={`is-${n.kind ?? 'plain'}`}>
          <Icon name={n.kind === 'todo' ? 'flag' : 'note'} />
          <Body text={n.body} short />
        </div>
      ))}
      {evidence.map((e) => (
        <button key={e.id} type="button" className="source" title={e.quote?.exact} onClick={() => openEvidence(e)}>
          <Icon name="doc" />
          {targetName(e, desk.project.bib)}
          {e.quote && <span className="quiet">{t('「{x}」', { x: e.quote.exact })}</span>}
        </button>
      ))}
    </div>
  )
}

/** 片付けたメモ。「表示」メニューから出す。 */
export function Finished() {
  const desk = useDesk()
  const notes = desk.project.chapter(desk.path).sidecar.notes.filter((n) => n.done)
  return (
    <section className="finished" aria-label={t('解決済みのメモ')}>
      <h3>{t('解決済みのメモ')}</h3>
      {!notes.length && <p>{t('この章にはありません。')}</p>}
      {notes.map((n) => (
        <div key={n.id} className="memo">
          <div className="body" dangerouslySetInnerHTML={{ __html: qmdHtml(n.body) }} />
          <div className="acts">
            <Act icon="restore" name={t('未解決に戻す')} run={() => desk.reopenNote(desk.path, n.id)} />
          </div>
        </div>
      ))}
    </section>
  )
}

/** 結んだ段落が見つからなくなったもの。黙って消さずに、ここに出す。 */
export function Lost() {
  const desk = useDesk()
  const { pins } = annotations.getState(desk.state)!
  const { sidecar } = desk.project.chapter(desk.path)
  const lost = [...sidecar.notes, ...sidecar.evidence.map((e) => ({ ...e, body: `${targetName(e, desk.project.bib)} ${e.comment}` }))].filter((x) => pins.get(x.id)?.lost)
  if (!lost.length) return null
  const place = desk.selectedPlace()
  return (
    <section className="lost" aria-label={t('リンク先のないメモ')}>
      <h2>{t('リンク先の文が見つからないメモと根拠')}</h2>
      {lost.map((x) => (
        <div key={x.id}>
          <blockquote>{x.quote?.exact ?? desk.project.lastText({ file: desk.path, block: x.block }).slice(0, 80)}</blockquote>
          <p>{x.body || t('（空のメモ）')}</p>
          <button
            type="button"
            className="btn is-small"
            disabled={!place}
            title={t('原稿のテキストを選択すると、リンクし直せます')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const item = [...sidecar.notes, ...sidecar.evidence].find((i) => i.id === x.id)!
              Object.assign(item, place)
              desk.pin(sidecar.notes.some((n) => n.id === x.id) ? 'note' : 'evidence', item)
              desk.project.touch(desk.path)
            }}
          >
            {t('選択したテキストにリンク')}
          </button>
          <button type="button" className="btn is-small is-danger" onClick={() => desk.unpin(x.id)}>
            {t('削除')}
          </button>
        </div>
      ))}
    </section>
  )
}
