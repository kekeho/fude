import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { refKey, type Ref } from '../logic/graph'
import { changeType } from '../editor/blocktype'
import { editField } from '../editor/field'
import { findBlock } from '../editor/flatten'
import { blockType, typeName } from '../qmd/attrs'
import { TypeMenu } from './TypeMenu'
import { useDesk, useOutside, useResize } from './hooks'
import { Icon, type IconName } from './icons'
import { UnitCard } from './Unit'
import { tall, TOUCH } from '../platform/screen'
import { t, keys } from '../i18n'

export interface Picking {
  of: Ref
  as: 'premise' | 'consequence'
}

interface Mark {
  ref: Ref
  top: number
  left: number
  up: number
  down: number
}

/** つながりの小窓を開いている段落。`fresh` は、いま結んだばかりのつながり。 */
export interface Opened {
  ref: Ref
  fresh?: string
}

export interface ParagraphActions {
  pick: (p: Picking) => void
  lay: (r: Ref) => void
  canvas: (r: Ref) => void
  past: () => void
  /** 残した理由をまとめて見る。 */
  reasons: () => void
  note: () => void
  read: () => void
  review: () => void
  shift: (by: 1 | -1) => void
}

/** 段落の左の印。つながりの数は常に出す。段落の操作は、カーソルのある段落と、マウスを乗せた段落だけに出す。 */
export function Gutter({ barred, open, setOpen, ...actions }: ParagraphActions & { barred: Ref | null; open: Opened | null; setOpen: (o: Opened | null) => void }) {
  const desk = useDesk()
  const box = useRef<HTMLDivElement>(null)
  const [marks, setMarks] = useState<{ links: Mark[]; grips: { block: string; top: number; left: number }[]; bar: { top: number; height: number; left: number } | null }>({ links: [], grips: [], bar: null })
  const [menu, setMenu] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const here = desk.unitHere()?.block ?? null
  useResize(desk.host)

  useEffect(() => {
    // iOS は、タップの前に mousemove を送り、そこで画面が変わるとタップを捨てる。
    if (TOUCH) return
    const move = (e: MouseEvent) => {
      if (e.buttons) return
      const dom = (e.target as HTMLElement).closest?.('.manuscript > *')
      if (!dom || dom.classList.contains('room')) return
      const at = desk.view.posAtDOM(dom, 0)
      setOver(desk.unitHere(Math.min(at, desk.state.doc.content.size))?.block ?? null)
    }
    const { host } = desk
    host.addEventListener('mousemove', move, { passive: true })
    return () => host.removeEventListener('mousemove', move)
  }, [desk, desk.host])
  useEffect(() => setOver(null), [desk.path])

  useLayoutEffect(() => {
    if (!box.current) return
    const base = box.current.getBoundingClientRect()
    const left = desk.host.getBoundingClientRect().left - base.left
    /** 印は、1行目の文字の高さに合わせる。 */
    const place = (block: string) => {
      const dom = desk.blockElement(block)
      if (!dom?.isConnected) return null
      const style = getComputedStyle(dom)
      const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5
      return dom.getBoundingClientRect().top - base.top + parseFloat(style.paddingTop) + line / 2
    }
    const linked = new Map<string, Ref>()
    for (const e of desk.project.logic.edges) for (const r of [e.from, e.to]) if (r.file === desk.path) linked.set(refKey(r), r)
    const links = [...linked.values()].flatMap((ref) => {
      const top = place(ref.block)
      const { premises, consequences } = desk.project.edgesOf(ref)
      return top === null ? [] : [{ ref, top, left, up: premises.length, down: consequences.length }]
    })
    const grips = [...new Set([here, over])].flatMap((block) => {
      const top = block && place(block)
      return block && typeof top === 'number' ? [{ block, top, left }] : []
    })
    const rect = barred?.file === desk.path ? desk.blockElement(barred.block)?.getBoundingClientRect() : undefined
    const next = { links, grips, bar: rect ? { top: rect.top - base.top, height: rect.height, left } : null }
    setMarks((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next))
  })

  return (
    <>
      <div className="gutter" ref={box}>
        {marks.bar && <i className="bar-mark" style={marks.bar} />}
        {marks.links.map((m) => (
          <button
            key={m.ref.block}
            type="button"
            className="link-mark"
            style={{ top: m.top, left: m.left }}
            aria-label={[m.up && t('前提 {up}', { up: m.up }), m.down && t('帰結 {down}', { down: m.down })].filter(Boolean).join(' ')}
            title={[m.up && t('前提となる段落 {up}件', { up: m.up }), m.down && t('この段落から導かれる段落 {down}件', { down: m.down })].filter(Boolean).join(t('、'))}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen({ ref: m.ref })}
          >
            {m.up > 0 && (
              <span>
                <Icon name="up" />
                {m.up}
              </span>
            )}
            {m.down > 0 && (
              <span>
                <Icon name="dn" />
                {m.down}
              </span>
            )}
          </button>
        ))}
        {marks.grips.map((g) => (
          <button
            key={g.block}
            type="button"
            className={`grip${g.block === here ? ' is-here' : ''}${g.block === menu ? ' is-on' : ''}`}
            style={{ top: g.top, left: g.left }}
            aria-label={t('段落の操作')}
            aria-haspopup="menu"
            title={t('段落の操作')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (g.block !== here) desk.caretIn(g.block)
              setMenu(menu === g.block ? null : g.block)
            }}
          >
            <Icon name="grip" />
          </button>
        ))}
        {menu && marks.grips.find((g) => g.block === menu) && (
          <ParagraphMenu at={marks.grips.find((g) => g.block === menu)!} block={{ file: desk.path, block: menu }} close={() => setMenu(null)} connected={(ref) => setOpen({ ref })} {...actions} />
        )}
      </div>
      {open?.ref.file === desk.path && <LinkPopup block={open.ref} fresh={open.fresh} close={() => setOpen(null)} pick={actions.pick} lay={actions.lay} />}
    </>
  )
}

function ParagraphMenu({ at, block, close, connected, ...a }: { at: { top: number; left: number }; block: Ref; close: () => void; connected: (r: Ref) => void } & ParagraphActions) {
  const desk = useDesk()
  const box = useOutside<HTMLDivElement>(true, close)
  const { premises, consequences } = desk.project.edgesOf(block)
  const [types, setTypes] = useState(false)
  const [{ up, room }, setPlace] = useState({ up: false, room: 400 })
  // 下に入りきらず、上のほうが広ければ、上に開く。それでも入りきらなければ、中を送る。
  useLayoutEffect(() => {
    const menu = box.current!
    const y = menu.parentElement!.getBoundingClientRect().top + at.top
    const below = tall() - y - 22
    const above = y - 22 - (desk.sheet?.getBoundingClientRect().top ?? 0)
    const list = menu.querySelector<HTMLElement>('.types') ?? menu
    const height = menu.offsetHeight + list.scrollHeight - list.clientHeight
    const up = height > below && above > below
    setPlace({ up, room: Math.max(60, up ? above : below) })
  }, [types])
  const hit = findBlock(desk.state.doc, block.block)
  const now = hit?.node.type.name === 'div' ? blockType(hit.node.attrs.attrs) : null
  const item = (icon: IconName, name: string, key: string, run: () => void) => (
    <button type="button" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => (close(), run())}>
      <Icon name={icon} />
      {name}
      <span className="key">{key}</span>
    </button>
  )
  return (
    <div ref={box} className="float pulldown" role="menu" aria-label={t('段落の操作')} style={{ maxHeight: room, overflowY: 'auto', left: Math.max(8, at.left - 34), ...(up ? { bottom: `calc(100% - ${at.top - 14}px)` } : { top: at.top + 14 }) }}>
      {now && types ? (
        <TypeMenu now={now} room={room - 12} close={close} pick={(key) => (close(), changeType(desk, block.block, key))} edit={() => (close(), editField(desk.view, hit!.pos, 'attrs'))} />
      ) : (
        <>
          {now && (
            <>
              <button type="button" role="menuitem" aria-haspopup="menu" onMouseDown={(e) => e.preventDefault()} onClick={() => setTypes(true)}>
                <Icon name="left" />
                {t('ブロックの種類')}
                <span className="key">{t(typeName(now))}</span>
                <Icon name="right" />
              </button>
              <hr />
            </>
          )}
          {item('why', t('この段落について…'), keys('⌥⌘R'), a.reasons)}
          <hr />
          {premises.length + consequences.length > 0 && item('graph', t('関連する段落を表示'), '', () => connected(block))}
          {item('graph', t('前提となる段落を追加'), keys('⇧⌘L'), () => a.pick({ of: block, as: 'premise' }))}
          {item('canvas', t('キャンバスに置く'), '', () => a.canvas(block))}
          {item('clock', t('過去の表現を表示'), keys('⇧⌘H'), a.past)}
          {item('note', t('メモを追加'), keys('⇧⌘M'), a.note)}
          <hr />
          {item('up', t('上へ移動'), keys('⌃⌘↑'), () => a.shift(-1))}
          {item('dn', t('下へ移動'), keys('⌃⌘↓'), () => a.shift(1))}
          <hr />
          {item('speaker', t('ここから読み上げ'), keys('⇧⌘R'), a.read)}
          {!TOUCH && item('review', t('この段落を校正'), '', a.review)}
        </>
      )}
    </div>
  )
}

function LinkPopup({ block, fresh, close, pick, lay }: { block: Ref; fresh?: string; close: () => void; pick: (p: Picking) => void; lay: (r: Ref) => void }) {
  const desk = useDesk()
  const box = useOutside<HTMLDivElement>(true, close)
  const [at, setAt] = useState({ left: 0, top: 0 })
  const { premises, consequences } = desk.project.edgesOf(block)
  useLayoutEffect(() => {
    const r = desk.blockElement(block.block)?.getBoundingClientRect()
    const b = box.current!.getBoundingClientRect()
    if (r) setAt({ left: Math.max(12, Math.min(r.left, innerWidth - b.width - 12)), top: r.bottom + 8 + b.height < tall() ? r.bottom + 8 : Math.max(12, Math.min(r.top, tall() - b.height - 12)) })
  }, [desk, block, premises.length, consequences.length])
  const go = (as: Picking['as']) => (close(), pick({ of: block, as }))
  return (
    <div ref={box} className="float popup" role="dialog" aria-label={t('関連する段落')} style={at}>
      <header>
        <h2>{t('関連する段落')}</h2>
        <button type="button" className="btn is-small" onClick={() => go('premise')}>
          {t('前提を追加')}
        </button>
        <button type="button" className="btn is-small" onClick={() => go('consequence')}>
          {t('帰結を追加')}
        </button>
        <button type="button" className="btn is-small" onClick={() => (close(), lay(block))}>
          {t('並べて表示')}
        </button>
      </header>
      {!premises.length && !consequences.length && <p className="empty">{t('関連する段落はまだありません。この段落の前提となる段落や、ここから導かれる段落を追加できます。')}</p>}
      {premises.length > 0 && <h3 className="group">{t('前提')}</h3>}
      {premises.map((e) => (
        <UnitCard key={e.id} block={e.from} edge={e} fresh={e.id === fresh} />
      ))}
      {consequences.length > 0 && <h3 className="group">{t('帰結')}</h3>}
      {consequences.map((e) => (
        <UnitCard key={e.id} block={e.to} edge={e} fresh={e.id === fresh} />
      ))}
    </div>
  )
}
