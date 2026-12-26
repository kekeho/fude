/**
 * 学会や論文誌の公式 TeX テンプレートから `\input{body.tex}` してそのまま使える
 * クリーンな本文 `.tex` 断片・要旨・図・文献一式を書き出す（#50）。
 */
import type { Node } from '@tiptap/pm/model'
import type { Edition } from './editions/edition'
import type { Project } from './project'
import { divLabel, isComment, isTableTwoCol, isTwoCol, parseAttrs, REF_KINDS } from './qmd/attrs'
import { readFrontmatter } from './qmd/frontmatter'
import { parseCite } from './qmd/markdown'
import { resolvePath } from './qmd/paths'
import { expandDerivatives } from './qmd/science'
import { isCovered, readTable, spanAt } from './qmd/table'
import { remember } from './settings'

export interface TexFigure {
  /** プロジェクト内での元の図のパス */
  from: string
  /** `_tex/` からの相対出力パス（例: `figures/spacetime.pdf`） */
  to: string
  /** 元のファイルが SVG か */
  isSvg: boolean
}

export interface TexBundle {
  body: string
  abstract: string | null
  packages: string[]
  figures: TexFigure[]
  bibs: string[]
}

const TEX_ESC: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '#': '\\#',
  '$': '\\$',
  '%': '\\%',
  '&': '\\&',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
}
const escapeTex = (s: string) => s.replace(/[\\#$%&_{}~^]/g, (c) => TEX_ESC[c] ?? c)

const HEAD_CMD = ['', '\\section', '\\subsection', '\\subsubsection', '\\paragraph', '\\subparagraph']

function texWidth(raw: string | undefined, wide: boolean): string {
  if (!raw) return wide ? '0.9\\textwidth' : '0.9\\linewidth'
  const pct = /^(\d+(?:\.\d+)?)%$/.exec(raw.trim())
  if (pct) {
    const ratio = Number(pct[1]) / 100
    const unit = wide ? '\\textwidth' : '\\linewidth'
    return `${Number(ratio.toFixed(3))}${unit}`
  }
  return raw.trim()
}

function fileNameOf(path: string): string {
  return path.split('/').at(-1) || 'figure'
}

interface Ctx {
  chapterPath: string
  packages: Set<string>
  figures: Map<string, TexFigure>
  convertSvg: boolean
}

function registerFigure(ctx: Ctx, src: string): string {
  const resolved = resolvePath(ctx.chapterPath, src) ?? src
  const existing = ctx.figures.get(resolved)
  if (existing) return existing.to
  const base = fileNameOf(resolved)
  const isSvg = /\.svg$/i.test(base)
  const outName = isSvg && ctx.convertSvg ? base.replace(/\.svg$/i, '.pdf') : base
  // 同名衝突を避ける
  let candidate = `figures/${outName}`
  const used = new Set([...ctx.figures.values()].map((f) => f.to))
  if (used.has(candidate)) {
    const dot = outName.lastIndexOf('.')
    const stem = dot >= 0 ? outName.slice(0, dot) : outName
    const ext = dot >= 0 ? outName.slice(dot) : ''
    for (let n = 2; used.has(candidate); n++) candidate = `figures/${stem}-${n}${ext}`
  }
  ctx.figures.set(resolved, { from: resolved, to: candidate, isSvg })
  return candidate
}

function renderCite(ctx: Ctx, raw: string): string {
  const parsed = parseCite(raw)
  if (!parsed.items.length) return escapeTex(raw)
  const refs: string[] = []
  const cites: string[] = []
  for (const item of parsed.items) {
    const prefix = /^([a-z]+)-/.exec(item.key)?.[1]
    if (prefix && prefix in REF_KINDS) refs.push(item.key)
    else cites.push(item.key)
  }
  const parts: string[] = []
  if (refs.length) {
    parts.push(
      refs
        .map((k) => {
          if (k.startsWith('eq-')) {
            ctx.packages.add('amsmath')
            return `\\eqref{${k}}`
          }
          return `\\ref{${k}}`
        })
        .join(', '),
    )
  }
  if (cites.length === 1) {
    // 単一引用のページ番号等（例: [@key, p. 3]）があれば \cite[p. 3]{key} とする。
    const loc = /^\[?\s*@[A-Za-z0-9_:.#$%&\-+?<>~/]+,\s*([^\]]+?)\s*\]?$/.exec(raw.trim())?.[1]
    parts.push(loc ? `\\cite[${escapeTex(loc)}]{${cites[0]}}` : `\\cite{${cites[0]}}`)
  } else if (cites.length > 1) {
    parts.push(`\\cite{${cites.join(',')}}`)
  }
  return parts.join(' ')
}

/** 数式内の科学記法を検出し、必要な TeX パッケージを記録する。`\dv`/`\pdv` は `siunitx` との衝突を避けて標準 LaTeX に展開する。 */
function processScienceTex(ctx: Ctx, tex: string): string {
  if (/\\(?:ce|pu)\s*\{/.test(tex)) ctx.packages.add('mhchem')
  if (/\\(?:qty|SI|unit|si|num)\s*[\[{]/.test(tex)) ctx.packages.add('siunitx')
  if (/\\(?:[Bb]ra|[Kk]et|[Bb]raket)\s*\{/.test(tex)) ctx.packages.add('braket')
  return expandDerivatives(tex)
}

function renderInline(ctx: Ctx, node: Node): string {
  if (node.isText) {
    let text = escapeTex(node.text ?? '')
    for (const mark of node.marks) {
      switch (mark.type.name) {
        case 'bold':
          text = `\\textbf{${text}}`
          break
        case 'italic':
          text = `\\emph{${text}}`
          break
        case 'code':
          text = `\\texttt{${text}}`
          break
        case 'strike':
          ctx.packages.add('ulem')
          text = `\\sout{${text}}`
          break
        case 'link': {
          const href = String(mark.attrs.href ?? '')
          ctx.packages.add('hyperref')
          text = href ? `\\href{${href}}{${text}}` : text
          break
        }
      }
    }
    return text
  }
  switch (node.type.name) {
    case 'hardBreak':
      return '\\\\\n'
    case 'mathInline':
      return `$${processScienceTex(ctx, String(node.attrs.tex ?? ''))}$`
    case 'cite':
      return renderCite(ctx, String(node.attrs.raw ?? ''))
    case 'rawInline': {
      const raw = String(node.attrs.raw ?? '')
      const fn = /^\^\[([\s\S]*)\]$/.exec(raw)
      if (fn) return `\\footnote{${escapeTex(fn[1])}}`
      const span = /^\[([^\]]*)\]\{([^}]*)\}$/.exec(raw)
      if (span) return escapeTex(span[1])
      return raw
    }
    default:
      return ''
  }
}

function renderInlines(ctx: Ctx, parent: Node): string {
  let out = ''
  parent.forEach((child) => {
    out += renderInline(ctx, child)
  })
  return out
}

function renderTextWithMath(text: string): string {
  // インライン数式 `$...$` はそのまま残し、通常の文字だけエスケープする。
  let out = ''
  let i = 0
  while (i < text.length) {
    const start = text.indexOf('$', i)
    if (start < 0) {
      out += escapeTex(text.slice(i))
      break
    }
    const end = text.indexOf('$', start + 1)
    if (end < 0) {
      out += escapeTex(text.slice(i))
      break
    }
    out += escapeTex(text.slice(i, start))
    out += text.slice(start, end + 1)
    i = end + 1
  }
  return out
}

/** 表セルやキャプション内の引用（`[@key]`）・インライン数式（`$...$`）・表の注の印（`<sup>a</sup>`）・通常文字を変換する。 */
function renderInlineText(ctx: Ctx, text: string): string {
  const tokens = text.split(/(\$[^$\n]+\$|\[[^\][]*@[^\][]*\]|<sup>[a-zA-Z0-9]+<\/sup>)/g)
  return tokens
    .map((tok, i) => {
      if (i % 2 === 0) return escapeTex(tok)
      if (tok.startsWith('$')) return `$${processScienceTex(ctx, tok.slice(1, -1))}$`
      if (tok.startsWith('<sup>')) return `\\textsuperscript{${tok.slice(5, -6)}}`
      return renderCite(ctx, tok)
    })
    .join('')
}

function renderTable(ctx: Ctx, tableText: string, captionText: string | null): string {
  const table = readTable(tableText)
  if (!table) return ''
  ctx.packages.add('booktabs')
  const cols = table.head.length
  const colChar = (c: number) => (table.aligns[c] === 'right' ? 'r' : table.aligns[c] === 'center' ? 'c' : 'l')
  const spec = table.aligns.map((_, i) => colChar(i)).join('')
  const wide = captionText ? isTableTwoCol(captionText) : false
  const env = wide ? 'table*' : 'table'
  const pos = wide ? '[t]' : '[htbp]'
  const lines: string[] = [`\\begin{${env}}${pos}`, '\\centering']

  if (captionText) {
    const trimmed = captionText.trim().replace(/^(:|Table:)\s*/, '')
    const attrMatch = /\s*\{([^{}]*)\}\s*$/.exec(trimmed)
    const capBody = (attrMatch ? trimmed.slice(0, attrMatch.index) : trimmed).trim()
    const id = attrMatch ? parseAttrs(`{${attrMatch[1]}}`).id : null
    if (capBody) lines.push(`\\caption{${renderInlineText(ctx, capBody)}}`)
    if (id) lines.push(`\\label{${id}}`)
  }

  const renderRow = (cells: string[], r: number) => {
    const out: string[] = []
    for (let c = 0; c < cols; ) {
      if (isCovered(table, r, c)) {
        // 縦結合（multirow）の下段は空セルを1つ出力する。横結合の右側は親セルで消費済み。
        out.push('')
        c++
        continue
      }
      const sp = spanAt(table, r, c)
      let content = renderInlineText(ctx, cells[c] ?? '')
      if (sp.row > 1) {
        ctx.packages.add('multirow')
        content = `\\multirow{${sp.row}}{*}{${content}}`
      }
      if (sp.col > 1) {
        content = `\\multicolumn{${sp.col}}{${colChar(c)}}{${content}}`
      }
      out.push(content)
      c += sp.col
    }
    return `${out.join(' & ')} \\\\`
  }

  lines.push(`\\begin{tabular}{${spec}}`)
  lines.push('\\toprule')
  lines.push(renderRow(table.head, 0))
  lines.push('\\midrule')
  table.rows.forEach((row, i) => lines.push(renderRow(row, i + 1)))
  lines.push('\\bottomrule')
  lines.push('\\end{tabular}')
  if (table.notes?.length) {
    lines.push('\\par\\smallskip\\footnotesize')
    for (const note of table.notes) {
      lines.push(`\\textsuperscript{${escapeTex(note.mark)}} ${renderInlineText(ctx, note.text)}\\\\`)
    }
  }
  lines.push(`\\end{${env}}`)
  return lines.join('\n')
}

function renderFigure(ctx: Ctx, node: Node, forceWide = false, extraId: string | null = null, extraCaption: string | null = null): string {
  ctx.packages.add('graphicx')
  const src = String(node.attrs.src ?? '')
  const attrsRaw = String(node.attrs.attrs ?? '')
  const attrs = parseAttrs(attrsRaw)
  const wide = forceWide || isTwoCol(attrsRaw, 'fig')
  const env = wide ? 'figure*' : 'figure'
  const pos = wide ? '[t]' : '[htbp]'
  const imgPath = src ? registerFigure(ctx, src) : ''
  const width = texWidth(attrs.values.width, wide)
  const caption = extraCaption ?? renderInlines(ctx, node).trim()
  const id = extraId ?? attrs.id

  const lines = [`\\begin{${env}}${pos}`, '\\centering']
  if (imgPath) lines.push(`\\includegraphics[width=${width}]{${imgPath}}`)
  if (caption) lines.push(`\\caption{${caption}}`)
  if (id) lines.push(`\\label{${id}}`)
  lines.push(`\\end{${env}}`)
  return lines.join('\n')
}

function insertLabelAfterCaption(body: string, label: string): string {
  const start = body.indexOf('\\caption{')
  if (start < 0) return body
  let depth = 0
  for (let i = start + '\\caption'.length; i < body.length; i++) {
    if (body[i] === '\\' && i + 1 < body.length) {
      i++
      continue
    }
    if (body[i] === '{') depth++
    else if (body[i] === '}' && --depth === 0) {
      return `${body.slice(0, i + 1)}\\label{${label}}${body.slice(i + 1)}`
    }
  }
  return body
}

function renderPseudocode(ctx: Ctx, raw: string): string {
  ctx.packages.add('algorithm')
  ctx.packages.add('algpseudocode')
  const label = /^#\|\s*label:\s*(\S+)/m.exec(raw)?.[1] ?? null
  const body = raw
    .split('\n')
    .filter((l) => !/^\s*#\|/.test(l))
    .join('\n')
    .trim()
  if (!body) return ''
  if (label && !/\\label\{/.test(body)) return insertLabelAfterCaption(body, label)
  return body
}

function renderBlocks(ctx: Ctx, parent: Node): string[] {
  const out: string[] = []
  const children: Node[] = []
  parent.forEach((c) => children.push(c))

  for (let i = 0; i < children.length; i++) {
    const node = children[i]
    switch (node.type.name) {
      case 'frontmatter':
        break
      case 'heading': {
        const level = Math.min(Math.max(Number(node.attrs.level ?? 1), 1), 5)
        const attrs = parseAttrs(String(node.attrs.attrs ?? ''))
        const star = attrs.classes.includes('unnumbered') ? '*' : ''
        const label = attrs.id ? `\\label{${attrs.id}}` : ''
        out.push(`${HEAD_CMD[level]}${star}{${renderInlines(ctx, node)}}${label}`)
        break
      }
      case 'paragraph': {
        const text = renderInlines(ctx, node).trim()
        if (text) out.push(text)
        break
      }
      case 'mathBlock': {
        const tex = processScienceTex(ctx, String(node.attrs.tex ?? '').trim())
        const id = parseAttrs(String(node.attrs.attrs ?? '')).id
        if (!tex) break
        if (id) {
          ctx.packages.add('amsmath')
          out.push(`\\begin{equation}\\label{${id}}\n${tex}\n\\end{equation}`)
        } else {
          out.push(`\\[\n${tex}\n\\]`)
        }
        break
      }
      case 'figure':
        out.push(renderFigure(ctx, node))
        break
      case 'pseudocode': {
        const code = renderPseudocode(ctx, String(node.attrs.text ?? ''))
        if (code) out.push(code)
        break
      }
      case 'codeBlock': {
        const text = node.textContent
        out.push(`\\begin{verbatim}\n${text}\n\\end{verbatim}`)
        break
      }
      case 'blockquote': {
        const inner = renderBlocks(ctx, node).join('\n\n')
        if (inner) out.push(`\\begin{quote}\n${inner}\n\\end{quote}`)
        break
      }
      case 'bulletList':
      case 'orderedList': {
        const env = node.type.name === 'orderedList' ? 'enumerate' : 'itemize'
        const items: string[] = []
        node.forEach((li) => {
          const inner = renderBlocks(ctx, li).join('\n\n')
          if (inner) items.push(`  \\item ${inner}`)
        })
        if (items.length) out.push(`\\begin{${env}}\n${items.join('\n')}\n\\end{${env}}`)
        break
      }
      case 'rawBlock': {
        const text = String(node.attrs.text ?? '')
        if (isComment(text)) break
        if (readTable(text)) {
          const next = children[i + 1]
          const hasCap = next?.type.name === 'rawBlock' && /^(:|Table:)\s/.test(String(next.attrs.text ?? ''))
          if (hasCap) i++
          out.push(renderTable(ctx, text, hasCap ? String(next.attrs.text ?? '') : null))
        } else if (!/^(:|Table:)\s/.test(text)) {
          out.push(text)
        }
        break
      }
      case 'div': {
        const rawAttrs = String(node.attrs.attrs ?? '')
        const attrs = parseAttrs(rawAttrs)
        const d = divLabel(rawAttrs)
        // 単一の図を含む `::: {#fig-wide fig-env="figure*"}` だけ直接 figure* として出力する。複数図パネルは子要素をそのまま出力する。
        if (attrs.id?.startsWith('fig-') || isTwoCol(rawAttrs, 'fig')) {
          const figNodes: Node[] = []
          const caps: string[] = []
          let otherBlocks = false
          node.forEach((c) => {
            if (c.type.name === 'figure') figNodes.push(c)
            else if (c.type.name === 'paragraph') caps.push(renderInlines(ctx, c).trim())
            else otherBlocks = true
          })
          if (figNodes.length === 1 && !otherBlocks) {
            out.push(renderFigure(ctx, figNodes[0], isTwoCol(rawAttrs, 'fig'), attrs.id, caps.filter(Boolean).join(' ') || null))
            break
          }
        }
        const inner = renderBlocks(ctx, node).join('\n\n')
        if (!inner) break
        const envMap: Record<string, string> = { thm: 'theorem', lem: 'lemma', cor: 'corollary', prp: 'proposition', def: 'definition', proof: 'proof', rem: 'remark' }
        const env = envMap[d.kind]
        if (env) {
          ctx.packages.add('amsthm')
          const label = attrs.id ? `\\label{${attrs.id}}\n` : ''
          out.push(`\\begin{${env}}\n${label}${inner}\n\\end{${env}}`)
        } else {
          out.push(inner)
        }
        break
      }
      case 'horizontalRule':
        out.push('\\par\\noindent\\rule{\\linewidth}{0.4pt}')
        break
    }
  }
  return out
}

/** プロジェクト（選択中の版）から `\input` 用のクリーンな TeX 一式を組み立てる。 */
export function buildTexBundle(project: Project, edition: Edition, convertSvg = true): TexBundle {
  const packages = new Set<string>()
  const figures = new Map<string, TexFigure>()
  const sections: string[] = []
  let abstract: string | null = null

  for (const path of edition.book) {
    const ch = project.chapter(path)
    if (!ch) continue
    if (abstract === null && ch.doc.firstChild?.type.name === 'frontmatter') {
      const fm = readFrontmatter(String(ch.doc.firstChild.attrs.text ?? ''))
      if (fm?.abstract) abstract = renderTextWithMath(fm.abstract)
    }
    const ctx: Ctx = { chapterPath: path, packages, figures, convertSvg }
    const blocks = renderBlocks(ctx, ch.doc)
    if (blocks.length) sections.push(blocks.join('\n\n'))
  }

  const pkgList = [...packages].sort()
  const header = [
    '% Generated by fude — \\input{body.tex} inside your venue LaTeX template.',
    ...(pkgList.length ? [`% Required packages: ${pkgList.map((p) => `\\usepackage{${p}}`).join(', ')}`] : []),
    '',
  ].join('\n')

  const bibs = [...new Set(project.references.map((r) => r.file))]
  return {
    body: `${header}${sections.join('\n\n')}\n`,
    abstract: abstract ? `${abstract}\n` : null,
    packages: pkgList,
    figures: [...figures.values()],
    bibs,
  }
}

async function writeOverwrite(project: Project, path: string, text: string): Promise<void> {
  const existing = await project.backend.readText(path).catch(() => null)
  await project.backend.writeText(path, text, existing)
}

/** `_tex/` フォルダに `body.tex`・`abstract.tex`・図・`.bib` を書き出し、主なファイルパスと失敗した図を返す。 */
export async function writeTexBundle(project: Project, edition: Edition): Promise<{ path: string; failedFigures: string[] }> {
  const canConvertSvg = typeof project.backend.svgToPdf === 'function'
  const bundle = buildTexBundle(project, edition, canConvertSvg)
  const dir = edition.folder ? `_tex/${edition.folder}` : '_tex'

  await writeOverwrite(project, `${dir}/body.tex`, bundle.body)
  // #55: 共著者から戻ってきた TeX の差分を取るため、書き出した時点の本文を端末内に控えておく。
  remember<string>(`texBase:${project.info.path}:${edition.folder}`, '').set(bundle.body)
  if (bundle.abstract) {
    await writeOverwrite(project, `${dir}/abstract.tex`, bundle.abstract)
  } else {
    const oldAbs = await project.backend.readText(`${dir}/abstract.tex`).catch(() => null)
    if (oldAbs !== null && oldAbs !== '') await writeOverwrite(project, `${dir}/abstract.tex`, '')
  }

  const usedBibNames = new Set<string>()
  for (const bib of bundle.bibs) {
    const text = await project.backend.readText(bib).catch(() => null)
    if (text === null) continue
    const base = fileNameOf(bib)
    let destName = base
    if (usedBibNames.has(destName)) {
      const dot = base.lastIndexOf('.')
      const stem = dot >= 0 ? base.slice(0, dot) : base
      const ext = dot >= 0 ? base.slice(dot) : ''
      for (let n = 2; usedBibNames.has(destName); n++) destName = `${stem}-${n}${ext}`
    }
    usedBibNames.add(destName)
    await writeOverwrite(project, `${dir}/${destName}`, text)
  }

  const failedFigures: string[] = []
  for (const fig of bundle.figures) {
    try {
      if (fig.isSvg && canConvertSvg && project.backend.svgToPdf) {
        const svg = await project.backend.readText(fig.from)
        if (svg !== null) {
          const pdf = await project.backend.svgToPdf(svg)
          await project.backend.putFigure(`${dir}/${fig.to}`, pdf)
          continue
        }
      }
      const bytes = await project.backend.readBytes(fig.from)
      await project.backend.putFigure(`${dir}/${fig.to}`, bytes)
    } catch {
      failedFigures.push(fig.from)
    }
  }

  return { path: `${dir}/body.tex`, failedFigures }
}
