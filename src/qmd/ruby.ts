/**
 * ルビと圏点。Pandoc には決まった書き方がないので、原稿では属性つきの文字として書き、
 * 本に置くフィルター（fude-ruby.lua）が、PDF・Web・EPUB・Word のルビと圏点にする。
 */
import { parse } from 'yaml'
import FILTER from './fude-ruby.lua?raw'

export { FILTER }
export const RUBY_FILES = { lua: '_filters/fude-ruby.lua', yml: '_filters/fude-ruby.yml' } as const
export const RUBY_YML = `# fude が作ったファイルです。ルビと圏点を書き出すために使います。 (Made by fude. Used to export ruby text and emphasis dots.)
filters:
  - ${RUBY_FILES.lua}
`

/** 中に書式や参照のあるものは、ソースのまま直してもらう。 */
const PLAIN = String.raw`(?:[^[\]{}*_\`$\\@<>^~"]|\\[!-/:-@[-\`{-~])*`
const RUBY = new RegExp(String.raw`^\[(${PLAIN})\]\{ruby="([^"{}]*)"\}$`)
const KENTEN = new RegExp(String.raw`^\[(${PLAIN})\]\{\.kenten\}$`)

export interface Gloss {
  base: string
  /** ルビの読み。圏点なら null。 */
  reading: string | null
}
const open = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1')
export function glossOf(raw: string): Gloss | null {
  const ruby = RUBY.exec(raw)
  if (ruby) return { base: open(ruby[1]), reading: ruby[2] }
  const dots = KENTEN.exec(raw)
  return dots ? { base: open(dots[1]), reading: null } : null
}
/** 原稿に書く形。読みに使えない文字（引用符と波括弧）は落とす。 */
export const writeGloss = ({ base, reading }: Gloss): string => `[${base.replace(/\s+/g, ' ').replace(/[[\]{}*_`$\\@<>^~"]/g, '\\$&')}]${reading === null ? '{.kenten}' : `{ruby="${reading.replace(/["{}\s]+/g, (s) => (/^\s+$/.test(s) ? ' ' : ''))}"}`}`

/** 書き出しに、フィルターが要る原稿か。 */
export const usesGloss = (qmd: string) => /\]\{(?:ruby="|\.kenten\})/.test(qmd)

/**
 * 小説の投稿サイトや青空文庫の書き方。`｜親文字《よみ》` と `漢字《かな》` はルビ、`《《文》》` は圏点。
 * 読みがかなでない `漢字《…》` は、ふつうの括弧かもしれないので変えない。
 */
// 文字は番号で書く: 《 = 300a、》 = 300b、｜ = ff5c、ー = 30fc、・ = 30fb、々〆ヶ = 3005 3006 30f6
const KANA = String.raw`[\p{Script=Hiragana}\p{Script=Katakana}\u30fc\u30fb]{1,30}`
const HAN = String.raw`[\p{Script=Han}\u3005\u3006\u30f6]{1,12}`
export const AOZORA = new RegExp(String.raw`\u300a\u300a([^\u300a\u300b\n]{1,40})\u300b\u300b|[\uff5c|]([^\uff5c|\u300a\u300b\s]{1,30})\u300a([^\u300a\u300b\n]{1,40})\u300b|(${HAN})\u300a(${KANA})\u300b`, 'u')
export const readAozora = (m: RegExpMatchArray): Gloss => (m[1] ? { base: m[1], reading: null } : { base: m[2] ?? m[4], reading: m[3] ?? m[5] })
/** コードの中は、書いてあるとおりに残す。 */
export const fromAozora = (text: string) =>
  text
    .split(/(^(`{3,}|~{3,})[\s\S]*?^\2[^\n]*$|(`+)(?!`)[\s\S]*?[^`]\3(?!`))/m)
    // 分けたときに挟まる、囲みの記号だけの切れ端は捨てる。
    .filter((_, i) => i % 4 < 2)
    .map((part, i) => (i % 2 ? part : (part ?? '').replace(new RegExp(AOZORA.source, 'gu'), (...m) => writeGloss(readAozora(m as unknown as RegExpMatchArray)))))
    .join('')

/** 自分でルビのフィルターを組み込んでいる本か。書名などに「Ruby」とあるだけの本と間違えないよう、`filters` だけを見る。 */
export function ownGloss(quarto: string): boolean {
  try {
    const y = parse(quarto) as { filters?: unknown; format?: Record<string, unknown> } | null
    const of = (x: unknown) => [(x as { filters?: unknown } | null)?.filters].flat().map((f) => (typeof f === 'string' ? f : ((f as { path?: unknown } | null)?.path ?? '')))
    return [...of(y), ...Object.values(y?.format ?? {}).flatMap(of)].some((f) => /ruby|furigana/i.test(String(f)))
  } catch {
    return false
  }
}
