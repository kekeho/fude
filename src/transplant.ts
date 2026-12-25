/** 節を、章をまたいで移すときの下ごしらえ。 */
import { Fragment, type Node } from '@tiptap/pm/model'
import { buildOutline } from './editor/outline'
import type { Chapter } from './project'
import { relativePath, resolvePath } from './qmd/paths'
import { labelOf } from './sidecar/match'

/** 見出しの下のまとまり。`rest` なら、章の終わりまで。章の頭からは切り出せない。 */
export function sliceAt(doc: Node, bid: string, rest = false): { from: number; to: number; level: number } | null {
  const items = buildOutline(doc)
  const item = items.find((i) => i.bid === bid && i.kind === 'heading')
  if (!item || !items.some((i) => i.pos < item.pos)) return null
  return { from: item.pos, to: rest ? doc.content.size : item.end, level: item.level }
}

/**
 * 移した先で読める形にする。画像の場所を、移した先の章から見た形に直す。
 * `top` なら、1つ目の見出しを章の題にして、その下の見出しも同じだけ上げる。
 */
export function moved(content: Fragment, from: string, to: string, top = false): Fragment {
  const first = content.firstChild
  const own = first?.type.name === 'heading' ? (first.attrs.level as number) : 1
  let inside = top
  const src = (href: string) => {
    const file = from === to || /^[a-z]+:/i.test(href) ? null : resolvePath(from, href)
    return file ? relativePath(to, file) : href
  }
  const fix = (node: Node): Node => {
    if (node.type.name === 'figure') return node.type.create({ ...node.attrs, src: src(node.attrs.src) }, node.content, node.marks)
    if (node.type.name === 'rawInline') return node.type.create({ ...node.attrs, raw: (node.attrs.raw as string).replace(/^(!\[[^\]]*\]\()([^)\s]+)/, (_: string, head: string, href: string) => head + src(href)) }, undefined, node.marks)
    return node.isLeaf || !node.childCount ? node : node.copy(Fragment.fromArray(node.children.map(fix)))
  }
  const out: Node[] = []
  content.forEach((node, _, i) => {
    let n = fix(node)
    if (n.type.name === 'heading') {
      const level = n.attrs.level as number
      if (i && level <= own) inside = false
      if (inside && own > 1) n = n.type.create({ ...n.attrs, level: i ? Math.max(2, level - own + 1) : 1 }, n.content, n.marks)
    }
    out.push(n)
  })
  return Fragment.fromArray(out)
}

/** まとまりの中の、段落IDのすべて。 */
export function bidsOf(content: Fragment): Set<string> {
  const ids = new Set<string>()
  content.descendants((n) => void (n.attrs.bid && ids.add(n.attrs.bid as string)))
  return ids
}

// ───── 章を読み直すとき ─────

const idsOf = (node: Node) => bidsOf(Fragment.from(node))
/** ID を除いて比べる、段落の中身。 */
const bare = (node: Node) => JSON.stringify(node.toJSON(), (key, value) => (key === 'bid' ? undefined : value))
/** `doc` の中で、`run` と同じ段落が続いている所。なければ -1。 */
function findRun(doc: readonly Node[], run: readonly Node[]): number {
  const [have, want] = [doc.map(bare), run.map(bare)]
  return want.length ? have.findIndex((_, i) => want.every((x, k) => have[i + k] === x)) : -1
}

/**
 * 編集を捨てて章を読み直しても、ほかの章との間で移した段落は、失わず、二重にもしない。
 * 操作の順には頼らず、最後に書いた文書（`saved`）といまの文書を比べて、出入りした段落を見つける。`shifted` は、移したことのある段落。
 */
export function carried(old: Chapter, others: readonly Chapter[], shifted: ReadonlySet<string>) {
  const [saved, now] = [old.saved.children, old.doc.children]
  const [savedIds, nowIds] = [bidsOf(old.saved.content), bidsOf(old.doc.content)]
  const isNew = (n: Node) => ![...idsOf(n)].some((id) => savedIds.has(id))

  // 入ってきて、まだ書いていない段落。移したあとで分けたり、間に書き足したりした段落も、続きとして残す。
  const came = new Set<Node>()
  now.forEach((n, i) => {
    if (!isNew(n) || ![...idsOf(n)].some((id) => shifted.has(id))) return
    for (let k = i; k >= 0 && isNew(now[k]) && now[k].type.name !== 'frontmatter'; k--) came.add(now[k])
    for (let k = i; k < now.length && isNew(now[k]); k++) came.add(now[k])
  })
  const incoming = now.filter((n) => came.has(n))
  const cameIds = bidsOf(Fragment.from(incoming))

  // 出ていったが、ディスクにはまだある段落の続き。
  const elsewhere = (id: string) => others.some((c) => bidsOf(c.doc.content).has(id))
  const runs: Node[][] = []
  let last = -2
  saved.forEach((n, i) => {
    const id = n.attrs.bid as string
    if (nowIds.has(id) || !shifted.has(id)) return
    if (i === last + 1) runs.at(-1)!.push(n)
    else runs.push([n])
    last = i
  })
  const outgoing = runs.filter((run) => run.some((n) => elsewhere(n.attrs.bid)))

  return {
    /** ディスクにはない段落の ID。 */
    came: cameIds as ReadonlySet<string>,
    /** 読み直した章に入れる。`twice` は、ほかの道具が直していたので、消さずに残した節があるとき。 */
    into(fresh: Chapter): { mended: boolean; twice: boolean } {
      let blocks = [...fresh.doc.children]
      let twice = false
      const gone = new Set<string>()
      for (const run of outgoing) {
        const at = findRun(blocks, run)
        if (at >= 0) (blocks.splice(at, run.length), run.forEach((n) => idsOf(n).forEach((id) => gone.add(id))))
        else twice ||= run.some((n) => n.textContent.trim() && blocks.some((b) => b.attrs.bid === n.attrs.bid || (b.type === n.type && b.textContent === n.textContent)))
      }
      if (incoming.length) {
        // 仮の題だけの章を、移した中身で置き換えていたとき。
        const whole = incoming[0].type.name === 'heading' && incoming[0].attrs.level === 1 && now.every((n) => isNew(n))
        const stub = whole ? findRun(blocks, saved) : -1
        if (stub >= 0) blocks.splice(stub, saved.length, ...incoming)
        else blocks.push(...incoming)
      }
      if (!incoming.length && !gone.size) return { mended: false, twice }
      fresh.doc = fresh.doc.copy(Fragment.from(blocks))
      fresh.dirty = true
      const merge = <T extends { id: string; block: string }>(there: T[], mine: T[]) => {
        const rest = there.filter((x) => !gone.has(x.block))
        return [...rest, ...mine.filter((x) => cameIds.has(x.block) && !rest.some((y) => y.id === x.id))]
      }
      const { sidecar } = fresh
      const own = old.sidecar
      Object.assign(sidecar, { notes: merge(sidecar.notes, own.notes), evidence: merge(sidecar.evidence, own.evidence), findings: merge(sidecar.findings, own.findings) })
      if (sidecar.topics || own.topics) sidecar.topics = Object.fromEntries([...Object.entries(sidecar.topics ?? {}).filter(([id]) => !gone.has(id)), ...Object.entries(own.topics ?? {}).filter(([id]) => cameIds.has(id))])
      return { mended: true, twice }
    },
  }
}

/** ラベルの付いた段落と、そのラベル。 */
export function labelsIn(doc: Node): Map<string, string> {
  const out = new Map<string, string>()
  doc.descendants((n) => {
    const label = n.attrs.bid && labelOf(n.toJSON())
    if (label) out.set(n.attrs.bid, label)
  })
  return out
}
