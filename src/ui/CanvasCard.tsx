import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { DRAFT_NAMES } from '../book'
import { requestFocusCard, startPlacingIdea } from '../canvas/drag'
import type { PortSide, ResizeDir } from '../canvas/geometry'
import {
  addCard,
  DEFAULT_CARD_W,
  editIdeaCard,
  updateCard,
  type CanvasCard,
  type NoteCard,
  type SourceCard,
} from '../canvas/model'
import { newId } from '../editor/ids'
import { topicSentence } from '../editor/outline'
import { nodeHtml, qmdHtml, qmdInlineHtml } from '../editor/render'
import { schema } from '../editor/schema'
import { fileName } from '../evidence/name'
import { t } from '../i18n'
import { divLabel } from '../qmd/attrs'
import { parse, type Json } from '../qmd/parse'
import { resolvePath } from '../qmd/paths'
import { toQmd } from '../qmd/serialize'
import { labelOf } from '../sidecar/match'
import { CanvasCardEditor } from './CanvasCardEditor'
import { useDesk } from './hooks'
import { Icon } from './icons'

export function CanvasCardView({
  card,
  setRef,
  selected,
  editing,
  parked,
  wireTarget,
  justPlaced,
  isHere,
  knownSources,
  openSource,
  addReference,
  openReferences,
  onPointerDown,
  onResizeDown,
  onResizeReset,
  onPortDown,
  onStartEdit,
  onStopEdit,
  onRemove,
  onRevertOrphan,
}: {
  card: CanvasCard
  setRef: (el: HTMLDivElement | null) => void
  selected: boolean
  editing: boolean
  parked: boolean
  wireTarget: boolean
  justPlaced: boolean
  isHere: boolean
  knownSources: Set<string> | null
  openSource?: (source: string, evidenceId?: string | null) => void
  addReference?: (query: string) => void
  openReferences?: (key?: string) => void
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void
  onResizeDown: (e: ReactPointerEvent<HTMLDivElement>, dir: ResizeDir) => void
  onResizeReset: () => void
  onPortDown: (e: ReactPointerEvent<HTMLSpanElement>, side: PortSide) => void
  onStartEdit: () => void
  onStopEdit: () => void
  onRemove: () => void
  onRevertOrphan: (fallback: string) => void
}) {
  const desk = useDesk()
  const { project } = desk
  const { canvasStore } = project
  const [imgUrl, setImgUrl] = useState<string | null>(null)
  const [lightbox, setLightbox] = useState<{ url: string; caption?: string } | null>(null)
  const richRef = useRef<HTMLDivElement>(null)

  const paraNode = card.kind === 'paragraph' ? project.block(card.ref) : null
  const figNode = card.kind === 'figure' && card.ref ? project.block(card.ref) : null
  const noteObj = card.kind === 'note' ? project.chapters.get(card.file)?.sidecar.notes.find((n) => n.id === card.noteId) ?? null : null
  const evObj =
    card.kind === 'source' && card.file && card.evidenceId
      ? project.chapters.get(card.file)?.sidecar.evidence.find((e) => e.id === card.evidenceId) ?? null
      : null
  const isSourceImage = card.kind === 'source' && /\.(png|jpe?g|webp|gif|svg)$/i.test(card.source)
  const sourceMissing =
    card.kind === 'source' &&
    ((!!card.evidenceId && !evObj) || (knownSources !== null && !knownSources.has(card.source)))

  const lost =
    (card.kind === 'paragraph' && !paraNode) ||
    (card.kind === 'figure' && !!card.ref && !figNode) ||
    (card.kind === 'note' && !noteObj) ||
    sourceMissing

  const imgSrc = card.kind === 'figure' ? card.src : isSourceImage ? card.source : ''
  const imgBase = card.kind === 'figure' ? (card.ref?.file ?? 'index.qmd') : 'index.qmd'
  const imgResolved = imgSrc ? resolvePath(imgBase, imgSrc) : null
  const imgStamp = imgResolved ? desk.stampOf(imgResolved) : 0

  useEffect(() => {
    if (!imgSrc) {
      setImgUrl(null)
      return
    }
    let live = true
    setImgUrl(null)
    void desk
      .image(imgSrc, imgBase)
      .then((url) => live && setImgUrl(url))
      .catch(() => live && setImgUrl(null))
    return () => void (live = false)
  }, [imgSrc, imgBase, imgStamp, desk])

  const initialQmd = useMemo(() => {
    if (!editing) return ''
    if (card.kind === 'idea') return card.text
    if (card.kind === 'paragraph' && paraNode) return toQmd(paraNode.type.schema.node('doc', null, [paraNode])).replace(/\n+$/, '')
    return ''
    // editing 開始時点の最新テキストを初期値として渡す（編集中は CanvasCardEditor 側の内部 state が正となる）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, card.id])

  const commitEdit = (qmd: string) => {
    const latestCanvas = project.canvas
    const latestCard = latestCanvas.cards.find((c) => c.id === card.id)
    if (!latestCard) {
      onStopEdit()
      return
    }
    if (latestCard.kind === 'idea') {
      if (latestCard.text !== qmd) {
        canvasStore.commit(updateCard(latestCanvas, card.id, (c) => (c.kind === 'idea' ? editIdeaCard(c, qmd, new Date().toISOString(), true) : c)))
      }
    } else if (latestCard.kind === 'paragraph' && project.block(latestCard.ref)) {
      desk.editParagraphText(latestCard.ref, qmd)
    }
    onStopEdit()
  }

  const ideaHtml = useMemo(() => {
    if (card.kind !== 'idea' || !card.text.trim()) return ''
    try {
      const blocks = (parse(card.text).doc.content ?? []).filter((n) => n.type !== 'frontmatter')
      return blocks.map((n) => nodeHtml(schema.nodeFromJSON(n))).join('')
    } catch {
      return qmdHtml(card.text)
    }
  }, [card.kind === 'idea' ? card.text : '', project.version])
  const paraHtml = useMemo(() => (card.kind === 'paragraph' && paraNode ? nodeHtml(paraNode) : ''), [paraNode, project.version])
  const noteText = card.kind === 'note' ? noteObj?.body || card.snapshot || t('（内容不明）') : ''
  const noteHtml = useMemo(() => (card.kind === 'note' ? qmdHtml(noteText) : ''), [noteText, project.version])
  const figCap = card.kind === 'figure' ? figNode?.textContent || card.caption || '' : ''
  const figCapHtml = useMemo(() => (figCap ? qmdInlineHtml(figCap) : ''), [figCap, project.version])
  const label = card.kind === 'paragraph' && paraNode?.type.name === 'div' ? divLabel(paraNode.attrs.attrs).name : ''
  const paraText =
    card.kind === 'paragraph'
      ? paraNode
        ? (paraNode.type.name === 'div' && paraNode.firstChild?.type.name === 'heading'
            ? paraNode.firstChild.textContent
            : topicSentence(paraNode.type.name === 'div' ? paraNode.child(0) : paraNode) || paraNode.textContent || paraNode.type.name)
        : project.lastText(card.ref) || card.snapshot || t('（内容不明）')
      : ''
  const richHtml = card.kind === 'idea' ? ideaHtml : card.kind === 'paragraph' ? (paraNode ? paraHtml : qmdHtml(paraText)) : card.kind === 'note' ? noteHtml : ''
  const imageBase = card.kind === 'paragraph' ? card.ref.file : card.kind === 'note' ? card.file : desk.path

  useEffect(() => {
    if (!lightbox) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setLightbox(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [lightbox])

  useEffect(() => {
    const root = richRef.current
    if (editing || !root || !richHtml) return
    let live = true
    const zoomLabel = t('画像を拡大')
    const attach = (fig: HTMLElement, img: HTMLImageElement) => {
      if (fig.querySelector('.canvas-fig-zoom')) return
      const wrap = document.createElement('span')
      wrap.className = 'canvas-fig-img-wrap'
      img.replaceWith(wrap)
      wrap.append(img)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'canvas-fig-zoom icon is-small'
      btn.setAttribute('aria-label', zoomLabel)
      btn.title = zoomLabel
      btn.innerHTML = '<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.4 10.4 13.5 13.5" /></svg>'
      btn.addEventListener('pointerdown', (e) => e.stopPropagation())
      btn.addEventListener('click', (e) => {
        e.stopPropagation()
        const cap = fig.querySelector('figcaption')?.textContent?.trim() || img.alt || undefined
        setLightbox({ url: img.src, caption: cap })
      })
      wrap.append(btn)
    }
    root.querySelectorAll<HTMLElement>('figure[data-src]').forEach((fig) => {
      const existing = fig.querySelector<HTMLImageElement>('img')
      if (existing) return attach(fig, existing)
      void desk.image(fig.dataset.src!, imageBase).then((url) => {
        if (!live || !url || fig.querySelector('img')) return
        const img = document.createElement('img')
        img.src = url
        img.draggable = false
        fig.prepend(img)
        attach(fig, img)
      })
    })
    return () => void (live = false)
  }, [editing, richHtml, imageBase, desk])

  const noteKindClass = card.kind === 'note' && noteObj?.kind === 'todo' ? ' is-todo' : ''
  const noteDoneClass = card.kind === 'note' && noteObj?.done ? ' is-done' : ''
  const unplacedFigClass = card.kind === 'figure' && !card.ref ? ' is-unplaced' : ''
  const paraEvidences = useMemo(
    () => (card.kind === 'paragraph' ? (project.chapters.get(card.ref.file)?.sidecar.evidence.filter((e) => e.block === card.ref.block) ?? []) : []),
    [card, project.version],
  )
  const paraNotes = useMemo(
    () => (card.kind === 'paragraph' ? (project.chapters.get(card.ref.file)?.sidecar.notes.filter((n) => n.block === card.ref.block && !n.done) ?? []) : []),
    [card, project.version],
  )
  const sourceExcerpt =
    card.kind === 'source'
      ? evObj
        ? evObj.comment || (evObj.target.kind === 'text' ? evObj.target.quote.exact : '') || evObj.quote?.exact || ''
        : card.snapshot || ''
      : ''

  return (
    <div
      ref={setRef}
      data-canvas-card={card.id}
      data-card-kind={card.kind}
      className={`canvas-card is-${card.kind}${card.h !== undefined ? ' has-height' : ''}${selected ? ' is-selected' : ''}${editing ? ' is-editing' : ''}${parked ? ' is-parked' : ''}${lost ? ' is-lost' : ''}${wireTarget ? ' is-wire-target' : ''}${justPlaced ? ' is-just-placed' : ''}${isHere ? ' is-here' : ''}${noteKindClass}${noteDoneClass}${unplacedFigClass}`}
      style={{ left: card.x, top: card.y, width: card.w ?? DEFAULT_CARD_W, ...(card.h !== undefined ? { height: card.h } : {}) }}
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation()
        if (card.kind === 'idea' || (card.kind === 'paragraph' && !lost && paraNode?.isTextblock)) onStartEdit()
      }}
    >
      {(card.kind !== 'idea' || lost) && (
        <div className="canvas-card-head">
          {card.kind === 'paragraph' && (
            <>
              {isHere && <i className="canvas-here-dot" title={t('いま編集している段落')} />}
              <span className="canvas-card-meta">{project.title(card.ref.file)}</span>
              {label && <span className="canvas-card-tag">{label}</span>}
            </>
          )}
          {card.kind === 'figure' && (
            <>
              <Icon name="image" />
              <span className="canvas-card-meta">{card.ref ? project.title(card.ref.file) : t('未配置の図')}</span>
              {figNode && labelOf(figNode.toJSON() as Json) && <span className="canvas-card-tag">#{labelOf(figNode.toJSON() as Json)}</span>}
            </>
          )}
          {card.kind === 'note' && (
            <>
              <Icon name={noteObj?.kind === 'todo' ? 'flag' : noteObj?.kind === 'plan' ? 'plan' : 'note'} />
              <span className="canvas-card-meta">
                {[noteObj?.kind ? t(DRAFT_NAMES[noteObj.kind]) : t('メモ'), project.title(card.file)].filter(Boolean).join(t(' ・ '))}
              </span>
            </>
          )}
          {card.kind === 'source' && (
            <>
              <Icon name="doc" />
              <span className="canvas-card-meta">{fileName(card.source)}</span>
              {evObj && <span className="canvas-card-tag">p.{evObj.target.page}</span>}
            </>
          )}
          {lost && <span className="canvas-lost-pill">{card.kind === 'source' ? t('資料にありません') : t('原稿にありません')}</span>}
        </div>
      )}

      <div className="canvas-card-body">
        {editing ? (
          <CanvasCardEditor
            key={card.id}
            initialQmd={initialQmd}
            ariaLabel={card.kind === 'idea' ? t('カードの内容') : t('段落の内容')}
            targetFile={card.kind === 'paragraph' ? card.ref.file : desk.path}
            onCommit={commitEdit}
            addReference={addReference}
            openReferences={openReferences}
          />
        ) : card.kind === 'idea' ? (
          card.text.trim() ? (
            <div ref={richRef} className="canvas-card-rich reading" dangerouslySetInnerHTML={{ __html: ideaHtml }} />
          ) : (
            <p className="canvas-card-text is-placeholder">{t('ダブルクリックして書く…')}</p>
          )
        ) : card.kind === 'paragraph' ? (
          <>
            <div ref={richRef} className="canvas-card-rich reading" dangerouslySetInnerHTML={{ __html: richHtml }} />
            {(paraEvidences.length > 0 || paraNotes.length > 0) && (
              <div className="canvas-ev-chips" onPointerDown={(e) => e.stopPropagation()}>
                {paraEvidences.map((ev, idx) => (
                  <button
                    key={ev.id}
                    type="button"
                    className="canvas-ev-chip"
                    title={t('クリックでキャンバスに資料を置く（⌥ で資料を開く）')}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (e.altKey || e.shiftKey) {
                        openSource?.(ev.source, ev.id)
                        return
                      }
                      const curCanvas = project.canvas
                      const existing = curCanvas.cards.find((c) => c.kind === 'source' && c.evidenceId === ev.id)
                      if (existing) {
                        requestFocusCard(existing.id)
                        return
                      }
                      const id = newId()
                      const nextCard: SourceCard = {
                        id,
                        kind: 'source',
                        x: Math.round(card.x - (DEFAULT_CARD_W + 48)),
                        y: Math.round(card.y + idx * 36),
                        source: ev.source,
                        file: card.ref.file,
                        evidenceId: ev.id,
                        snapshot: ev.comment || (ev.target.kind === 'text' ? ev.target.quote.exact : '') || fileName(ev.source),
                      }
                      canvasStore.commit(addCard(curCanvas, nextCard))
                    }}
                  >
                    <Icon name="doc" />
                    <span>{fileName(ev.source)}</span>
                  </button>
                ))}
                {paraNotes.map((n, idx) => (
                  <button
                    key={n.id}
                    type="button"
                    className={`canvas-note-chip${n.kind === 'todo' ? ' is-todo' : ''}`}
                    title={t('クリックでキャンバスにメモを置く（⌥ で原稿を表示）')}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (e.altKey || e.shiftKey) {
                        desk.reveal(card.ref.file, { block: card.ref.block, quote: n.quote })
                        return
                      }
                      const curCanvas = project.canvas
                      const existing = curCanvas.cards.find((c) => c.kind === 'note' && c.file === card.ref.file && c.noteId === n.id)
                      if (existing) {
                        requestFocusCard(existing.id)
                        return
                      }
                      const id = newId()
                      const nextCard: NoteCard = {
                        id,
                        kind: 'note',
                        x: Math.round(card.x + (card.w ?? DEFAULT_CARD_W) + 48),
                        y: Math.round(card.y + idx * 36),
                        file: card.ref.file,
                        noteId: n.id,
                        snapshot: n.body,
                      }
                      canvasStore.commit(addCard(curCanvas, nextCard))
                    }}
                  >
                    <Icon name={n.kind === 'todo' ? 'flag' : n.kind === 'plan' ? 'plan' : 'note'} />
                    <span>{n.body.replace(/\s+/g, ' ').trim().slice(0, 18) || t('メモ')}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        ) : card.kind === 'figure' ? (
          <div className="canvas-fig-body">
            {imgUrl ? (
              <div className="canvas-fig-tray">
                <img src={imgUrl} alt={card.caption || card.src} draggable={false} />
                <button
                  type="button"
                  className="canvas-fig-zoom icon is-small"
                  aria-label={t('画像を拡大')}
                  title={t('画像を拡大')}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => (e.stopPropagation(), setLightbox({ url: imgUrl, caption: figCap || undefined }))}
                >
                  <Icon name="search" />
                </button>
              </div>
            ) : (
              <p className="quiet">{card.src}</p>
            )}
            {figCap && <p className="canvas-fig-cap" dangerouslySetInnerHTML={{ __html: figCapHtml }} />}
          </div>
        ) : card.kind === 'source' ? (
          <div className="canvas-fig-body">
            {isSourceImage && imgUrl && (
              <div className="canvas-fig-tray">
                <img src={imgUrl} alt={fileName(card.source)} draggable={false} />
                <button
                  type="button"
                  className="canvas-fig-zoom icon is-small"
                  aria-label={t('画像を拡大')}
                  title={t('画像を拡大')}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => (e.stopPropagation(), setLightbox({ url: imgUrl, caption: fileName(card.source) }))}
                >
                  <Icon name="search" />
                </button>
              </div>
            )}
            {sourceExcerpt ? (
              <p className="canvas-card-text">{sourceExcerpt}</p>
            ) : !isSourceImage ? (
              <p className="quiet">{card.source}</p>
            ) : null}
          </div>
        ) : (
          <div ref={richRef} className="canvas-card-rich reading" dangerouslySetInnerHTML={{ __html: noteHtml }} />
        )}
      </div>
      {lightbox &&
        createPortal(
          <div
            className="canvas-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={t('画像を拡大')}
            onClick={() => setLightbox(null)}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="canvas-lightbox-inner" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="canvas-lightbox-close icon" aria-label={t('閉じる')} onClick={() => setLightbox(null)}>
                <Icon name="x" />
              </button>
              <div className="canvas-lightbox-frame">
                <img src={lightbox.url} alt={lightbox.caption ?? ''} />
              </div>
              {lightbox.caption && <p className="canvas-lightbox-cap">{lightbox.caption}</p>}
            </div>
          </div>,
          document.body,
        )}

      {!editing && card.kind === 'paragraph' && lost && (
        <div className="canvas-lost-acts">
          <button type="button" className="btn is-small is-fill" onClick={() => onRevertOrphan(paraText)}>
            <Icon name="restore" />
            {t('カードに戻す')}
          </button>
          <button type="button" className="icon is-small is-danger" aria-label={t('キャンバスから外す')} title={t('キャンバスから外す')} onClick={onRemove}>
            <Icon name="x" />
          </button>
        </div>
      )}

      {!editing && !(card.kind === 'paragraph' && lost) && (
        <div className="canvas-card-acts float" onPointerDown={(e) => e.stopPropagation()}>
          {card.kind === 'idea' && (
            <>
              <button type="button" className="btn is-small" onClick={() => startPlacingIdea(card.id, card.text)}>
                <Icon name="into" />
                {t('原稿に入れる…')}
              </button>
              <button type="button" className="icon is-small" aria-label={t('編集')} title={t('編集')} onClick={onStartEdit}>
                <Icon name="pencil" />
              </button>
            </>
          )}
          {card.kind === 'paragraph' && !lost && (
            <>
              <button type="button" className="icon is-small" aria-label={t('原稿で表示')} title={t('原稿で表示')} onClick={() => desk.reveal(card.ref.file, { block: card.ref.block, quote: null })}>
                <Icon name="goto" />
              </button>
              {paraNode?.isTextblock && (
                <button type="button" className="icon is-small" aria-label={t('編集')} title={t('編集')} onClick={onStartEdit}>
                  <Icon name="pencil" />
                </button>
              )}
            </>
          )}
          {card.kind === 'figure' && card.ref && !lost && (
            <button type="button" className="icon is-small" aria-label={t('原稿で表示')} title={t('原稿で表示')} onClick={() => desk.reveal(card.ref!.file, { block: card.ref!.block, quote: null })}>
              <Icon name="goto" />
            </button>
          )}
          {card.kind === 'source' && !lost && openSource && (
            <button type="button" className="btn is-small" onClick={() => openSource(card.source, card.evidenceId ?? null)}>
              <Icon name="goto" />
              {t('資料を開く')}
            </button>
          )}
          <button
            type="button"
            className="icon is-small is-danger"
            aria-label={card.kind === 'idea' ? t('削除') : t('キャンバスから外す')}
            title={card.kind === 'idea' ? t('削除') : t('キャンバスから外す')}
            onClick={onRemove}
          >
            <Icon name={card.kind === 'idea' ? 'trash' : 'x'} />
          </button>
        </div>
      )}

      {(['n', 'e', 's', 'w'] as PortSide[]).map((side) => (
        <span
          key={side}
          className={`canvas-port is-${side}`}
          title={t('ドラッグして矢印をつなぐ（⌥ で種類切替）')}
          onPointerDown={(e) => onPortDown(e, side)}
        />
      ))}

      {!editing && (
        <>
          {(['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'] as ResizeDir[]).map((dir) => (
            <div
              key={dir}
              className={`canvas-card-resize is-${dir}`}
              onPointerDown={(e) => onResizeDown(e, dir)}
              onDoubleClick={(e) => {
                e.stopPropagation()
                onResizeReset()
              }}
            />
          ))}
        </>
      )}
    </div>
  )
}
