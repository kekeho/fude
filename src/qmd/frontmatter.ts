/** 原稿先頭の YAML（frontmatter）から、表題・著者・所属・連絡先・要旨・キーワードを読み書きする。未知の項目や注釈は残す。 */
import { isMap, isScalar, isSeq, parseDocument, YAMLMap, YAMLSeq } from 'yaml'

export interface AuthorEntry {
  name: string
  affiliation: string
  email: string
  /** 元の YAML の author 配列での位置。削除や並び替え時に別の著者の追加項目（orcid 等）を引き継がないために使う。 */
  sourceIndex?: number
}

export interface FrontmatterData {
  title: string
  authors: AuthorEntry[]
  abstract: string
  keywords: string[]
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '')

function readAffiliation(item: Record<string, unknown>): string {
  const direct = item.affiliation
  if (typeof direct === 'string') return direct
  const list = item.affiliations
  if (typeof list === 'string') return list
  if (Array.isArray(list) && list.length) {
    const first = list[0]
    if (typeof first === 'string') return first
    if (first && typeof first === 'object' && 'name' in first) return str((first as Record<string, unknown>).name)
  }
  return ''
}

function readAuthors(raw: unknown): AuthorEntry[] {
  if (raw == null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  const out: AuthorEntry[] = []
  list.forEach((item, idx) => {
    if (typeof item === 'string') {
      out.push({ name: item, affiliation: '', email: '', sourceIndex: idx })
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>
      out.push({ name: str(o.name), affiliation: readAffiliation(o), email: str(o.email), sourceIndex: idx })
    }
  })
  return out
}

function readKeywords(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => str(x).trim()).filter(Boolean)
  if (typeof raw === 'string') return raw.split(/[,、，]/).map((s) => s.trim()).filter(Boolean)
  return []
}

/** YAML 文字列から論文の基本項目を読む。YAML が壊れているかマップでないときは null。 */
export function readFrontmatter(yamlText: string): FrontmatterData | null {
  const trimmed = yamlText.trim()
  if (!trimmed) return { title: '', authors: [], abstract: '', keywords: [] }
  const doc = parseDocument(yamlText)
  if (doc.errors.length || (doc.contents !== null && !isMap(doc.contents))) return null
  const js = (doc.toJS() ?? {}) as Record<string, unknown>
  return {
    title: str(js.title),
    authors: readAuthors(js.author),
    abstract: str(js.abstract).replace(/\n+$/, ''),
    keywords: readKeywords(js.keywords),
  }
}

/** 論文の基本項目だけを書き換え、その他の YAML 設定やコメントはそのまま残す。 */
export function editFrontmatter(yamlText: string, next: Partial<FrontmatterData>): string {
  const doc = parseDocument(yamlText.trim() ? yamlText : '{}\n')
  if (doc.errors.length || (doc.contents !== null && !isMap(doc.contents))) return yamlText
  if (doc.contents === null) doc.contents = doc.createNode({}) as never
  const map = doc.contents as YAMLMap
  if (map.flow) map.flow = false

  if (next.title !== undefined) {
    const v = next.title.trim()
    if (v) map.set('title', v)
    else map.delete('title')
  }

  if (next.authors !== undefined) {
    const cleaned = next.authors.filter((a) => a.name.trim() || a.affiliation.trim() || a.email.trim())
    if (!cleaned.length) {
      map.delete('author')
    } else {
      const existingNode = map.get('author', true)
      const existingItems: unknown[] = isSeq(existingNode) ? existingNode.items : existingNode ? [existingNode] : []
      const seq = new YAMLSeq()
      cleaned.forEach((a) => {
        const prev = a.sourceIndex !== undefined ? existingItems[a.sourceIndex] : undefined
        const name = a.name.trim()
        const aff = a.affiliation.trim()
        const email = a.email.trim()
        // 既存の author マップに orcid や corresponding、構造化 name / affiliations 参照があれば壊さずに残す。
        if (isMap(prev)) {
          const cloned = prev.clone() as YAMLMap
          const prevJs = (prev.toJS(doc) ?? {}) as Record<string, unknown>
          const prevName = str(prevJs.name)
          const prevAff = readAffiliation(prevJs)
          if (name !== prevName) {
            if (name) cloned.set('name', name)
            else if (prevName) cloned.delete('name')
          }
          if (email) cloned.set('email', email)
          else cloned.delete('email')
          if (aff !== prevAff) {
            if (aff) {
              const affs = cloned.get('affiliations', true)
              if (isSeq(affs) && affs.items.length) {
                const first = affs.items[0]
                if (isMap(first)) first.set('name', aff)
                else affs.items[0] = doc.createNode({ name: aff })
              } else if (cloned.has('affiliation') && isScalar(cloned.get('affiliation', true))) {
                cloned.set('affiliation', aff)
              } else {
                cloned.set('affiliations', doc.createNode([{ name: aff }]))
              }
            } else if (prevAff) {
              cloned.delete('affiliations')
              cloned.delete('affiliation')
            }
          }
          seq.add(cloned)
        } else {
          const entry: Record<string, unknown> = {}
          if (name) entry.name = name
          if (aff) entry.affiliations = [{ name: aff }]
          if (email) entry.email = email
          seq.add(doc.createNode(entry))
        }
      })
      map.set('author', seq)
    }
  }

  if (next.abstract !== undefined) {
    const v = next.abstract.trim()
    if (v) map.set('abstract', v)
    else map.delete('abstract')
  }

  if (next.keywords !== undefined) {
    const list = next.keywords.map((k) => k.trim()).filter(Boolean)
    if (list.length) map.set('keywords', doc.createNode(list))
    else map.delete('keywords')
  }

  return doc.toString({ lineWidth: 0 }).trimEnd()
}

/** キーワード文字列を配列に分割する（カンマ・読点区切り）。 */
export const splitKeywords = (text: string): string[] =>
  text
    .split(/[,、，]/)
    .map((s) => s.trim())
    .filter(Boolean)
