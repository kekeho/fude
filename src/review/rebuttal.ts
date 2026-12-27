/**
 * 査読コメントを原稿の段落に結び付け、回答書の下書きと色付き差分を書き出す（#54）。
 * 査読文は非公開のため .fude/ には置かず、端末内のローカル保存（remember）だけを使い、AI にも送らない。
 */
import { flatten } from '../editor/flatten'
import { legible, type Piece } from '../history/diff'
import { t } from '../i18n'
import type { Project } from '../project'
import { similarity } from '../sidecar/match'

export interface PeerComment {
  id: string
  reviewer: string
  body: string
  reply: string
  target: { path: string; block: string; anchorText?: string } | null
  done: boolean
}

export interface RebuttalState {
  /** 査読を受けた基準版（`${path}#${block}` -> 元の本文） */
  baseline: Record<string, string>
  baselineAt: string | null
  comments: PeerComment[]
}

export const emptyRebuttal = (): RebuttalState => ({ baseline: {}, baselineAt: null, comments: [] })

const REVIEWER_HEAD = /^\s*(?:={2,}|-{2,}|#+)?\s*((?:Reviewer|Review|査読者|レフェリー|R)\s*#?\s*[A-Z0-9]+)\s*[:：]?\s*(?:={2,}|-{2,})?\s*$/i
const ITEM_START = /^\s*(?:(?:[-*•・]|(?:\(?[0-9]+[.)]|\[[0-9]+\])|(?:Q|C|W|M|Comment|Point|Major|Minor)\s*[0-9]*[:.)])\s+)/i

/** 貼り付けた査読文章を、査読者ごとの個別コメントに分割する。 */
export function splitReviewText(raw: string): { reviewer: string; body: string }[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  const out: { reviewer: string; body: string }[] = []
  let reviewer = ''
  let buf: string[] = []

  const flush = () => {
    const body = buf.join('\n').trim()
    if (body) out.push({ reviewer, body })
    buf = []
  }

  for (const line of lines) {
    const rev = REVIEWER_HEAD.exec(line)
    if (rev) {
      flush()
      reviewer = rev[1].trim()
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    if (ITEM_START.test(line)) {
      flush()
      buf.push(line.replace(ITEM_START, '').trim())
      continue
    }
    buf.push(line.trim())
  }
  flush()
  return out
}

/** 現在の原稿の全段落を基準版として控える。 */
export function captureBaseline(project: Project, paths = project.book): Record<string, string> {
  const map: Record<string, string> = {}
  for (const path of paths) {
    const doc = project.chapter(path)?.doc
    if (!doc) continue
    doc.descendants((node) => {
      const bid = String(node.attrs.bid ?? '')
      if (!bid || node.type.name === 'frontmatter') return true
      if (node.isTextblock) {
        map[`${path}#${bid}`] = flatten(node, 0).text.trim()
        return false
      }
      return true
    })
  }
  return map
}

function resolveBlock(project: Project, path: string, block: string, anchorText?: string): { block: string; text: string } | null {
  const direct = project.block({ file: path, block })
  if (direct) return { block, text: flatten(direct, 0).text.trim() }
  if (!anchorText) return null
  const doc = project.chapter(path)?.doc
  if (!doc) return null
  let best: { block: string; text: string; sim: number } | null = null
  doc.descendants((node) => {
    const bid = String(node.attrs.bid ?? '')
    if (!bid || !node.isTextblock || node.type.name === 'frontmatter') return true
    const text = flatten(node, 0).text.trim()
    if (!text) return false
    const sim = similarity(anchorText, text)
    if (sim >= 0.45 && (!best || sim > best.sim)) best = { block: bid, text, sim }
    return false
  })
  return best ? { block: (best as { block: string; text: string }).block, text: (best as { block: string; text: string }).text } : null
}

function quoteLines(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n')
}

/** 「コメント・回答・変更した文」を並べた回答書の下書き（Markdown）を生成する。 */
export function responseLetterMarkdown(project: Project, state: RebuttalState): string {
  const out: string[] = [`# ${t('査読への回答書（下書き）')}`]
  const doneCount = state.comments.filter((c) => c.done).length
  out.push(t('対応済み: {done} / {total}件', { done: doneCount, total: state.comments.length }))

  const groups = new Map<string, PeerComment[]>()
  for (const c of state.comments) {
    const key = c.reviewer || t('コメント')
    groups.set(key, [...(groups.get(key) ?? []), c])
  }

  for (const [reviewer, list] of groups) {
    out.push(`## ${reviewer}`)
    list.forEach((c, idx) => {
      const status = c.done ? t('対応済み') : t('未対応')
      const section: string[] = [`### ${idx + 1}. (${status})`, quoteLines(c.body)]
      section.push(`**${t('回答')}:** ${c.reply.trim() || t('（未記入）')}`)
      if (c.target) {
        const key = `${c.target.path}#${c.target.block}`
        const before = state.baseline[key] ?? c.target.anchorText
        const resolved = resolveBlock(project, c.target.path, c.target.block, before)
        const after = resolved?.text ?? ''
        if (before !== undefined && !after) {
          section.push(`**${t('{label}（{title}）', { label: t('削除された箇所'), title: project.title(c.target.path) })}:**\n- ${t('変更前')}: ${before}`)
        } else if (before !== undefined && after && before !== after) {
          section.push(`**${t('{label}（{title}）', { label: t('変更箇所'), title: project.title(c.target.path) })}:**\n- ${t('変更前')}: ${before}\n- ${t('変更後')}: ${after}`)
        } else if (after) {
          section.push(`**${t('{label}（{title}）', { label: t('該当箇所'), title: project.title(c.target.path) })}:** ${after}`)
        }
      }
      out.push(section.join('\n\n'))
    })
  }
  return `${out.join('\n\n')}\n`
}

const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

function piecesToHtml(pieces: Piece[]): string {
  return pieces
    .map((p) => (p.kind === '+' ? `<ins>${escHtml(p.text)}</ins>` : p.kind === '-' ? `<del>${escHtml(p.text)}</del>` : escHtml(p.text)))
    .join('')
}

/** 基準版からの変更箇所に色を付けた差分 HTML（外部ツール不要でそのまま印刷・PDF 保存できる）。削除された段落も `<del>` で表示する。 */
export function diffMarkupHtml(project: Project, state: RebuttalState, paths = project.book): string {
  const blocks: string[] = []
  for (const path of paths) {
    const doc = project.chapter(path)?.doc
    if (!doc) continue
    blocks.push(`<h1>${escHtml(project.title(path))}</h1>`)
    const pathPrefix = `${path}#`
    const baselineEntries = Object.entries(state.baseline).filter(([k]) => k.startsWith(pathPrefix))
    const matchedKeys = new Set<string>()

    doc.descendants((node) => {
      const bid = String(node.attrs.bid ?? '')
      if (!bid || node.type.name === 'frontmatter') return true
      if (!node.isTextblock) return true
      const now = flatten(node, 0).text.trim()
      const key = `${path}#${bid}`
      let before = state.baseline[key]
      if (before !== undefined) {
        matchedKeys.add(key)
      } else if (now) {
        // 再オープンで bid が振り直された場合も本文類似度で基準版と照合する。
        let bestKey = ''
        let bestSim = 0
        for (const [bk, bv] of baselineEntries) {
          if (matchedKeys.has(bk) || !bv) continue
          const sim = similarity(bv, now)
          if (sim >= 0.6 && sim > bestSim) {
            bestSim = sim
            bestKey = bk
          }
        }
        if (bestKey) {
          matchedKeys.add(bestKey)
          before = state.baseline[bestKey]
        }
      }

      const tag = node.type.name === 'heading' ? `h${Math.min(Number(node.attrs.level ?? 2) + 1, 6)}` : 'p'
      if (!now) {
        if (before) blocks.push(`<${tag}><del>${escHtml(before)}</del></${tag}>`)
        return false
      }
      if (before === undefined) {
        blocks.push(`<${tag}><ins>${escHtml(now)}</ins></${tag}>`)
      } else if (before === now) {
        blocks.push(`<${tag}>${escHtml(now)}</${tag}>`)
      } else {
        blocks.push(`<${tag}>${piecesToHtml(legible(before, now))}</${tag}>`)
      }
      return false
    })

    // 基準版にあって現在の原稿から削除された段落も <del> として出力する。
    for (const [bk, bv] of baselineEntries) {
      if (!matchedKeys.has(bk) && bv) {
        blocks.push(`<p><del>${escHtml(bv)}</del></p>`)
      }
    }
  }
  const lang = project.here?.lang || 'ja'
  return `<!doctype html>
<html lang="${escHtml(lang)}">
<head>
<meta charset="utf-8" />
<title>${escHtml(t('変更箇所の差分'))}</title>
<style>
  body { max-width: 760px; margin: 2rem auto; padding: 0 1.5rem; font-family: serif; line-height: 1.75; color: #1a1a1a; }
  ins { color: #0b5394; background: #e8f1fb; text-decoration: underline; }
  del { color: #b42318; background: #fdecec; text-decoration: line-through; }
  @media print { body { margin: 0; max-width: none; } }
</style>
</head>
<body>
${blocks.join('\n')}
</body>
</html>
`
}

async function writeUnique(project: Project, prefix: string, ext: string, content: string, now = new Date()): Promise<string> {
  // 既存プロジェクトでも非公開の査読文が誤って git add されないよう、_rebuttal/.gitignore を先に置く。
  const ignorePath = '_rebuttal/.gitignore'
  const existingIgnore = await project.backend.readText(ignorePath).catch(() => null)
  if (existingIgnore === null) await project.backend.writeText(ignorePath, '*\n', null).catch(() => {})
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  for (let n = 1; ; n++) {
    const path = `_rebuttal/${prefix}-${day}${n > 1 ? `-${n}` : ''}.${ext}`
    if (await project.backend.writeText(path, content, null)) return path
  }
}

export const writeResponseLetter = (project: Project, state: RebuttalState, now = new Date()) => writeUnique(project, 'rebuttal', 'md', responseLetterMarkdown(project, state), now)
export const writeDiffHtml = (project: Project, state: RebuttalState, now = new Date()) => writeUnique(project, 'diff', 'html', diffMarkupHtml(project, state), now)
