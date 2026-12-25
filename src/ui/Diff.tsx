import type { ReactNode } from 'react'
import { qmdInlineHtml } from '../editor/render'
import type { Change } from '../history/compare'
import { legible, type Piece } from '../history/diff'
import { isWide } from '../qmd/chars'
import { t } from '../i18n'

/** 文章として組んで見せるもの。数式や表などは、原文のまま見せる。 */
const PROSE = ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote']
export const isProse = (type: string) => PROSE.includes(type)

/** 見出しの記号とラベルは、題だけを読めるように落とす。 */
export const bare = (type: string, src: string) => (type === 'heading' ? src.replace(/^#+\s+/, '').replace(/\s*\{[^{}]*\}\s*$/, '') : src)

/** 1文1行の原稿の改行は、段落の中では見せない。 */
function joined(type: string, text: string, before: string): string {
  if (type !== 'paragraph') return text
  return text.replace(/\s*\n\s*/g, (_, at: number) => (isWide(text[at - 1] ?? before.at(-1) ?? '、') ? '' : ' '))
}

export function Text({ type, text, before = '' }: { type: string; text: string; before?: string }) {
  if (!isProse(type)) return <>{text}</>
  return <span dangerouslySetInnerHTML={{ __html: qmdInlineHtml(joined(type, text, before)) }} />
}

/** 違いを組む。`draw` で、変わった所の見せ方を替えられる。 */
export function Pieces({ type, pieces, draw }: { type: string; pieces: Piece[]; draw?: (p: Piece, body: ReactNode, hunk: number, i: number) => ReactNode }) {
  let hunk = -1
  let before = ''
  return (
    <p className={`composed${isProse(type) ? '' : ' is-raw'}`}>
      {pieces.map((p, i) => {
        if (p.kind !== '=' && (pieces[i - 1]?.kind ?? '=') === '=') hunk++
        const body = <Text type={type} text={p.text} before={before} />
        before = p.text
        if (p.kind === '=') return <span key={i}>{body}</span>
        if (draw) return draw(p, body, hunk, i)
        return p.kind === '-' ? <del key={i}>{body}</del> : <ins key={i}>{body}</ins>
      })}
    </p>
  )
}

const KINDS = { changed: '', new: '追加|変更', gone: '削除|変更', moved: '移動|変更' }

/** 1つの段落の違い。押すと、原稿のその場所へ行く。 */
export function ChangeCard({ change: c, go }: { change: Change; go?: () => void }) {
  const place = [c.section, c.type === 'heading' ? t('見出し') : c.type === 'div' ? t('ブロックの種類') : t('{nth}段落目', { nth: c.nth })].filter(Boolean).join(t('　'))
  const [before, after] = [bare(c.type, c.before), bare(c.type, c.after)]
  // 見出しの記号やラベルだけが変わったときは、原文を見せる。
  const pieces = c.kind === 'moved' ? [{ kind: '=' as const, text: after }] : before === after ? legible(c.before, c.after) : legible(before, after)
  const inner = (
    <>
      <span className="at">
        {place}
        {KINDS[c.kind] && <b>{t(KINDS[c.kind])}</b>}
      </span>
      <Pieces type={c.type} pieces={pieces} />
    </>
  )
  return go ? (
    <button type="button" className="diff" title={t('原稿でこの段落を表示')} onClick={go}>
      {inner}
    </button>
  ) : (
    <div className="diff">{inner}</div>
  )
}
