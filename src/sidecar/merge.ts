import { cardTargetKey, mergeOrigin, readCanvas, writeCanvas, type CanvasCard, type CanvasData, type CanvasGroup, type CardOrigin, type IdeaCard, type LooseEdge, type ParagraphCard } from '../canvas/model'
import { CANVAS_FILE, canvasRef, consequences, isCanvasRef, LOGIC_FILE, readLogic, refKey, refuse, writeLogic, type Edge, type Logic, type Ref } from '../logic/graph'
import { readSidecar, writeSidecar, type Anchor, type Sidecar } from './types'

export const joinEdgeLabels = (a: string, b: string): string => {
  const [sa, sb] = [a.trim(), b.trim()]
  if (!sa) return b
  if (!sb || sa === sb || sa.includes(sb)) return a
  if (sb.includes(sa)) return b
  return sa < sb ? `${sa}\n${sb}` : `${sb}\n${sa}`
}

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

/** 2つの端末のキャンバスを衝突なく合わせる。書いた言葉は失わず、どちらで合わせても同じ結果にする。 */
export function mergeCanvas(mine: CanvasData, theirs: CanvasData, base: CanvasData | null = null): CanvasData {
  const same = <T>(a: T | undefined, b: T | undefined) => JSON.stringify(a) === JSON.stringify(b)
  const find = <T extends { id: string }>(list: T[] | null, id: string) => list?.find((x) => x.id === id)
  const pickDet = <T>(a: T, b: T): T => (JSON.stringify(a) <= JSON.stringify(b) ? a : b)

  const mergeHistory = (
    a: { text: string; at: string }[] = [],
    b: { text: string; at: string }[] = [],
  ): { text: string; at: string }[] => {
    const out: { text: string; at: string }[] = []
    for (const h of [...a, ...b].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.text < y.text ? -1 : x.text > y.text ? 1 : 0))) {
      if (h.text.trim() && !out.some((x) => x.text === h.text)) out.push(h)
    }
    return out
  }

  // 1. カードを ID ごとに 3-way マージ
  const rawCards: CanvasCard[] = []
  const existingById = new Map<string, CanvasCard>()
  for (const c of [...mine.cards, ...theirs.cards]) existingById.set(c.id, c)
  const allocTwinId = (baseId: string, body: string): string => {
    const base = twinId(baseId, body)
    let candidate = base
    let n = 2
    while (existingById.has(candidate)) {
      const hit = existingById.get(candidate)!
      // 過去のマージで既に同じ本文の双子カードが作られているなら同一 ID を使い、冪等性を保つ。
      if (hit.kind === 'idea' && hit.text.trim() === body) return candidate
      candidate = `${base}-${n++}`
    }
    return candidate
  }
  const mergePair = (m: CanvasCard, t: CanvasCard) => {
    // 両方とも段落カードなら origin の履歴と寸法を統合する。
    if (m.kind === 'paragraph' && t.kind === 'paragraph') {
      const winner = pickDet(m, t)
      const loser = winner === m ? t : m
      const origin = mergeOrigin(m.origin, t.origin)
      rawCards.push({
        ...winner,
        ...(winner.w === undefined && loser.w !== undefined && { w: loser.w }),
        ...(winner.h === undefined && loser.h !== undefined && { h: loser.h }),
        ...(origin && { origin }),
      })
      return
    }
    // 片方で着想→段落に変換し、もう片方で着想を編集していた場合は、段落カードを採用しつつ相手の文と履歴を origin.history に残す。
    if ((m.kind === 'paragraph' && t.kind === 'idea') || (m.kind === 'idea' && t.kind === 'paragraph')) {
      const para = (m.kind === 'paragraph' ? m : t) as ParagraphCard
      const idea = (m.kind === 'idea' ? m : t) as IdeaCard
      const extra = idea.text.trim()
      const baseOrigin = para.origin ?? { text: para.snapshot ?? extra, convertedAt: idea.updated ?? idea.created }
      const incoming = [...(idea.history ?? []), ...(extra && extra !== baseOrigin.text ? [{ text: extra, at: idea.updated ?? idea.created }] : [])]
      const hist = mergeHistory(baseOrigin.history, incoming)
      rawCards.push({
        ...para,
        ...(para.w === undefined && idea.w !== undefined && { w: idea.w }),
        ...(para.h === undefined && idea.h !== undefined && { h: idea.h }),
        origin: { ...baseOrigin, ...(hist.length && { history: hist }) },
      })
      return
    }
    if (m.kind === 'idea' && t.kind === 'idea') {
      const [a, b] = [m.text.trim(), t.text.trim()]
      const hist = mergeHistory(m.history, t.history)
      const withSize = (win: IdeaCard, lose: IdeaCard): IdeaCard => ({
        ...win,
        ...(win.w === undefined && lose.w !== undefined && { w: lose.w }),
        ...(win.h === undefined && lose.h !== undefined && { h: lose.h }),
        ...(hist.length && { history: hist }),
      })
      if (a === b) return void rawCards.push(withSize(pickDet(m, t), pickDet(m, t) === m ? t : m))
      if (a.includes(b)) return void rawCards.push(withSize(m, t))
      if (b.includes(a)) return void rawCards.push(withSize(t, m))
      const [first, second] = a < b ? [m, t] : [t, m]
      rawCards.push(first, { ...second, id: allocTwinId(second.id, second.text.trim()), x: second.x + 24, y: second.y + 24 })
      return
    }
    rawCards.push(pickDet(m, t))
  }

  for (const m of mine.cards) {
    const [t, b] = [find(theirs.cards, m.id), find(base?.cards ?? null, m.id)]
    if (!t && b && same(m, b)) continue
    if (!t || same(m, t) || (b && same(t, b))) rawCards.push(m)
    else if (b && same(m, b)) rawCards.push(t)
    else mergePair(m, t)
  }
  for (const t of theirs.cards) {
    if (find(mine.cards, t.id)) continue
    const b = find(base?.cards ?? null, t.id)
    if (b && same(t, b)) continue
    rawCards.push(t)
  }

  // ID の重複を除き、同じ対象を指すリンク付きカードが両端末で別々に追加されていたら 1 つにまとめる。
  const dedupById = rawCards.filter((c, i) => rawCards.findIndex((x) => x.id === c.id) === i)
  const remap = new Map<string, string>()
  const byTarget = new Map<string, CanvasCard>()
  const cards: CanvasCard[] = []
  for (const c of [...dedupById].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const k = cardTargetKey(c)
    if (k) {
      const prev = byTarget.get(k)
      if (prev) {
        remap.set(c.id, prev.id)
        if (prev.kind === 'paragraph' && c.kind === 'paragraph') {
          const merged = mergeOrigin(prev.origin, c.origin)
          if (merged) prev.origin = merged
        }
        if (prev.w === undefined && c.w !== undefined) prev.w = c.w
        if (prev.h === undefined && c.h !== undefined) prev.h = c.h
        continue
      }
      const copy = { ...c }
      byTarget.set(k, copy)
      cards.push(copy)
    } else {
      cards.push(c)
    }
  }

  const cardIds = new Set(cards.map((c) => c.id))
  const mapEnd = (id: string) => remap.get(id) ?? id

  // 2. 緩やかな関連線をマージ（label を note 扱いにして食い違い時は並べ、向きも可換に統合する）
  const asNote = (list: LooseEdge[] | null) => list?.map((e) => ({ ...e, note: e.label })) ?? null
  const mergedEdges = mergeItems(asNote(mine.edges)!, asNote(theirs.edges)!, asNote(base?.edges ?? null))
  const edges: LooseEdge[] = []
  const byPair = new Map<string, LooseEdge>()
  const sortedEdges = [...mergedEdges].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  for (const { note, ...rest } of sortedEdges) {
    const from = mapEnd(rest.from)
    const to = mapEnd(rest.to)
    if (from === to || !cardIds.has(from) || !cardIds.has(to)) continue
    const pairKey = from < to ? `${from}\n${to}` : `${to}\n${from}`
    const prev = byPair.get(pairKey)
    if (prev) {
      prev.label = joinEdgeLabels(prev.label, note)
      const prevDir = prev.dir ?? 'forward'
      const curDir = rest.dir ?? 'forward'
      const sameDir = prev.from === from && prev.to === to
      if (prevDir === 'both' || curDir === 'both' || (!sameDir && prevDir === 'forward' && curDir === 'forward')) {
        prev.dir = 'both'
        if (prev.from > prev.to) [prev.from, prev.to] = [prev.to, prev.from]
      } else if (prevDir === 'none' && curDir === 'forward') {
        prev.from = from
        prev.to = to
        prev.dir = 'forward'
      }
      continue
    }
    const edge: LooseEdge = { ...rest, from, to, label: note }
    byPair.set(pairKey, edge)
    edges.push(edge)
  }

  // 3. グループを 3-way マージ
  const groups: CanvasGroup[] = []
  for (const m of mine.groups) {
    const [t, b] = [find(theirs.groups, m.id), find(base?.groups ?? null, m.id)]
    if (!t && b && same(m, b)) continue
    if (!t || same(m, t) || (b && same(t, b))) groups.push(m)
    else if (b && same(m, b)) groups.push(t)
    else {
      const [a, c] = [m.title.trim(), t.title.trim()]
      const winner = pickDet(m, t)
      const title = a === c ? winner.title : a.includes(c) ? m.title : c.includes(a) ? t.title : [a, c].sort().join(' / ')
      groups.push({ ...winner, title })
    }
  }
  for (const t of theirs.groups) {
    if (find(mine.groups, t.id)) continue
    const b = find(base?.groups ?? null, t.id)
    if (b && same(t, b)) continue
    groups.push(t)
  }
  groups.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  // 4. 退避済み origin 履歴をマージ
  const archivedKeys = new Set<string>([
    ...Object.keys(mine.archivedOrigins ?? {}),
    ...Object.keys(theirs.archivedOrigins ?? {}),
  ])
  const archivedOrigins: Record<string, CardOrigin> = {}
  for (const k of [...archivedKeys].sort()) {
    const merged = mergeOrigin(mine.archivedOrigins?.[k], theirs.archivedOrigins?.[k])
    if (merged) archivedOrigins[k] = merged
  }

  return { version: 1, cards, edges, groups, ...(Object.keys(archivedOrigins).length ? { archivedOrigins } : {}) }
}

/**
 * 論理関係（logic.json）とキャンバス（canvas.json）の整合を取る。
 * 片方の端末で着想カードが段落に変換され、もう片方でその着想カードに論理の矢印が追加された場合、
 * `canvasRef(card.id)` を変換先の `card.ref` へ付け替えて矢印をつなぎ直す。
 *
 * 注意: `canvas` が古い世代である可能性がある経路では、カード不在を削除とみなしてはならない。
 * 削除が確定している着想 ID 集合（`deletedIdeas`）または同一世代のマージ済みペア（`pruneMissing: true`）が
 * 明示されたときだけ、存在しない `canvasRef` 矢印を取り除く。
 */
export function reconcileLogicWithCanvas(
  logic: Logic,
  canvas: CanvasData,
  options?: { deletedIdeas?: ReadonlySet<string>; pruneMissing?: boolean },
): Logic {
  const converted = new Map<string, Ref>()
  const liveIdeas = new Set<string>()
  for (const c of canvas.cards) {
    if (c.kind === 'paragraph') converted.set(refKey(canvasRef(c.id)), c.ref)
    else if (c.kind === 'idea') liveIdeas.add(c.id)
  }
  const deletedIdeas = options?.deletedIdeas
  const pruneMissing = options?.pruneMissing ?? false
  const shouldPrune = (ref: Ref): boolean => {
    if (!isCanvasRef(ref)) return false
    if (pruneMissing) return !liveIdeas.has(ref.block)
    return !!deletedIdeas?.has(ref.block) && !liveIdeas.has(ref.block)
  }
  let changed = false
  const byPair = new Map<string, Logic['edges'][number]>()
  const edges: Logic['edges'] = []
  for (const e of logic.edges) {
    const mappedFrom = converted.get(refKey(e.from)) ?? e.from
    const mappedTo = converted.get(refKey(e.to)) ?? e.to
    if (shouldPrune(mappedFrom) || shouldPrune(mappedTo)) {
      changed = true
      continue
    }
    if (mappedFrom !== e.from || mappedTo !== e.to) changed = true
    if (refKey(mappedFrom) === refKey(mappedTo)) {
      changed = true
      continue
    }
    const pk = `${refKey(mappedFrom)}->${refKey(mappedTo)}`
    const prev = byPair.get(pk)
    if (prev) {
      changed = true
      prev.note = joinEdgeLabels(prev.note, e.note)
      continue
    }
    if (consequences(edges, mappedTo).has(refKey(mappedFrom))) {
      changed = true
      continue
    }
    const next = mappedFrom === e.from && mappedTo === e.to ? e : { ...e, from: mappedFrom, to: mappedTo }
    byPair.set(pk, next)
    edges.push(next)
  }
  return changed ? { ...logic, edges } : logic
}

/**
 * 論理関係の端点を `oldRef` から `newRef` へ一括で付け替える（着想→段落変換、および孤立段落→着想復元で共有）。
 * 自己ループ除去・並行エッジ統合（説明文マージ）・DAG 非循環不変条件・前提 `seen` の正規化引き継ぎを保証する。
 */
export function rewireLogicEdges(
  logic: Logic,
  oldRef: Ref,
  newRef: Ref,
  sight?: { oldSeen?: string; newSeen?: string },
): Logic {
  const oldKey = refKey(oldRef)
  if (oldKey === refKey(newRef)) return logic
  const bare = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '')
  let changed = false
  const byPair = new Map<string, Edge>()
  const edges: Edge[] = []
  for (const e of logic.edges) {
    const fromSwapped = refKey(e.from) === oldKey
    const toSwapped = refKey(e.to) === oldKey
    const mappedFrom = fromSwapped ? newRef : e.from
    const mappedTo = toSwapped ? newRef : e.to
    if (fromSwapped || toSwapped) changed = true
    if (refKey(mappedFrom) === refKey(mappedTo)) {
      changed = true
      continue
    }
    const pk = `${refKey(mappedFrom)}->${refKey(mappedTo)}`
    const prev = byPair.get(pk)
    if (prev) {
      changed = true
      const mergedNote = joinEdgeLabels(prev.note, e.note)
      if (mergedNote !== prev.note) {
        const idx = edges.indexOf(prev)
        const updated = { ...prev, note: mergedNote }
        byPair.set(pk, updated)
        if (idx >= 0) edges[idx] = updated
      }
      continue
    }
    if (consequences(edges, mappedTo).has(refKey(mappedFrom))) {
      changed = true
      continue
    }
    const keepFreshSight =
      fromSwapped &&
      e.seen !== undefined &&
      sight?.oldSeen !== undefined &&
      sight?.newSeen !== undefined &&
      bare(e.seen) === bare(sight.oldSeen)
    const nextSeen = keepFreshSight ? sight!.newSeen : e.seen
    if (nextSeen !== e.seen) changed = true
    const next: Edge =
      !fromSwapped && !toSwapped && nextSeen === e.seen
        ? e
        : {
            ...e,
            from: mappedFrom,
            to: mappedTo,
            ...(nextSeen !== undefined ? { seen: nextSeen } : {}),
          }
    byPair.set(pk, next)
    edges.push(next)
  }
  return changed ? { ...logic, edges } : logic
}

/** メタデータのファイルなら、合わせた中身を返す。選んでもらうしかないファイルなら undefined。 */
export function mergeMeta({ path, ours, theirs, base }: { path: string; ours: string | null; theirs: string | null; base: string | null }): string | undefined {
  if (!path.startsWith('.fude/') || !path.endsWith('.json')) return undefined
  if (ours === null || theirs === null) return ours ?? theirs ?? undefined
  try {
    if (path === LOGIC_FILE) return writeLogic(mergeLogic(readLogic(ours), readLogic(theirs), base === null ? null : readLogic(base)))
    if (path === CANVAS_FILE) return writeCanvas(mergeCanvas(readCanvas(ours), readCanvas(theirs), base === null ? null : readCanvas(base)))
    return writeSidecar(mergeSidecar(readSidecar(ours), readSidecar(theirs), base === null ? null : readSidecar(base)))
  } catch {
    return undefined
  }
}
