/** 節を、章をまたいで移すときの下ごしらえ。 */
import { Fragment, type Node } from '@tiptap/pm/model'
import { buildOutline } from './editor/outline'
import type { Chapter } from './project'
import { relativePath, resolvePath } from './qmd/paths'
import type { Json } from './qmd/parse'
import { canonical } from './qmd/serialize'
import { eachBlock, newId } from './editor/ids'
import { labelOf, plain } from './sidecar/match'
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
const said = (node: Json) => JSON.stringify(canonical(node))
/** 数式や表も含めた、段落の中の字。 */
const wordsOf = (node: Node) => plain(node.toJSON() as Json).trim()

/**
 * 読み込んだ原稿 `doc` のうち、`before` にある段落と変わっていないものに、前と同じ ID を付ける。
 * 書き戻すときの原文は ID で引くので、文書を組み立てる前に付ける。もう付いているもの（メモなどの手がかりから）は、そのままにする。
 * 返すのは、いちばん外の段落の、付いている ID から前の ID。
 */
export function sameIds(doc: Json, before: readonly Node[]): Map<string, string> {
  const taken = new Set<string>()
  eachBlock(doc, (n) => void (n.attrs?.bid && taken.add(n.attrs.bid as string)))
  const blocks = doc.content ?? []
  /** 同じ中身の段落の番号。前から順に使う。 */
  const places = Map.groupBy(blocks.keys(), (i) => said(blocks[i]))
  const sizes = new Map([...places].map(([key, list]) => [key, list.length]))
  const copy = (to: Json, from: Json) => {
    const id = from.attrs?.bid as string | undefined
    if (id && to.attrs && !to.attrs.bid && !taken.has(id)) ((to.attrs.bid = id), taken.add(id))
    if (to.content && to.content.length === from.content?.length) to.content.forEach((c, i) => c.type === from.content![i].type && copy(c, from.content![i]))
  }
  const mine = new Set(before.flatMap((n) => [...idsOf(n)]))
  const count = Map.groupBy(before, (n) => said(n.toJSON() as Json))
  const was = new Map<string, string>()
  let at = 0
  for (const n of before) {
    const json = n.toJSON() as Json
    const key = said(json)
    // 同じ文の段落の数が変わっていたら、どれがどれか分からない。取り違えるより、見分けないでおく。
    if (sizes.get(key) !== count.get(key)!.length) continue
    const free = places.get(key)!
    // 同じ文の段落がいくつもあるときは、前の段落より後ろにあるものを先に選ぶ。
    const [k] = free.splice(Math.max(free.findIndex((i) => i >= at), 0), 1)
    at = k + 1
    copy(blocks[k], json)
    // メモなどの手がかりから、ほかの段落の ID が付いていることもある。
    const id = blocks[k].attrs?.bid as string | undefined
    if (id && (id === n.attrs.bid || !mine.has(id))) was.set(id, n.attrs.bid)
  }
  return was
}

type Item = { id: string; block: string; quote?: unknown }
/** 場所を除いた、メモなどの中身。文を書き換えると、場所のほうはこちらで変わる。 */
const bodyOf = (x: Item) => JSON.stringify({ ...x, block: '', quote: '' })
const placeOf = ({ block, quote }: Item) => ({ block, ...(quote !== undefined && { quote }) })

/**
 * 編集を捨てて章を読み直すとき、ほかの章との間で移した段落を失わないようにする。
 *
 * ふだんは、移す前にファイルを確かめ、移したらすぐ書くので、ここには来ない（`Desk.relocate`）。来たときの決まりは2つだけ。
 * - 入ってきて、まだ書いていない段落は、章の終わりに残す。
 * - 出ていった段落は、同じものがディスクにあって、いまも移した先にあるときだけ除く。
 * 文が二重になりうるときは、残したまま `unsure` で知らせる。
 */
export function carried(old: Chapter, others: readonly Chapter[], { shifted, landing }: { shifted: Map<string, string>; landing: Map<string, string> }) {
  const now = old.doc.children
  const savedIds = bidsOf(old.saved.content)
  const isNew = (n: Node) => ![...idsOf(n)].some((id) => savedIds.has(id))
  const came = (n: Node) => isNew(n) && [...idsOf(n)].some((id) => landing.get(id) === old.path)
  const holder = new Map(others.flatMap((c) => [...bidsOf(c.doc.content)].map((id) => [id, c] as const)))

  // 移したあとで分けたり、間や後ろに書き足したりした段落も、続きとして残す。
  const incoming: Node[] = []
  now.forEach((n, i) => (came(n) || (isNew(n) && i > 0 && incoming.at(-1) === now[i - 1])) && incoming.push(n))
  const kept = bidsOf(Fragment.from(incoming))
  // 移したあとで消したり、前からある段落につなげたりしたものも、編集を捨てるので、元の章に書いてあるものを戻す。
  const restored: Node[] = []
  for (const from of others) {
    const there = from.saved.children
    // 章に分けて見出しの段が替わっていれば、合わせる。
    const head = there.find((n) => n.type.name === 'heading' && incoming.some((x) => x.attrs.bid === n.attrs.bid))
    const step = head ? incoming.find((x) => x.attrs.bid === head.attrs.bid)!.attrs.level - head.attrs.level : 0
    there.forEach((n, i) => {
      const id = n.attrs.bid as string
      if (landing.get(id) !== old.path || savedIds.has(id) || kept.has(id) || holder.has(id)) return
      const mine = moved(Fragment.from(n), from.path, old.path).child(0)
      const node = step && mine.type.name === 'heading' ? mine.type.create({ ...mine.attrs, level: Math.min(6, Math.max(2, mine.attrs.level + step)) }, mine.content, mine.marks) : mine
      const before = incoming.findIndex((x) => x.attrs.bid === there[i - 1]?.attrs.bid)
      const after = incoming.findIndex((x) => x.attrs.bid === there[i + 1]?.attrs.bid)
      incoming.splice(before >= 0 ? before + 1 : after >= 0 ? after : incoming.length, 0, node)
      restored.push(node)
    })
  }

  // 出ていって、いまも移した先に残っている節の段落。移した先で消したものも含む。
  const left = new Set<string>()
  let run: Node[] = []
  const close = () => {
    if (run.some((n) => holder.has(n.attrs.bid))) run.forEach((n) => left.add(n.attrs.bid))
    run = []
  }
  for (const n of old.saved.children) (shifted.get(n.attrs.bid) ?? old.path) !== old.path && !bidsOf(old.doc.content).has(n.attrs.bid) ? run.push(n) : close()
  close()
  const known = old.sidecarDisk === null ? null : readSidecar(old.sidecarDisk)

  /** `ids` にある ID を付け替える。付け替えた段落も、移してきたものとして扱う。 */
  const renewed = (n: Node, ids: ReadonlySet<string>): Node => {
    if (n.isText) return n
    const inside = n.childCount ? Fragment.from(n.children.map((c) => renewed(c, ids))) : n.content
    if (!ids.has(n.attrs.bid)) return n.isLeaf ? n : n.copy(inside)
    const bid = newId()
    for (const map of [shifted, landing]) map.set(bid, old.path)
    return n.type.create({ ...n.attrs, bid }, inside, n.marks)
  }

  return {
    /** 残した段落のうち、いまの文書にあったもの。参照は、替えたあとのラベルになっている。 */
    came: kept as ReadonlySet<string>,
    /** 読み直した章に入れる。`was` は、変わっていない段落の、いまの ID から前の ID。`told` は、メモなどを渡した章。 */
    into(fresh: Chapter, was: ReadonlyMap<string, string>): { mended: boolean; unsure: boolean; told: string[] } {
      const told: string[] = []
      /** 読み直した文書から除いた段落と、その、移した先での ID。 */
      const gone = new Map<string, string>()
      let blocks = fresh.doc.children.filter((n) => {
        const id = was.get(n.attrs.bid)
        if (!id || !left.has(id)) return true
        gone.set(n.attrs.bid, id)
        for (const x of idsOf(n)) if (!gone.has(x)) gone.set(x, x)
        return false
      })
      // 変わっていて除けなかった段落は、二重になっているかもしれない。
      const out = new Set(gone.values())
      let unsure = restored.length > 0 || [...left].some((id) => !out.has(id) && old.saved.children.some((n) => n.attrs.bid === id && wordsOf(n)))
      // 移す前に、移す段落へつなげていた文は、元の章のファイルにも、移した先にもある。
      const held = others.flatMap((c) => c.doc.children.filter((n) => [...idsOf(n)].some((id) => shifted.has(id))).map(wordsOf)).join('\n')
      const stay = bidsOf(old.doc.content)
      if (old.saved.children.some((n) => !out.has(n.attrs.bid) && !stay.has(n.attrs.bid) && wordsOf(n) && held.includes(wordsOf(n)))) unsure = true
      // 節と一緒に移したメモなどで、まだ書いていないもの。原稿だけを書けて、メモを書けなかったときもある。
      const owed = (key: 'notes' | 'evidence' | 'findings') => (old.sidecar[key] as Item[]).filter((x) => (shifted.get(x.block) === old.path || kept.has(x.block)) && !((known?.[key] ?? []) as Item[]).some((y) => y.id === x.id))
      const owedTopics = Object.entries(old.sidecar.topics ?? {}).filter(([id]) => (shifted.get(id) === old.path || kept.has(id)) && !known?.topics?.[id])
      if (!incoming.length && !gone.size && !owed('notes').length && !owed('evidence').length && !owed('findings').length && !owedTopics.length) return { mended: false, unsure, told }
      // 仮の題だけの章を、移した中身で置き換えていたとき。
      const stub = old.saved.childCount === 1 && now.every(isNew) && was.get(blocks[0]?.attrs.bid) === old.saved.child(0).attrs.bid
      if (stub) blocks = blocks.slice(1)
      if (incoming.length) {
        const there = bidsOf(Fragment.from(blocks))
        const words = new Set(blocks.filter((n) => !was.has(n.attrs.bid) && wordsOf(n)).map((n) => said(n.toJSON() as Json)))
        // 同じ移動が、ほかの端末からも届いていたなど。
        if (incoming.some((n) => words.has(said(n.toJSON() as Json)) || [...idsOf(n)].some((id) => there.has(id)))) unsure = true
        const mine = incoming.map((n) => renewed(n, there))
        blocks = stub ? [...mine, ...blocks] : [...blocks, ...mine]
      }
      if (!blocks.length) blocks = [fresh.doc.type.schema.nodes.paragraph.create({ bid: newId() })]
      fresh.doc = fresh.doc.copy(Fragment.from(blocks))
      fresh.dirty = true

      const { sidecar } = fresh
      const hand = (to: Chapter) => ((to.dirty = true), told.includes(to.path) || told.push(to.path))
      const here = bidsOf(fresh.doc.content)
      for (const key of ['notes', 'evidence', 'findings'] as const) {
        const before = (known?.[key] ?? []) as Item[]
        const rest: Item[] = []
        for (const x of sidecar[key] as Item[]) {
          const block = gone.get(x.block)
          if (block === undefined) {
            rest.push(x)
            continue
          }
          const synced = before.find((y) => y.id === x.id)
          // 前からあったものは、節と一緒にもう移してある。
          if (synced && bodyOf(synced) === bodyOf(x)) continue
          const to = holder.get(block)
          // 渡す先がなければ、失わないように、ここに残す。
          if (!to) {
            rest.push(x)
            continue
          }
          const list = to.sidecar[key] as Item[]
          const ours = list.find((y) => y.id === x.id)
          if (ours && bodyOf(ours) === bodyOf(x)) continue
          // こちらでも直していたら、どちらも残す。
          const next = !ours ? [...list, { ...x, block }] : synced && bodyOf(ours) === bodyOf(synced) ? list.map((y) => (y === ours ? { ...x, ...placeOf(ours) } : y)) : [...list, { ...x, ...placeOf(ours), id: newId() }]
          Object.assign(to.sidecar, { [key]: next })
          hand(to)
        }
        const mine = owed(key).filter((x) => here.has(x.block) && !rest.some((y) => y.id === x.id))
        Object.assign(sidecar, { [key]: [...rest, ...mine] })
      }
      const topics = { ...sidecar.topics }
      for (const [id, topic] of Object.entries(topics)) {
        const block = gone.get(id)
        const to = block === undefined ? undefined : holder.get(block)
        if (!to) continue
        delete topics[id]
        const synced = JSON.stringify(known?.topics?.[id])
        const ours = JSON.stringify(to.sidecar.topics?.[block!])
        if (synced !== JSON.stringify(topic) && (!ours || ours === synced)) ((to.sidecar.topics = { ...to.sidecar.topics, [block!]: topic }), hand(to))
      }
      for (const [id, topic] of owedTopics) if (here.has(id)) topics[id] = topic
      if (sidecar.topics || Object.keys(topics).length) sidecar.topics = topics
      return { mended: true, unsure, told }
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
