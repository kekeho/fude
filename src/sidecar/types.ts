import { t } from '../i18n'
/** 原稿に埋めない情報。`.fude/<原稿のパス>.json` に置く。 */

export interface Quote {
  exact: string
  prefix: string
  suffix: string
}

/** 段落と、その中の引用。`quote` が null なら段落全体。 */
export interface Place {
  block: string
  quote: Quote | null
}

/** 何を書くかの覚え書き。章の設計、節の覚え書き、未決のこと。 */
export type DraftKind = 'plan' | 'memo' | 'todo'

export interface Note extends Place {
  id: string
  /** 執筆メモの種類。文に付けたふつうのメモにはない。 */
  kind?: DraftKind
  body: string
  created: string
  /** 片付けた時刻。消さずに残し、あとで見返せるようにする。 */
  done?: string
}

/** ページや画像の左上を (0,0)、右下を (1,1) とした [x, y, 幅, 高さ]。 */
export type Rect = [number, number, number, number]

export type Target =
  | { kind: 'text'; page: number; quote: Quote; rects: Rect[] }
  | { kind: 'area'; page: number; rect: Rect }

export interface Evidence extends Place {
  id: string
  /** プロジェクトからの相対パス。`sources/…` */
  source: string
  target: Target
  comment: string
  created: string
}

export interface Finding extends Place {
  id: string
  /** `word` は、Word で受け取った赤入れ。`category` に、直した人の名前が入る。 */
  by: 'ai' | 'textlint' | 'word'
  category: string
  message: string
  /** `quote.exact` を置き換える Markdown。 */
  suggestion: string | null
}

/** 段落を探し直すための手がかり。 */
export interface Anchor {
  type: string
  text: string
  label: string | null
  /** 文書の中の位置（0〜1）。 */
  at: number
  /** 対訳で、原文が `text` から変わっているときの、最後に保存した文。大きく書き換えても、同じ段落を見つけられるようにする。 */
  now?: string
}

/** AI の訳案。「反映」を押すまで、原稿には入らない。 */
export interface Proposal {
  id: string
  /** 置き換える段落。まだ訳のない所に入れるものなら null。 */
  block: string | null
  /** 1つの原文を分けて訳してあったときの、残りの段落。まとめて置き換える。 */
  also?: string[]
  /** 訳した章と、そのときの原文。 */
  from: string
  source: Anchor
  /** 訳の Markdown。 */
  text: string
  /** 参照の抜けなど、確かめてほしいこと。 */
  warnings?: string[]
}

/** 段落のトピックセンテンスと役割（`topics.ts`）。 */
export interface Topic {
  /** 段落の中の文。null は、トピックセンテンスのない段落。なければ、まだ決めていない。 */
  quote?: Quote | null
  role?: string
  /** AI の指摘と、そのときの段落の要約。段落が変わったら出さない。 */
  note?: string
  seen?: string
  /** AI が選んだまま、書き手が手を入れていないもの。 */
  by?: 'ai'
}

export interface Sidecar {
  version: 1
  anchors: Record<string, Anchor>
  notes: Note[]
  evidence: Evidence[]
  findings: Finding[]
  /** 言語版の章だけにある。訳した段落と、訳したときの原文。空の並びは、原文のない段落と決めたもの。 */
  pairs?: Record<string, Anchor[]>
  /** 訳さないと決めた原文の段落。 */
  skipped?: Anchor[]
  proposals?: Proposal[]
  /** 段落のID → 設計表に書いたこと。 */
  topics?: Record<string, Topic>
}

export const emptySidecar = (): Sidecar => ({ version: 1, anchors: {}, notes: [], evidence: [], findings: [] })

export const isEmpty = (s: Sidecar) =>
  !s.notes.length && !s.evidence.length && !s.findings.length && !Object.keys(s.anchors).length && !Object.keys(s.pairs ?? {}).length && !s.skipped?.length && !s.proposals?.length && !Object.keys(s.topics ?? {}).length

export function readSidecar(text: string | null): Sidecar {
  if (!text?.trim()) return emptySidecar()
  const data = JSON.parse(text) as Partial<Sidecar>
  if (data.version !== 1) throw new Error(t('対応していないバージョンのメタデータです: {version}', { version: String(data.version) }))
  return { ...emptySidecar(), ...data, version: 1 }
}

/** 差分が読みやすいように、手がかりはID順に並べる。 */
export function writeSidecar(s: Sidecar): string {
  const sorted = <T>(x: Record<string, T>) => Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
  const { pairs, skipped, proposals, topics, ...rest } = s
  // 訳のない章には、何も足さない。
  const twin = { ...(pairs && Object.keys(pairs).length && { pairs: sorted(pairs) }), ...(skipped?.length && { skipped }), ...(proposals?.length && { proposals }), ...(topics && Object.keys(topics).length && { topics: sorted(topics) }) }
  return `${JSON.stringify({ ...rest, anchors: sorted(s.anchors), ...twin }, null, 2)}\n`
}
