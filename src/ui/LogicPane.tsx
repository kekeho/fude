import dagre from '@dagrejs/dagre'
import { useMemo, useRef, useState } from 'react'
import { setActiveSurface } from '../canvas/drag'
import { newId } from '../editor/ids'
import { topicSentence } from '../editor/outline'
import { qmdInlineHtml } from '../editor/render'
import { consequences, isCanvasRef, premises, refKey, refuse, topological, toRef, type Edge, type Ref } from '../logic/graph'
import { divLabel } from '../qmd/attrs'
import { AskDesign, DesignTable } from './Design'
import { composing, useDesk } from './hooks'
import type { Picking } from './Links'
import { UnitCard } from './Unit'
import { t, keys } from '../i18n'

export type LogicView = 'graph' | 'side' | 'table'

export function LogicPane({
  focus,
  setFocus,
  pick,
  view,
  setView,
  openCanvas,
}: {
  focus: Ref | null
  setFocus: (r: Ref | null) => void
  pick: (p: Picking) => void
  view: LogicView
  setView: (v: LogicView) => void
  openCanvas: () => void
}) {
  const desk = useDesk()
  const [picked, setPicked] = useState<string[]>([])
  const center = focus ?? desk.unitHere()
  const switchView = (v: LogicView) => {
    setActiveSurface(v === 'table' ? 'manuscript' : 'canvas')
    setView(v)
  }
  return (
    <section className="pane logic-pane" aria-label={t('論理関係')} onPointerDown={() => setActiveSurface(view === 'table' ? 'manuscript' : 'canvas')}>
      <header>
        <button type="button" className={`btn${view === 'graph' ? ' is-on' : ''}`} aria-pressed={view === 'graph'} onClick={() => switchView('graph')}>
          {t('全体図')}
        </button>
        <button type="button" className={`btn${view === 'side' ? ' is-on' : ''}`} aria-pressed={view === 'side'} onClick={() => (setPicked([]), switchView('side'))}>
          {t('並べて表示')}
        </button>
        <button type="button" className={`btn${view === 'table' ? ' is-on' : ''}`} aria-pressed={view === 'table'} title={`${t('段落ごとのトピックセンテンスと役割を、表で表示')} ${keys('⌥⌘P')}`} onClick={() => switchView('table')}>
          {t('パラグラフ設計表')}
        </button>
        {view === 'table' && (
          <>
            <span className="grow" />
            <AskDesign />
          </>
        )}
        {view === 'graph' && picked.length > 1 && (
          <button type="button" className="btn is-main is-small" onClick={() => setView('side')}>
            {t('選択した{n}段落を並べて表示', { n: picked.length })}
          </button>
        )}
      </header>
      {view === 'table' ? (
        <DesignTable />
      ) : view === 'graph' ? (
        <Graph picked={picked} setPicked={setPicked} open={(r) => (setPicked([]), setFocus(r), setView('side'))} openCanvas={openCanvas} />
      ) : (
        <div className="body">{picked.length > 1 ? <Lined keys={picked} openCanvas={openCanvas} /> : center ? <Around center={center} setFocus={setFocus} pick={pick} openCanvas={openCanvas} /> : <p className="empty">{t('原稿の段落にカーソルを置いてください。')}</p>}</div>
      )}
    </section>
  )
}

/** 選んだ段落を、前提が先に来る順に並べる。 */
function Lined({ keys, openCanvas }: { keys: string[]; openCanvas: () => void }) {
  const desk = useDesk()
  const order = topological(desk.project.logic.edges, inBookOrder(desk.project.order, keys, (r) => position(desk, r)))
  return order.map((k) => <UnitCard key={k} block={toRef(k)} onOpenCanvas={openCanvas} />)
}

const position = (desk: ReturnType<typeof useDesk>, r: Ref) => {
  let at = Number.MAX_SAFE_INTEGER
  desk.project.chapters.get(r.file)?.doc.descendants((n, pos) => {
    if (n.attrs.bid === r.block) at = pos
    return at === Number.MAX_SAFE_INTEGER && !n.isTextblock
  })
  return at
}
const inBookOrder = (files: string[], keys: string[], pos: (r: Ref) => number) =>
  keys
    .map((k) => ({ k, r: toRef(k) }))
    .map((x) => ({ ...x, f: files.indexOf(x.r.file), p: pos(x.r) }))
    .sort((a, b) => a.f - b.f || a.p - b.p)
    .map((x) => x.k)

/** 1つの段落の、前提と帰結を上下に並べる。 */
function Around({ center, setFocus, pick, openCanvas }: { center: Ref; setFocus: (r: Ref | null) => void; pick: (p: Picking) => void; openCanvas: () => void }) {
  const desk = useDesk()
  const [deep, setDeep] = useState(false)
  const { edges } = desk.project.logic
  const near = desk.project.edgesOf(center)
  const chain = (keys: Set<string>) => topological(edges, inBookOrder(desk.project.order, [...keys], (r) => position(desk, r)))
  const list = (direct: Edge[], side: 'from' | 'to', all: Set<string>) =>
    deep
      ? chain(all).map((k) => <UnitCard key={k} block={toRef(k)} edge={direct.find((e) => refKey(e[side]) === k)} onFocus={setFocus} onOpenCanvas={openCanvas} />)
      : direct.map((e) => <UnitCard key={e.id} block={e[side]} edge={e} onFocus={setFocus} onOpenCanvas={openCanvas} />)
  return (
    <>
      <div className="group">
        {t('前提')}
        <button type="button" className="btn is-small" onClick={() => pick({ of: center, as: 'premise' })}>
          {t('追加')}
        </button>
        <label style={{ marginLeft: 'auto', fontWeight: 400 }}>
          <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} /> {t('末端まで表示')}
        </label>
      </div>
      {list(near.premises, 'from', premises(edges, center))}
      <div className="group">{t('この段落')}</div>
      <UnitCard block={center} focus onOpenCanvas={openCanvas} />
      <div className="group">
        {t('帰結')}
        <button type="button" className="btn is-small" onClick={() => pick({ of: center, as: 'consequence' })}>
          {t('追加')}
        </button>
      </div>
      {list(near.consequences, 'to', consequences(edges, center))}
    </>
  )
}

const W = 188
const H = 66

function Graph({ picked, setPicked, open, openCanvas }: { picked: string[]; setPicked: (keys: string[]) => void; open: (r: Ref) => void; openCanvas: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const { edges } = project.logic
  const box = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<{ from: string; x: number; y: number } | null>(null)
  const [edge, setEdge] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  const layout = useMemo(() => {
    const g = new dagre.graphlib.Graph()
    g.setGraph({ rankdir: 'TB', nodesep: 26, ranksep: 54, marginx: 26, marginy: 26 })
    g.setDefaultEdgeLabel(() => ({}))
    for (const e of edges) {
      for (const r of [e.from, e.to]) g.setNode(refKey(r), { width: W, height: H })
      g.setEdge(refKey(e.from), refKey(e.to))
    }
    dagre.layout(g)
    return g
  }, [edges])

  if (!edges.length) return <p className="empty">{t('論理関係はまだありません。段落の左にあるハンドルから「前提となる段落を追加」を選ぶと、ここに図が表示されます。')}</p>

  const size = layout.graph()
  const point = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect()
    return { x: e.clientX - r.left + box.current!.scrollLeft, y: e.clientY - r.top + box.current!.scrollTop }
  }
  const at = (key: string) => layout.node(key) as { x: number; y: number }
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const bend = Math.max(24, (b.y - a.y) / 2)
    return `M${a.x} ${a.y}C${a.x} ${a.y + bend} ${b.x} ${b.y - bend} ${b.x} ${b.y}`
  }
  const path = (e: Edge) => {
    const from = at(refKey(e.from))
    const to = at(refKey(e.to))
    const points = (layout.edge(refKey(e.from), refKey(e.to)) as { points: { x: number; y: number }[] }).points.slice(1, -1)
    const stops = [{ x: from.x, y: from.y + H / 2 }, ...(points.length > 1 ? points : []), { x: to.x, y: to.y - H / 2 - 3 }]
    return stops.slice(1).map((p, i) => curve(stops[i], p)).join('')
  }
  const middle = (e: Edge) => ({ x: (at(refKey(e.from)).x + at(refKey(e.to)).x) / 2, y: (at(refKey(e.from)).y + at(refKey(e.to)).y) / 2 })
  const selected = edges.find((e) => e.id === edge)

  return (
    <div
      className="graph"
      ref={box}
      onClick={(e) => e.target === e.currentTarget && (setPicked([]), setEdge(null))}
      onPointerMove={(e) => draft && setDraft({ ...draft, ...point(e) })}
      onPointerUp={(e) => {
        if (!draft) return
        const to = document.elementsFromPoint(e.clientX, e.clientY).map((x) => (x as HTMLElement).closest<HTMLElement>('[data-node]')?.dataset.node).find(Boolean)
        if (to && to !== draft.from) {
          const fromRef = toRef(draft.from)
          const toRefVal = toRef(to)
          const reason = refuse(project.logic.edges, fromRef, toRefVal)
          if (reason) setMessage(reason)
          else {
            project.canvasStore.commit(project.canvas, { ...project.logic, edges: [...project.logic.edges, { id: newId(), from: fromRef, to: toRefVal, note: '', ...project.sightOf(fromRef) }] })
            setMessage('')
          }
        }
        setDraft(null)
      }}
    >
      {message && <p className="alert" role="alert" style={{ position: 'sticky', top: 0, left: 0, padding: '8px 14px', zIndex: 3 }}>{message}</p>}
      <svg width={size.width} height={size.height} aria-hidden="true">
        <defs>
          <marker id="tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0 8 4 0 8z" fill="var(--ink-3)" />
          </marker>
        </defs>
        {edges.map((e) => (
          <g key={e.id} data-edge={e.id} className={e.id === edge ? 'is-on' : ''} onClick={() => setEdge(e.id)}>
            <path className="edge" d={path(e)} markerEnd="url(#tip)" />
            <path className="edge-hit" d={path(e)} />
            {e.note && (
              <text className="edge-label" x={middle(e).x} y={middle(e).y} textAnchor="middle" dominantBaseline="middle">
                {e.note.length > 16 ? `${e.note.slice(0, 16)}…` : e.note}
              </text>
            )}
          </g>
        ))}
        {draft && <path className="draft" d={curve({ x: at(draft.from).x, y: at(draft.from).y + H / 2 }, draft)} />}
      </svg>
      {layout.nodes().map((key) => {
        const ref = toRef(key)
        const isIdea = isCanvasRef(ref)
        const node = isIdea ? null : project.block(ref)
        const ideaExists = isIdea && project.canvas.cards.some((c) => c.id === ref.block && c.kind === 'idea')
        const { x, y } = at(key)
        const label = node?.type.name === 'div' ? divLabel(node.attrs.attrs).name : ''
        const title = node?.type.name === 'div' && node.firstChild!.type.name === 'heading' ? node.firstChild!.textContent : ''
        const text = node ? title || topicSentence(node.type.name === 'div' ? node.child(0) : node) || node.textContent || node.type.name : project.lastText(ref)
        return (
          <div key={key} style={{ display: 'contents' }}>
            <button
              type="button"
              data-node={key}
              className={`node${picked.includes(key) ? ' is-on' : ''}${node || ideaExists ? '' : ' is-lost'}`}
              style={{ left: x - W / 2, top: y - H / 2, width: W, height: H }}
              title={t('クリックで選択（⇧ で複数選択）、ダブルクリックで前後の段落を表示')}
              onClick={(e) => setPicked(e.shiftKey ? (picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key]) : [key])}
              onDoubleClick={() => open(ref)}
            >
              <span className="label">{isIdea ? t('キャンバス') : [project.title(ref.file), label].filter(Boolean).join(t(' ・ '))}</span>
              <span className="words" dangerouslySetInnerHTML={{ __html: qmdInlineHtml(text) }} />
            </button>
            <span
              className="port"
              data-port={key}
              title={t('ドラッグして帰結の段落につなぐ')}
              style={{ left: x, top: y + H / 2 }}
              onPointerDown={(e) => {
                e.preventDefault()
                setMessage('')
                setDraft({ from: key, ...point(e) })
              }}
            />
          </div>
        )
      })}
      {picked.length === 1 && layout.hasNode(picked[0]) && (
        <div className="edge-note float" style={{ position: 'absolute', left: Math.max(200, at(picked[0]).x), top: at(picked[0]).y + H / 2 + 12, translate: '-50% 0', width: 380, padding: 4 }}>
          <UnitCard block={toRef(picked[0])} onFocus={open} onOpenCanvas={openCanvas} />
        </div>
      )}
      {selected && (
        <div className="edge-note float" style={{ position: 'absolute', left: Math.max(130, middle(selected).x), top: middle(selected).y }}>
          <input
            type="text"
            aria-label={t('論理関係の説明')}
            autoFocus
            placeholder={t('論理関係の説明')}
            style={{ width: '100%' }}
            value={selected.note}
            onChange={(e) =>
              project.canvasStore.commit(
                project.canvas,
                { ...project.logic, edges: project.logic.edges.map((x) => (x.id === selected.id ? { ...x, note: e.target.value } : x)) },
                `edit:edge:${selected.id}`,
              )
            }
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !composing(e)) {
                e.preventDefault()
                e.stopPropagation()
                e.nativeEvent.stopPropagation()
                setEdge(null)
              }
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
            <button
              type="button"
              className="btn is-small is-danger"
              onClick={() => {
                project.canvasStore.commit(project.canvas, { ...project.logic, edges: project.logic.edges.filter((x) => x.id !== selected.id) })
                setEdge(null)
              }}
            >
              {t('解除')}
            </button>
            <button type="button" className="btn is-small" onClick={() => setEdge(null)}>
              {t('閉じる')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
