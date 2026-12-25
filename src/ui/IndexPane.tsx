import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { excerpt, textOf } from '../editor/find'
import { firstPlace, indexIn, orderOf, readIndex, rowOf, writeIndex, type IndexEntry } from '../qmd/indexing'
import type { Desk } from '../desk'
import { useDesk } from './hooks'
import { BackPage } from './BackPage'
import { Icon } from './icons'
import { Dialog } from './Sync'
import { t } from '../i18n'

interface Term extends IndexEntry {
  raw: string
  places: { path: string; block: string; pos: number }[]
}

function termsOf(desk: Desk): Term[] {
  const all = new Map<string, Term>()
  for (const path of desk.project.shelf)
    for (const { raw, block, pos } of indexIn(desk.project.chapter(path).doc)) {
      const entry = readIndex(raw)
      if (!entry) continue
      if (!all.has(raw)) all.set(raw, { ...entry, raw, places: [] })
      all.get(raw)!.places.push({ path, block, pos })
    }
  return [...all.values()].sort((a, b) => orderOf(a).localeCompare(orderOf(b), 'ja'))
}

/** 本全体の索引。刷り上がりと同じように読みの順に並べ、読みの食い違いも見つける。 */
export function IndexList({ edit }: { edit: (e: Indexing) => void }) {
  const desk = useDesk()
  const { project } = desk
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const terms = useMemo(() => termsOf(desk), [project.version, desk.state.doc])
  const q = query.trim().toLowerCase()
  const shown = terms.filter((x) => !q || x.term.toLowerCase().includes(q) || orderOf(x).includes(q))
  /** 同じ語なのに、読みが違うもの。索引では別の項目になる。 */
  const twice = new Set(terms.filter((x, i) => terms.some((y, j) => i !== j && y.term === x.term)).map((x) => x.raw))
  const drop = (x: Term) => {
    const done = desk.amend([...new Set(x.places.map((p) => p.path))], (state) => {
      const { tr } = state
      for (const p of indexIn(state.doc).filter((p) => p.raw === x.raw).toReversed()) tr.delete(p.pos, p.pos + 1)
      return tr
    })
    desk.say(t('「{x}」を索引から削除しました', { x: x.term }), { name: t('取り消す'), run: () => void desk.unamend(done) })
  }
  return (
    <>
      <div className="ref-find">
        <Icon name="search" />
        <input type="text" aria-label={t('索引を絞り込む')} placeholder={t('語か読みで絞り込む')} spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="count num">{shown.length}</span>
      </div>
      {terms.length > 0 && <BackPage kind="index" />}
      {!terms.length && <p className="empty">{t('索引に載せる語はまだありません。原稿で語を選択し、「…」の「索引に追加…」を選んでください。')}</p>}
      <ul className="biblio">
        {shown.map((x, i) => (
          <Fragment key={x.raw}>
            {rowOf(x) !== (shown[i - 1] && rowOf(shown[i - 1])) && <li className="kana">{rowOf(x)}</li>}
            <li className={open === x.raw ? 'is-on' : ''}>
              <button type="button" className="bib-row" aria-expanded={open === x.raw} onClick={() => setOpen(open === x.raw ? null : x.raw)}>
                <span className="who">
                  <b>{x.term}</b>
                  {x.yomi && <span className={`yomi${twice.has(x.raw) ? ' is-odd' : ''}`}>{x.yomi}</span>}
                  <span className="count">{t('{n}か所', { n: x.places.length })}</span>
                </span>
              </button>
              {open === x.raw && (
                <div className="bib-detail">
                  {twice.has(x.raw) && <p className="alert">{t('同じ語が、別の読みでも登録されています。索引では別の項目になります。')}</p>}
                  <ul>
                    {x.places.map((p, j) => {
                      const $at = project.chapter(p.path).doc.resolve(Math.min(p.pos, project.chapter(p.path).doc.content.size))
                      const before = $at.parent.textBetween(0, $at.parentOffset, '', '')
                      return (
                        <li key={j}>
                          <button type="button" onClick={() => desk.reach(p.path, p.block, p.pos)}>
                            <Icon name="goto" />
                            <span>{project.title(p.path)}</span>
                            <span className="line">{excerpt({ text: textOf($at.parent).text.replace(/\\index\{[^{}]*\}/g, ''), at: Math.max(0, before.length - x.term.length) }, x.term.length).join('')}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                  <div className="replies">
                    <button type="button" className="btn is-small is-on" onClick={() => edit({ word: x.term, at: null, raw: x.raw })}>
                      {t('編集')}
                    </button>
                    <button type="button" className="btn is-small" onClick={() => drop(x)}>
                      {t('索引から削除')}
                    </button>
                  </div>
                </div>
              )}
            </li>
          </Fragment>
        ))}
      </ul>
    </>
  )
}

export interface Indexing {
  word: string
  /** 印を入れる位置。前からあるものを直すときは null。 */
  at: number | null
  raw?: string
}

/** 索引に語を載せる。読みは、本の中の前の登録か、システムの辞書から入れておく。 */
export function IndexDialog({ indexing, close }: { indexing: Indexing; close: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const old = indexing.raw ? readIndex(indexing.raw) : null
  const [term, setTerm] = useState(old?.term ?? indexing.word)
  const [yomi, setYomi] = useState(old?.yomi ?? '')
  const [all, setAll] = useState(false)
  const touched = useRef(!!old)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (touched.current) return
    const known = termsOf(desk).find((x) => x.term === term && x.yomi)
    if (known) return setYomi(known.yomi)
    // 仮名と英字だけの語に、読みは要らない。
    if (!/[\u3400-\u9fff々〆\u30a1-\u30f6]/.test(term)) return setYomi('')
    let live = true
    void project.backend.kana(term).then((y) => live && !touched.current && setYomi(y), () => {})
    return () => void (live = false)
  }, [term])
  useEffect(() => void field.current?.focus(), [])

  /** この語がまだ索引になく、本文に出てくるほかの章。 */
  const others = useMemo(
    () => (old || !term.trim() ? [] : project.book.filter((p) => p !== desk.path && !indexIn(project.chapter(p).doc).some((x) => readIndex(x.raw)?.term === term.trim()) && firstPlace(project.chapter(p).doc, term.trim()) !== null)),
    [term, project.version],
  )
  const save = () => {
    const raw = writeIndex({ yomi, term })
    const paths = old ? project.shelf : [desk.path, ...(all ? others : [])]
    const done = desk.amend(paths, (state, path) => {
      const { tr, schema } = state
      if (old) {
        for (const p of indexIn(state.doc)) if (p.raw === indexing.raw) tr.setNodeMarkup(p.pos, undefined, { raw })
        return tr
      }
      const at = path === desk.path ? indexing.at : firstPlace(state.doc, term.trim())
      return at === null ? null : tr.insert(at, schema.node('rawInline', { raw }))
    })
    close()
    desk.focus()
    const n = done.length
    desk.say(old ? t('索引の「{x}」を変更しました', { x: term.trim() }) : n > 1 ? t('「{x}」を索引に追加しました（{n}章）', { x: term.trim(), n }) : t('「{x}」を索引に追加しました', { x: term.trim() }), { name: t('取り消す'), run: () => void desk.unamend(done) })
  }
  return (
    <Dialog name={old ? t('索引の項目を編集') : t('索引に追加')} close={close}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          if (term.trim()) save()
        }}
      >
        <label className="labelled">
          <span>{t('語')}</span>
          <input type="text" aria-label={t('語')} value={term} onChange={(e) => setTerm(e.target.value)} />
        </label>
        <label className="labelled">
          <span>{t('読み（並び順に使用）')}</span>
          <input ref={field} type="text" aria-label={t('読み')} placeholder={t('ひらがな')} value={yomi} onChange={(e) => ((touched.current = true), setYomi(e.target.value))} />
        </label>
        {others.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            {t('ほかの{n}章で最初に出てくる箇所にも追加', { n: others.length })}
          </label>
        )}
        {project.canAddBackPage('index') && <p className="quiet">{t('索引を本に載せるには、「資料」の「索引」で、索引のページを追加してください。')}</p>}
        <div className="end">
          <button type="button" className="btn" onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={!term.trim()}>
            {old ? t('変更|操作') : t('追加')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
