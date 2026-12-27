import type { EditorView } from '@tiptap/pm/view'
import { cmdKey } from '../platform/keys'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { closeField, editField, setFieldValue } from '../editor/field'
import { addCol, addRow, dropCol, dropRow, fromTabs, getCell, moveCol, moveRow, pour, setAlign, setCell, writeTable, type Align, type Table } from '../qmd/table'
import { openAfter } from '../editor/room'
import { isDecoy, tall, TOUCH } from '../platform/screen'
import { composing, useDesk } from './hooks'
import { Icon, type IconName } from './icons'
import { t } from '../i18n'

/**
 * 表を、マス目のまま直す。押したマス目の上に入力欄を重ね、表の上に行と列の操作を出す。
 * 打つそばから原稿の表を組み直すので、数式や引用もその場で確かめられる。
 */
export function TableField({ table, pos, cell, source, view: customView }: { table: Table; pos: number; cell: [number, number]; source: () => void; view?: EditorView }) {
  const desk = useDesk()
  const view = customView ?? desk.view
  const [[row, col], setAt] = useState(cell)
  const [raw, setRaw] = useState<string | null>(null)
  const [place, setPlace] = useState<{ cell: DOMRect; table: DOMRect } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const value = raw ?? getCell(table, row, col)
  const node = view.state.doc.nodeAt(pos)
  const key = String(node?.attrs.text)
  const next = view.state.doc.resolve(pos + (node?.nodeSize ?? 0)).nodeAfter
  const captioned = next?.type.name === 'rawBlock' && /^(:|Table:)\s/.test(next.attrs.text)

  useEffect(() => setAt(cell), [cell[0], cell[1], pos])
  const last = table.rows.length
  const go = (r: number, c: number) => {
    setRaw(null)
    setAt([Math.max(0, Math.min(r, last)), Math.max(0, Math.min(c, table.head.length - 1))])
  }
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [row, col, pos, !!place])

  useLayoutEffect(() => {
    const dom = view.nodeDOM(pos)
    const grid = dom instanceof HTMLElement ? dom.querySelector('table') : null
    const target = grid?.rows[row]?.cells[col]
    if (!grid || !target) return
    const read = () => setPlace({ cell: target.getBoundingClientRect(), table: grid.getBoundingClientRect() })
    read()
    const { sheet } = desk
    const observer = new ResizeObserver(read)
    observer.observe(grid)
    sheet?.addEventListener('scroll', read)
    window.addEventListener('resize', read)
    return () => {
      observer.disconnect()
      sheet?.removeEventListener('scroll', read)
      window.removeEventListener('resize', read)
    }
  }, [desk, view, pos, row, col, key])

  const put = (next: Table) => setFieldValue(view, writeTable(next))
  const change = (next: Table, r = row, c = col) => {
    setRaw(null)
    put(next)
    setAt([r, c])
    input.current?.focus()
  }
  const close = () => {
    const empty = [table.head, ...table.rows].every((r) => r.every((c) => !c))
    // 何も書かなかった表は残さない。
    if (empty) setFieldValue(view, '')
    if (empty || !captioned) return closeField(view)
    // 表と説明のあいだではなく、説明の後ろから続ける。
    closeField(view, false)
    openAfter(view, pos + node!.nodeSize)
    view.focus()
  }
  const step = (by: 1 | -1) => {
    const n = table.head.length
    const at = row * n + col + by
    if (at < 0) return
    // 最後のマス目で Tab を押したら、次の行をつくる。
    if (at >= (last + 1) * n) return change(addRow(table, last), last + 1, 0)
    go(Math.floor(at / n), at % n)
  }

  const act = (icon: IconName, name: string, run: () => void, off = false) => (
    <button type="button" className="icon is-small" aria-label={name} title={name} disabled={off} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      <Icon name={icon} />
    </button>
  )
  const caption = () => {
    const at = pos + (node?.nodeSize ?? 0)
    if (!captioned) view.dispatch(view.state.tr.insert(at, view.state.schema.node('rawBlock', { text: ': {#tbl-}' })))
    editField(view, at, 'text')
  }
  const align = table.aligns[col] ?? 'left'
  const tools = useRef<HTMLDivElement>(null)
  // 指の端末では、ボタンが大きい分だけ帯も長い。
  const [room, setRoom] = useState(470)
  useLayoutEffect(() => void (tools.current && setRoom(tools.current.offsetWidth)), [!!place])
  const wide = place ? Math.max(place.cell.width, 120) : 0
  const above = place ? place.table.top - 46 > 50 : true

  return (
    <div
      ref={box}
      className="table-field"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !isDecoy(e.relatedTarget)) closeField(view, false)
      }}
    >
      {place && (
        <>
          <div ref={tools} className="float table-tools" role="toolbar" aria-label={t('表の操作')} style={{ left: Math.max(8, Math.min(place.table.left, innerWidth - room - 8)), top: above ? place.table.top - 44 : Math.min(place.table.bottom + 8, tall() - 50) }}>
            <span>{t('行')}</span>
            {act('plus', t('下に行を追加'), () => change(addRow(table, row), row + 1))}
            {act('up', t('行を上へ移動'), () => change(moveRow(table, row, -1), row - 1), row < 2)}
            {act('dn', t('行を下へ移動'), () => change(moveRow(table, row, 1), row + 1), row === 0 || row === last)}
            {act('trash', t('行を削除'), () => change(dropRow(table, row), Math.min(row, last - 1)), row === 0 || last < 2)}
            <i className="sep" />
            <span>{t('列')}</span>
            {act('plus', t('右に列を追加'), () => change(addCol(table, col), row, col + 1))}
            {act('back', t('列を左へ移動'), () => change(moveCol(table, col, -1), row, col - 1), col === 0)}
            {act('fwd', t('列を右へ移動'), () => change(moveCol(table, col, 1), row, col + 1), col === table.head.length - 1)}
            {act('trash', t('列を削除'), () => change(dropCol(table, col), row, Math.max(0, col - 1)), table.head.length < 2)}
            <i className="sep" />
            {(['left', 'center', 'right'] as Exclude<Align, null>[]).map((a) => (
              <button key={a} type="button" className={`icon is-small${align === a ? ' is-on' : ''}`} aria-pressed={align === a} aria-label={{ left: t('左揃え'), center: t('中央揃え'), right: t('右揃え') }[a]} title={{ left: t('左揃え'), center: t('中央揃え'), right: t('右揃え') }[a]} onMouseDown={(e) => e.preventDefault()} onClick={() => change(setAlign(table, col, a))}>
                <Icon name={{ left: 'left', center: 'center', right: 'toright' }[a] as IconName} />
              </button>
            ))}
            <i className="sep" />
            <button type="button" className="btn is-small" onMouseDown={(e) => e.preventDefault()} onClick={caption}>
              {captioned ? t('説明を編集') : t('説明を追加')}
            </button>
            {act('code', t('Markdown ソースを編集'), source)}
            {TOUCH && (
              <button type="button" className="btn is-small is-main done" onClick={close}>
                {t('完了')}
              </button>
            )}
          </div>
          <textarea
            ref={input}
            className="cell-field"
            aria-label={t('{row}行 {col}列', { row: row + 1, col: col + 1 })}
            rows={1}
            spellCheck={false}
            value={value}
            style={{ left: Math.min(place.cell.left, innerWidth - wide - 8), top: place.cell.top - 1, width: wide, minHeight: place.cell.height + 2, textAlign: align, fontWeight: row ? 400 : 600 }}
            onChange={(e) => {
              setRaw(e.target.value)
              put(setCell(table, row, col, e.target.value))
            }}
            onPaste={(e) => {
              const block = fromTabs(e.clipboardData.getData('text/plain'))
              if (!block) return
              e.preventDefault()
              change(pour(table, row, col, block))
            }}
            onKeyDown={(e) => {
              if (composing(e)) return
              const el = e.currentTarget
              const [a, b] = [el.selectionStart, el.selectionEnd]
              if (e.key === 'Escape' || (e.key === 'Enter' && cmdKey(e))) close()
              else if (e.key === 'Tab') step(e.shiftKey ? -1 : 1)
              else if (e.key === 'Enter') row === last ? close() : go(row + 1, col)
              else if (e.key === 'ArrowUp' && row > 0) go(row - 1, col)
              else if (e.key === 'ArrowDown' && row < last) go(row + 1, col)
              else if (e.key === 'ArrowLeft' && a === 0 && b === 0 && col > 0) go(row, col - 1)
              else if (e.key === 'ArrowRight' && a === value.length && b === a && col < table.head.length - 1) go(row, col + 1)
              else return
              e.preventDefault()
              e.stopPropagation()
              if (e.key === 'Escape') e.nativeEvent.stopPropagation()
            }}
          />
        </>
      )}
    </div>
  )
}
