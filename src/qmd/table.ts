import { isWide } from './chars'

/** パイプで書いた表。マス目の中身は、書いてあるとおりの Markdown。 */
export type Align = 'left' | 'center' | 'right' | null
export interface CellSpan {
  col?: number
  row?: number
}
export interface TableNote {
  mark: string
  text: string
}
export interface Table {
  head: string[]
  rows: string[][]
  aligns: Align[]
  /** 区切りの線の `-` の数。列の幅の比になるので、揃えないときに使う。 */
  dashes: number[]
  /** 幅を揃えて書いてあったか。 */
  padded: boolean
  /** 結合したセル（キーは `"row,col"`、見出しが 0）。結合がなければ省略。 */
  spans?: Record<string, CellSpan>
  /** 表のすぐ下の注（a, b, c ...）。なければ省略。 */
  notes?: TableNote[]
}

const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

/** ひとかたまりで読むもの。逃がした文字、コード、数式。Pandoc は、コードと数式の中の `|` では列を分けない。 */
const UNIT = /\\[\s\S]|(`+)(?!`)(?:[\s\S]*?[^`])?\1(?!`)|\$(?![\s$])(?:\\[\s\S]|[^$\\])*?(?<![\s\\])\$(?!\d)/y
const unitAt = (s: string, i: number) => {
  UNIT.lastIndex = i
  return UNIT.exec(s)?.[0] ?? null
}

/** 1行をマス目に分ける。`\|` と、コードや数式の中の `|` では分けない。 */
function cells(line: string): string[] {
  const out: string[] = []
  let now = ''
  const s = line.trim().replace(/^\|/, '')
  for (let i = 0; i < s.length; ) {
    const unit = unitAt(s, i) ?? s[i]
    i += unit.length
    if (unit === '|') {
      out.push(now)
      now = ''
    } else now += unit
  }
  if (now.trim()) out.push(now)
  return out.map((c) => c.trim())
}

/** 画面に描く道具（GFM の決まり）は、コードや数式の中の `|` でも列を分ける。描くときだけ、`\|` に直して渡す。 */
export const forScreen = (markdown: string) =>
  markdown.replace(/^[ \t]*\|.*$/gm, (line) => {
    let out = ''
    for (let i = 0; i < line.length; ) {
      const unit = unitAt(line, i) ?? line[i]
      i += unit.length
      out += /^[`$]/.test(unit) && unit.length > 1 ? unit.replace(/(?<!\\)\|/g, '\\|') : unit
    }
    return out
  })

/** パイプの表、または結合・表の注を持つ HTML の表を読む。ほかの形の表や、説明の付いたものは null。 */
export function readTable(text: string): Table | null {
  const trimmed = text.trim()
  if (trimmed.startsWith('<table')) return readHtmlTable(trimmed)
  const lines = text.replace(/\n+$/, '').split('\n')
  if (lines.length < 2 || !lines.every((l) => /^\s*\|/.test(l)) || !DIVIDER.test(lines[1])) return null
  const marks = cells(lines[1])
  const head = cells(lines[0])
  const n = marks.length
  if (!n || head.length > n) return null
  const fit = (row: string[]) => Array.from({ length: n }, (_, i) => row[i] ?? '')
  const widths = lines.map((l) => widthOf(l.trimEnd()))
  const rows = lines.slice(2).map(cells)
  // 列が余っている行がある表は、マス目で直すと、余った分が消える。ソースのまま直してもらう。
  if (rows.some((r) => r.length > n)) return null
  return {
    head: fit(head),
    rows: rows.map(fit),
    aligns: marks.map((m) => (/^:.*:$/.test(m) ? 'center' : m.startsWith(':') ? 'left' : m.endsWith(':') ? 'right' : null)),
    dashes: marks.map((m) => m.replace(/:/g, '').length),
    padded: lines.length > 2 ? aligned(widths) : true,
  }
}

/** 行の幅が揃っているか。1つ2つ外れた行があっても、揃えて書いた表とみなす。 */
const aligned = (widths: number[]) => Math.max(...widths.map((w) => widths.filter((x) => x === w).length)) > widths.length * 0.6
const widthOf = (s: string) => [...s].reduce((w, c) => w + (isWide(c) ? 2 : 1), 0)

/**
 * マス目に入れられる形にする。改行は空白に、区切りの `|` は `\|` にする。
 * コードの中では `\` がそのまま字になるので、`|` のまま書く。数式の中では、`\|` が二重線になるので `\vert` にする。
 */
export const cellText = (s: string) => {
  const text = s.replace(/\s*\n\s*/g, ' ')
  let out = ''
  for (let i = 0; i < text.length; ) {
    const unit = unitAt(text, i) ?? text[i]
    i += unit.length
    out += unit === '|' ? '\\|' : unit[0] === '$' && unit.length > 1 ? unit.replace(/(\\.)|\|(?=([A-Za-z])?)/g, (_, kept?: string, next?: string) => kept ?? (next ? '\\vert ' : '\\vert')) : unit
  }
  return out.replace(/(?<!\\)((?:\\\\)*)\\$/, '$1')
}

/** 閉じていない「`」や「$」を逃がす。隣のマス目の同じ字と組になって、列がつながってしまうため。 */
const lone = (cell: string) => {
  let out = ''
  for (let i = 0; i < cell.length; ) {
    const unit = unitAt(cell, i)
    out += unit ?? (/[`$]/.test(cell[i]) ? `\\${cell[i]}` : cell[i])
    i += unit?.length ?? 1
  }
  return out
}
/** 書いた行が、読み直しても同じマス目に分かれるようにする。 */
const steady = (row: string[]) => {
  const back = cells(`| ${row.join(' | ')} |`)
  return row.every((c, i) => (back[i] ?? '') === c) && back.length <= row.length ? row : row.map(lone)
}

export function writeTable(table: Table): string {
  const hasSpans = !!table.spans && Object.keys(table.spans).length > 0
  const hasNotes = !!table.notes && table.notes.length > 0
  if (hasSpans || hasNotes) return writeHtmlTable(table)
  const t = { ...table, head: steady(table.head), rows: table.rows.map(steady) }
  const all = [t.head, ...t.rows]
  const least = (i: number) => (t.aligns[i] === 'center' ? 5 : t.aligns[i] ? 4 : 3)
  const widths = t.head.map((_, i) => (t.padded ? Math.max(least(i), ...all.map((r) => widthOf(r[i]))) : 0))
  const line = (row: string[]) =>
    `|${row
      .map((c, i) => {
        if (!t.padded) return c ? ` ${c} ` : ' '
        const room = widths[i] - widthOf(c)
        // 右揃えの列だけは右に寄せる。ほかは左から書く。
        return t.aligns[i] === 'right' ? ` ${' '.repeat(room)}${c} ` : ` ${c}${' '.repeat(room)} `
      })
      .join('|')}|`
  const rule = `|${t.aligns
    .map((a, i) => {
      const n = t.padded ? widths[i] + 2 : Math.max(3, t.dashes[i] ?? 3) + (a === 'center' ? 2 : a ? 1 : 0)
      return a === 'center' ? `:${'-'.repeat(n - 2)}:` : a === 'left' ? `:${'-'.repeat(n - 1)}` : a === 'right' ? `${'-'.repeat(n - 1)}:` : '-'.repeat(n)
    })
    .join('|')}|`
  return [line(t.head), rule, ...t.rows.map(line)].join('\n')
}

// ───── 変える ─────

export const EMPTY_TABLE: Table = { head: ['', '', ''], rows: [['', '', ''], ['', '', '']], aligns: ['left', 'left', 'left'], dashes: [3, 3, 3], padded: true }

const insertAt = <T,>(list: T[], at: number, x: T) => [...list.slice(0, at), x, ...list.slice(at)]
const dropAt = <T,>(list: T[], at: number) => list.filter((_, i) => i !== at)
const swap = <T,>(list: T[], a: number, b: number) => list.map((x, i) => (i === a ? list[b] : i === b ? list[a] : x))

/** 行の番号は、見出しを 0 と数える。 */
export const setCell = (t: Table, row: number, col: number, text: string): Table => {
  const put = (r: string[]) => r.map((c, i) => (i === col ? cellText(text) : c))
  return row === 0 ? { ...t, head: put(t.head) } : { ...t, rows: t.rows.map((r, i) => (i === row - 1 ? put(r) : r)) }
}
export const getCell = (t: Table, row: number, col: number) => (row === 0 ? t.head : t.rows[row - 1])?.[col] ?? ''
/** `row` の下に、空の行を足す。 */
export const addRow = (t: Table, row: number): Table => ({ ...t, rows: insertAt(t.rows, row, t.head.map(() => '')) })
export const dropRow = (t: Table, row: number): Table => (row > 0 && t.rows.length > 1 ? { ...t, rows: dropAt(t.rows, row - 1) } : t)
export const moveRow = (t: Table, row: number, by: 1 | -1): Table => (row > 0 && row + by > 0 && row + by <= t.rows.length ? { ...t, rows: swap(t.rows, row - 1, row - 1 + by) } : t)
/** `col` の右に、空の列を足す。揃えは隣に合わせる。 */
export const addCol = (t: Table, col: number): Table => ({
  ...t,
  head: insertAt(t.head, col + 1, ''),
  rows: t.rows.map((r) => insertAt(r, col + 1, '')),
  aligns: insertAt(t.aligns, col + 1, t.aligns[col] ?? null),
  dashes: insertAt(t.dashes, col + 1, t.dashes[col] ?? 3),
})
export const dropCol = (t: Table, col: number): Table =>
  t.head.length > 1 ? { ...t, head: dropAt(t.head, col), rows: t.rows.map((r) => dropAt(r, col)), aligns: dropAt(t.aligns, col), dashes: dropAt(t.dashes, col) } : t
export const moveCol = (t: Table, col: number, by: 1 | -1): Table => {
  const to = col + by
  if (to < 0 || to >= t.head.length) return t
  return { ...t, head: swap(t.head, col, to), rows: t.rows.map((r) => swap(r, col, to)), aligns: swap(t.aligns, col, to), dashes: swap(t.dashes, col, to) }
}
export const setAlign = (t: Table, col: number, align: Align): Table => ({ ...t, aligns: t.aligns.map((a, i) => (i === col ? align : a)) })

/** 表計算ソフトや Web から写した、タブ区切りの文字を表にする。 */
export function fromTabs(text: string): string[][] | null {
  const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n')
  if (!lines[0]?.includes('\t')) return null
  const rows = lines.map((l) => l.split('\t').map((c) => cellText(c.trim())))
  const n = Math.max(...rows.map((r) => r.length))
  return n > 1 ? rows.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? '')) : null
}
/** `row`, `col` から、写したマス目を流し込む。足りない行と列は足す。 */
export function pour(t: Table, row: number, col: number, block: string[][]): Table {
  let next = t
  while (next.head.length < col + block[0].length) next = addCol(next, next.head.length - 1)
  while (next.rows.length < row + block.length - 1) next = addRow(next, next.rows.length)
  block.forEach((r, i) => r.forEach((c, j) => (next = setCell(next, row + i, col + j, c))))
  return next
}

// ───── セルの結合と表の注 (#43) ─────

const spanKey = (row: number, col: number) => `${row},${col}`

export function spanAt(t: Table, row: number, col: number): { col: number; row: number } {
  const s = t.spans?.[spanKey(row, col)]
  return { col: s?.col ?? 1, row: s?.row ?? 1 }
}

/** ほかの結合セルに覆われているマス目の、親セル座標 `[row, col]`。覆われていなければ null。 */
export function coverOwner(t: Table, row: number, col: number): [number, number] | null {
  if (!t.spans) return null
  for (const [k, s] of Object.entries(t.spans)) {
    const [r, c] = k.split(',').map(Number)
    const rs = s.row ?? 1
    const cs = s.col ?? 1
    if (row >= r && row < r + rs && col >= c && col < c + cs && (row !== r || col !== c)) return [r, c]
  }
  return null
}

/** ほかの結合セルに覆われているマス目か。 */
export const isCovered = (t: Table, row: number, col: number): boolean => coverOwner(t, row, col) !== null

/** 右隣のセルと結合する。 */
export function mergeRight(t: Table, row: number, col: number): Table {
  const cur = spanAt(t, row, col)
  const nextCol = col + cur.col
  if (nextCol >= t.head.length) return t
  for (let r = row; r < row + cur.row; r++) {
    if (isCovered(t, r, nextCol)) return t
  }
  const rightSpan = spanAt(t, row, nextCol)
  const nextSpans = { ...(t.spans ?? {}) }
  delete nextSpans[spanKey(row, nextCol)]
  nextSpans[spanKey(row, col)] = { col: cur.col + rightSpan.col, ...(cur.row > 1 ? { row: cur.row } : {}) }
  const rightVal = getCell(t, row, nextCol)
  let next: Table = { ...t, spans: nextSpans }
  if (rightVal) {
    const curVal = getCell(next, row, col)
    next = setCell(next, row, col, curVal ? `${curVal} ${rightVal}` : rightVal)
    next = setCell(next, row, nextCol, '')
  }
  return next
}

/** 下のセルと結合する（見出し行と本文行はまたがない）。 */
export function mergeDown(t: Table, row: number, col: number): Table {
  if (row === 0) return t
  const cur = spanAt(t, row, col)
  const nextRow = row + cur.row
  if (nextRow > t.rows.length) return t
  for (let c = col; c < col + cur.col; c++) {
    if (isCovered(t, nextRow, c)) return t
  }
  const downSpan = spanAt(t, nextRow, col)
  const nextSpans = { ...(t.spans ?? {}) }
  delete nextSpans[spanKey(nextRow, col)]
  nextSpans[spanKey(row, col)] = { ...(cur.col > 1 ? { col: cur.col } : {}), row: cur.row + downSpan.row }
  const downVal = getCell(t, nextRow, col)
  let next: Table = { ...t, spans: nextSpans }
  if (downVal) {
    const curVal = getCell(next, row, col)
    next = setCell(next, row, col, curVal ? `${curVal} ${downVal}` : downVal)
    next = setCell(next, nextRow, col, '')
  }
  return next
}

/** 結合を解除する。すべての結合がなくなれば `spans` を消す。 */
export function unmerge(t: Table, row: number, col: number): Table {
  if (!t.spans?.[spanKey(row, col)]) return t
  const nextSpans = { ...t.spans }
  delete nextSpans[spanKey(row, col)]
  return Object.keys(nextSpans).length ? { ...t, spans: nextSpans } : { ...t, spans: undefined }
}

/** 表の注を追加し、セルに印（a, b, c...）を付ける。 */
export function addTableNote(t: Table, row: number, col: number, text: string): Table {
  const existing = t.notes ?? []
  const mark = String.fromCharCode(97 + (existing.length % 26))
  const cur = getCell(t, row, col)
  const next = setCell(t, row, col, `${cur}<sup>${mark}</sup>`)
  return { ...next, notes: [...existing, { mark, text }] }
}

/** 表の注の文面を更新する。 */
export function updateTableNote(t: Table, index: number, text: string): Table {
  if (!t.notes?.[index]) return t
  return { ...t, notes: t.notes.map((n, i) => (i === index ? { ...n, text } : n)) }
}

/** 表の注を削除し、セル内の対応する印も取り除く。 */
export function removeTableNote(t: Table, index: number): Table {
  const removed = t.notes?.[index]
  const notes = (t.notes ?? []).filter((_, i) => i !== index)
  const strip = (s: string) => (removed ? s.replaceAll(`<sup>${removed.mark}</sup>`, '') : s)
  return {
    ...t,
    head: t.head.map(strip),
    rows: t.rows.map((r) => r.map(strip)),
    notes: notes.length ? notes : undefined,
  }
}

const unescHtml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')

function writeHtmlTable(t: Table): string {
  const cols = t.head.length
  const renderRow = (cells: string[], r: number, tag: 'th' | 'td') => {
    const out: string[] = []
    for (let c = 0; c < cols; c++) {
      if (isCovered(t, r, c)) continue
      const sp = spanAt(t, r, c)
      const attrs: string[] = []
      if (sp.col > 1) attrs.push(`colspan="${sp.col}"`)
      if (sp.row > 1) attrs.push(`rowspan="${sp.row}"`)
      const align = t.aligns[c]
      if (align) attrs.push(`style="text-align: ${align};"`)
      const attrStr = attrs.length ? ` ${attrs.join(' ')}` : ''
      out.push(`<${tag}${attrStr}>${cells[c] ?? ''}</${tag}>`)
    }
    return `<tr>${out.join('')}</tr>`
  }
  const lines = [
    '<table>',
    '<thead>',
    renderRow(t.head, 0, 'th'),
    '</thead>',
    '<tbody>',
    ...t.rows.map((r, i) => renderRow(r, i + 1, 'td')),
    '</tbody>',
    '</table>',
  ]
  if (t.notes?.length) {
    lines.push('<div class="table-notes">')
    for (const note of t.notes) lines.push(`<p><sup>${note.mark}</sup> ${note.text}</p>`)
    lines.push('</div>')
  }
  return lines.join('\n')
}

function readHtmlTable(source: string): Table | null {
  const tableMatch = /^<table\b[^>]*>([\s\S]*?)<\/table>/.exec(source)
  if (!tableMatch) return null
  const inner = tableMatch[1]
  const rest = source.slice(tableMatch[0].length).trim()
  const trMatches = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
  if (!trMatches.length) return null

  const grid: string[][] = []
  const aligns: Align[] = []
  const spans: Record<string, CellSpan> = {}
  const occupied = new Set<string>()

  trMatches.forEach((tr, r) => {
    const row: string[] = []
    let c = 0
    for (const cell of tr[1].matchAll(/<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
      while (occupied.has(spanKey(r, c))) {
        row[c] = ''
        c++
      }
      const attrs = cell[2]
      const cs = Number(/colspan=["']?(\d+)/i.exec(attrs)?.[1] ?? 1)
      const rs = Number(/rowspan=["']?(\d+)/i.exec(attrs)?.[1] ?? 1)
      const al = /text-align:\s*(left|center|right)/i.exec(attrs)?.[1]?.toLowerCase() as Align | undefined
      if (r === 0 && al) aligns[c] = al
      row[c] = unescHtml(cell[3].trim())
      if (cs > 1 || rs > 1) {
        spans[spanKey(r, c)] = { ...(cs > 1 ? { col: cs } : {}), ...(rs > 1 ? { row: rs } : {}) }
        for (let dr = 0; dr < rs; dr++) {
          for (let dc = 0; dc < cs; dc++) {
            if (dr === 0 && dc === 0) continue
            occupied.add(spanKey(r + dr, c + dc))
          }
        }
      }
      c += cs
    }
    grid.push(row)
  })

  const cols = Math.max(...grid.map((r) => r.length), 0)
  if (!cols) return null
  const fit = (r: string[]) => Array.from({ length: cols }, (_, i) => r[i] ?? '')
  const head = fit(grid[0])
  const rows = grid.slice(1).map(fit)
  const fitAligns: Align[] = Array.from({ length: cols }, (_, i) => aligns[i] ?? null)

  const notes: TableNote[] = []
  const notesBox = /<div\s+class="table-notes"[^>]*>([\s\S]*?)<\/div>/i.exec(rest)
  if (notesBox) {
    for (const p of notesBox[1].matchAll(/<p[^>]*>\s*<sup>([^<]+)<\/sup>\s*([\s\S]*?)<\/p>/gi)) {
      notes.push({ mark: p[1].trim(), text: unescHtml(p[2].trim()) })
    }
  } else if (rest) {
    return null
  }

  return {
    head,
    rows,
    aligns: fitAligns,
    dashes: Array.from({ length: cols }, () => 3),
    padded: true,
    ...(Object.keys(spans).length ? { spans } : {}),
    ...(notes.length ? { notes } : {}),
  }
}
