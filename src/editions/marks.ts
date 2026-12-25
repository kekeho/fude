/**
 * 訳の原稿に残す目印 `<!-- src:… -->`。訳した原文の要約（ハッシュ）で、翻訳の道具が「どの原文を訳したものか」を知るのに使う。
 * fude は、対応を自分のメタデータに持つので、目印を必要としない。もう入っている原稿でだけ、読んで手がかりにし、訳したら書き直す。
 */
import { sha256 } from './sha256'

const MARK = /^<!-- src:(\S+) -->$/
/** 目印のブロックなら、その中身。まだ訳していないものは `untranslated`。 */
export const markOf = (text: string): string | null => MARK.exec(text.trim())?.[1] ?? null
export const markText = (digest: string) => `<!-- src:${digest} -->`
export const UNTRANSLATED = 'untranslated'

const digest = (block: string) => sha256(block.trim().replace(/\s+/g, ' ')).slice(0, 12)

const FENCE = /^(:{3,})[ \t]*(.*?)[ \t]*:*[ \t]*$/
/** 原文の1つのブロックを、空行で分けた単位ごとの要約。囲みやコードの中では分けない。 */
export function digests(src: string): string[] {
  const out: string[] = []
  let now: string[] = []
  let depth = 0
  let code = ''
  const lines = [...src.split('\n'), '']
  lines.forEach((line, i) => {
    // 表の説明（`: …`）は、表と離さない。
    if (now.length && !line.trim() && lines.slice(i).find((x) => x.trim())?.startsWith(': ')) return void now.push('')
    if (!line.trim() && depth <= 0 && !code) {
      if (now.length) out.push(digest(now.join('\n')))
      now = []
      return
    }
    now.push(line.trimEnd())
    const open = /^(`{3,})/.exec(line)?.[1]
    const fence = FENCE.exec(line)
    if (code) code = line.trimEnd() === code ? '' : code
    else if (open) code = open
    else if (fence) depth += fence[2] ? 1 : -1
  })
  if (now.length) out.push(digest(now.join('\n')))
  return out
}
