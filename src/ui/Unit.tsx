import { useEffect, useMemo, useRef } from 'react'
import { placeFigureCard, placeParagraphCard } from '../canvas/model'
import { requestFocusCard } from '../canvas/drag'
import { newId } from '../editor/ids'
import { isCanvasRef, type Edge, type Ref } from '../logic/graph'
import { nodeHtml, qmdHtml } from '../editor/render'
import { plain } from '../sidecar/match'
import type { Json } from '../qmd/parse'
import { useDesk } from './hooks'
import { fillImages } from './hooks'
import { t } from '../i18n'

/** 段落の中身を読むだけの形で出す。 */
export function Reading({ block }: { block: Ref }) {
  const desk = useDesk()
  const isIdea = isCanvasRef(block)
  const node = isIdea ? null : desk.project.block(block)
  const box = useRef<HTMLDivElement>(null)
  const html = useMemo(() => (isIdea ? null : node && nodeHtml(node)), [isIdea, node, desk.project.version])
  useEffect(() => {
    if (!isIdea) fillImages(box.current, (src) => desk.image(src, block.file))
  }, [isIdea, html, block.file, desk.path])
  if (isIdea) {
    const text = desk.project.lastText(block)
    return text ? <div className="reading" dangerouslySetInnerHTML={{ __html: qmdHtml(text) }} /> : <div className="reading"><p>{t('（内容不明）')}</p></div>
  }
  if (!node) return <p className="quiet">{t('見つからない段落：{text}', { text: desk.project.lastText(block).slice(0, 120) || t('（内容不明）') })}</p>
  return <div ref={box} className="reading" dangerouslySetInnerHTML={{ __html: html! }} />
}

export function UnitCard({ block, focus, edge, fresh, onFocus, onOpenCanvas }: { block: Ref; focus?: boolean; edge?: Edge; fresh?: boolean; onFocus?: (r: Ref) => void; onOpenCanvas?: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const isIdea = isCanvasRef(block)
  const placeOnCanvas = () => {
    const node = project.block(block)
    const res =
      node?.type.name === 'figure'
        ? placeFigureCard(project.canvas, block, String(node.attrs.src ?? ''), node.textContent.trim(), newId())
        : placeParagraphCard(project.canvas, block, node ? plain(node.toJSON() as Json) : project.lastText(block), newId())
    if (res.added) project.canvasStore.commit(res.canvas)
    requestFocusCard(res.cardId)
    onOpenCanvas?.()
  }
  return (
    <article className={`unit${focus ? ' is-focus' : ''}`} data-unit={block.block}>
      <header>
        <span className="from">{isIdea ? t('キャンバス') : project.title(block.file)}</span>
        {onFocus && (
          <button type="button" className="btn is-small" title={t('この段落の前後の関係を表示')} onClick={() => onFocus(block)}>
            {t('前後を表示')}
          </button>
        )}
        {isIdea ? (
          onOpenCanvas && (
            <button type="button" className="btn is-small" onClick={() => (requestFocusCard(block.block), onOpenCanvas())}>
              {t('キャンバスで表示')}
            </button>
          )
        ) : (
          <>
            <button type="button" className="btn is-small" onClick={() => desk.reveal(block.file, { block: block.block, quote: null })}>
              {t('原稿で表示')}
            </button>
            {onOpenCanvas && (
              <button type="button" className="btn is-small" onClick={placeOnCanvas}>
                {t('キャンバスに置く')}
              </button>
            )}
          </>
        )}
        {edge && (
          <button
            type="button"
            className="btn is-small is-danger"
            onClick={() => project.canvasStore.commit(project.canvas, { ...project.logic, edges: project.logic.edges.filter((e) => e.id !== edge.id) })}
          >
            {t('解除')}
          </button>
        )}
      </header>
      <Reading block={block} />
      {edge && (
        <input
          type="text"
          aria-label={t('論理関係の説明')}
          autoFocus={fresh}
          placeholder={t('前提と帰結の関係（任意）')}
          value={edge.note}
          onChange={(e) =>
            project.canvasStore.commit(
              project.canvas,
              { ...project.logic, edges: project.logic.edges.map((x) => (x.id === edge.id ? { ...x, note: e.target.value } : x)) },
              `edit:edge:${edge.id}`,
            )
          }
        />
      )}
    </article>
  )
}
