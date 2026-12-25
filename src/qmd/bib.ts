import { inBook } from '../i18n'
export interface BibEntry {
  key: string
  author: string
  year: string
  title: string
  /** 手元のファイルの名前。Zotero や JabRef は `説明:場所:種類` の形で、`;` で区切って書く。 */
  files?: string[]
}

/** 引用の候補と表示に要る項目だけを読む。 */
export function parseBib(text: string): BibEntry[] {
  const out: BibEntry[] = []
  for (const m of text.matchAll(/^[ \t]*@(\w+)\s*\{\s*([^,\s]+)\s*,/gm)) {
    if (/^(comment|string|preamble)$/i.test(m[1])) continue
    const start = m.index + m[0].length
    let depth = 1
    let end = start
    while (end < text.length && depth > 0) {
      if (text[end] === '\\') end++
      else if (text[end] === '{') depth++
      else if (text[end] === '}') depth--
      end++
    }
    const body = text.slice(start, end - 1)
    const files = filesOf(field(body, 'file'))
    out.push({ key: m[2], author: field(body, 'author') || field(body, 'editor'), year: (field(body, 'year') || field(body, 'date')).slice(0, 4), title: field(body, 'title'), ...(files.length && { files }) })
  }
  return out
}

const filesOf = (text: string) => (text.match(/[^/\\:;]+\.(?:pdf|png|jpe?g|gif|webp|tiff?|heic|epub|txt|md)(?=$|[:;])/gi) ?? []).map((f) => f.trim())

function field(body: string, name: string): string {
  const m = new RegExp(String.raw`(?:^|,|\n)\s*${name}\s*=\s*`, 'i').exec(body)
  if (!m) return ''
  let i = m.index + m[0].length
  const quote = body[i]
  if (quote !== '{' && quote !== '"') return /^[^,\n]*/.exec(body.slice(i))![0].trim()
  let depth = 0
  const start = i + 1
  for (; i < body.length; i++) {
    if (body[i] === '\\') i++
    else if (body[i] === '{') depth++
    else if (body[i] === '}' && --depth === 0 && quote === '{') break
    else if (quote === '"' && body[i] === '"' && i >= start && depth === 0) break
  }
  return body.slice(start, i).replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
}

/** 「Lamport 1978」「A・B 1999」「Fischer ほか 1985」 */
export function shortCite(e: BibEntry): string {
  const names = e.author.split(/\s+and\s+/).filter(Boolean).map((n) => (n.includes(',') ? n.split(',')[0] : n.split(' ').at(-1)!).trim())
  const who = names.length === 0 ? e.key : names.length === 1 ? names[0] : names.length === 2 ? names.join(inBook('・|著者')) : inBook('{name} ほか', { name: names[0] })
  return `${who} ${e.year}`.trim()
}
