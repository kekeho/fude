/** 東アジアの全角文字。pandoc の east_asian_line_breaks が「幅2」とみなす範囲に合わせる。 */
const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF01-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u

export const isWide = (ch: string | undefined) => !!ch && WIDE.test(ch)

/** 段落の中の改行を、出力と同じように読む。全角どうしの間なら消え、それ以外は空白になる。 */
export const softbreakAs = (before: string | undefined, after: string | undefined) =>
  isWide(before) && isWide(after) ? '' : ' '

/** 位置 i から前後の1文字（サロゲートペアは2単位）を取る。 */
export const charBefore = (s: string, i: number) => {
  if (i <= 0) return undefined
  const low = s.charCodeAt(i - 1)
  return low >= 0xdc00 && low <= 0xdfff && i > 1 ? s.slice(i - 2, i) : s[i - 1]
}
export const charAfter = (s: string, i: number) => {
  const cp = s.codePointAt(i)
  return cp === undefined ? undefined : String.fromCodePoint(cp)
}
