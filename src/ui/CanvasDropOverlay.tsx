import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { resolveManuscriptGap, useCanvasInteraction } from '../canvas/drag'
import { computePlacementRange, isGapInRange } from '../canvas/placement'
import { canvasRef } from '../logic/graph'
import { useDesk } from './hooks'
import { t } from '../i18n'

interface PageGeometry {
  hostLeft: number
  hostWidth: number
  sheetCenterX: number
  blockRects: { top: number; bottom: number; bid: string | null }[]
}

function measurePage(desk: ReturnType<typeof useDesk>): PageGeometry | null {
  const page = desk.host.closest<HTMLElement>('.page')
  if (!page) return null
  const pageRect = page.getBoundingClientRect()
  const hostRect = desk.host.getBoundingClientRect()
  const sheetRect = desk.sheet?.getBoundingClientRect()
  const blockRects: { top: number; bottom: number; bid: string | null }[] = []
  desk.state.doc.forEach((child, offset) => {
    if (child.type.name === 'frontmatter') return
    const dom = desk.view.nodeDOM(offset)
    if (dom instanceof HTMLElement) {
      const r = dom.getBoundingClientRect()
      blockRects.push({ top: r.top - pageRect.top, bottom: r.bottom - pageRect.top, bid: (child.attrs.bid as string | null) ?? null })
    } else {
      const fallback = blockRects.at(-1)?.bottom ?? hostRect.top - pageRect.top
      blockRects.push({ top: fallback, bottom: fallback + 24, bid: (child.attrs.bid as string | null) ?? null })
    }
  })
  return {
    hostLeft: hostRect.left - pageRect.left,
    hostWidth: hostRect.width,
    sheetCenterX: sheetRect ? sheetRect.left + sheetRect.width / 2 : hostRect.left + hostRect.width / 2,
    blockRects,
  }
}

/** クリック配置モードの上部バナー（.sheet 内に配置）。 */
export function CanvasPlaceBanner() {
  const { project, canvasUI } = useDesk()
  const { placing } = useCanvasInteraction(canvasUI)
  const liveCard = placing ? project.canvas.cards.find((c) => c.id === placing.cardId && c.kind === 'idea') : undefined
  useEffect(() => {
    if (placing && !liveCard) canvasUI.cancelPlacingIdea()
  }, [placing, liveCard, canvasUI])
  if (!placing || !liveCard || liveCard.kind !== 'idea') return null
  const preview = liveCard.text.trim().replace(/\s+/g, ' ').slice(0, 32) || t('カード')
  return (
    <div className="banner" role="status">
      <p>{t('「{x}」を入れる位置をクリックしてください。ほかの章にも移動できます。', { x: preview })}</p>
      <button type="button" className="btn is-fill" onClick={canvasUI.cancelPlacingIdea}>
        {t('キャンセル')}
      </button>
    </div>
  )
}

/** 原稿（.page）上に重ねる、論理上の配置範囲と挿入ライン。 */
export function CanvasDropOverlay() {
  const desk = useDesk()
  const { project, canvasUI } = desk
  const { dragging, placing } = useCanvasInteraction(canvasUI)
  const livePlacingCard = placing ? project.canvas.cards.find((c) => c.id === placing.cardId && c.kind === 'idea') : undefined
  const active = dragging?.overManuscript
    ? { cardId: dragging.cardId, text: dragging.text }
    : livePlacingCard && livePlacingCard.kind === 'idea'
      ? { cardId: livePlacingCard.id, text: livePlacingCard.text }
      : null
  const [hoverGap, setHoverGap] = useState<{ gapIndex: number; insertPos: number; lineY: number } | null>(null)
  const [geom, setGeom] = useState<PageGeometry | null>(null)

  const range = useMemo(() => {
    if (!active) return null
    const edition = project.editionOf(desk.path)
    const chapterList = edition.parts.flatMap((p) => p.chapters).includes(desk.path)
      ? edition.parts.flatMap((p) => p.chapters)
      : edition.shelf
    return computePlacementRange(
      canvasRef(active.cardId),
      project.logic.edges,
      chapterList,
      (p) => project.chapters.get(p)?.doc,
      desk.path,
    )
  }, [active?.cardId, project.logic.edges, project.editions, desk.path, project.version, desk.version])

  useLayoutEffect(() => {
    if (!active) {
      setGeom(null)
      return
    }
    setGeom(measurePage(desk))
  }, [active?.cardId, desk.path, desk.version, dragging?.lineY, hoverGap?.lineY])

  // クリック配置モードでは、.sheet 上のポインタ移動とクリックを拾う。
  useEffect(() => {
    if (!placing) {
      setHoverGap(null)
      return
    }
    const move = (e: PointerEvent) => {
      const hit = resolveManuscriptGap(desk, e.clientX, e.clientY)
      if (hit.overManuscript && hit.gapIndex !== null && hit.insertPos !== null && hit.lineY !== null) {
        setHoverGap({ gapIndex: hit.gapIndex, insertPos: hit.insertPos, lineY: hit.lineY })
      } else {
        setHoverGap(null)
      }
    }
    const down = (e: MouseEvent) => {
      if (e.button !== 0) return
      const target = e.target as HTMLElement
      if (!desk.sheet?.contains(target) || target.closest('.banner, .canvas-pill, .margin, .gutter')) return
      const hit = resolveManuscriptGap(desk, e.clientX, e.clientY)
      if (!hit.overManuscript || hit.insertPos === null) return
      e.preventDefault()
      e.stopPropagation()
      const ref = desk.convertIdeaToParagraph(placing.cardId, hit.insertPos, desk.path)
      if (ref) canvasUI.markJustPlaced(placing.cardId)
      canvasUI.cancelPlacingIdea()
    }
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('mousedown', down, true)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('mousedown', down, true)
    }
  }, [placing, desk])

  if (!active || !range || !geom) return null

  const { hostLeft, hostWidth, sheetCenterX, blockRects } = geom
  const gapY = (idx: number): number => {
    if (!blockRects.length) return 0
    if (idx <= 0) return blockRects[0].top - 4
    if (idx >= blockRects.length) return blockRects[blockRects.length - 1].bottom + 4
    return (blockRects[idx - 1].bottom + blockRects[idx].top) / 2
  }

  const line = dragging?.overManuscript && dragging.lineY !== null && dragging.gapIndex !== null
    ? { y: dragging.lineY, gapIndex: dragging.gapIndex }
    : hoverGap
      ? { y: hoverGap.lineY, gapIndex: hoverGap.gapIndex }
      : null

  const validBand = range.kind === 'valid' && range.localRange && blockRects.length > 0
    ? {
        top: gapY(range.localRange.minGap),
        bottom: gapY(range.localRange.maxGap),
        hasAfterTick: range.after?.ref.file === desk.path,
        hasBeforeTick: range.before?.ref.file === desk.path,
      }
    : null

  const invertedPins = range.kind === 'inverted'
    ? {
        afterY: range.after.ref.file === desk.path ? blockRects[range.after.blockIdx]?.bottom : undefined,
        beforeY: range.before.ref.file === desk.path ? blockRects[range.before.blockIdx]?.top : undefined,
      }
    : null

  const pillText =
    range.kind === 'inverted'
      ? t('前提と帰結の順序が逆転しているため、論理上の範囲がありません（どこにでも置けます）')
      : range.kind === 'valid' && !range.localRange && range.validChapters.length > 0
        ? t('論理上の範囲は「{chapter}」にあります（ここにも置けます）', { chapter: project.title(range.validChapters[0]) })
        : null

  return (
    <>
      <div className="canvas-drop-overlay" aria-hidden="true">
        {validBand && (
          <>
            <div
              className="canvas-valid-band"
              style={{
                left: hostLeft - 14,
                width: hostWidth + 28,
                top: validBand.top,
                height: Math.max(12, validBand.bottom - validBand.top),
              }}
            />
            <div
              className="canvas-valid-bar"
              style={{
                left: hostLeft - 18,
                top: validBand.top,
                height: Math.max(12, validBand.bottom - validBand.top),
              }}
            />
            {validBand.hasAfterTick && (
              <div className="canvas-bound-tick" style={{ left: hostLeft, width: hostWidth, top: validBand.top }} />
            )}
            {validBand.hasBeforeTick && (
              <div className="canvas-bound-tick" style={{ left: hostLeft, width: hostWidth, top: validBand.bottom }} />
            )}
          </>
        )}

        {invertedPins?.afterY !== undefined && (
          <div className="canvas-bound-tick is-inverted" style={{ left: hostLeft, width: hostWidth, top: invertedPins.afterY }} />
        )}
        {invertedPins?.beforeY !== undefined && (
          <div className="canvas-bound-tick is-inverted" style={{ left: hostLeft, width: hostWidth, top: invertedPins.beforeY }} />
        )}

        {line && (
          <div
            className={`canvas-insert-line${isGapInRange(range, line.gapIndex) ? ' is-valid' : ' is-outside'}`}
            style={{ left: hostLeft, width: hostWidth, top: line.y }}
          />
        )}
      </div>

      {pillText &&
        createPortal(
          <div
            className={`canvas-pill float${range.kind === 'inverted' ? ' is-inverted' : ''}`}
            style={{ left: sheetCenterX }}
            role="status"
          >
            <i className="canvas-pill-dot" aria-hidden="true" />
            <span>{pillText}</span>
          </div>,
          document.body,
        )}

      {dragging?.overManuscript &&
        createPortal(
          <div
            className="canvas-drag-ghost float"
            style={{ left: dragging.clientX + 14, top: dragging.clientY + 14 }}
            aria-hidden="true"
          >
            <span>{dragging.text.trim().slice(0, 80) || t('カード')}</span>
          </div>,
          document.body,
        )}
    </>
  )
}
