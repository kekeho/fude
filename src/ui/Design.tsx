import type { Node } from '@tiptap/pm/model'
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { qmdInlineHtml } from '../editor/render'
import { getLang, t } from '../i18n'
import { ROLES, rowsOf, topicAt, type Row } from '../topics'
import type { Topic } from '../sidecar/types'
import { composing, useDesk, useGrowing } from './hooks'
import { Icon } from './icons'

/** 設計表を出しているあいだ、原稿のトピックセンテンスにも薄く色を付ける。打っているあいだは、終わるまで待つ。 */
function useMarks(rows: Row[], doc: Node) {
  const { view, on } = useDesk()
  useEffect(() => {
    if (!CSS.highlights) return
    const draw = () => {
      // 表は原稿より少し遅れて描かれる。位置の合わない印は付けない。
      if (view.state.doc !== doc) return
      const ranges = rows.flatMap((r) => {
        const s = r.sentences[r.topic]
        if (!s || on.near.isFarAt(s.from)) return []
        const range = new Range()
        try {
          const [a, b] = [view.domAtPos(s.from, 1), view.domAtPos(s.to, -1)]
          range.setStart(a.node, a.offset)
          range.setEnd(b.node, b.offset)
        } catch {
          return []
        }
        return [range]
      })
      CSS.highlights.set('topic', new Highlight(...ranges))
    }
    if (!CSS.highlights.has('topic')) return on.near.color(draw)
    let stop = () => {}
    const timer = setTimeout(() => (stop = on.near.color(draw)), 120)
    return () => (clearTimeout(timer), stop())
  }, [rows, doc, view, on])
  useEffect(() => () => void CSS.highlights?.delete('topic'), [view])
}

const Words = ({ qmd }: { qmd: string }) => <span dangerouslySetInnerHTML={{ __html: qmdInlineHtml(qmd) }} />

export function AskDesign() {
  const desk = useDesk()
  const { designing } = desk
  if (!designing)
    return (
      <button type="button" className="btn is-small" title={t('各段落のトピックセンテンスと役割を、AI で判定します。原稿は変わりません')} onClick={() => void desk.design()}>
        {t('AI で抽出')}
      </button>
    )
  return (
    <span className="running" role="status">
      {designing.all > 1 ? t('抽出中… {done}/{all}', designing) : t('抽出中…')}
      <button type="button" className="btn is-small" onClick={() => desk.stopDesigning()}>
        {t('キャンセル')}
      </button>
    </span>
  )
}

/** 行を押したときなどにすること。中身は、いつも新しい。 */
interface Acts {
  toggle: (bid: string) => void
  pick: (bid: string, which: number) => void
  role: (bid: string, role: string) => void
  insert: (after: string) => void
  add: (after: string, text: string) => void
}

/** 章のパラグラフ設計表。 */
export function DesignTable() {
  const desk = useDesk()
  const { project, path } = desk
  // 長い章でも打鍵を待たせないように、表は原稿のあとから描く。
  const doc = useDeferredValue(desk.state.doc)
  const { topics, evidence } = project.chapter(path).sidecar
  const rows = useMemo(() => rowsOf(doc, topics), [doc, topics])
  const { edges } = project.logic
  const sources = useMemo(() => Map.groupBy(evidence, (e) => e.block), [evidence, evidence.length])
  const premises = useMemo(() => Map.groupBy(edges.filter((e) => e.to.file === path), (e) => e.to.block), [edges, path])
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const here = desk.unitHere()?.block
  useMarks(rows, doc)
  // 章を替えたら、開いていた行は閉じる。
  useEffect(() => (setOpen(null), setAdding(null)), [path])

  const change = (bid: string, more: Partial<Topic>) => {
    const { by: _, ...old } = topics?.[bid] ?? {}
    project.setTopics(path, { [bid]: { ...old, ...more } })
  }
  const acts = useRef({} as Acts).current
  Object.assign(acts, {
    toggle(bid) {
      const now = desk.state.doc
      const r = rowsOf(now, topics).find((x) => x.bid === bid)
      if (!r) return
      const which = Math.max(0, r.topic)
      desk.reveal(path, { block: bid, quote: r.sentences[which] ? (topicAt(now, bid, which) ?? null) : null }, false)
      if (r.kind !== 'block') setOpen(open === bid ? null : bid)
    },
    pick: (bid, which) => change(bid, { quote: topicAt(desk.state.doc, bid, which), note: undefined, seen: undefined }),
    role: (bid, role) => change(bid, { role: role || undefined }),
    insert: setAdding,
    add: (after, text) => setAdding(desk.addParagraph(after, text) ?? after),
  } satisfies Acts)
  const texts = rows.filter((r) => r.kind === 'text')
  // 開いている行までは、すぐに描く。
  const wanted = rows.findIndex((r) => r.bid === open || r.bid === adding) + 20
  const drawn = Math.max(useGrowing(rows.length, path), wanted)
  return (
    <div className="body design">
      {desk.designError && (
        <p className="alert" role="alert">
          {desk.designError}
        </p>
      )}
      {!rows.length ? (
        <p className="empty">{t('この章には、まだ段落がありません。')}</p>
      ) : (
        <>
          {!texts.some((r) => r.chosen) && texts.length > 0 && <p className="quiet">{t('各段落の一文目を、トピックセンテンスとして表示しています。行をクリックすると、ほかの文を選べます。')}</p>}
          <table>
            <thead>
              <tr>
                <th aria-label={t('段落')} />
                <th>{t('トピックセンテンス')}</th>
                <th style={{ width: getLang() === 'ja' ? 92 : 122 }}>{t('役割')}</th>
                <th className="n" title={t('トピックセンテンスを支える、ほかの文の数')}>
                  {t('支持文')}
                </th>
                <th className="n" title={t('結び付けた資料と、前提になる段落の数')}>
                  {t('根拠|列')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, drawn).map((r) => (
                <Line key={r.bid} r={r} acts={acts} here={here === r.bid} open={open === r.bid} adding={adding === r.bid} sources={sources.get(r.bid)?.length ?? 0} premises={premises.get(r.bid)?.length ?? 0} />
              ))}
            </tbody>
          </table>
          <datalist id="topic-roles">
            {ROLES.map((r) => (
              <option key={r} value={t(r)} />
            ))}
          </datalist>
        </>
      )}
    </div>
  )
}

interface LineProps {
  r: Row
  acts: Acts
  here: boolean
  open: boolean
  adding: boolean
  sources: number
  premises: number
}
/** 位置だけがずれた行は、描き直さない。 */
const same = (a: LineProps, b: LineProps) =>
  a.here === b.here && a.open === b.open && a.adding === b.adding && a.sources === b.sources && a.premises === b.premises && (['kind', 'level', 'label', 'text', 'n', 'flat', 'topic', 'role', 'note'] as const).every((k) => a.r[k] === b.r[k])

const Line = memo(function Line({ r, acts, here, open, adding, sources, premises }: LineProps) {
  const support = r.sentences.length - (r.topic >= 0 ? 1 : 0)
  return (
    <>
      <tr className={`is-${r.kind}${here ? ' is-here' : ''}${open ? ' is-open' : ''}`} style={{ '--level': r.level } as React.CSSProperties}>
        <td className="n">{r.n || ''}</td>
        <td colSpan={r.kind === 'text' ? 1 : 4}>
          <button type="button" className="topic" aria-expanded={r.kind === 'block' ? undefined : open} onClick={() => acts.toggle(r.bid)}>
            {r.label && <small>{r.label}</small>}
            {r.kind !== 'text' ? <Words qmd={r.text} /> : r.topic < 0 ? <span className="quiet">{t('なし')}</span> : <Words qmd={r.sentences[r.topic].qmd} />}
          </button>
          {r.note && <p className="advice">{r.note}</p>}
        </td>
        {r.kind === 'text' && (
          <>
            <td>
              <Role key={r.role} role={r.role} set={(role) => acts.role(r.bid, role)} />
            </td>
            <td className="n">{support || <span className="quiet">–</span>}</td>
            <td className="n" title={[sources && t('資料 {n}件', { n: sources }), premises && t('前提となる段落 {up}件', { up: premises })].filter(Boolean).join(t('、'))}>
              {sources + premises || <span className="quiet">–</span>}
            </td>
          </>
        )}
      </tr>
      {open && (
        <tr className="more">
          <td />
          <td colSpan={4}>
            {r.kind === 'text' && (
              <ol aria-label={t('トピックセンテンスを選択')}>
                {r.sentences.map((s, i) => (
                  <li key={i}>
                    <button type="button" aria-pressed={i === r.topic} title={i === r.topic ? t('トピックセンテンス') : t('この文をトピックセンテンスにする')} onClick={() => acts.pick(r.bid, i)}>
                      <Words qmd={s.qmd} />
                    </button>
                  </li>
                ))}
              </ol>
            )}
            <div className="acts">
              <button type="button" className="btn is-small" onClick={() => acts.insert(r.bid)}>
                <Icon name="plus" />
                {t('この後ろに段落を追加')}
              </button>
              {r.kind === 'text' && (
                <button type="button" className={`btn is-small${r.topic < 0 ? ' is-on' : ''}`} aria-pressed={r.topic < 0} onClick={() => acts.pick(r.bid, r.topic < 0 ? 0 : -1)}>
                  {t('トピックセンテンスなし')}
                </button>
              )}
            </div>
          </td>
        </tr>
      )}
      {adding && (
        <tr className="more">
          <td />
          <td colSpan={4}>
            <Add close={() => acts.insert('')} add={(text) => acts.add(r.bid, text)} />
          </td>
        </tr>
      )}
    </>
  )
}, same)

/** 役割。候補から選んでも、自分の言葉で書いてもよい。 */
function Role({ role, set }: { role: string; set: (role: string) => void }) {
  const [text, setText] = useState(role)
  const done = () => text.trim() !== role && set(text.trim())
  return (
    <input
      type="text"
      list="topic-roles"
      aria-label={t('役割')}
      placeholder="–"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (composing(e)) return
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') setText(role)
      }}
    />
  )
}

/** 言いたいことを1文ずつ並べていく。Return のたびに、次の段落へ進む。 */
function Add({ add, close }: { add: (text: string) => void; close: () => void }) {
  const [text, setText] = useState('')
  return (
    <form
      className="add"
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        add(text)
        setText('')
      }}
    >
      <input type="text" autoFocus aria-label={t('新しい段落のトピックセンテンス')} placeholder={t('新しい段落のトピックセンテンス')} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && !composing(e) && (e.stopPropagation(), close())} />
      <button type="submit" className="btn is-small is-on" disabled={!text.trim()}>
        {t('追加')}
      </button>
      <button type="button" className="btn is-small" onClick={close}>
        {t('閉じる')}
      </button>
    </form>
  )
}
