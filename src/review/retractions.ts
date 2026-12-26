/** 引用文献の DOI を Crossref に照会し、撤回・懸念の表明・訂正の記録を確認する（#53）。 */
import { t } from '../i18n'
import type { Project } from '../project'

export type NoticeKind = 'retraction' | 'concern' | 'correction'

export interface RetractionNotice {
  key: string
  title: string
  doi: string
  kind: NoticeKind
  label: string
  noticeUrl: string
  message: string
}

export interface CrossrefUpdate {
  type?: string
  label?: string
  DOI?: string
  updated?: { 'date-parts'?: number[][] }
}

export interface CrossrefWork {
  DOI?: string
  title?: string[]
  'updated-by'?: CrossrefUpdate[]
  'update-to'?: CrossrefUpdate[]
}

const DOI_RE = /(?:^|,|\n)\s*doi\s*=\s*(?:\{([^}]+)\}|"([^"]+)"|([^,\s}]+))/i

/** BibTeX エントリの原文から DOI を抽出する。 */
export function extractDoi(rawBibEntry: string): string | null {
  const m = DOI_RE.exec(rawBibEntry)
  const raw = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim()
  if (!raw) return null
  return raw.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').trim() || null
}

function classifyUpdate(u: CrossrefUpdate): NoticeKind | null {
  const s = `${u.type ?? ''} ${u.label ?? ''}`.toLowerCase()
  if (/retract|withdraw/.test(s)) return 'retraction'
  if (/concern/.test(s)) return 'concern'
  if (/correct|errat|corrigend/.test(s)) return 'correction'
  return null
}

/** Crossref Works API の応答から、この文献に対する撤回・懸念の表明・訂正（updated-by）を抽出する。断定はせず告知リンクを添える。 */
export function parseCrossrefNotices(key: string, title: string, doi: string, work: CrossrefWork): RetractionNotice[] {
  const updates = work['updated-by'] ?? []
  const out: RetractionNotice[] = []
  const seen = new Set<string>()
  for (const u of updates) {
    const kind = classifyUpdate(u)
    if (!kind) continue
    const noticeDoi = (u.DOI ?? doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    const sig = `${kind}:${noticeDoi}`
    if (seen.has(sig)) continue
    seen.add(sig)
    const noticeUrl = `https://doi.org/${encodeURI(noticeDoi)}`
    const label = u.label || u.type || kind
    const kindText = kind === 'retraction' ? t('撤回') : kind === 'concern' ? t('懸念の表明') : t('訂正')
    out.push({
      key,
      title,
      doi,
      kind,
      label,
      noticeUrl,
      message: t('Crossref に「{kind}」（{label}）の記録があります。元の告知を確認してください。', { kind: kindText, label }),
    })
  }
  return out
}

/**
 * プロジェクト内の文献（DOI があるもの）を Crossref に照会する。
 * プライバシー保護のため、ユーザーが明示的にボタンを押したときだけ呼び出す。
 */
export async function checkRetractions(
  project: Project,
  fetcher: (doi: string) => Promise<CrossrefWork | null> = fetchCrossrefWork,
  onProgress?: (done: number, total: number) => void,
): Promise<{ checked: number; failed: number; notices: RetractionNotice[] }> {
  const targets: { key: string; title: string; doi: string }[] = []
  const seenDoi = new Set<string>()
  for (const ref of project.references) {
    const raw = project.referenceText(ref.file, ref.key)
    const doi = extractDoi(raw)
    if (!doi) continue
    const norm = doi.toLowerCase()
    if (seenDoi.has(norm)) continue
    seenDoi.add(norm)
    const bib = project.bib.find((b) => b.key === ref.key)
    targets.push({ key: ref.key, title: bib?.title || ref.key, doi })
  }

  let checked = 0
  let failed = 0
  const notices: RetractionNotice[] = []
  for (let i = 0; i < targets.length; i++) {
    const item = targets[i]
    onProgress?.(i + 1, targets.length)
    try {
      const work = await fetcher(item.doi)
      if (work) {
        checked++
        notices.push(...parseCrossrefNotices(item.key, item.title, item.doi, work))
      } else {
        failed++
      }
    } catch {
      failed++
    }
  }
  return { checked, failed, notices }
}

async function fetchCrossrefWork(doi: string): Promise<CrossrefWork | null> {
  const url = `https://api.crossref.org/works/${doi.split('/').map(encodeURIComponent).join('/')}`
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!res.ok) return null
  const json = (await res.json()) as { message?: CrossrefWork }
  return json.message ?? null
}
