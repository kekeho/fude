import { edgeCurve, portPoint, type Box, type PortSide } from '../canvas/geometry'
import type { CanvasCard, LooseEdge, NoteCard, ParagraphCard, SourceCard } from '../canvas/model'
import { t } from '../i18n'
import type { Edge } from '../logic/graph'
import type { Quote } from '../sidecar/types'
import { composing } from './hooks'

export type ArrowKind = 'logic' | 'loose'

export type SelectedEdge = { kind: 'logic'; id: string } | { kind: 'loose'; id: string }

export interface WireDraft {
  fromCardId: string
  fromSide: PortSide
  x: number
  y: number
  kind: ArrowKind
  hoverCardId: string | null
}

export interface VisibleLogicEdge {
  edge: Edge
  from: CanvasCard
  to: CanvasCard
}

export interface VisibleLooseEdge {
  edge: LooseEdge
  from: CanvasCard
  to: CanvasCard
}

export interface VisibleEvidenceEdge {
  key: string
  from: SourceCard
  to: ParagraphCard
  source: string
  evidenceId: string
  label: string
}

export interface VisibleNoteEdge {
  key: string
  from: NoteCard
  to: ParagraphCard
  file: string
  block: string
  noteId: string
  isTodo: boolean
  quote: Quote | null
}

export type EdgePopoverData =
  | { kind: 'logic'; edge: Edge; from: CanvasCard; to: CanvasCard; mid: { x: number; y: number } }
  | { kind: 'loose'; edge: LooseEdge; from: CanvasCard; to: CanvasCard; mid: { x: number; y: number } }

export function CanvasEdgesSvg({
  cardBox,
  cardById,
  logicEdges,
  looseEdges,
  evidenceEdges,
  noteEdges,
  selectedEdge,
  wire,
  onSelectEdge,
  onRemoveEdge,
  onOpenSource,
  onRevealNote,
}: {
  cardBox: (card: CanvasCard) => Box
  cardById: ReadonlyMap<string, CanvasCard>
  logicEdges: readonly VisibleLogicEdge[]
  looseEdges: readonly VisibleLooseEdge[]
  evidenceEdges: readonly VisibleEvidenceEdge[]
  noteEdges: readonly VisibleNoteEdge[]
  selectedEdge: SelectedEdge | null
  wire: WireDraft | null
  onSelectEdge: (edge: SelectedEdge) => void
  onRemoveEdge: (edge: SelectedEdge) => void
  onOpenSource?: (source: string, evidenceId?: string | null) => void
  onRevealNote: (file: string, block: string, quote: Quote | null) => void
}) {
  return (
    <svg className="canvas-edges">
      <defs>
        <marker id="canvas-tip-logic" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M1 1.5 9 5 1 8.5z" fill="var(--ink-2)" />
        </marker>
        <marker id="canvas-tip-logic-on" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M1 1.5 9 5 1 8.5z" fill="var(--accent)" />
        </marker>
        <marker id="canvas-tip-loose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M2 1.8 8.5 5 2 8.2" fill="none" stroke="var(--ink-3)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
        <marker id="canvas-tip-loose-on" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M2 1.8 8.5 5 2 8.2" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </marker>
        <marker id="canvas-tip-evidence" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M1.5 2 8.5 5 1.5 8z" fill="var(--evidence)" />
        </marker>
        <marker id="canvas-tip-note" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M1.5 2 8.5 5 1.5 8z" fill="var(--note)" />
        </marker>
        <marker id="canvas-tip-todo" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M1.5 2 8.5 5 1.5 8z" fill="var(--todo)" />
        </marker>
      </defs>

      {logicEdges.map(({ edge, from, to }) => {
        const { d, mid } = edgeCurve(cardBox(from), cardBox(to))
        const isOn = selectedEdge?.kind === 'logic' && selectedEdge.id === edge.id
        return (
          <g
            key={edge.id}
            role="button"
            tabIndex={0}
            aria-label={edge.note ? `${t('論理')}: ${edge.note}` : t('論理')}
            data-canvas-edge={`logic:${edge.id}`}
            className={`canvas-edge is-logic${isOn ? ' is-on' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              onSelectEdge({ kind: 'logic', id: edge.id })
            }}
            onKeyDown={(e) => {
              if (composing(e)) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                onSelectEdge({ kind: 'logic', id: edge.id })
              } else if (e.key === 'Backspace' || e.key === 'Delete') {
                e.preventDefault()
                e.stopPropagation()
                onRemoveEdge({ kind: 'logic', id: edge.id })
              }
            }}
          >
            <path className="edge-line" d={d} markerEnd={isOn ? 'url(#canvas-tip-logic-on)' : 'url(#canvas-tip-logic)'} />
            <path className="edge-hit" d={d} />
            {!isOn && edge.note && (
              <text className="edge-label" x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="middle">
                {edge.note.length > 18 ? `${edge.note.slice(0, 18)}…` : edge.note}
              </text>
            )}
          </g>
        )
      })}

      {looseEdges.map(({ edge, from, to }) => {
        const { d, mid } = edgeCurve(cardBox(from), cardBox(to))
        const isOn = selectedEdge?.kind === 'loose' && selectedEdge.id === edge.id
        return (
          <g
            key={edge.id}
            role="button"
            tabIndex={0}
            aria-label={edge.label ? `${t('ゆるい')}: ${edge.label}` : t('ゆるい')}
            data-canvas-edge={`loose:${edge.id}`}
            className={`canvas-edge is-loose${isOn ? ' is-on' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              onSelectEdge({ kind: 'loose', id: edge.id })
            }}
            onKeyDown={(e) => {
              if (composing(e)) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                onSelectEdge({ kind: 'loose', id: edge.id })
              } else if (e.key === 'Backspace' || e.key === 'Delete') {
                e.preventDefault()
                e.stopPropagation()
                onRemoveEdge({ kind: 'loose', id: edge.id })
              }
            }}
          >
            <path className="edge-line" d={d} markerEnd={edge.dir === 'none' ? undefined : isOn ? 'url(#canvas-tip-loose-on)' : 'url(#canvas-tip-loose)'} />
            <path className="edge-hit" d={d} />
            {!isOn && edge.label && (
              <text className="edge-label" x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="middle">
                {edge.label.length > 18 ? `${edge.label.slice(0, 18)}…` : edge.label}
              </text>
            )}
          </g>
        )
      })}

      {evidenceEdges.map((ev) => {
        const { d, mid } = edgeCurve(cardBox(ev.from), cardBox(ev.to))
        return (
          <g
            key={ev.key}
            role="button"
            tabIndex={0}
            aria-label={ev.label ? `${t('資料')}: ${ev.label}` : t('資料')}
            data-canvas-edge={`evidence:${ev.evidenceId}`}
            className="canvas-edge is-evidence"
            onClick={(e) => {
              e.stopPropagation()
              onOpenSource?.(ev.source, ev.evidenceId)
            }}
            onKeyDown={(e) => {
              if (composing(e)) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                onOpenSource?.(ev.source, ev.evidenceId)
              }
            }}
          >
            <path className="edge-line" d={d} markerEnd="url(#canvas-tip-evidence)" />
            <path className="edge-hit" d={d} />
            {ev.label && (
              <text className="edge-label" x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="middle">
                {ev.label.length > 18 ? `${ev.label.slice(0, 18)}…` : ev.label}
              </text>
            )}
          </g>
        )
      })}

      {noteEdges.map((ne) => {
        const { d } = edgeCurve(cardBox(ne.from), cardBox(ne.to))
        return (
          <g
            key={ne.key}
            role="button"
            tabIndex={0}
            aria-label={t('メモ')}
            data-canvas-edge={`note:${ne.noteId}`}
            className={`canvas-edge is-note-link${ne.isTodo ? ' is-todo' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              onRevealNote(ne.file, ne.block, ne.quote)
            }}
            onKeyDown={(e) => {
              if (composing(e)) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                onRevealNote(ne.file, ne.block, ne.quote)
              }
            }}
          >
            <path className="edge-line" d={d} markerEnd={ne.isTodo ? 'url(#canvas-tip-todo)' : 'url(#canvas-tip-note)'} />
            <path className="edge-hit" d={d} />
          </g>
        )
      })}

      {wire &&
        (() => {
          const src = cardById.get(wire.fromCardId)
          if (!src) return null
          const p1 = portPoint(cardBox(src), wire.fromSide)
          const target = wire.hoverCardId ? cardById.get(wire.hoverCardId) : null
          const d = target ? edgeCurve(cardBox(src), cardBox(target)).d : `M${p1.x} ${p1.y}L${wire.x} ${wire.y}`
          return <path className={`canvas-wire is-${wire.kind}`} d={d} />
        })()}
    </svg>
  )
}

export function CanvasEdgePopover({
  popover,
  onChangeText,
  onSwitchKind,
  onRemove,
  onClose,
}: {
  popover: EdgePopoverData
  onChangeText: (value: string) => void
  onSwitchKind: (kind: ArrowKind) => void
  onRemove: () => void
  onClose: (restoreFocus?: boolean) => void
}) {
  return (
    <div
      className="canvas-edge-pop float"
      style={{ left: popover.mid.x, top: popover.mid.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <input
        type="text"
        aria-label={t('関係の説明（任意）')}
        placeholder={t('関係の説明（任意）')}
        autoFocus
        value={popover.kind === 'logic' ? popover.edge.note : popover.edge.label}
        onChange={(e) => onChangeText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !composing(e)) {
            e.preventDefault()
            e.stopPropagation()
            e.nativeEvent.stopPropagation()
            onClose(true)
          }
        }}
      />
      <div className="canvas-edge-pop-row">
        <div className="seg" role="group" aria-label={t('矢印の種類')}>
          <button
            type="button"
            className={popover.kind === 'logic' ? 'is-on' : ''}
            aria-pressed={popover.kind === 'logic'}
            onClick={() => onSwitchKind('logic')}
          >
            {t('論理')}
          </button>
          <button
            type="button"
            className={popover.kind === 'loose' ? 'is-on' : ''}
            aria-pressed={popover.kind === 'loose'}
            onClick={() => onSwitchKind('loose')}
          >
            {t('ゆるい')}
          </button>
        </div>
        <button type="button" className="btn is-small is-danger" onClick={onRemove}>
          {t('解除')}
        </button>
        <button type="button" className="btn is-small" onClick={() => onClose(true)}>
          {t('閉じる')}
        </button>
      </div>
    </div>
  )
}
