import type { Node } from '@tiptap/pm/model'
import { flatten, rangeIn } from '../editor/flatten'
import { splitOptions } from '../editor/render'
import { refs } from '../editor/render'
import { inBook } from '../i18n'
import { divLabel, refKind } from '../qmd/attrs'
import { glossOf } from '../qmd/ruby'
import { parseCite } from '../qmd/markdown'
import { sentences } from '../qmd/sentences'
import { words } from './words'

/** 本の言語で、数式を読み下す。 */
export function readMath(tex: string): string {
  const w = words()
  let i = 0
  const group = (): string => {
    while (tex[i] === ' ') i++
    if (tex[i] === '{') {
      i++
      const inner = run('}')
      i++
      return inner
    }
    return one()
  }
  const one = (): string => {
    const ch = tex[i]
    if (ch === undefined) return ''
    if (ch === '\\') {
      const name = /^\\([a-zA-Z]+|.)/.exec(tex.slice(i))?.[1] ?? ''
      i += 1 + name.length
      if (/^[dt]?frac$/.test(name)) {
        const top = group()
        return w.over(top, group())
      }
      if (name === 'sqrt') return w.root(group())
      if (/^(text|mathrm|mathit|mathbf|mathsf|mathcal|mathbb|operatorname|textbf|mathtt|textsc|textit)$/.test(name)) return group()
      if (/^(left|right|big|Big|quad|qquad|limits|displaystyle|,|;|:|!| |\\)$/.test(name)) return ''
      return w.names[name] ?? (name.length > 1 ? name : '')
    }
    i++
    if (ch === '{') {
      const inner = run('}')
      i++
      return inner
    }
    if (ch === '^') {
      const sup = group().trim()
      return sup === w.prime || sup === '' ? sup : w.power(sup)
    }
    if (ch === '_') return group()
    if (ch in w.signs) return w.signs[ch]
    if (/\d/.test(ch)) {
      const rest = /^[\d.,]*/.exec(tex.slice(i))![0].replace(/[.,]+$/, '')
      i += rest.length
      return ch + rest
    }
    if (/[(),;:[\]&~]/.test(ch)) return '、'
    return ch === ' ' || ch === '\n' ? '' : ch
  }
  const run = (stop?: string): string => {
    const out: string[] = []
    while (i < tex.length && tex[i] !== stop) out.push(one())
    return out.filter(Boolean).join(' ')
  }
  return run()
    .replace(/\s*、[\s、]*/g, '、')
    .replace(/^、|、$/g, '')
    .replaceAll('、', w.comma)
    .replace(/\s+/g, ' ')
    .trim()
}

function leaf(node: Node): string {
  switch (node.type.name) {
    case 'mathInline':
    case 'mathBlock':
      return ` ${readMath(node.attrs.tex)} `
    case 'cite':
      // 文献は読まない。定理などの参照は名前で読む。
      return parseCite(node.attrs.raw)
        .items.filter((i) => refKind(i.key))
        .map((i) => {
          const title = refs.labels.get(i.key)?.title
          return title ? `${refKind(i.key)}${words().comma}${title}${words().comma}` : refKind(i.key)
        })
        .join(words().and)
    case 'rawInline': {
      const gloss = glossOf(node.attrs.raw)
      return gloss ? gloss.reading || gloss.base : ''
    }
    default:
      return ''
  }
}

function readRange(doc: Node, from: number, to: number): string {
  let out = ''
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isText) out += node.text!.slice(Math.max(0, from - pos), to - pos)
    else if (node.isLeaf) out += leaf(node)
  })
  return out.replace(/\s+/g, ' ').trim()
}

export interface Phrase {
  text: string
  from: number
  to: number
}

/** `from` 以降を文ごとに分ける。コードと原文ブロックは飛ばす。 */
export function phrases(doc: Node, from = 0, to = doc.content.size, dictionary: Record<string, string> = {}): Phrase[] {
  const out: Phrase[] = []
  const say = (text: string) => Object.entries(dictionary).reduce((t, [word, yomi]) => t.replaceAll(word, yomi), text)
  doc.descendants((node, pos) => {
    const end = pos + node.nodeSize
    if (end <= from || pos >= to) return false
    switch (node.type.name) {
      case 'frontmatter':
      case 'rawBlock':
      case 'codeBlock':
      case 'horizontalRule':
        return false
      case 'pseudocode': {
        const caption = /\\caption\{([^}]*)\}/.exec(splitOptions(node.attrs.text).body)?.[1]
        out.push({ text: say(`${inBook('擬似コード')}${caption ? words().comma + caption : ''}${words().stop}`), from: pos, to: end })
        return false
      }
      case 'mathBlock':
        out.push({ text: say(readMath(node.attrs.tex)), from: pos, to: end })
        return false
      case 'div': {
        const { name, kind } = divLabel(node.attrs.attrs)
        if (kind !== 'other' && pos >= from) out.push({ text: `${name}${words().stop}`, from: pos, to: end })
        return true
      }
    }
    if (!node.isTextblock) return true
    const flat = flatten(node, pos)
    for (const s of sentences(flat.text)) {
      const whole = rangeIn(flat, s.from, s.to)!
      if (whole.to <= from || whole.from >= to) continue
      const range = { from: Math.max(whole.from, from), to: Math.min(whole.to, to) }
      const text = readRange(doc, range.from, range.to)
      if (/[\p{L}\p{N}]/u.test(text)) out.push({ text: say(text), ...range })
    }
    return false
  })
  return out
}
