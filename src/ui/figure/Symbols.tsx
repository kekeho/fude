import { composing } from '../hooks'
import { useMemo, useState } from 'react'
import { drawItem } from '../../figure/draw'
import type { Figure } from '../../figure/model'
import { SIZES, SYMBOLS, type SymbolId } from '../../figure/symbols'
import { t } from '../../i18n'
import { Icon } from '../icons'
import { TOUCH } from '../../platform/screen'

/** 引き出しに出す、記号の絵。 */
const sketch = (id: SymbolId): string => {
  const [w, h] = SIZES[id] ?? [64, 36]
  const k = Math.min(66 / w, 40 / h)
  const f: Figure =
    id === 'process' || id === 'event' || id === 'interval'
      ? {
          v: 1,
          items: [
            { id: 't', kind: 'process', label: '', x: 4, y: 26, w: 72, arrow: true, ...(id === 'process' ? {} : { color: '#9aa3ab' }) },
            ...(id === 'event' ? [{ id: 'e', kind: 'event' as const, on: 't', x: 38, label: '', mark: 'dot' as const, side: 'up' as const }] : []),
            ...(id === 'interval' ? [{ id: 'i', kind: 'interval' as const, on: 't', x: 20, w: 36, label: '', side: 'up' as const }] : []),
          ],
        }
      : { v: 1, items: [{ id: 'b', kind: 'box', shape: id, label: '', x: 40 - (w * k) / 2, y: 26 - (h * k) / 2, w: w * k, h: h * k }] }
  return `<svg viewBox="0 0 80 52" aria-hidden="true" fill="#1a1e21">${f.items.map((i) => drawItem(f, i)).join('')}</svg>`
}

/** 記号の引き出し。`shapes` なら、形だけを出す（置いたものの形を変えるとき）。 */
export function Symbols({ choose, on, shapes = false }: { choose: (id: SymbolId) => void; on?: SymbolId; shapes?: boolean }) {
  const [query, setQuery] = useState('')
  const all = useMemo(() => (shapes ? SYMBOLS.slice(0, -1) : SYMBOLS).map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, html: sketch(i.id) })) })), [shapes])
  // 日本語でも英語でも、分類の名前でも見つかる。
  const q = query.normalize('NFKC').trim().toLowerCase()
  const hit = (name: string, id = '') => `${name.split('|')[0]} ${t(name)} ${id}`.toLowerCase().includes(q)
  const groups = q ? all.map((g) => (hit(g.name) ? g : { ...g, items: g.items.filter((i) => hit(i.name, i.id)) })).filter((g) => g.items.length) : all
  return (
    <div className="float symbols" role="dialog" aria-label={t('記号')}>
      <div className="seek">
        <span>
          <Icon name="search" />
          <input
            type="search"
            value={query}
            autoFocus={!TOUCH}
            placeholder={t('記号を検索')}
            aria-label={t('記号を検索')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || composing(e) || !q || !groups.length) return
              e.preventDefault()
              choose(groups[0].items[0].id)
            }}
          />
        </span>
      </div>
      {!groups.length && <p>{t('見つかりません')}</p>}
      {groups.map((g) => (
        <section key={g.name}>
          <h4>{t(g.name)}</h4>
          <div>
            {g.items.map((i) => (
              <button key={i.id} type="button" className={on === i.id ? 'is-on' : ''} aria-pressed={on === i.id} onClick={() => choose(i.id)}>
                <span dangerouslySetInnerHTML={{ __html: i.html }} />
                {t(i.name)}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
