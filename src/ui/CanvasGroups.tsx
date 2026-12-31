import type { PointerEvent as ReactPointerEvent } from 'react'
import type { ResizeDir } from '../canvas/geometry'
import { cardsInGroup, type CanvasCard, type CanvasGroup, type GroupTone } from '../canvas/model'
import { t } from '../i18n'
import { composing } from './hooks'
import { Icon } from './icons'

const TONES: GroupTone[] = ['default', 'accent', 'evidence', 'note', 'todo']
const TONE_LABELS: Record<GroupTone, () => string> = {
  default: () => t('無色'),
  accent: () => t('アクセント'),
  evidence: () => t('緑'),
  note: () => t('黄'),
  todo: () => t('紫'),
}
const RESIZE_DIRS: ResizeDir[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

export function CanvasGroupLayer({
  groups,
  cards,
  selectedGroup,
  editingGroup,
  onStartEdit,
  onStopEdit,
  onPointerDown,
  onResizeDown,
  onChangeTitle,
  onChangeTone,
  onRemove,
}: {
  groups: readonly CanvasGroup[]
  cards: readonly CanvasCard[]
  selectedGroup: string | null
  editingGroup: string | null
  onStartEdit: (groupId: string) => void
  onStopEdit: (restoreFocus?: boolean) => void
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>, group: CanvasGroup) => void
  onResizeDown: (e: ReactPointerEvent<HTMLDivElement>, group: CanvasGroup, dir: ResizeDir) => void
  onChangeTitle: (groupId: string, title: string) => void
  onChangeTone: (groupId: string, tone: GroupTone) => void
  onRemove: (groupId: string) => void
}) {
  return (
    <>
      {groups.map((g) => {
        const isSel = selectedGroup === g.id
        return (
          <div
            key={g.id}
            data-canvas-group={g.id}
            className={`canvas-group tone-${g.tone ?? 'default'}${isSel ? ' is-selected' : ''}`}
            style={{ left: g.x, top: g.y, width: g.w, height: g.h }}
            onPointerDown={(e) => onPointerDown(e, g)}
          >
            <div
              className="canvas-group-head"
              onDoubleClick={(e) => {
                e.stopPropagation()
                onStartEdit(g.id)
              }}
            >
              {editingGroup === g.id ? (
                <input
                  type="text"
                  className="canvas-group-input"
                  aria-label={t('グループ名')}
                  autoFocus
                  value={g.title}
                  onChange={(e) => onChangeTitle(g.id, e.target.value)}
                  onBlur={() => onStopEdit(false)}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === 'Escape') && !composing(e)) {
                      e.preventDefault()
                      e.stopPropagation()
                      e.nativeEvent.stopPropagation()
                      onStopEdit(true)
                    }
                  }}
                />
              ) : (
                <>
                  <span className="canvas-group-title">{g.title || t('無題のグループ')}</span>
                  <span className="canvas-group-count num">{t('{n}枚', { n: cardsInGroup(g, cards).length })}</span>
                </>
              )}
            </div>
            {isSel && (
              <>
                <div className="canvas-group-bar float" onPointerDown={(e) => e.stopPropagation()}>
                  {TONES.map((tone) => (
                    <button
                      key={tone}
                      type="button"
                      className={`canvas-tone-dot tone-${tone}${g.tone === tone || (!g.tone && tone === 'default') ? ' is-on' : ''}`}
                      aria-label={TONE_LABELS[tone]()}
                      onClick={() => onChangeTone(g.id, tone)}
                    />
                  ))}
                  <button
                    type="button"
                    className="icon is-small is-danger"
                    aria-label={t('グループを削除')}
                    title={t('グループを削除')}
                    onClick={() => onRemove(g.id)}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
                {RESIZE_DIRS.map((dir) => (
                  <div key={dir} className={`knob is-${dir}`} onPointerDown={(e) => onResizeDown(e, g, dir)} />
                ))}
              </>
            )}
          </div>
        )
      })}
    </>
  )
}
