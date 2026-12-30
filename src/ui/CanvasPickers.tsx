import { useEffect, useMemo, useState } from 'react'
import {
  addCard,
  cardsInGroup,
  DEFAULT_CARD_H,
  DEFAULT_CARD_W,
  findCardByRef,
  type CanvasCard,
  type CanvasGroup,
  type FigureCard,
  type NoteCard,
  type ParagraphCard,
  type SourceCard,
} from '../canvas/model'
import { newId } from '../editor/ids'
import { topicSentence } from '../editor/outline'
import { fileName } from '../evidence/name'
import { t } from '../i18n'
import { refKey, type Ref } from '../logic/graph'
import { choose } from '../platform/files'
import { parseAttrs } from '../qmd/attrs'
import { useDesk, useOutside } from './hooks'
import { Icon } from './icons'

export function AddFromManuscriptPicker({ center, close }: { center: { x: number; y: number }; close: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const { canvas, canvasStore } = project
  const box = useOutside<HTMLDivElement>(true, close)
  const [tab, setTab] = useState<'paragraph' | 'figure' | 'note' | 'source'>('paragraph')
  const [query, setQuery] = useState('')
  const [sourceFiles, setSourceFiles] = useState<string[]>([])
  useEffect(() => {
    let live = true
    void project.backend.listSources().then((list) => live && setSourceFiles(list), () => {})
    return () => void (live = false)
  }, [project])
  const q = query.trim().toLowerCase()
  const activeShelf = project.editionOf(desk.path).shelf

  const paragraphs = useMemo(() => {
    const out: { ref: Ref; chapter: string; text: string }[] = []
    for (const file of activeShelf) {
      const ch = project.title(file)
      project.chapters.get(file)?.doc.forEach((n) => {
        if (n.type.name === 'frontmatter' || n.type.name === 'figure' || !n.attrs.bid) return
        const text = topicSentence(n.type.name === 'div' ? n.child(0) : n) || n.textContent.trim()
        if (!text) return
        if (!q || text.toLowerCase().includes(q) || ch.toLowerCase().includes(q)) out.push({ ref: { file, block: n.attrs.bid }, chapter: ch, text })
      })
    }
    return out.slice(0, 60)
  }, [activeShelf, project, project.version, q])

  const figures = useMemo(() => {
    const out: { ref: Ref; chapter: string; src: string; caption: string }[] = []
    for (const file of activeShelf) {
      const ch = project.title(file)
      project.chapters.get(file)?.doc.forEach((n) => {
        if (n.type.name !== 'figure' || !n.attrs.bid) return
        const src = String(n.attrs.src ?? '')
        const caption = n.textContent.trim() || parseAttrs(n.attrs.attrs).id || src
        if (!q || caption.toLowerCase().includes(q) || src.toLowerCase().includes(q) || ch.toLowerCase().includes(q)) {
          out.push({ ref: { file, block: n.attrs.bid }, chapter: ch, src, caption })
        }
      })
    }
    return out
  }, [activeShelf, project, project.version, q])

  const notes = useMemo(() => {
    const out: { file: string; noteId: string; chapter: string; body: string }[] = []
    for (const file of activeShelf) {
      const ch = project.title(file)
      for (const n of project.chapters.get(file)?.sidecar.notes ?? []) {
        if (!q || n.body.toLowerCase().includes(q) || ch.toLowerCase().includes(q)) {
          out.push({ file, noteId: n.id, chapter: ch, body: n.body })
        }
      }
    }
    return out.slice(0, 60)
  }, [activeShelf, project, project.version, q])

  const offset = (canvas.cards.length % 5) * 18
  const placeAt = { x: Math.round(center.x - DEFAULT_CARD_W / 2 + offset), y: Math.round(center.y - DEFAULT_CARD_H / 2 + offset) }

  const addImageFile = async () => {
    const files = await choose('image/*')
    const [file] = files
    if (!file) return
    const path = await desk.keepFigure(file)
    const current = project.canvas
    const curOffset = (current.cards.length % 5) * 18
    const pos = { x: Math.round(center.x - DEFAULT_CARD_W / 2 + curOffset), y: Math.round(center.y - DEFAULT_CARD_H / 2 + curOffset) }
    const card: FigureCard = { id: newId(), kind: 'figure', ...pos, src: path, caption: file.name }
    canvasStore.commit(addCard(current, card))
    close()
  }

  return (
    <div ref={box} className="canvas-picker float" onPointerDown={(e) => e.stopPropagation()}>
      <div className="canvas-picker-head">
        <div className="seg" role="tablist">
          <button type="button" role="tab" className={tab === 'paragraph' ? 'is-on' : ''} aria-selected={tab === 'paragraph'} onClick={() => setTab('paragraph')}>
            {t('段落')}
          </button>
          <button type="button" role="tab" className={tab === 'figure' ? 'is-on' : ''} aria-selected={tab === 'figure'} onClick={() => setTab('figure')}>
            {t('図')}
          </button>
          <button type="button" role="tab" className={tab === 'note' ? 'is-on' : ''} aria-selected={tab === 'note'} onClick={() => setTab('note')}>
            {t('メモ')}
          </button>
          <button type="button" role="tab" className={tab === 'source' ? 'is-on' : ''} aria-selected={tab === 'source'} onClick={() => setTab('source')}>
            {t('資料')}
          </button>
        </div>
        <input type="search" aria-label={t('絞り込み')} placeholder={t('絞り込み…')} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      </div>
      <div className="canvas-picker-list">
        {tab === 'paragraph' &&
          (paragraphs.length ? (
            paragraphs.map((item) => {
              const already = !!findCardByRef(canvas, item.ref)
              return (
                <button
                  key={refKey(item.ref)}
                  type="button"
                  className="canvas-picker-item"
                  disabled={already}
                  onClick={() => {
                    const card: ParagraphCard = { id: newId(), kind: 'paragraph', ...placeAt, ref: item.ref, snapshot: item.text }
                    canvasStore.commit(addCard(canvas, card))
                    close()
                  }}
                >
                  <small>{item.chapter}</small>
                  <span>{item.text.slice(0, 72)}</span>
                </button>
              )
            })
          ) : (
            <p className="quiet">{t('該当する段落がありません')}</p>
          ))}
        {tab === 'figure' && (
          <>
            <button type="button" className="canvas-picker-item is-action" onClick={() => void addImageFile()}>
              <Icon name="image" />
              <span>{t('画像ファイルを追加…')}</span>
            </button>
            {figures.map((item) => {
              const already = !!findCardByRef(canvas, item.ref)
              return (
                <button
                  key={refKey(item.ref)}
                  type="button"
                  className="canvas-picker-item"
                  disabled={already}
                  onClick={() => {
                    const card: FigureCard = { id: newId(), kind: 'figure', ...placeAt, ref: item.ref, src: item.src, caption: item.caption }
                    canvasStore.commit(addCard(canvas, card))
                    close()
                  }}
                >
                  <small>{item.chapter}</small>
                  <span>{item.caption.slice(0, 72)}</span>
                </button>
              )
            })}
          </>
        )}
        {tab === 'note' &&
          (notes.length ? (
            notes.map((item) => {
              const already = canvas.cards.some((c) => c.kind === 'note' && c.file === item.file && c.noteId === item.noteId)
              return (
                <button
                  key={`${item.file}#${item.noteId}`}
                  type="button"
                  className="canvas-picker-item"
                  disabled={already}
                  onClick={() => {
                    const card: NoteCard = { id: newId(), kind: 'note', ...placeAt, file: item.file, noteId: item.noteId, snapshot: item.body }
                    canvasStore.commit(addCard(canvas, card))
                    close()
                  }}
                >
                  <small>{item.chapter}</small>
                  <span>{item.body.slice(0, 72)}</span>
                </button>
              )
            })
          ) : (
            <p className="quiet">{t('該当するメモがありません')}</p>
          ))}
        {tab === 'source' &&
          (() => {
            const evItems = activeShelf.flatMap((file) => {
              const ch = project.title(file)
              return (project.chapters.get(file)?.sidecar.evidence ?? [])
                .filter((ev) => {
                  const txt = `${fileName(ev.source)} ${ev.comment} ${ev.target.kind === 'text' ? ev.target.quote.exact : ''} ${ch}`.toLowerCase()
                  return !q || txt.includes(q)
                })
                .map((ev) => ({ file, ch, ev }))
            })
            const fileItems = sourceFiles.filter((src) => !q || fileName(src).toLowerCase().includes(q) || src.toLowerCase().includes(q))
            if (!evItems.length && !fileItems.length) return <p className="quiet">{t('該当する資料がありません')}</p>
            return (
              <>
                {fileItems.map((src) => {
                  const already = canvas.cards.some((c) => c.kind === 'source' && !c.evidenceId && c.source === src)
                  return (
                    <button
                      key={`src:${src}`}
                      type="button"
                      className="canvas-picker-item"
                      disabled={already}
                      onClick={() => {
                        const card: SourceCard = { id: newId(), kind: 'source', ...placeAt, source: src }
                        canvasStore.commit(addCard(canvas, card))
                        close()
                      }}
                    >
                      <small>{t('資料')}</small>
                      <span>{fileName(src)}</span>
                    </button>
                  )
                })}
                {evItems.map(({ file, ch, ev }) => {
                  const already = canvas.cards.some((c) => c.kind === 'source' && c.evidenceId === ev.id)
                  const excerpt = ev.comment || (ev.target.kind === 'text' ? ev.target.quote.exact : '') || fileName(ev.source)
                  return (
                    <button
                      key={`ev:${file}#${ev.id}`}
                      type="button"
                      className="canvas-picker-item"
                      disabled={already}
                      onClick={() => {
                        const card: SourceCard = {
                          id: newId(),
                          kind: 'source',
                          ...placeAt,
                          source: ev.source,
                          file,
                          evidenceId: ev.id,
                          snapshot: excerpt,
                        }
                        canvasStore.commit(addCard(canvas, card))
                        close()
                      }}
                    >
                      <small>{[fileName(ev.source), ch, `p.${ev.target.page}`].join(t(' ・ '))}</small>
                      <span>{excerpt.slice(0, 72)}</span>
                    </button>
                  )
                })}
              </>
            )
          })()}
      </div>
    </div>
  )
}

export function GroupJumpMenu({
  groups,
  cards,
  jump,
  close,
}: {
  groups: CanvasGroup[]
  cards: CanvasCard[]
  jump: (g: CanvasGroup) => void
  close: () => void
}) {
  const box = useOutside<HTMLDivElement>(true, close)
  return (
    <div ref={box} className="canvas-group-menu float" role="menu" onPointerDown={(e) => e.stopPropagation()}>
      {groups.map((g) => (
        <button key={g.id} type="button" role="menuitem" onClick={() => jump(g)}>
          <i className={`canvas-tone-dot tone-${g.tone ?? 'default'}`} />
          <span className="grow">{g.title || t('無題のグループ')}</span>
          <small className="num">{t('{n}枚', { n: cardsInGroup(g, cards).length })}</small>
        </button>
      ))}
    </div>
  )
}
