import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Node } from '@tiptap/pm/model'
import { DRAFT_NAMES } from '../book'
import { nodeHtml, qmdHtml } from '../editor/render'
import { parseAttrs } from '../qmd/attrs'
import { guess } from '../editor/near'
import { blockAt } from '../editor/flatten'
import { fillImages, useDesk, useGrowing } from './hooks'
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

/** 横に出す章を選ぶ。`beside` は、その隣に出している章。 */
export function Choose({ path, set, beside }: { path: string; set: (path: string) => void; beside: string }) {
  const desk = useDesk()
  const { project } = desk
  const number = project.numbers()
  const twin = twinOf(desk, beside)
  return (
    <>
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
    </>
  )
}
export const Tate = ({ on, set }: { on: boolean; set: (on: boolean) => void }) =>
  getBookLang() === 'ja' && (
    <button type="button" className={`btn is-small${on ? ' is-on' : ''}`} aria-pressed={on} title={t('仕上がりのように、縦書きで表示')} onClick={() => set(!on)}>
      {t('縦書き')}
    </button>
  )

type Span = { left: number; right: number }
/** 縦書きで、書いている所を見せるために送る量。もう見えていれば 0。段落 `block` が枠に収まるなら全体を、収まらないなら、書いている行 `line` を見せる。 */
export function follow(block: Span, view: Span, line: () => Span | null): number {
  const edge = 24
  const room = view.right - view.left - 2 * edge
  // 長い段落の端に合わせると、送るたびに、頭と終わりを行き来する。
  // 題のない図のように字がなければ、段落の頭を見せる。
  const show = block.right - block.left <= room ? block : (line() ?? { left: block.right - 2 * edge, right: block.right })
  // 続きが見えるように、端から少し離して止める。
  const gap = edge + Math.min((view.right - view.left) / 3, Math.max(0, room - (show.right - show.left)))
  if (show.left < view.left + edge) return show.left - view.left - gap
  if (show.right > view.right - edge) return show.right - view.right + gap
  return 0
}
/** 縦書きに描いた段落 `el` の中で、`node` の頭から `offset` までの続きがある行。そこまでを同じように描き、その字数で探す。 */
function lineAt(el: Element, node: Node, offset: number): Span | null {
  const head = document.createElement('template')
  head.innerHTML = nodeHtml(node.cut(0, Math.max(0, Math.min(offset, node.content.size))))
  let left = head.content.textContent!.length
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let last: DOMRect | null = null
  while (walk.nextNode()) {
    const text = walk.currentNode as Text
    const range = document.createRange()
    range.setStart(text, Math.max(0, Math.min(left, text.length) - 1))
    range.setEnd(text, Math.max(Math.min(left, text.length), Math.min(1, text.length)))
    const box = range.getBoundingClientRect()
    // 読み上げ用の、見えない字は飛ばす。
    if (box.width > 1 && box.height > 1) last = box
    if ((left -= text.length) <= 0 && last) break
  }
  return last
}

/** 書いている章の横に、読むだけの形で出す章。縦書き、書いている章そのもの、iPhone で使う。ほかは、右でも書ける `SplitPane`。 */
export function ChapterPane({ path, set, tate, setTate }: { path: string; set: (path: string) => void; tate: boolean; setTate: (on: boolean) => void }) {
  const desk = useDesk()
  const { project } = desk
  const chapter = project.chapters.get(path)
  const box = useRef<HTMLDivElement>(null)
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
  // 打っているあいだは測らない。縦書きの画面が合ってから、書いている所へ送る。
  const at = useRested(now ? selection.from : -1, path, vertical ? REST : 0)
  useEffect(() => {
    const [el, view] = [here && box.current?.querySelector(`[data-block="${here}"]`), box.current]
    if (!el || !view || !vertical) return
    const by = follow(el.getBoundingClientRect(), view.getBoundingClientRect(), () => lineAt(el, now!.node, at - now!.pos - 1))
    if (by) view.scrollLeft += by
  }, [here, at, nodes, vertical, reach])
  // 参照の題が変わったときだけ、組み直す。
  const stamp = useMemo(() => [...project.labels.values()].map((l) => `${l.label} ${l.title}`).join('\n'), [project.version])
  // 書いている段落のまわりから描き、残りは画面に出たあとで足す。
  const center = Math.max(0, nodes.findIndex((n) => n.attrs.bid === here))
  const swap = () => {
    const here = desk.path
    desk.open(path)
    set(here)
  }
  const frame = (body: ReactNode) => (vertical ? <div className="body is-tate">{body}</div> : body)
  return (
    <section className="pane chapter-pane" aria-label={t('横に表示した章')}>
      <header>
        <Choose path={path} set={set} beside={desk.path} />
        <Tate on={tate} set={setTate} />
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
