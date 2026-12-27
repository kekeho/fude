import { parse as parseYaml } from 'yaml'
import { schema } from './editor/schema'
import { t } from './i18n'
import { lengthOf } from './progress'
import { matching } from './qmd/markdown'
import { parse, parseInline, type Json } from './qmd/parse'
import { AOZORA, fromAozora, readAozora, writeGloss } from './qmd/ruby'
import { toQmd } from './qmd/serialize'

/** よそで書いた原稿を、章に分けて取り込む。 */
export interface Taken {
  /** 拡張子を除いたファイル名 */
  name: string
  kind: 'text' | 'markdown'
  text: string
  /** Word から来た、コメントや変更の印が入っている文。 */
  commented?: boolean
}
export interface Draft {
  title: string
  qmd: string
  size: number
  /** 原稿に付いていたコメント。`exact` は、付いていた文。 */
  notes: { exact: string; body: string }[]
}

/** Word から来た文を、印ごとに分けたもの。`start` と `end` は、コメントの付いている範囲。 */
export interface Mark {
  kind: 'keep' | 'insertion' | 'deletion' | 'start' | 'end'
  /** 原稿の書き方のままの文。`start` では、コメントの本文。 */
  text: string
  who: string
  id: string
}

/** 図や脚注の入った表は HTML で来る。その中の印も、ほかと同じ書き方に揃える。 */
const SPAN = /<span class="(insertion|deletion|comment-start|comment-end)"([^>]*)>((?:(?!<\/?span)[\s\S])*)<\/span>/g
function unhtml(text: string): string {
  for (let now = text, last = ''; ; ) {
    last = now
    now = now.replace(SPAN, (_, kind, attrs, inner) => `[${inner}]{.${kind}${attrs.replace(/\sdata-/g, ' ')}}`)
    if (now === last) return now
  }
}

/** 頭に付いている題など。Word の「表題」のスタイルも、ここに来る。 */
export function frontOf(text: string): { title: string; subtitle: string; abstract: string; rest: string } {
  const m = /^---\n([\s\S]*?)\n(?:---|\.\.\.)\s*?(?:\n|$)/.exec(text)
  let front: Record<string, unknown> | null = null
  try {
    front = m && parseYaml(m[1])
  } catch {
    // 読めなければ、題はないものとして扱う
  }
  const of = (key: string) => (typeof front?.[key] === 'string' ? (front[key] as string).trim() : '')
  return { title: of('title'), subtitle: of('subtitle'), abstract: of('abstract'), rest: m ? text.slice(m[0].length) : text }
}

/** 変更の記録とコメントの印を読み取る。ほかの飾り（下線など）は、文だけを残す。 */
export function marksIn(source: string, kind: Mark['kind'] = 'keep', who = ''): Mark[] {
  const out: Mark[] = []
  const text = kind === 'keep' ? unhtml(source) : source
  const add = (s: string) => {
    const last = out.at(-1)
    if (last?.kind === kind && last.who === who) last.text += s
    else out.push({ kind, text: s, who, id: '' })
  }
  let left = text
  while (left) {
    const plain = /^(?:[^[\\`]+|\\[\s\S]|(`+)(?!`)[\s\S]*?[^`]\1(?!`))/.exec(left)?.[0]
    const end = !plain && left[0] === '[' ? matching(left, 0) : -1
    const attrs = end > 0 ? /^\{((?:[^{}"]|"[^"]*")*)\}/.exec(left.slice(end + 1)) : null
    if (!attrs) {
      const head = plain ?? left[0]
      add(head)
      left = left.slice(head.length)
      continue
    }
    const inner = left.slice(1, end)
    left = left.slice(end + 1 + attrs[0].length)
    const has = (name: string) => new RegExp(`\\.${name}(?![\\w-])`).test(attrs[1])
    const value = (key: string) => new RegExp(`\\b${key}="([^"]*)"`).exec(attrs[1])?.[1] ?? ''
    if (has('comment-start')) out.push({ kind: 'start', text: inner.trim(), who: value('author'), id: value('id') })
    else if (has('comment-end')) out.push({ kind: 'end', text: inner.trim(), who: '', id: value('id') })
    else if (/\.paragraph-(insertion|deletion)/.test(attrs[1])) continue
    // 追加した文を、あとで削除したもの。どちらの版にもない。
    else if (has('deletion') && kind === 'insertion') continue
    else out.push(...marksIn(inner, has('deletion') ? 'deletion' : has('insertion') && kind !== 'deletion' ? 'insertion' : kind, value('author') || who))
  }
  return out
}

/** 書式の記号を除いた文。 */
export const bare = (markdown: string) => schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', content: parseInline(markdown) }] }).textContent.trim()

export const said = (who: string, body: string) => [who, body].filter(Boolean).join(': ')

/** 追加された文は入れ、削除された文は落とし、コメントは取り出す。 */
export function liftComments(text: string): { text: string; notes: Draft['notes'] } {
  const open = new Map<string, { at: number; mark: Mark }>()
  const notes: Draft['notes'] = []
  let out = ''
  for (const m of marksIn(text)) {
    if (m.kind === 'keep' || m.kind === 'insertion') out += m.text
    else if (m.kind === 'start') open.set(m.id, { at: out.length, mark: m })
    else if (m.kind === 'end') {
      const c = open.get(m.id)
      open.delete(m.id)
      if (!c) continue
      // 何段落にもわたるコメントは、初めの段落に付ける。1点に付いたものは、その手前の文に付ける。
      const whole = out.slice(c.at).split(/\n\s*\n/).find((p) => p.trim()) ?? ''
      const exact = whole.trim() || (out.split(/\n\s*\n/).at(-1) ?? '').slice(-20)
      notes.push({ exact: bare(exact.replace(/^#+\s+/, '')), body: said(c.mark.who, m.text || c.mark.text) })
    }
  }
  return { text: out, notes }
}

/** 文字の符号化を見分けて読む。古いテキストファイルは Shift_JIS のことが多い。 */
export function decode(bytes: Uint8Array): string {
  const [a, b] = bytes
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  // Shift_JIS のかなは EUC-JP として読めないが、逆は読めてしまうことがあるので、EUC-JP を先に試す。
  for (const name of ['utf-8', 'euc-jp', 'shift_jis']) {
    try {
      return new TextDecoder(name, { fatal: true }).decode(bytes)
    } catch {
      // つぎの符号で試す
    }
  }
  return new TextDecoder('utf-8').decode(bytes)
}

// 一二三四五六七八九十百〇零 と 章話部回編
const NUMBER = String.raw`[0-9\uff10-\uff19\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u3007\u96f6]+`
const HEAD = new RegExp(String.raw`^(?:\u7b2c${NUMBER}[\u7ae0\u8a71\u90e8\u56de\u7de8](?:[\s\u3000:\uff1a\u300c\u300e].{0,40})?|(?:\u30d7\u30ed\u30ed\u30fc\u30b0|\u30a8\u30d4\u30ed\u30fc\u30b0|\u5e8f\u7ae0|\u7d42\u7ae0|\u5e55\u9593|\u306f\u3058\u3081\u306b|\u304a\u308f\u308a\u306b|\u3042\u3068\u304c\u304d|\u307e\u3048\u304c\u304d)(?:[\s\u3000:\uff1a].{0,40})?|(?:chapter|part)\s+(?:\d+|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten)\b.{0,60}|(?:prologue|epilogue|preface|afterword)(?:\s*[:.].{0,60})?)$`, 'i')
/** 場面の変わり目の印だけの行（＊、◇、―― など）。 */
const BREAK = /^(?:[*\uff0a\u203b\u25c7\u25c6\u2606\u2605\u25cb\u25cf\u25a0\u25a1\u2015\u2500\u2014-][\s\u3000]*){1,9}$/

const words = (line: string, ja: boolean): Json[] => {
  const out: Json[] = []
  let left = line
  for (let m = ja ? AOZORA.exec(left) : null; m; m = AOZORA.exec(left)) {
    if (m.index) out.push({ type: 'text', text: left.slice(0, m.index) })
    out.push({ type: 'rawInline', attrs: { raw: writeGloss(readAozora(m)) } })
    left = left.slice(m.index + m[0].length)
  }
  if (left) out.push({ type: 'text', text: left })
  return out
}

/** 書式のないテキスト。日本語は1行を1段落に、英語は空行までを1段落にする。 */
function blocksOf(text: string, ja: boolean): Json[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  // 空行のない英文は、1行を1段落とみなす。
  const joined = !ja && lines.some((l) => !l.trim())
  const out: Json[] = []
  let held: string[] = []
  const flush = () => {
    if (held.length) out.push({ type: 'paragraph', content: words(held.join(' '), ja) })
    held = []
  }
  for (const line of lines) {
    const bare = line.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '')
    if (!bare) flush()
    else if (HEAD.test(bare)) (flush(), out.push({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: bare }] }))
    else if (BREAK.test(bare)) (flush(), out.push({ type: 'horizontalRule' }))
    else if (joined) held.push(bare)
    // 段落の頭の1字下げは残す。
    else out.push({ type: 'paragraph', content: words(line.replace(/[ \t]+$|^[ \t]+/g, ''), ja) })
  }
  flush()
  return out
}

/**
 * LaTeX から Pandoc 経由で変換した Markdown を、Quarto の相互参照と数式ラベルの形に整える。
 * 変換できずに残った TikZ などの環境は原文のまま残し、場所をメモで知らせる。
 */
export function normalizeLatex(source: string): { text: string; notes: Draft['notes'] } {
  const notes: Draft['notes'] = []
  let text = source
    // {#fig:foo}, {#tbl:bar}, {#sec:baz}, {#eq:qux} を Quarto のハイフン形式にする。
    .replace(/\{#(fig|tbl|sec|eq|thm|def|lem|prp|cor|exm|exr|alg):([\w-]+)([^}]*)\}/g, '{#$1-$2$3}')
    // \eqref{eq:foo}, \ref{fig:foo} を Quarto の @eq-foo, @fig-foo にする。
    .replace(/\\(?:eq)?ref\{(fig|tbl|sec|eq|thm|def|lem|prp|cor|exm|exr|alg):([\w-]+)\}/g, '@$1-$2')
    .replace(/\\(?:eq)?ref\{(fig|tbl|sec|eq|thm|def|lem|prp|cor|exm|exr|alg)-([\w-]+)\}/g, '@$1-$2')
    // \begin{equation}...\label{eq:foo}\end{equation} を $$ ... $$ {#eq-foo} にする。
    .replace(/\$\$\s*\\begin\{equation\}([\s\S]*?)\\end\{equation\}\s*\$\$/g, (_, inner: string) => {
      let label = ''
      const cleaned = inner.replace(/\\label\{(?:eq[:\-])?([\w-]+)\}/, (_, id: string) => {
        label = ` {#eq-${id}}`
        return ''
      })
      return `$$\n${cleaned.trim()}\n$$${label}`
    })
  // 変換できなかった LaTeX 環境（tikzpicture など）があれば、原文を残しつつメモで知らせる。
  for (const m of text.matchAll(/\\begin\{(tikzpicture|circuitikz|chemfig|pgfplots)\}[\s\S]*?\\end\{\1\}/g)) {
    notes.push({ exact: m[0].slice(0, 40), body: t('LaTeX の {env} 環境は変換せず、そのまま残しました。', { env: m[1] }) })
  }
  return { text, notes }
}

/** 章に分ける。見出しの前に文章があれば、原稿の題かファイル名を題にした章にする。 */
export function draftsOf({ name: file, kind, text: raw, commented }: Taken, ja: boolean): Draft[] {
  const front = kind === 'text' ? null : frontOf(raw)
  const body = front ? [front.abstract, front.rest].filter(Boolean).join('\n\n') : raw
  const lifted = commented ? liftComments(body) : { text: body, notes: [] }
  const normalized = kind === 'markdown' ? normalizeLatex(lifted.text) : { text: lifted.text, notes: [] }
  const text = normalized.text
  const notes = [...lifted.notes, ...normalized.notes]
  // 見出しのない原稿は、題のスタイルの段落を章の題にする。それもなければファイル名。
  const name = (front?.title && bare(commented ? liftComments(front.title).text : front.title)) || file
  let blocks = kind === 'text' ? blocksOf(text, ja) : (parse(ja ? fromAozora(text) : text).doc.content ?? []).filter((n) => n.type !== 'frontmatter')
  // Word では、章の題が見出しになっていないことが多い。
  if (!blocks.some((b) => b.type === 'heading'))
    blocks = blocks.map((b) => {
      const said = b.type === 'paragraph' ? (b.content ?? []).map((c) => (c.type === 'text' ? c.text : '\0')).join('').trim() : ''
      return said && HEAD.test(said) ? { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: said }] } : b
    })
  // いちばん大きい見出しを、章の題にする。
  const top = Math.min(...blocks.filter((b) => b.type === 'heading').map((b) => Number(b.attrs!.level)))
  if (Number.isFinite(top) && top > 1) blocks = blocks.map((b) => (b.type === 'heading' ? { ...b, attrs: { ...b.attrs, level: Number(b.attrs!.level) - top + 1 } } : b))
  const groups: Json[][] = []
  for (const b of blocks) {
    if (b.type === 'heading' && b.attrs!.level === 1) groups.push([b])
    else if (groups.length) groups.at(-1)!.push(b)
    else groups.push([{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: name }] }, b])
  }
  // Word の目次は、章として取り込まない。
  const contents = /^(?:\u76ee\u6b21|(?:table of )?contents)$/i
  const kept = groups.filter((g) => !contents.test((g[0].content ?? []).map((c) => c.text ?? '').join('').trim()))
  const waiting = [...notes]
  const drafts = kept.map((g): Draft => {
    const doc = schema.nodeFromJSON({ type: 'doc', content: g })
    const said = doc.textBetween(0, doc.content.size, '\n')
    // コメントは原稿の順に並んでいる。付いていた文のある章に渡す。
    const mine = waiting.filter((n) => n.exact && said.includes(n.exact))
    mine.forEach((n) => waiting.splice(waiting.indexOf(n), 1))
    return { notes: mine, title: doc.firstChild!.textContent || name, qmd: `${toQmd(doc).trimEnd()}\n`, size: lengthOf(doc) - [...doc.firstChild!.textContent.replace(/\s/g, '')].length }
  })
  // 付いていた文が見つからないものも捨てず、初めの章に付ける。
  drafts[0]?.notes.push(...waiting.map((n) => ({ ...n, exact: '' })))
  return drafts
}

/** 本にまだない、章のファイル名。 */
export function freeNames(count: number, taken: Iterable<string>): string[] {
  const used = new Set(taken)
  const out: string[] = []
  for (let n = 1; out.length < count; n++) {
    const path = `chapters/chapter-${n}.qmd`
    if (!used.has(path)) out.push(path)
  }
  return out
}
