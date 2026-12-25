/** 節を、章をまたいで移すときの下ごしらえ。 */
import { Fragment, type Node } from '@tiptap/pm/model'
import { buildOutline } from './editor/outline'
import type { Chapter } from './project'
import { relativePath, resolvePath } from './qmd/paths'
import type { Json } from './qmd/parse'
import { canonical } from './qmd/serialize'
import { eachBlock, newId } from './editor/ids'
import { labelOf } from './sidecar/match'
import { readSidecar } from './sidecar/types'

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
/** 書き出すと同じになる段落か、を比べる形。書き出されない段落（空の段落など）は null。 */
const bare = (node: Node) => {
  const json = node.toJSON() as Json
  return node.type.name === 'paragraph' && !node.textContent.trim() && !node.children.some((n) => n.isLeaf && !n.isText) ? null : JSON.stringify(canonical(json))
}
type Placed = { id: string; block: string; quote?: unknown }
/** メモなどの、付いている場所。文を書き換えると、こちらで変わる。 */
const placeOf = ({ block, quote }: Placed) => ({ block, ...(quote !== undefined && { quote }) })
/** 場所を除いた、メモなどの中身。 */
const said = (x: Placed) => JSON.stringify({ ...x, block: '', quote: '' })
/** `doc` の中で、`run` と同じ段落が続いている所。どちらも、書き出されない段落は飛ばして比べる。 */
function findRun(doc: readonly Node[], run: readonly Node[]): { at: number; length: number } | null {
  const have = doc.flatMap((n, i) => {
    const said = bare(n)
    return said === null ? [] : [{ i, said }]
  })
  const want = run.flatMap((n) => bare(n) ?? [])
  const k = want.length ? have.findIndex((_, k) => want.every((x, m) => have[k + m]?.said === x)) : -1
  return k < 0 ? null : { at: have[k].i, length: have[k + want.length - 1].i - have[k].i + 1 }
}

/**
 * 読み込んだ原稿 `doc` のうち、`before` にある段落と変わっていないものに、前と同じ ID を付ける。
 * 書き戻すときの原文は ID で引くので、文書を組み立てる前に付ける。もう付いているもの（メモなどの手がかりから）は、そのままにする。
 */
export function sameIds(doc: Json, before: readonly Node[]) {
  const taken = new Set<string>()
  eachBlock(doc, (n) => void (n.attrs?.bid && taken.add(n.attrs.bid as string)))
  const blocks = doc.content ?? []
  const said = blocks.map((n) => JSON.stringify(canonical(n)))
  /** 同じ中身の段落の番号。前から順に使う。 */
  const places = Map.groupBy(said.keys(), (i) => said[i])
  const copy = (to: Json, from: Json) => {
    const id = from.attrs?.bid as string | undefined
    if (id && to.attrs && !to.attrs.bid && !taken.has(id)) ((to.attrs.bid = id), taken.add(id))
    if (to.content && to.content.length === from.content?.length) to.content.forEach((c, i) => c.type === from.content![i].type && copy(c, from.content![i]))
  }
  let at = 0
  for (const n of before) {
    const mine = bare(n)
    const free = mine === null ? undefined : places.get(mine)
    if (!free?.length) continue
    // 同じ文の段落がいくつもあるときは、前の段落より後ろにあるものを先に選ぶ。
    const next = free.findIndex((i) => i >= at)
    const [k] = free.splice(Math.max(next, 0), 1)
    at = k + 1
    copy(blocks[k], n.toJSON() as Json)
  }
}

/**
 * 編集を捨てて章を読み直しても、ほかの章との間で移した段落は、失わず、二重にもしない。
 * 操作の順には頼らず、最後に書いた文書（`saved`）といまの文書を比べて、出入りした段落を見つける。
 * `shifted` は、移したことのある段落と、移した先。`landing` は、そのうち、移した先にまだ書いていないもの。
 */
export function carried(old: Chapter, others: readonly Chapter[], { shifted, landing }: { shifted: Map<string, string>; landing: Map<string, string> }) {
  const [saved, now] = [old.saved.children, old.doc.children]
  const [savedIds, nowIds] = [bidsOf(old.saved.content), bidsOf(old.doc.content)]
  const isNew = (n: Node) => ![...idsOf(n)].some((id) => savedIds.has(id))
  const holder = new Map(others.flatMap((c) => [...bidsOf(c.doc.content)].map((id) => [id, c] as const)))

  // 入ってきて、まだ書いていない段落。移したあとで分けたり、間に書き足したりした段落も、続きとして残す。
  const came = new Set<Node>()
  now.forEach((n, i) => {
    if (!isNew(n) || ![...idsOf(n)].some((id) => shifted.has(id))) return
    for (let k = i; k >= 0 && isNew(now[k]) && now[k].type.name !== 'frontmatter'; k--) came.add(now[k])
    for (let k = i; k < now.length && isNew(now[k]); k++) came.add(now[k])
  })
  /** ひと続きずつ。 */
  const incoming: Node[][] = []
  now.forEach((n, i) => came.has(n) && (i && came.has(now[i - 1]) ? incoming.at(-1)!.push(n) : incoming.push([n])))
  const cameNow = bidsOf(Fragment.from(incoming.flat()))
  // 前からある段落につなげたり消したりして、どこにもなくなった段落は、元の章に書いてあるものを戻す。
  for (const from of others) {
    const there = from.saved.children
    there.forEach((n, i) => {
      const id = n.attrs.bid as string
      if (landing.get(id) !== old.path || savedIds.has(id) || cameNow.has(id) || holder.has(id)) return
      const said = n.textContent.trim()
      if (bare(n) === null || (said && incoming.some((run) => run.map((x) => x.textContent).join('').includes(said)))) return
      const place = (k: number) => incoming.findIndex((run) => run.some((x) => x.attrs.bid === there[k]?.attrs.bid))
      const [before, after] = [place(i - 1), place(i + 1)]
      // 画像の場所などを、この章から見た形に直す。
      const mine = moved(Fragment.from(n), from.path, old.path).child(0)
      if (before >= 0) incoming[before].splice(incoming[before].findIndex((x) => x.attrs.bid === there[i - 1].attrs.bid) + 1, 0, mine)
      else if (after >= 0) incoming[after].splice(incoming[after].findIndex((x) => x.attrs.bid === there[i + 1].attrs.bid), 0, mine)
      else incoming.push([mine])
    })
  }
  const cameIds = bidsOf(Fragment.from(incoming.flat()))

  // 出ていったが、ディスクにはまだある段落。移す前に消した段落が間にあっても、1つの節として扱う。
  const outgoing: Node[][] = []
  let run: Node[] = []
  const close = () => {
    // 移したあとで消したり、つなげたりした段落も、移した節の一部。
    const left = (n: Node) => (shifted.get(n.attrs.bid) ?? old.path) !== old.path
    const [first, last] = [run.findIndex(left), run.findLastIndex(left)]
    if (first >= 0 && run.some((n) => holder.has(n.attrs.bid))) outgoing.push(run.slice(first, last + 1))
    run = []
  }
  for (const n of saved) nowIds.has(n.attrs.bid) ? close() : run.push(n)
  close()
  const known = old.sidecarDisk === null ? null : readSidecar(old.sidecarDisk)
  /** `ids` にある ID を付け替える。付け替えた段落も、移してきたものとして扱う。 */
  const renewed = (n: Node, ids: ReadonlySet<string>): Node => {
    const inside = n.isLeaf || !n.childCount ? n.content : Fragment.from(n.children.map((c) => renewed(c, ids)))
    if (!ids.has(n.attrs.bid)) return n.isText || n.isLeaf ? n : n.copy(inside)
    const bid = newId()
    for (const map of [shifted, landing]) map.set(bid, old.path)
    return n.type.create({ ...n.attrs, bid }, inside, n.marks)
  }

  return {
    /** ディスクにはない段落の ID。 */
    came: cameIds as ReadonlySet<string>,
    /** ディスクにも同じものがあれば、同じ ID を付ける段落。 */
    same: [...saved, ...incoming.flat()] as readonly Node[],
    /**
     * 読み直した章に入れる。`twice` は、移した節をほかの道具が直していて、元の章から除けなかったとき。
     * `told` は、ほかの端末で書かれたメモなどを渡した章。
     */
    into(fresh: Chapter): { mended: boolean; twice: boolean; told: string[] } {
      const blocks = [...fresh.doc.children]
      let twice = false
      const gone = new Set<string>()
      for (const run of outgoing) {
        const hit = findRun(blocks, run)
        if (!hit) twice = true
        else (blocks.splice(hit.at, hit.length), run.forEach((n) => idsOf(n).forEach((id) => gone.add(id))))
      }
      // 仮の題だけの章を、移した中身で置き換えていたとき。
      const first = incoming[0]?.[0]
      const stub = first?.type.name === 'heading' && first.attrs.level === 1 && now.every(isNew) ? findRun(blocks, saved) : null
      if (stub) blocks.splice(stub.at, stub.length)
      incoming.forEach((run, i) => {
        // もうディスクにあれば（別の端末での同じ移動が届いたなど）、足さない。
        if (findRun(blocks, run)) return
        // 少し違う同じ節があれば、どちらも残して知らせる。ID は重ねない。
        const there = bidsOf(Fragment.from(blocks))
        if ([...bidsOf(Fragment.from(run))].some((id) => there.has(id))) twice = true
        blocks.splice(stub && !i ? stub.at : blocks.length, 0, ...run.map((n) => renewed(n, there)))
      })
      const told: string[] = []
      if (!incoming.length && !gone.size) return { mended: false, twice, told }
      if (!blocks.length) blocks.push(fresh.doc.type.schema.nodes.paragraph.create({ bid: newId() }))
      fresh.doc = fresh.doc.copy(Fragment.from(blocks))
      fresh.dirty = true
      const { sidecar } = fresh
      const own = old.sidecar
      const hand = (to: Chapter) => ((to.dirty = true), told.includes(to.path) || told.push(to.path))
      for (const key of ['notes', 'evidence', 'findings'] as const) {
        type Item = { id: string; block: string }
        const all = sidecar[key] as Item[]
        // ほかの端末で書き足されたものは、節の移った先に渡す。前からあったものは、もう移してある。
        for (const x of all) {
          const to = gone.has(x.block) ? holder.get(x.block) : undefined
          const before = (known?.[key] as Item[] | undefined)?.find((y) => y.id === x.id)
          if (!to || (before && said(before) === said(x))) continue
          const list = to.sidecar[key] as Item[]
          const ours = list.find((y) => y.id === x.id)
          if (ours && said(ours) === said(x)) continue
          // こちらでも直していたら、どちらも残す。
          const next = !ours ? [...list, x] : before && said(ours) === said(before) ? list.map((y) => (y === ours ? { ...x, ...placeOf(ours) } : y)) : [...list, { ...x, ...placeOf(ours), id: newId() }]
          Object.assign(to.sidecar, { [key]: next })
          hand(to)
        }
        const rest = all.filter((x) => !gone.has(x.block))
        Object.assign(sidecar, { [key]: [...rest, ...(own[key] as Item[]).filter((x) => cameIds.has(x.block) && !rest.some((y) => y.id === x.id))] })
      }
      for (const [id, topic] of Object.entries(sidecar.topics ?? {})) {
        const before = JSON.stringify(known?.topics?.[id])
        const to = gone.has(id) && before !== JSON.stringify(topic) ? holder.get(id) : undefined
        const ours = JSON.stringify(to?.sidecar.topics?.[id])
        if (to && (!ours || ours === before)) ((to.sidecar.topics = { ...to.sidecar.topics, [id]: topic }), hand(to))
      }
      if (sidecar.topics || own.topics) sidecar.topics = Object.fromEntries([...Object.entries(sidecar.topics ?? {}).filter(([id]) => !gone.has(id)), ...Object.entries(own.topics ?? {}).filter(([id]) => cameIds.has(id))])
      return { mended: true, twice, told }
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
