import { t } from '../i18n'
/** 段落どうしの「前提 → 帰結」。章をまたぐので、プロジェクトに1つのファイルに置く。 */
export interface Ref {
  file: string
  block: string
}
export interface Edge {
  id: string
  /** 前提 */
  from: Ref
  /** 帰結 */
  to: Ref
  note: string
  /** 結んだとき（か、確かめたとき）の、前提の文。書き換わったら、頼っている段落を見直せるように知らせる。古い本にはない。 */
  seen?: string
}
export interface Logic {
  version: 1
  edges: Edge[]
}

export const LOGIC_FILE = '.fude/logic.json'
/** 思考のキャンバス上の着想カードを指すときの仮のファイル名。既存の logic.json（version: 1）と互換を保つ。 */
export const CANVAS_FILE = '.fude/canvas.json'
export const refKey = (r: Ref) => `${r.file}#${r.block}`
export const toRef = (key: string): Ref => {
  const at = key.lastIndexOf('#')
  return { file: key.slice(0, at), block: key.slice(at + 1) }
}
export const canvasRef = (id: string): Ref => ({ file: CANVAS_FILE, block: id })
export const isCanvasRef = (r: Ref) => r.file === CANVAS_FILE

export function readLogic(text: string | null): Logic {
  if (!text?.trim()) return { version: 1, edges: [] }
  const data = JSON.parse(text) as Logic
  if (data.version !== 1) throw new Error(t('対応していないバージョンの論理関係データです: {version}', { version: String(data.version) }))
  return data
}
export const writeLogic = (l: Logic) => `${JSON.stringify(l, null, 2)}\n`

function walk(edges: Edge[], start: string, from: 'from' | 'to', to: 'from' | 'to'): Set<string> {
  const seen = new Set<string>()
  const stack = [start]
  while (stack.length) {
    const key = stack.pop()!
    for (const e of edges) {
      const next = refKey(e[to])
      if (refKey(e[from]) === key && !seen.has(next)) {
        seen.add(next)
        stack.push(next)
      }
    }
  }
  return seen
}

/** そこから導かれるもの全部。 */
export const consequences = (edges: Edge[], r: Ref) => walk(edges, refKey(r), 'from', 'to')
/** そこに至る前提全部。 */
export const premises = (edges: Edge[], r: Ref) => walk(edges, refKey(r), 'to', 'from')

/** 足せない理由。足せるなら null。 */
export function refuse(edges: Edge[], from: Ref, to: Ref): string | null {
  if (refKey(from) === refKey(to)) return t('同じ段落どうしは関連付けられません')
  if (edges.some((e) => refKey(e.from) === refKey(from) && refKey(e.to) === refKey(to))) return t('すでに関連付けられています')
  if (consequences(edges, to).has(refKey(from))) return t('循環するため関連付けられません（帰結の段落が、すでに前提になっています）')
  return null
}

/** 前提が必ず先に来る順。同じ段なら、原稿の順。 */
export function topological(edges: Edge[], keys: string[]): string[] {
  const order = new Map(keys.map((k, i) => [k, i]))
  const inner = edges.map((e) => [refKey(e.from), refKey(e.to)]).filter(([a, b]) => order.has(a) && order.has(b))
  const waiting = new Map(keys.map((k) => [k, inner.filter(([, b]) => b === k).length]))
  const out: string[] = []
  while (waiting.size) {
    const ready = [...waiting].filter(([, n]) => n === 0).map(([k]) => k)
    const next = (ready.length ? ready : [...waiting.keys()]).sort((a, b) => order.get(a)! - order.get(b)!)[0]
    out.push(next)
    waiting.delete(next)
    for (const [a, b] of inner) if (a === next && waiting.has(b)) waiting.set(b, waiting.get(b)! - 1)
  }
  return out
}
