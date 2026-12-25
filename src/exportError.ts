import type { Node } from '@tiptap/pm/model'
import { t } from './i18n'
import type { Project } from './project'
import { blockQmd } from './qmd/serialize'

export interface Trouble {
  /** 何が起きたか。よくある間違いでなければ null。 */
  said: string | null
  place: { path: string; block: string } | null
}

/** 比べるときに要らない違い（空白と、数式の囲み方）を落とす。 */
const bare = (s: string) => s.replace(/\\[()[\]]|\$|\s|\u{10ffff}/gu, '')

/** 波括弧の数が合っているか。`\{` は数えない。 */
const balanced = (tex: string) => {
  let depth = 0
  for (const [c] of tex.replace(/\\[\s\S]/g, '').matchAll(/[{}]/g)) if ((depth += c === '{' ? 1 : -1) < 0) return false
  return !depth
}

/** 書き出しの失敗を読み解き、もとになった段落を探す。TeX は「行番号と、つまずいた所までの文」を残す。 */
export function explain(project: Project, why: string): Trouble {
  // `l.195 値は\(\foobar` の行。つまずいたのは、この行の終わり。
  const line = /^l\.\d+ (.*)$/m.exec(why)?.[1].replace(/^\.{3}/, '') ?? ''
  const command = /(\\[A-Za-z@]+)\s*$/.exec(line)?.[1]
  const environment = /Environment (\S+) undefined/.exec(why)?.[1]
  const braces = /File ended while scanning|Runaway argument|Missing [{}] inserted|Extra \}|Paragraph ended before/.test(why)
  const said = /Undefined control sequence/.test(why) && command
    ? t('{x} という命令は使えません。つづりを確かめてください。', { x: command })
    : environment
      ? t('{x} という環境は使えません。つづりを確かめてください。', { x: environment })
      : /Double (sub|super)script/.test(why)
        ? t('数式の中で、添字が2つ続いています。a_{b_c} のように、波括弧でまとめてください。')
        : /Misplaced alignment tab/.test(why)
          ? t('数式の中の & は、aligned などの環境の中でだけ使えます。')
          : /Missing \$ inserted/.test(why)
            ? t('数式の外で、数式の記号が使われています。$ で囲んでください。')
            : braces
              ? t('数式の中で、波括弧の数が合っていません。')
              : null

  const blocks: { path: string; block: string; src: string; node: Node }[] = []
  for (const path of project.book) {
    const { doc, opened } = project.chapter(path)
    doc.descendants((node) => {
      if (!node.attrs.bid || node.type.name === 'frontmatter' || !(node.isTextblock || node.isLeaf)) return
      blocks.push({ path, block: node.attrs.bid, src: bare(blockQmd(node, opened.source)), node })
    })
  }
  const at = (b: (typeof blocks)[number] | undefined) => b && { path: b.path, block: b.block }
  if (braces) {
    const broken = blocks.find(({ node }) => {
      if (node.type.name === 'mathBlock') return !balanced(node.attrs.tex)
      let bad = false
      node.descendants((n) => void (bad ||= n.type.name === 'mathInline' && !balanced(n.attrs.tex)))
      return bad
    })
    return { said, place: at(broken) ?? null }
  }
  // つまずいた所までの文が、いちばん長く重なる段落。
  const want = bare(line)
  let best: { b: (typeof blocks)[number]; length: number } | null = null
  // 短い断片は、どこにでもある。式の中だけで、行がまるごと合うものを探す。
  const short = want.length < 3
  const least = command ? bare(command).length : short ? want.length : 3
  for (const b of blocks)
    for (let n = Math.min(want.length, 60); (!short || b.node.type.name === 'mathBlock') && n >= Math.max(least, 1) && n > (best?.length ?? 0); n--)
      if (b.src.includes(want.slice(-n))) {
        best = { b, length: n }
        break
      }
  return { said, place: at(best?.b) ?? null }
}
