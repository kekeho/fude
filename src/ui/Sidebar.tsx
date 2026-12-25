
import type { Transaction } from '@tiptap/pm/state'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DRAFT_NAMES, partTitle, UNLISTED } from '../book'
import { moveItem, shiftItem, shiftLevel } from '../editor/outline'
import { qmdInlineHtml } from '../editor/render'
import { remember } from '../settings'
import { bare, countsWords, languageName } from '../editions/edition'
import { canArrange, insertChapter, isListed, lastBeside, moveChapter, removeChapter, shiftChapter } from '../chapters'
import { ChapterDialog, why } from './ChapterDialog'
import { sliceAt } from '../transplant'
import { MoveDialog, type Moving } from './MoveDialog'
import { composing, useDesk, useOutside } from './hooks'
import { Icon, type IconName } from './icons'
import { HEIGHTS, isHit, progressOf, sectionAt, treeRows, type ChapterInfo, type Depth, type Only, type Row } from './tree'
import { TOUCH } from '../platform/screen'
import { cmdKey } from '../platform/keys'
import { totalOf } from '../progress'
import { getLang, t, keys } from '../i18n'

const DEPTHS: { id: Depth; name: string }[] = [
  { id: 'auto', name: '現在の章だけ展開' },
  { id: 'chapters', name: '章のみ' },
  { id: 'sections', name: '節まで' },
  { id: 'lines', name: '段落の冒頭まで' },
]
/** 手で木を動かしたあと、しばらくは現在地を追わない。 */
const CALM = 3000
const SPARE = 12

interface Shape {
  depth: Depth
  alone: boolean
  opened: Record<string, boolean>
}

export const chapterInfo = (desk: ReturnType<typeof useDesk>) => (path: string): ChapterInfo => {
  const c = desk.project.chapter(path)
  return { path, title: desk.project.title(path), doc: c.doc, notes: c.sidecar.notes }
}

/** 本全体の木。部、章、節、段落の一文目。まだ書いていない節には、何を書くかの覚え書きを出す。 */
export function Sidebar({ style, head, foot, finding, done, over, openCover, note, beside, search: searchText, tabs }: { style: CSSProperties; head: ReactNode; foot: ReactNode; finding: number; openCover: () => void; done: () => void; over: boolean; note: () => void; search: (query: string) => void; tabs: boolean; beside: (path: string) => void }) {
  const desk = useDesk()
  const { project } = desk
  // 対訳を並べているときも、左の列の章を出す。右へ移るたびに言語が変わると、落ち着かない。
  // 2分割では、カーソルのある章を出し、もう片方の章には薄い印を付ける。
  const col = desk.split ? desk.on : desk.main
  const { path } = col
  const { state, view: pen } = col.editor
  const other = desk.split ? desk.columns.find((c) => c !== col)?.path : undefined
  const stored = useMemo(() => remember<Shape>(`tree:${project.info.path}`, { depth: 'auto', alone: false, opened: {} }), [project])
  const [shape, setShape] = useState(stored.get)
  const change = (next: Partial<Shape>) => {
    const all = { ...shape, ...next }
    stored.set(all)
    setShape(all)
  }
  const [only, setOnly] = useState<Only>(null)
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const [view, setView] = useState({ top: 0, height: 800 })
  /** 行のメニュー。`top` は木の上端から。 */
  const [asked, setAsked] = useState<{ key: string; left: number; top: number } | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [moving, setMoving] = useState<Moving | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const tree = useRef<HTMLDivElement>(null)
  const touched = useRef(0)
  const depth = useOutside<HTMLDivElement>(menu, () => setMenu(false))
  const rowMenu = useOutside<HTMLDivElement>(!!asked, () => setAsked(null))

  const info = chapterInfo(desk)
  const number = useMemo(() => project.numbers(), [project, project.version])
  const total = useMemo(() => totalOf(project), [project, project.version])
  const progress = useMemo(() => progressOf(project.book.map(info)), [project, project.version, state.doc])
  const rows = useMemo(
    () => treeRows(project.parts, info, number, { current: path, beside: other, ...shape, only, query }),
    [project, project.version, state.doc, number, path, other, shape, only, query],
  )
  const tops = useMemo(() => {
    const out = [0]
    for (const r of rows) out.push(out.at(-1)! + HEIGHTS[r.kind])
    return out
  }, [rows])
  const here = sectionAt(state.doc, state.selection.from)
  const hereRow = rows.find((r) => r.kind === 'section' && r.path === path && r.item.bid === here) ?? rows.find((r) => r.kind === 'chapter' && r.path === path)
  const hits = query.trim() ? rows.filter((r) => isHit(r, query)) : []

  // ───── 見えている行だけを描く ─────
  useLayoutEffect(() => {
    const el = tree.current!
    const measure = () => setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }))
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    el.addEventListener('scroll', measure, { passive: true })
    return () => (observer.disconnect(), el.removeEventListener('scroll', measure))
  }, [])
  const first = Math.max(0, lowest(tops, view.top) - SPARE)
  const last = Math.min(rows.length, lowest(tops, view.top + view.height) + SPARE)

  const reach = (key: string | undefined, center = false) => {
    const i = rows.findIndex((r) => r.key === key)
    const el = tree.current
    if (i < 0 || !el) return
    const [a, b] = [tops[i], tops[i + 1]]
    if (a >= el.scrollTop + 8 && b <= el.scrollTop + el.clientHeight - 8) return
    el.scrollTop = center ? a - el.clientHeight / 2 : a < el.scrollTop + 8 ? a - 8 : b - el.clientHeight + 8
  }
  // 現在地が見えなくなったら追う。手で動かしているあいだは追わない。
  useEffect(() => {
    if (query || performance.now() - touched.current < CALM) return
    reach(hereRow?.key, true)
  }, [hereRow?.key, path, rows.length])

  // ───── 探す ─────
  useEffect(() => {
    if (!finding) return
    search.current?.focus()
    search.current?.select()
  }, [finding])
  useEffect(() => {
    if (!query.trim()) return
    setChosen(hits[0]?.key ?? null)
    if (tree.current) tree.current.scrollTop = 0
  }, [query])

  const go = (row: Row, focus: boolean) => {
    if (row.kind === 'part') return
    setChosen(row.key)
    if (row.kind === 'chapter') {
      desk.open(row.path)
      if (focus) desk.focus()
    } else desk.reveal(row.path, { block: row.kind === 'note' ? row.at : row.item.bid, quote: null }, focus)
  }
  const jump = (row: Row | undefined) => {
    if (!row) return
    setQuery('')
    go(row, true)
    done()
  }
  const toggle = (row: Row & { kind: 'chapter' }, on = !row.open) => change({ opened: { ...shape.opened, [row.path]: on } })

  // ───── 並べ替え ─────
  const run = (tr: Transaction | null) => tr && pen.dispatch(tr)
  const movable = (row: Row | undefined): row is Row & { kind: 'section' | 'line' } => !!row && (row.kind === 'section' || row.kind === 'line') && row.path === path && !query && !only
  // 章の並び。`_quarto.yml` に1行ずつ書いてある本だけ、動かせる。
  const { quarto, folder } = project.here
  /** 設定ファイルに書いてある、章の場所。言語版では、版のフォルダを除いた形。 */
  const own = (path: string) => bare(path, folder)
  const arrangeable = useMemo(() => canArrange(quarto), [quarto])
  const placed = (row: Row | undefined): row is Row & { kind: 'chapter' } => row?.kind === 'chapter' && arrangeable && !query && !only && isListed(quarto, own(row.path)) && !/^index\./.test(own(row.path))
  const arrange = async (edit: (quarto: string) => string, done = '') => {
    try {
      const before = await project.arrange(edit)
      if (!done || before === project.here.quarto) return
      const twins = await project.arrangeTwins(edit, before)
      desk.say(twins.length ? t('{done}（{file} も同じ並びにしました）', { done, file: twins.map((x) => x.path).join(t('、')) }) : done, { name: t('元に戻す'), run: () => (void arrange(() => before), void project.restoreTwins(twins)) })
    } catch (e) {
      desk.say(why(e))
    }
  }
  const draggable = (row: Row | undefined) => movable(row) || (!TOUCH && placed(row))
  /** 落とせる所。見出しは節の境目だけ、自分の中には落とせない。 */
  const landing = (over: Row | undefined): string | null => {
    const from = rows.find((r) => r.key === drag)
    if (placed(from)) return placed(over) && over.key !== from.key ? over.key : null
    if (!movable(from) || !movable(over) || over.key === from.key) return null
    if (over.item.pos >= from.item.pos && over.item.pos < from.item.end) return null
    if (from.kind === 'section' && (over.kind !== 'section' || over.item.level > from.item.level)) return null
    return over.key
  }
  const rowOf = (e: { target: EventTarget }) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset.row
    return rows.find((r) => r.key === key)
  }

  const shift = (row: Row | undefined, by: 1 | -1) => {
    if (movable(row)) run(shiftItem(state, row.item.bid, by))
    else if (placed(row)) void arrange((q) => shiftChapter(q, own(row.path), by), t('「{title}」を移動しました', { title: row.title }))
  }
  const ask = (row: Row | undefined, x: number, y: number) => {
    if (!row || row.kind === 'part' || row.kind === 'note' || !(movable(row) || (row.kind === 'chapter' && arrangeable))) return false
    const box = tree.current!.parentElement!.getBoundingClientRect()
    setChosen(row.key)
    setAsked({ key: row.key, left: Math.min(x - box.left, box.width - 244), top: Math.min(y - box.top, box.height - (TOUCH ? 330 : 230)) })
    return true
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (composing(e)) return
    const at = rows.findIndex((r) => r.key === (chosen ?? hereRow?.key))
    const row = rows[at] as Row | undefined
    const step = (by: number) => {
      let i = at + by
      while (rows[i]?.kind === 'part') i += by
      if (!rows[i]) return
      setChosen(rows[i].key)
      reach(rows[i].key)
    }
    touched.current = performance.now()
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) shift(row, e.key === 'ArrowUp' ? -1 : 1)
    else if (e.metaKey || e.ctrlKey) return
    else if (e.key === 'ArrowUp') step(-1)
    else if (e.key === 'ArrowDown') step(1)
    else if (e.key === 'ArrowRight') row?.kind === 'chapter' && !row.open ? toggle(row, true) : step(1)
    else if (e.key === 'ArrowLeft') {
      const parent = row?.kind === 'chapter' ? row : rows.slice(0, at).findLast((r) => r.kind === 'chapter')
      if (row?.kind === 'chapter') toggle(row, false)
      else if (parent) (setChosen(parent.key), reach(parent.key))
    } else if (e.key === 'Enter') row && go(row, true)
    else if (e.key === 'Tab' && movable(row) && row.kind === 'section') run(shiftLevel(state, row.item.bid, e.shiftKey ? -1 : 1))
    else if (e.key === 'Escape') (setOnly(null), desk.focus())
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const filter = (which: 'unwritten' | 'todo') => {
    setQuery('')
    setOnly(only === which ? null : which)
    if (tree.current) tree.current.scrollTop = 0
  }

  /** 行を右クリックするか、章の「…」を押すと出る。 */
  const rowItems = () => {
    const row = rows.find((r) => r.key === asked?.key)
    if (!row) return null
    const item = (icon: IconName, name: string, act: () => void, key = '', off = false) => (
      <button type="button" role="menuitem" disabled={off} onClick={() => (setAsked(null), act())}>
        <span className="tick">
          <Icon name={icon} />
        </span>
        {name}
        {key && !TOUCH && <span className="key">{key}</span>}
      </button>
    )
    if (row.kind === 'chapter') {
      const { path, title } = row
      const side = (
        <>
          {tabs && item('plus', t('新しいタブで開く'), () => (desk.openTab(path), done()), t('⌘クリック'))}
          {item('half', t('横に表示'), () => (beside(path), done()), t('⌥クリック'))}
        </>
      )
      if (!isListed(quarto, own(path))) return <>{side}{item('plus', t('目次に追加'), () => void arrange((q) => insertChapter(q, own(path), lastBeside(q, own(path))!, 'after'), t('「{title}」を目次に追加しました', { title })))}</>
      const fixed = !placed(row)
      return (
        <>
          {side}
          <hr />
          {item('plus', t('後ろに章を追加…'), () => setAdding(path))}
          <hr />
          {item('up', t('上へ移動'), () => shift(row, -1), keys('⌥↑'), fixed)}
          {item('dn', t('下へ移動'), () => shift(row, 1), keys('⌥↓'), fixed)}
          <hr />
          {item('x', t('目次から外す'), () => void arrange((q) => removeChapter(q, own(path)), t('「{title}」を目次から外しました。原稿のファイルは残っています', { title })), '', fixed)}
        </>
      )
    }
    if (!movable(row)) return null
    const { bid } = row.item
    return (
      <>
        {item('up', t('上へ移動'), () => shift(row, -1), keys('⌥↑'))}
        {item('dn', t('下へ移動'), () => shift(row, 1), keys('⌥↓'))}
        {row.kind === 'section' && (
          <>
            <hr />
            {item('left', t('見出しのレベルを上げる'), () => run(shiftLevel(state, bid, -1)), keys('⇧Tab'))}
            {item('toright', t('見出しのレベルを下げる'), () => run(shiftLevel(state, bid, 1)), 'Tab')}
            {project.shelf.length > 1 && item('back', t('別の章へ移動…'), () => setMoving({ path: row.path, bid }))}
            {isListed(quarto, own(row.path)) && !!sliceAt(project.chapter(row.path).doc, bid) && item('plus', t('ここから新しい章にする…'), () => setMoving({ path: row.path, bid, split: true }))}
          </>
        )}
        <hr />
        {item('note', t('メモを追加'), () => (desk.reveal(row.path, { block: bid, quote: null }), done(), note()))}
      </>
    )
  }

  return (
    <nav className={`side${over ? ' is-over' : ''}`} style={style} aria-label={t('本のアウトライン')}>
      {head}
      {project.editions.length > 1 && (
        <div className="editions seg" role="group" aria-label={t('言語版')}>
          {project.editions.map((e) => (
            <button key={e.folder} type="button" className={e.folder === folder ? 'is-on' : ''} aria-pressed={e.folder === folder} onClick={() => e.folder !== folder && desk.open(project.counterpart(path, e.folder) ?? e.book[0] ?? e.shelf[0])}>
              {languageName(e.lang)}
            </button>
          ))}
        </div>
      )}
      <div className="find" role="search">
        <Icon name="search" />
        <input
          ref={search}
          type="text"
          aria-label={t('見出しやメモを検索')}
          placeholder={t('見出しやメモを検索')}
          value={query}
          onChange={(e) => (setOnly(null), setQuery(e.target.value))}
          onKeyDown={(e) => {
            if (composing(e)) return
            const at = hits.findIndex((h) => h.key === chosen)
            if (e.key === 'Escape') {
              setQuery('')
              desk.focus()
              done()
            } else if (e.key === 'Enter') jump(hits[Math.max(at, 0)])
            else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              const next = hits[(at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length]
              if (next) (setChosen(next.key), reach(next.key))
            } else return
            e.preventDefault()
            e.stopPropagation()
          }}
        />
        {query ? (
          <>
            <span className="count num">{t('{n}件', { n: hits.length })}</span>
            <button type="button" className="icon is-small" aria-label={t('検索をクリア')} onClick={() => (setQuery(''), search.current?.focus())}>
              <Icon name="x" />
            </button>
          </>
        ) : (
          <>
            {!TOUCH && <span className="count">{keys('⌘P')}</span>}
            <div ref={depth}>
              <button type="button" className={`icon is-small${menu ? ' is-on' : ''}`} aria-label={t('表示する階層')} title={t('表示する階層')} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
                <Icon name="depth" />
              </button>
              {menu && (
                <div className="float pulldown" role="menu" aria-label={t('表示する階層')} style={{ right: 8, top: 118 }}>
                  {DEPTHS.map((d) => (
                    <button key={d.id} type="button" role="menuitemradio" aria-checked={shape.depth === d.id} onClick={() => (change({ depth: d.id, opened: {} }), setMenu(false))}>
                      <span className="tick">{shape.depth === d.id && <Icon name="check" />}</span>
                      {t(d.name)}
                    </button>
                  ))}
                  <hr />
                  <button type="button" role="menuitemcheckbox" aria-checked={shape.alone} onClick={() => (change({ alone: !shape.alone }), setMenu(false))}>
                    <span className="tick">{shape.alone && <Icon name="check" />}</span>
                    {t('ほかの章を非表示')}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {only && (
        <div className="only" role="status">
          {only === 'todo' ? t('未決事項のみ') : t('未執筆の節のみ')}
          <button type="button" className="btn is-small" onClick={() => setOnly(null)}>
            {t('すべて表示')}
          </button>
        </div>
      )}
      {!query && !only && (
        <button type="button" className={`cover-row${desk.covering ? ' is-on' : ''}`} aria-current={desk.covering ? 'page' : undefined} onClick={() => (openCover(), done())}>
          <Icon name="cover" />
          {t('表紙')}
        </button>
      )}
      <div
        ref={tree}
        className="tree"
        role="tree"
        aria-label={t('本全体')}
        tabIndex={0}
        aria-activedescendant={chosen ? `row-${chosen}` : undefined}
        onKeyDown={onKeyDown}
        onWheel={() => (touched.current = performance.now())}
        onMouseDown={() => (touched.current = performance.now())}
        onFocus={() => !chosen && hereRow && setChosen(hereRow.key)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && !query && setChosen(null)}
        onClick={(e) => {
          const row = rowOf(e)
          if (!row) return
          const more = (e.target as HTMLElement).closest('.more')
          if (row.kind === 'part') return void (row.fold && change({ opened: { ...shape.opened, [UNLISTED]: !row.fold.open } }))
          if (e.altKey && row.kind === 'chapter') return beside(row.path)
          if (cmdKey(e) && row.kind === 'chapter' && tabs) return (setChosen(row.key), desk.openTab(row.path))
          if (more) {
            const r = more.getBoundingClientRect()
            return void ask(row, r.right - 236, r.bottom + 4)
          }
          if (row.kind === 'chapter' && ((e.target as HTMLElement).closest('.chev') || (row.path === path && !desk.covering))) (setChosen(row.key), toggle(row))
          else if (query) jump(row)
          else (go(row, false), over && TOUCH && done())
        }}
        onContextMenu={(e) => ask(rowOf(e), e.clientX, e.clientY) && e.preventDefault()}
        onDragStart={(e) => {
          const row = rowOf(e)
          if (!row || !draggable(row)) return e.preventDefault()
          setDrag(row.key)
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', '')
        }}
        onDragOver={(e) => {
          if (!drag) return
          const key = landing(rowOf(e))
          setTarget(key)
          if (key) e.preventDefault()
        }}
        onDrop={(e) => {
          e.preventDefault()
          const key = landing(rowOf(e))
          const from = rows.find((r) => r.key === drag)
          if (key && placed(from)) {
            const down = project.book.indexOf(from.path) < project.book.indexOf(key)
            void arrange((q) => moveChapter(q, own(from.path), own(key), down ? 'after' : 'before'), t('「{title}」を移動しました', { title: from.title }))
          } else if (drag && key) run(moveItem(state, drag, key))
          setDrag(null)
          setTarget(null)
        }}
        onDragEnd={() => (setDrag(null), setTarget(null))}
      >
        {rows.length === 0 && <p className="empty">{query ? t('見つかりません。') : only === 'todo' ? t('未決事項はありません。') : t('未執筆の節はありません。')}</p>}
        <div style={{ height: tops.at(-1), position: 'relative' }}>
          {rows.slice(first, last).map((row, i) => (
            <Line
              key={row.key}
              row={row}
              top={tops[first + i]}
              query={query}
              here={row === hereRow && !desk.covering}
              current={row.kind === 'chapter' && row.path === path && !desk.covering}
              beside={row.kind === 'chapter' && row.path === other && !desk.covering}
              chosen={row.key === chosen}
              target={row.key === target}
              dragging={row.key === drag}
              movable={draggable(row)}
              below={target === row.key && placed(rows.find((r) => r.key === drag)) && project.book.indexOf(drag!) < project.book.indexOf(row.key)}
              more={row.kind === 'chapter' && arrangeable && !query && !only}
            />
          ))}
        </div>
      </div>
      {query.trim() && (
        <button type="button" className="search-text" onClick={() => (searchText(query.trim()), setQuery(''), done())}>
          <Icon name="search" />
          <span>{t('「{x}」を本文から検索', { x: query.trim() })}</span>
          {!TOUCH && <span className="count">{keys('⇧⌘F')}</span>}
        </button>
      )}
      {asked && (
        <div ref={rowMenu} className="float pulldown row-menu" role="menu" aria-label={t('アウトラインの操作')} style={{ left: Math.max(6, asked.left), top: asked.top }}>
          {rowItems()}
        </div>
      )}
      {moving && createPortal(<MoveDialog {...moving} close={() => setMoving(null)} />, document.body)}
      {adding && createPortal(<ChapterDialog after={adding} close={() => setAdding(null)} />, document.body)}
      <div className="foot">
        {progress.total ? (
          <button type="button" className={only === 'unwritten' ? 'is-on' : ''} aria-pressed={only === 'unwritten'} title={t('執筆済みの節の数。クリックすると、未執筆の節のみ表示')} aria-label={t('執筆済み {n}/{total}節', { n: progress.written, total: progress.total })} onClick={() => filter('unwritten')}>
            <span className="progress">
              <i style={{ width: `${(100 * progress.written) / Math.max(1, progress.total)}%` }} />
            </span>
            <span className="num">
              {t('{n}/{total}節', { n: progress.written, total: progress.total })}
            </span>
          </button>
        ) : (
          // 節に分けない本（小説など）では、書いた量を出す。
          <span className="num size">{countsWords(project.here.lang) ? t('{n}語', { n: total.toLocaleString(getLang()) }) : t('{n}字|字数', { n: total.toLocaleString(getLang()) })}</span>
        )}
        <button type="button" className={`todo${only === 'todo' ? ' is-on' : ''}`} aria-label={t('未決事項 {todo}件', { todo: progress.todo })} aria-pressed={only === 'todo'} title={t('未決事項のみ表示')} onClick={() => filter('todo')}>
          <Icon name="flag" />
          <span className="num">{progress.todo}</span>
        </button>
        {foot}
      </div>
    </nav>
  )
}


/** `y` を越えない最後の行。 */
function lowest(tops: number[], y: number): number {
  let a = 0
  let b = tops.length - 1
  while (a < b) {
    const m = (a + b + 1) >> 1
    if (tops[m] <= y) a = m
    else b = m - 1
  }
  return a
}

/** 数式の中を壊さないように、組んだあとの文字に印を付ける。 */
function marked(html: string, query: string): string {
  const q = query.trim()
  if (!q) return html
  const box = document.createElement('template')
  box.innerHTML = html
  const walker = document.createTreeWalker(box.content, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) if (!walker.currentNode.parentElement?.closest('.katex')) texts.push(walker.currentNode as Text)
  for (const text of texts) {
    let rest = text
    for (let at; (at = rest.data.toLowerCase().indexOf(q.toLowerCase())) >= 0; ) {
      const hit = rest.splitText(at)
      rest = hit.splitText(q.length)
      const mark = document.createElement('mark')
      hit.replaceWith(mark)
      mark.append(hit)
    }
  }
  return box.innerHTML
}

/** 覚え書きを1行で見せる。箇条書きの印などは落とす。 */
const oneLine = (body: string) => body.replace(/^\s*(?:[-+*]|\d+\.)\s+/gm, '').replace(/\s*\n\s*/g, ' ').trim()

function Line({ row, top, query, here, current, beside, chosen, target, below, dragging, movable, more }: { row: Row; top: number; query: string; here: boolean; current: boolean; beside: boolean; chosen: boolean; target: boolean; below: boolean; dragging: boolean; movable: boolean; more: boolean }) {
  const text = row.kind === 'part' ? partTitle(row.title) : row.kind === 'chapter' ? row.title : row.kind === 'note' ? oneLine(row.note.body) : row.item.text
  const html = useMemo(() => marked(qmdInlineHtml(text), query), [text, query])
  const words = <span className="t" dangerouslySetInnerHTML={{ __html: html || t('（空）') }} />
  const state = `${here ? ' is-here' : ''}${chosen ? ' is-chosen' : ''}${target ? ` is-target${below ? ' is-below' : ''}` : ''}${dragging ? ' is-dragging' : ''}`
  const common = { id: `row-${row.key}`, 'data-row': row.key, style: { top, height: HEIGHTS[row.kind] }, title: text }
  switch (row.kind) {
    case 'part':
      return (
        <div {...common} className={`row part${row.fold ? ' is-fold' : ''}`} role={row.fold ? 'button' : 'presentation'} aria-expanded={row.fold?.open}>
          {row.fold && <Icon name={row.fold.open ? 'down' : 'right'} />}
          {words}
          {row.fold && <span className="count num">{row.fold.count}</span>}
        </div>
      )
    case 'chapter':
      return (
        <div {...common} className={`row chapter${current ? ' is-current' : ''}${beside ? ' is-beside' : ''}${state}`} role="treeitem" aria-level={1} aria-expanded={row.more ? row.open : undefined} aria-selected={current} draggable={movable}>
          <span className="chev">{row.more && <Icon name={row.open ? 'down' : 'right'} />}</span>
          <span className="no num">{row.number}</span>
          {words}
          {row.total > 0 && (
            <span className="count num">
              {row.written}/{row.total}
            </span>
          )}
          {more && (
            <button type="button" className="more" tabIndex={-1} aria-label={t('「{title}」の操作', { title: row.title })}>
              <Icon name="dots" />
            </button>
          )}
        </div>
      )
    case 'section':
      return (
        <div {...common} style={{ ...common.style, paddingLeft: 42 + row.indent * 12 }} className={`row section is-${row.item.progress}${state}`} role="treeitem" aria-level={2 + row.indent} aria-selected={here} draggable={movable}>
          <i className="dot" style={{ left: 28 + row.indent * 12 }} title={{ written: t('執筆済みの節'), planned: t('構想メモのみの節'), blank: t('空の節') }[row.item.progress!]} />
          {words}
        </div>
      )
    case 'line':
      return (
        <div {...common} className={`row line${state}`} role="treeitem" aria-level={6} aria-selected={false} draggable={movable}>
          {row.item.label && <span className="label">{row.item.label}</span>}
          {words}
        </div>
      )
    case 'note':
      return (
        <div {...common} className={`row line note is-${row.note.kind ?? 'plain'}${state}`} role="treeitem" aria-level={6} aria-selected={false} aria-label={`${row.note.kind ? t(DRAFT_NAMES[row.note.kind]) : t('メモ')} ${text}`}>
          <Icon name={row.note.kind === 'todo' ? 'flag' : row.note.kind === 'plan' ? 'plan' : 'note'} />
          {words}
        </div>
      )
  }
}
