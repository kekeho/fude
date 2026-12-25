import { LOGIC_FILE, readLogic, refuse, writeLogic, type Edge, type Logic } from '../logic/graph'
import { readSidecar, writeSidecar, type Anchor, type Sidecar } from './types'

/** 本人が書いた言葉。食い違っていたら、両方を残す。 */
interface Words {
  body?: string
  comment?: string
  note?: string
}
const said = (x: Words) => (x.body ?? x.comment ?? x.note ?? '').trim()
/** どちらの端末で合わせても同じIDになるよう、中身から決める。 */
function twinId(id: string, words: string): string {
  let h = 5381
  for (const c of id + words) h = (Math.imul(h, 33) ^ c.codePointAt(0)!) >>> 0
  return `${id.split('~')[0]}~${h.toString(36)}`
}

/**
 * 2つの端末で別々に書いたメタデータを、1つに合わせる。
 * `base`（分かれる前）が分かれば、片方で消したものは消す。分からなければ、どちらかにあるものは全部残す。
 */
function mergeItems<T extends { id: string } & Words>(mine: T[], theirs: T[], base: T[] | null): T[] {
  const same = (a: T | undefined, b: T | undefined) => JSON.stringify(a) === JSON.stringify(b)
  const find = (list: T[] | null, id: string) => list?.find((x) => x.id === id)
  const out: T[] = []
  /** 両方で直したか、どちらが新しいか分からないもの。片方の言葉がもう片方に含まれていれば長いほう、違えば2つとも残す。 */
  const both = (m: T, t: T) => {
    const [a, b] = [said(m), said(t)]
    // 片方だけで解決済みにしたのなら、解決済みにする。
    const done = (m as { done?: string }).done ?? (t as { done?: string }).done
    const kept = done ? { ...m, done } : m
    if (a.includes(b)) return void out.push(kept)
    if (b.includes(a)) return void out.push({ ...t, ...(done && { done }) })
    // どちらの端末で合わせても同じになるよう、もとのIDを持つほうを決めておく。
    const [first, second] = a < b ? [m, t] : [t, m]
    // つながりは2本に分けられないので、説明を並べる。
    if ('note' in m) return void out.push({ ...first, note: `${said(first)}\n${said(second)}` })
    out.push({ ...first, ...(done && { done }) }, { ...second, id: twinId(second.id, said(second)), ...(done && { done }) })
  }
  for (const m of mine) {
    const [t, b] = [find(theirs, m.id), find(base, m.id)]
    // 向こうだけで消された。
    if (!t && b && same(m, b)) continue
    if (!t || same(m, t) || (b && same(t, b))) out.push(m)
    // 向こうだけで直された。
    else if (b && same(m, b)) out.push(t)
    else both(m, t)
  }
  for (const t of theirs) {
    if (find(mine, t.id)) continue
    const b = find(base, t.id)
    if (b && same(t, b)) continue
    out.push(t)
  }
  // 前に分けて残したものと重なったら、1つにする。
  return out.filter((x, i) => out.findIndex((y) => y.id === x.id) === i)
}

/** 段落ごとの記録。片方だけで変わったものは、変わったほうを採る。 */
function mergeRecord<T>(mine: Record<string, T> = {}, theirs: Record<string, T> = {}, base?: Record<string, T>): Record<string, T> {
  const same = (a: T | undefined, b: T | undefined) => JSON.stringify(a) === JSON.stringify(b)
  const out: Record<string, T> = {}
  for (const id of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const x = base && same(mine[id], base[id]) ? theirs[id] : (mine[id] ?? (base && same(theirs[id], base[id]) ? undefined : theirs[id]))
    if (x !== undefined) out[id] = x
  }
  return out
}
const byText = (list: Anchor[] = []) => Object.fromEntries(list.map((a) => [`${a.type}\n${a.text}`, a]))

export function mergeSidecar(mine: Sidecar, theirs: Sidecar, base: Sidecar | null = null): Sidecar {
  return {
    ...mine,
    anchors: { ...theirs.anchors, ...mine.anchors },
    notes: mergeItems(mine.notes, theirs.notes, base && base.notes),
    evidence: mergeItems(mine.evidence, theirs.evidence, base && base.evidence),
    findings: mergeItems(mine.findings, theirs.findings, base && base.findings),
    ...((mine.pairs || theirs.pairs) && { pairs: mergeRecord(mine.pairs, theirs.pairs, base?.pairs) }),
    ...((mine.skipped || theirs.skipped) && { skipped: Object.values(mergeRecord(byText(mine.skipped), byText(theirs.skipped), base ? byText(base.skipped) : undefined)) }),
    ...((mine.proposals || theirs.proposals) && { proposals: mergeItems(mine.proposals ?? [], theirs.proposals ?? [], base && (base.proposals ?? [])) }),
    ...((mine.topics || theirs.topics) && { topics: mergeRecord(mine.topics, theirs.topics, base?.topics) }),
  }
}

/** 合わせると循環するつながりは、足さない。 */
export function mergeLogic(mine: Logic, theirs: Logic, base: Logic | null = null): Logic {
  const edges: Edge[] = []
  for (const e of mergeItems(mine.edges, theirs.edges, base && base.edges)) if (!refuse(edges, e.from, e.to)) edges.push(e)
  return { ...mine, edges }
}

/** メタデータのファイルなら、合わせた中身を返す。選んでもらうしかないファイルなら undefined。 */
export function mergeMeta({ path, ours, theirs, base }: { path: string; ours: string | null; theirs: string | null; base: string | null }): string | undefined {
  if (!path.startsWith('.fude/') || !path.endsWith('.json')) return undefined
  if (ours === null || theirs === null) return ours ?? theirs ?? undefined
  try {
    if (path === LOGIC_FILE) return writeLogic(mergeLogic(readLogic(ours), readLogic(theirs), base === null ? null : readLogic(base)))
    return writeSidecar(mergeSidecar(readSidecar(ours), readSidecar(theirs), base === null ? null : readSidecar(base)))
  } catch {
    return undefined
  }
}
