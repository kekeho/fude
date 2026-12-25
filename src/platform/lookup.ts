import { fromArxiv, fromCrossref, type Found } from '../qmd/bibfile'
import { t } from '../i18n'

/**
 * 書誌を、公開の検索サービスで調べる。送るのは、打ち込んだ題名か番号だけ。
 * DOI と題名は Crossref、arXiv は DataCite（arXiv の DOI を登録している所）。
 */
async function get(url: string): Promise<unknown> {
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(45_000), credentials: 'omit', referrerPolicy: 'no-referrer' })
  } catch {
    throw new Error(t('検索サービスから応答がありません。ネットワーク接続を確認して、もう一度お試しください。'))
  }
  if (res.status === 404) throw new Error(t('該当する文献が見つかりません。'))
  if (!res.ok) throw new Error(t('検索サービスがエラーを返しました（{status}）。', { status: res.status }))
  return res.json()
}

export async function lookUp(ask: { kind: 'doi' | 'arxiv' | 'title'; id: string }, short: boolean): Promise<Found[]> {
  if (ask.kind === 'arxiv') {
    const { data } = (await get(`https://api.datacite.org/dois/10.48550/arXiv.${encodeURIComponent(ask.id)}`)) as { data: { attributes: Parameters<typeof fromArxiv>[1] } }
    return [fromArxiv(ask.id, data.attributes)]
  }
  if (ask.kind === 'doi') {
    const { message } = (await get(`https://api.crossref.org/works/${ask.id.split('/').map(encodeURIComponent).join('/')}`)) as { message: Parameters<typeof fromCrossref>[0] }
    return [fromCrossref(message, short)]
  }
  const fields = 'DOI,title,subtitle,author,editor,container-title,volume,issue,page,issued,type,publisher,event,score,is-referenced-by-count'
  const { message } = (await get(`https://api.crossref.org/works?rows=30&query.bibliographic=${encodeURIComponent(ask.id)}&select=${fields}`)) as { message: { items: Work[] } }
  return ranked(message.items).map((w) => fromCrossref(w, short))
}

type Work = Parameters<typeof fromCrossref>[0] & { score: number; 'is-referenced-by-count': number }
/** 言葉の近さだけでは、同じ言葉を含む別の論文に埋もれる。よく引用されているものを上に出す。 */
export function ranked(items: Work[], most = 15): Work[] {
  const top = Math.max(...items.map((w) => w.score), 1e-9)
  const rank = (w: Work) => w.score / top + 0.25 * Math.log10(1 + w['is-referenced-by-count'])
  return items
    .filter((w) => w.title?.length && (w.author?.length || w.editor?.length) && !/^(peer-review|dataset|component|journal|proceedings)$/.test(w.type))
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, most)
}
