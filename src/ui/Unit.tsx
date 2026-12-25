import { useEffect, useMemo, useRef } from 'react'
import type { Edge, Ref } from '../logic/graph'
import { nodeHtml } from '../editor/render'
import { useDesk } from './hooks'
import { fillImages } from './hooks'
import { t } from '../i18n'

/** 段落の中身を読むだけの形で出す。 */
export function Reading({ block }: { block: Ref }) {
  const desk = useDesk()
  const node = desk.project.block(block)
  const box = useRef<HTMLDivElement>(null)
  const html = useMemo(() => node && nodeHtml(node), [node, desk.project.version])
  useEffect(() => {
    fillImages(box.current, (src) => desk.image(src, block.file))
  }, [html, block.file, desk.path])
  if (!node) return <p className="quiet">{t('見つからない段落：{text}', { text: desk.project.lastText(block).slice(0, 120) || t('（内容不明）') })}</p>
  return <div ref={box} className="reading" dangerouslySetInnerHTML={{ __html: html! }} />
}

export function UnitCard({ block, focus, edge, fresh, onFocus }: { block: Ref; focus?: boolean; edge?: Edge; fresh?: boolean; onFocus?: (r: Ref) => void }) {
  const desk = useDesk()
  return (
    <article className={`unit${focus ? ' is-focus' : ''}`} data-unit={block.block}>
      <header>
        <span className="from">{desk.project.title(block.file)}</span>
        {onFocus && (
          <button type="button" className="btn is-small" title={t('この段落の前後の関係を表示')} onClick={() => onFocus(block)}>
            {t('前後を表示')}
          </button>
        )}
        <button type="button" className="btn is-small" onClick={() => desk.reveal(block.file, { block: block.block, quote: null })}>
          {t('原稿で表示')}
        </button>
        {edge && (
          <button type="button" className="btn is-small is-danger" onClick={() => desk.project.removeEdge(edge.id)}>
            {t('解除')}
          </button>
        )}
      </header>
      <Reading block={block} />
      {edge && <input type="text" aria-label={t('論理関係の説明')} autoFocus={fresh} placeholder={t('前提と帰結の関係（任意）')} value={edge.note} onChange={(e) => desk.project.setEdge(edge.id, e.target.value)} />}
    </article>
  )
}
