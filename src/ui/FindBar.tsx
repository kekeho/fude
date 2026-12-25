import { closeHistory } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { excerpt, findIn, type Hit } from '../editor/find'
import { composing, useDesk } from './hooks'
import { Icon } from './icons'
import { t } from '../i18n'

export interface Finding {
  /** ⌘F を押すたびに増える。 */
  asked: number
  /** ⌘G、⇧⌘G で動いた数。 */
  step: number
  by: 1 | -1
  replace: boolean
  /** 本全体を探す。押したときだけ切り替える。 */
  whole?: boolean
  /** 欄に入れておく文字。 */
  query?: string
}

type Found = Hit & { path: string }
/** 一覧に出す数。これより多いときは、続きの数だけを出す。 */
const LISTED = 400

/** 原稿の中の検索と置換。 */
export function FindBar({ finding, close }: { finding: Finding; close: () => void }) {
  const desk = useDesk()
  const { doc } = desk.state
  const [query, setQuery] = useState(finding.query ?? '')
  const [whole, setWhole] = useState(!!finding.whole)
  const [replacing, setReplacing] = useState(finding.replace)
  const [text, setText] = useState('')
  const [now, setNow] = useState<{ path: string; from: number } | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const start = useRef(desk.state.selection.from)

  const { project } = desk
  const hits = useMemo(() => findIn(doc, query), [doc, query])
  const asked = useDeferredValue(query)
  /** 本全体の、見つかった所。開いている章は、いま書いている文書から探す。 */
  const all = useMemo(
    (): Found[] => (whole ? project.shelf : [desk.path]).flatMap((path) => findIn(path === desk.path ? doc : project.chapter(path).doc, asked).map((h) => ({ ...h, path }))),
    [whole, asked, doc, desk.path, project.version],
  )
  const at = hits.findIndex((h) => now?.path === desk.path && h.from === now.from)
  const order = all.findIndex((h) => now?.path === h.path && h.from === now.from)

  const show = (hit: Hit | undefined, path = desk.path) => {
    if (hit) desk.open(path)
    setNow(hit ? { path, from: hit.from } : null)
    if (hit) desk.lookAt(hit.from)
  }
  const go = (by: 1 | -1) => {
    if (!all.length) return
    if (order >= 0) {
      const next = all[(order + by + all.length) % all.length]
      return show(next, next.path)
    }
    // まだどこも指していなければ、カーソルに近い所から。この章になければ、次の章へ。
    const here = project.order.indexOf(desk.path)
    const place = (h: Found) => project.order.indexOf(h.path) - here || h.from - start.current
    const next = by > 0 ? (all.find((h) => place(h) >= 0) ?? all[0]) : (all.findLast((h) => place(h) < 0) ?? all.at(-1)!)
    show(next, next.path)
  }

  useEffect(() => {
    if (finding.query) setQuery(finding.query)
    field.current?.focus()
    field.current?.select()
    if (finding.replace) setReplacing(true)
    if (finding.whole !== undefined) setWhole(finding.whole)
  }, [finding.asked])
  useEffect(() => void (finding.step && go(finding.by)), [finding.step])
  // 打つそばから、カーソルより後ろの最初の所を見せる。
  useEffect(() => {
    if (query) show(hits.find((h) => h.from >= start.current) ?? hits[0])
  }, [query])

  useEffect(() => {
    if (!CSS.highlights) return
    const low = query.toLowerCase()
    /** 表や参照の中は、画面に出ている文字から探す。出ていなければ、全体を光らせる。 */
    const inside = (h: Hit): Range[] => {
      const dom = desk.view.nodeDOM(h.from)
      if (!dom) return []
      const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT)
      const out: Range[] = []
      while (walker.nextNode()) {
        const node = walker.currentNode as Text
        const text = node.data.toLowerCase()
        for (let i = text.indexOf(low); i >= 0; i = text.indexOf(low, i + low.length)) out.push(new Range()), out.at(-1)!.setStart(node, i), out.at(-1)!.setEnd(node, i + low.length)
      }
      if (out.length) return out
      const all = new Range()
      all.selectNodeContents(dom)
      return [all]
    }
    const ranges = (h: Hit): Range[] => {
      if (!h.plain) return inside(h)
      const r = new Range()
      const [a, b] = [desk.view.domAtPos(h.from), desk.view.domAtPos(h.to)]
      r.setStart(a.node, a.offset)
      r.setEnd(b.node, b.offset)
      return [r]
    }
    const { near } = desk.on
    const stop = near.color(() => {
      if (desk.view.state.doc !== doc) return
      CSS.highlights.set('found', new Highlight(...hits.filter((h) => !near.isFarAt(h.from)).slice(0, 2000).flatMap(ranges)))
      const current = new Highlight(...(at < 0 ? [] : ranges(hits[at])))
      current.priority = 1
      CSS.highlights.set('found-now', current)
    })
    return () => (stop(), ['found', 'found-now'].forEach((name) => CSS.highlights.delete(name)))
  }, [hits, at])

  const done = () => {
    close()
    if (at >= 0) desk.view.dispatch(desk.state.tr.setSelection(TextSelection.near(desk.state.doc.resolve(hits[at].to), -1)))
    desk.focus()
  }
  const replace = () => {
    const hit = hits[at]
    if (!hit) return go(1)
    if (!hit.plain) return desk.say(t('数式や参照の中の文字列は、クリックして開いてから編集してください'))
    desk.view.dispatch(closeHistory(desk.state.tr.insertText(text, hit.from, hit.to)))
    show(findIn(desk.state.doc, query).find((h) => h.from >= hit.from + text.length))
  }
  const replaceAll = () => {
    const plain = hits.filter((h) => h.plain)
    if (!plain.length) return
    const tr = desk.state.tr
    for (const h of plain.toReversed()) tr.insertText(text, h.from, h.to)
    desk.view.dispatch(closeHistory(tr))
    const left = hits.length - plain.length
    desk.sayUndoable(left ? t('この章の{n}か所を置換しました（数式や参照の中の{left}か所は対象外）', { n: plain.length, left }) : t('この章の{n}か所を置換しました', { n: plain.length }))
  }
  const replaceBook = async () => {
    const plain = all.filter((h) => h.plain)
    const paths = [...new Set(plain.map((h) => h.path))]
    if (!plain.length) return
    if (paths.length > 1 && !(await project.backend.confirm(t('{c}章の{n}か所を「{text}」に置換しますか？', { c: paths.length, n: plain.length, text }), t('置換')))) return
    const done = desk.amend(paths, (state) => {
      const { tr } = state
      for (const h of findIn(state.doc, query).filter((h) => h.plain).toReversed()) tr.insertText(text, h.from, h.to)
      return tr
    })
    const left = all.length - plain.length
    const undo = () => {
      const kept = desk.unamend(done)
      desk.say(kept ? t('置換を取り消しました（その後に編集した{n}章は変更していません）', { n: kept }) : t('置換を取り消しました'))
    }
    desk.say(left ? t('{c}章の{n}か所を置換しました（数式や参照の中の{left}か所は対象外）', { c: paths.length, n: plain.length, left }) : t('{c}章の{n}か所を置換しました', { c: paths.length, n: plain.length }), { name: t('取り消す'), run: undo }, 30_000)
  }
  const keys = (enter: (back: boolean) => void) => (e: React.KeyboardEvent) => {
    if (composing(e)) return
    if (e.key === 'Enter') enter(e.shiftKey)
    else if (whole && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) go(e.key === 'ArrowDown' ? 1 : -1)
    else if (e.key === 'Escape') done()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div className="finder" role="search" aria-label={t('本文の検索')}>
      <div className="float">
        <button type="button" className="icon" aria-label={t('置換を表示')} aria-expanded={replacing} title={t('置換 ⌥⌘F')} onClick={() => setReplacing(!replacing)}>
          <Icon name={replacing ? 'down' : 'right'} />
        </button>
        <input ref={field} type="text" aria-label={t('検索する文字列')} placeholder={whole ? t('本全体を検索') : t('章内を検索')} spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={keys((back) => go(back ? -1 : 1))} />
        <span className="count num" role="status">
          {query && (all.length ? `${order + 1}/${all.length}` : t('見つかりません'))}
        </span>
        <button type="button" className={`word${whole ? ' is-on' : ''}`} aria-pressed={whole} title={t('本全体を検索 ⇧⌘F')} onClick={() => (setWhole(!whole), field.current?.focus())}>
          {t('本全体')}
        </button>
        <button type="button" className="icon" aria-label={t('前へ')} title={t('前へ ⇧⌘G')} onClick={() => go(-1)}>
          <Icon name="up" />
        </button>
        <button type="button" className="icon" aria-label={t('次へ')} title={t('次へ ⌘G')} onClick={() => go(1)}>
          <Icon name="dn" />
        </button>
        <button type="button" className="icon" aria-label={t('検索を閉じる')} title={t('閉じる Esc')} onClick={done}>
          <Icon name="x" />
        </button>
        {replacing && (
          <div className="replace">
            <input type="text" aria-label={t('置換後の文字列')} placeholder={t('置換後の文字列')} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={keys(replace)} />
            <button type="button" className="btn is-small is-fill" disabled={!hits.length} onClick={replace}>
              {t('置換')}
            </button>
            <button type="button" className="btn is-small" disabled={!all.length} onClick={() => (whole ? void replaceBook() : replaceAll())}>
              {whole ? t('本全体で置換') : t('章内すべて置換')}
            </button>
          </div>
        )}
        {whole && asked && all.length > 0 && <Hits list={all} length={asked.length} now={order} go={(h) => show(h, h.path)} />}
      </div>
    </div>
  )
}

/** 本全体で見つかった所。章ごとに、前後の文と一緒に並べる。 */
function Hits({ list, length, now, go }: { list: Found[]; length: number; now: number; go: (h: Found) => void }) {
  const { project } = useDesk()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => void box.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }), [now])
  const count = useMemo(() => {
    const n = new Map<string, number>()
    for (const h of list) n.set(h.path, (n.get(h.path) ?? 0) + 1)
    return n
  }, [list])
  const number = project.numbers()
  return (
    <div className="hits" ref={box} role="list" aria-label={t('検索結果')}>
      {list.slice(0, LISTED).map((h, i) => {
        const [before, hit, after] = excerpt(h, length)
        return (
          <Fragment key={`${h.path}#${h.from}`}>
            {h.path !== list[i - 1]?.path && (
              <div className="group">
                {number.has(h.path) && <span className="num">{number.get(h.path)}</span>}
                <span className="name">{project.title(h.path)}</span>
                <span className="num">{count.get(h.path)}</span>
              </div>
            )}
            <button type="button" role="listitem" aria-current={i === now} onMouseDown={(e) => e.preventDefault()} onClick={() => go(h)}>
              {before}
              <mark>{hit}</mark>
              {after}
            </button>
          </Fragment>
        )
      })}
      {list.length > LISTED && <p className="quiet">{t('ほか{n}か所', { n: list.length - LISTED })}</p>}
    </div>
  )
}
