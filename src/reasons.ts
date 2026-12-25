import type { Node } from '@tiptap/pm/model'
import { t } from './i18n'
import { targetName } from './evidence/name'
import type { Project } from './project'
import { plain } from './sidecar/match'
import type { Json } from './qmd/parse'

/** 引用の中で、改行と空行が崩れないようにする。 */
const quote = (text: string) => text.trim().split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n')
const item = (name: string, text: string) => `- **${name}** ${text.trim().replace(/\n+/g, '\n  ')}`
const short = (text: string, most = 60) => ([...text].length > most ? `${[...text].slice(0, most).join('')}…` : text)

/** 本に残したメモ、根拠、前提を、読める形の Markdown にする。fude がなくても読めるように、段落の文も一緒に載せる。 */
export function reasonsText(project: Project, title: string): string {
  const out = [`# ${t('「{title}」に残した理由', { title })}`]
  const number = project.numbers()
  const textOf = (node: Node | null) => (node ? plain(node.toJSON() as Json).trim() : '')
  for (const path of project.order) {
    const { doc, sidecar } = project.chapter(path)
    const parts: string[] = []
    const about = (block: string, text: string) => {
      const lines = [
        ...sidecar.notes.filter((n) => n.block === block).map((n) => item(n.kind === 'todo' ? t('未決事項') : t('メモ'), (n.done ? t('（解決済み）') : '') + (n.quote ? t('「{text}」', { text: n.quote.exact }) + ' ' : '') + n.body)),
        ...sidecar.evidence.filter((e) => e.block === block).map((e) => item(t('根拠'), [targetName(e, project.bib), e.quote && t('「{text}」', { text: e.quote.exact }), e.comment].filter(Boolean).join(' '))),
        ...project.edgesOf({ file: path, block }).premises.map((e) => item(t('前提'), [t('「{text}」', { text: short(textOf(project.block(e.from)) || project.lastText(e.from)) }), e.from.file !== path && t('（{title}）', { title: project.title(e.from.file) }), e.note].filter(Boolean).join(' '))),
      ]
      if (lines.length) parts.push(`${quote(text)}\n\n${lines.join('\n')}`)
    }
    const seen = new Set<string>()
    doc.descendants((n) => {
      if (!n.attrs.bid || seen.has(n.attrs.bid)) return
      seen.add(n.attrs.bid)
      about(n.attrs.bid, textOf(n))
    })
    // 文が見つからなくなったものも、落とさない。
    for (const block of new Set([...sidecar.notes, ...sidecar.evidence].map((x) => x.block))) if (!seen.has(block)) about(block, project.lastText({ file: path, block }) || t('（リンク先の文が見つかりません）'))
    if (parts.length) out.push(`## ${[number.get(path), project.title(path)].filter(Boolean).join(' ')}`, ...parts)
  }
  return `${out.join('\n\n')}\n`
}

/** 本のフォルダに書く。前に書いたものは上書きしない。 */
export async function writeReasons(project: Project, title: string, now = new Date()): Promise<string> {
  const text = reasonsText(project, title)
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  for (let n = 1; ; n++) {
    const path = `reasons-${day}${n > 1 ? `-${n}` : ''}.md`
    if (await project.backend.writeText(path, text, null)) return path
  }
}
