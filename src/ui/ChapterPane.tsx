import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Node } from '@tiptap/pm/model'
import { DRAFT_NAMES } from '../book'
import { nodeHtml, qmdHtml } from '../editor/render'
import { parseAttrs } from '../qmd/attrs'
import { guess } from '../editor/near'
import { blockAt } from '../editor/flatten'
import { fillImages, useDesk, useGrowing, useStored } from './hooks'
import { Icon } from './icons'
import { getBookLang, t } from '../i18n'
import { upright } from '../tate'

/** 縦書きで、1字下げる段落か。会話文と、もう空けてある段落は下げない。 */
const indented = (node: Node) => node.type.name === 'paragraph' && !/^[\s\u3000\u300c\u300e\uff08\u3008\u300a\u3010\u2015\u2014]/.test(node.textBetween(0, Math.min(node.content.size, 4), '', 'x'))

/** 全角空白のあとにかぎ括弧がある段落。書き出すときと同じように、行の頭から出す。 */
const outdented = (node: Node) => node.type.name === 'paragraph' && /^\u3000[\u300c\u300e\uff08\u3008\u300a\u3010\u2015\u2014]/.test(node.textContent)

/** 段落1つ。書き換えていない段落は、組み直さない。 */
const Block = memo(function Block({ node, vertical, drawn }: { node: Node; stamp: string; vertical: boolean; drawn: boolean }) {
  // まだ描かない段落は、見積もった高さの場所だけを取る。
  const html = drawn ? nodeHtml(node) : ''
  return <div className="reading" data-block={node.attrs.bid} dangerouslySetInnerHTML={{ __html: vertical ? upright(html) : html }} />
})

/** もう一方の周の章。案内（`tofirst`、`tosecond`）の相手から決める。 */
export function twinOf(desk: ReturnType<typeof useDesk>, path: string): string | null {
  const { project } = desk
  let twin: string | null = null
  project.chapter(path)?.doc.forEach((n) => {
    if (twin || n.type.name !== 'div') return
    const { classes, values } = parseAttrs(n.attrs.attrs)
    const at = values.to && project.labels.get(values.to)
    if (at && at.path !== path && classes.some((c) => c === 'tofirst' || c === 'tosecond')) twin = at.path
  })
  return twin
}

/** 縦書きは組むのに時間がかかる。打っているあいだは待ち、手が止まってから合わせる。`key`（章）が替わったら、待たない。 */
const REST = 250
function useRested<T>(value: T, key: string, ms: number): T {
  const [rested, setRested] = useState({ key, value })
  if (rested.key !== key) setRested({ key, value })
  useEffect(() => {
    if (!ms) return setRested({ key, value })
    const timer = setTimeout(() => setRested({ key, value }), ms)
    return () => clearTimeout(timer)
  }, [value, key, ms])
  return ms && rested.key === key ? rested.value : value
}

/**
 * 縦書きで、書いている所を見せるために送る量。もう見えていれば 0。
 * 段落が枠に収まるなら全体を、収まらないなら、`part`（段落の頭からの割合）の所を見せる。段落の端に合わせると、長い段落では、送るたびに頭と終わりを行き来する。
 */
export function follow(block: { left: number; right: number }, view: { left: number; right: number }, part: number): number {
  const edge = 24
  const room = view.right - view.left - 2 * edge
  const fits = block.right - block.left <= room
  const at = block.right - (block.right - block.left) * part
  const [left, right] = fits ? [block.left, block.right] : [at - edge, at + edge]
  // 続きが見えるように、端から少し離して止める。
  const gap = edge + Math.min((view.right - view.left) / 3, Math.max(0, room - (right - left)))
  if (left < view.left + edge) return left - view.left - gap
  if (right > view.right - edge) return right - view.right + gap
  return 0
}

/**
 * 段落 `bid` の中で、`pos` がどのあたりにあるか（0〜1）。書いている側の画面で、行の位置から測る。
 * 文字数では測れない。数式やルビは、1つで何字分もの場所を取る。
 */
function partOf(desk: ReturnType<typeof useDesk>, bid: string, pos: number): number {
  const box = desk.blockElement(bid)?.getBoundingClientRect()
  if (!box?.height || !box.width || pos > desk.state.doc.content.size) return 0
  const { top, bottom, left } = desk.view.coordsAtPos(pos)
  const line = parseFloat(getComputedStyle(desk.view.dom).lineHeight) || bottom - top
  const row = Math.floor(((top + bottom) / 2 - box.top) / line)
  const along = Math.max(0, Math.min(1, (left - box.left) / box.width))
  return Math.max(0, Math.min(1, ((row + along) * line) / box.height))
}

/** 書いている章の横に、別の章を読むだけの形で出す。 */
export function ChapterPane({ path, set }: { path: string; set: (path: string) => void }) {
  const desk = useDesk()
  const { project } = desk
  const chapter = project.chapters.get(path)
  const box = useRef<HTMLDivElement>(null)
  const [tate, setTate] = useStored('beside:tate', false)
  const vertical = tate && getBookLang() === 'ja'
  // 書いている章そのものを映しているときは、章を移ったら付いていく。
  const last = useRef(desk.path)
  useEffect(() => {
    if (last.current !== desk.path && last.current === path && vertical) set(desk.path)
    last.current = desk.path
  }, [desk.path])
  // 打つたびに組み直すと重いので、手が空いたときに合わせる。
  const doc = useDeferredValue(useRested(chapter?.doc, path, vertical && path === desk.path ? REST : 0))
  const nodes = useMemo(() => {
    const out: Node[] = []
    doc?.forEach((n) => void (n.type.name !== 'frontmatter' && (n.type.name !== 'paragraph' || n.content.size) && out.push(n)))
    return out
  }, [doc])
  const reach = useGrowing(nodes.length, `${path}${vertical}`, 14, 40)
  useEffect(() => fillImages(box.current, (src) => desk.image(src, path)), [desk, path, nodes, vertical, reach])
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollLeft = 0
  }, [path, vertical])
  // 書いている段落が、いつも見えるようにする。
  const { selection } = desk.state
  const now = path === desk.path ? blockAt(desk.state.doc, selection.from) : null
  const here = now?.node.attrs.bid
  const at = now ? selection.from : -1
  useEffect(() => {
    const [el, view] = [here && box.current?.querySelector(`[data-block="${here}"]`), box.current]
    if (!el || !view || !vertical) return
    const by = follow(el.getBoundingClientRect(), view.getBoundingClientRect(), partOf(desk, here!, at))
    if (by) view.scrollLeft += by
  }, [here, at, nodes, vertical, reach])
  // 参照の題が変わったときだけ、組み直す。
  const stamp = useMemo(() => [...project.labels.values()].map((l) => `${l.label} ${l.title}`).join('\n'), [project.version])
  // 書いている段落のまわりから描き、残りは画面に出たあとで足す。
  const center = Math.max(0, nodes.findIndex((n) => n.attrs.bid === here))
  const twin = twinOf(desk, desk.path)
  const number = project.numbers()
  const swap = () => {
    const here = desk.path
    desk.open(path)
    set(here)
  }
  const frame = (body: ReactNode) => (vertical ? <div className="body is-tate">{body}</div> : body)
  return (
    <section className="pane chapter-pane" aria-label={t('横に表示した章')}>
      <header>
        <select aria-label={t('横に表示する章')} value={path} onChange={(e) => set(e.target.value)}>
          {project.shelf.map((p) => (
            <option key={p} value={p}>
              {[number.get(p), project.title(p)].filter(Boolean).join(' ')}
            </option>
          ))}
        </select>
        {twin && twin !== path && (
          <button type="button" className="btn is-small" title={t('いま書いている章と対になる章（案内の相手）を表示')} onClick={() => set(twin)}>
            {t('対の章')}
          </button>
        )}
        {getBookLang() === 'ja' && (
          <button type="button" className={`btn is-small${tate ? ' is-on' : ''}`} aria-pressed={tate} title={t('仕上がりのように、縦書きで表示')} onClick={() => setTate(!tate)}>
            {t('縦書き')}
          </button>
        )}
        <button type="button" className="icon is-small" aria-label={t('左右を入れ替える')} title={t('左右を入れ替える')} disabled={path === desk.path} onClick={swap}>
          <Icon name="swap" />
        </button>
      </header>
      {frame(<div
        ref={box}
        className={vertical ? 'is-vertical' : 'body'}
        onDoubleClick={(e) => {
          const block = (e.target as HTMLElement).closest<HTMLElement>('[data-block]')?.dataset.block
          if (block) desk.reveal(path, { block, quote: null })
        }}
        onClick={(e) => {
          const label = (e.target as HTMLElement).closest<HTMLElement>('[data-ref]')?.dataset.ref
          const to = label && project.labels.get(label)
          if (!to) return
          if (to.path !== path) set(to.path)
          requestAnimationFrame(() => box.current?.querySelector(`[data-block="${to.block}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
        }}
      >
        {nodes.map((node, i) => {
          const notes = chapter!.sidecar.notes.filter((n) => n.kind && !n.done && n.block === node.attrs.bid)
          return (
            <div key={node.attrs.bid ?? node.textContent} style={{ containIntrinsicBlockSize: `auto ${Math.round(vertical ? guess(node, 17, 2.05, 38) : guess(node, 15, 1.95, 28))}px` }} className={node.type.name === 'heading' ? `is-h${node.attrs.level}` : `${indented(node) ? 'is-in' : outdented(node) ? 'is-out' : ''}${node.attrs.bid === here ? ' is-now' : ''}`}>
              <Block node={node} stamp={stamp} vertical={vertical} drawn={reach >= nodes.length || Math.abs(i - center) <= reach} />
              {notes.map((n) => (
                <div key={n.id} className="plan-note">
                  <small>{t(DRAFT_NAMES[n.kind!])}</small>
                  <div dangerouslySetInnerHTML={{ __html: qmdHtml(n.body) }} />
                </div>
              ))}
            </div>
          )
        })}
      </div>)}
    </section>
  )
}
