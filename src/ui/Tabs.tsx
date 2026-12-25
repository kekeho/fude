import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { nextTo, type Column } from '../desk'
import { TOUCH } from '../platform/screen'
import { keys, t } from '../i18n'
import { twinOf } from './ChapterPane'
import { composing, useDesk, useOutside } from './hooks'
import { Icon, type IconName } from './icons'

/** つかんでいるタブの章。左右の列の間でも動かせるよう、列の外に置く。 */
let held = ''

/** 列の上に並ぶタブ。出している章のタブは、下の紙とつながって見える。`beside` は、章を横の列に出す。`end` は右端に置くもの。 */
export function Tabs({ col, picking, setPicking, beside, end }: { col: Column; picking: boolean; setPicking: (on: boolean) => void; beside: (path: string) => void; end?: ReactNode }) {
  const desk = useDesk()
  const { project } = desk
  const { list, glance } = col.tabs
  const number = useMemo(() => project.numbers(), [project, project.version])
  const row = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState<string | null>(null)
  const [asked, setAsked] = useState<{ path: string; left: number } | null>(null)
  const menu = useOutside<HTMLDivElement>(!!asked, () => setAsked(null))
  const picker = useOutside<HTMLDivElement>(picking, () => {
    const typing = picker.current?.contains(document.activeElement)
    setPicking(false)
    if (typing) focus()
  })
  useEffect(() => void row.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [col.path, list.length])

  // 指の端末では、キーボードを出さない。
  const focus = () => void (!TOUCH && desk.focus())
  const show = (path: string) => (desk.open(path), focus())
  const shut = (path: string) => (desk.closeTab(path), focus())
  const other = desk.split ? desk.columns.find((c) => c !== col) : undefined
  /** 横の列に移す。まだ横の列がなければ、作って移す。 */
  const across = (path: string) => {
    if (other) return desk.moveTab(path, other)
    if (path === col.path) desk.open(nextTo(list, path))
    beside(path)
  }
  /** 落とした所のタブ。右端なら空。 */
  const spot = (e: React.DragEvent) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')
    if (!tab) return ''
    const box = tab.getBoundingClientRect()
    const at = list.indexOf(tab.dataset.tab!)
    return e.clientX < box.left + box.width / 2 ? list[at] : (list[at + 1] ?? '')
  }
  const act = (icon: IconName | null, name: string, run: () => void, key = '', off = false) => (
    <button type="button" role="menuitem" disabled={off} onClick={() => (setAsked(null), run())}>
      <span className="tick">
        {icon && <Icon name={icon} />}
      </span>
      {name}
      {key && !TOUCH && <span className="key">{key}</span>}
    </button>
  )

  return (
    <div
      className={`tabs${!desk.split || desk.on === col ? ' is-here' : ''}`}
      onDragOver={(e) => {
        if (!held) return
        e.preventDefault()
        setOver(spot(e))
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
      onDrop={(e) => {
        if (!held) return
        e.preventDefault()
        setOver(null)
        desk.moveTab(held, col, spot(e))
        held = ''
      }}
    >
      <div className="leaves" role="tablist" aria-label={col === desk.main ? t('タブ') : t('右の列のタブ')} ref={row}>
        {list.map((path) => {
          const title = project.title(path)
          const on = path === col.path
          return (
            <div
              key={path}
              role="presentation"
              data-tab={path}
              className={`leaf${on ? ' is-on' : ''}${path === glance ? ' is-glance' : ''}${over === path ? ' is-over' : ''}`}
              draggable={!TOUCH}
              onDragStart={(e) => {
                held = path
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', '')
              }}
              onDragEnd={() => ((held = ''), setOver(null))}
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), shut(path))}
              onContextMenu={(e) => {
                e.preventDefault()
                setAsked({ path, left: Math.min(e.currentTarget.offsetLeft, row.current!.clientWidth + row.current!.scrollLeft) - row.current!.scrollLeft })
              }}
              onDoubleClick={() => (desk.keepTab(path), desk.changed())}
            >
              <button
                type="button"
                role="tab"
                aria-selected={on}
                title={path === glance ? t('{title}（見ただけの章。次に開いた章と入れ替わります）', { title }) : title}
                onClick={() => show(path)}
                onKeyDown={(e) => (e.key === 'Delete' || e.key === 'Backspace') && (e.preventDefault(), desk.closeTab(path))}
              >
                {number.has(path) && <span className="num">{number.get(path)}</span>}
                <span className="name">{title}</span>
              </button>
              {desk.closable && (
                <button type="button" className="shut" tabIndex={-1} aria-label={t('{title}のタブを閉じる', { title })} title={`${t('タブを閉じる')} ${keys('⌘W')}`} onClick={() => shut(path)}>
                  <Icon name="x" />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className={`more-tabs${over === '' ? ' is-over' : ''}`} ref={picker}>
        <button type="button" className={`icon is-small${picking ? ' is-on' : ''}`} aria-label={t('章をタブで開く')} title={`${t('章をタブで開く')} ${keys('⌘T')}`} aria-haspopup="listbox" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          <Icon name="plus" />
        </button>
        {picking && <Picker col={col} close={() => setPicking(false)} />}
      </div>
      <span className="grow" />
      {end}
      {asked && (
        <div className="float pulldown" role="menu" ref={menu} style={{ left: Math.max(6, asked.left) }}>
          {act('x', t('タブを閉じる'), () => shut(asked.path), keys('⌘W'), !desk.closable)}
          {act(null, t('ほかのタブを閉じる'), () => list.filter((p) => p !== asked.path).forEach((p) => desk.closeTab(p)), '', list.length < 2)}
          <hr />
          {act('half', t('横の列に移動'), () => across(asked.path), '', !other && list.length < 2)}
        </div>
      )}
    </div>
  )
}

/** 開く章を選ぶ。打った文字で絞り込む。 */
function Picker({ col, close }: { col: Column; close: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // 窓の右端からはみ出さないようにする。
  useLayoutEffect(() => {
    const over = box.current!.getBoundingClientRect().right - document.documentElement.clientWidth + 10
    if (over > 0) box.current!.style.left = `${-over}px`
  }, [])
  const number = useMemo(() => project.numbers(), [project, project.version])
  const twin = useMemo(() => twinOf(desk, col.path), [desk, col.path, project.version])
  const words = query.trim().toLowerCase().split(/\s+/)
  const all = [...(twin ? [twin] : []), ...project.shelf.filter((p) => p !== twin)]
  const hits = all.filter((p) => words.every((w) => `${number.get(p) ?? ''} ${project.title(p)} ${p}`.toLowerCase().includes(w)))
  const id = useId()
  const opened = new Set(desk.columns.flatMap((c) => c.tabs.list))
  const go = (path: string | undefined) => {
    if (!path) return
    close()
    desk.openTab(path, col)
    desk.focus()
  }
  useEffect(() => void list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }), [at, query])
  return (
    <div className="float pulldown picker" ref={box}>
      <input
        autoFocus
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={id}
        aria-activedescendant={hits[at] && `${id}-${at}`}
        aria-label={t('開く章を検索')}
        placeholder={t('開く章を検索')}
        value={query}
        onChange={(e) => (setQuery(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (composing(e)) return
          if (e.key === 'Enter') go(hits[at])
          else if (e.key === 'ArrowDown') setAt(Math.min(at + 1, hits.length - 1))
          else if (e.key === 'ArrowUp') setAt(Math.max(at - 1, 0))
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      />
      <div className="hits" role="listbox" id={id} aria-label={t('本の章')} ref={list}>
        {hits.map((p, i) => (
          <button key={p} id={`${id}-${i}`} type="button" role="option" aria-selected={i === at} onMouseMove={() => i !== at && setAt(i)} onClick={() => go(p)}>
            <span className="num">{number.get(p)}</span>
            <span className="name">{project.title(p)}</span>
            {p === twin ? <span className="key">{t('対の章')}</span> : opened.has(p) && <span className="key">{t('開いています')}</span>}
          </button>
        ))}
        {!hits.length && <p className="quiet">{t('該当する章はありません')}</p>}
      </div>
    </div>
  )
}
