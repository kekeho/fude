import { cmdKey } from '../platform/keys'
import { useEffect, useMemo, useRef, useState } from 'react'
import { qmdInlineHtml } from '../editor/render'
import { lookUp } from '../platform/lookup'
import { shortCite } from '../qmd/bib'
import { already, fieldOf, plainTex, readAsk, readEntries, summary, type Found, type RawEntry } from '../qmd/bibfile'
import { citedIn } from '../review/refs'
import { composing, useDesk } from './hooks'
import { Icon } from './icons'
import { Dialog } from './Sync'
import { t } from '../i18n'

export interface Citing {
  /** 欄に入れておく文字。 */
  query: string
  /** 足したあと、カーソルの所に引用も入れる。 */
  insert: boolean
}

const venue = (e: Pick<RawEntry, 'fields'>) => plainTex(fieldOf(e, 'journaltitle', 'journal', 'booktitle', 'publisher', 'institution', 'eprinttype', 'howpublished'))

type RefFilter = 'all' | 'cited' | 'uncited'
type RefSort = 'order' | 'author' | 'year' | 'cited'

const doiUrl = (doi: string) => (/^https?:\/\//i.test(doi) ? doi : `https://doi.org/${doi}`)

/** 文献の一覧。どこで引用しているかを見て、引用を入れたり、書誌を直したりする。 */
export function References({ add, focusKey }: { add: (c: Citing) => void; focusKey?: { key?: string; at: number } | null }) {
  const desk = useDesk()
  const { project } = desk
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<RefFilter>('all')
  const [sort, setSort] = useState<RefSort>('order')
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState('')
  const listRef = useRef<HTMLUListElement>(null)
  const list = useMemo(() => project.references.map((e) => ({ e, s: summary(e) })), [project.bib])
  const uses = useMemo(() => citedIn(project), [project.version, desk.state.doc])

  useEffect(() => {
    if (!focusKey?.key) return
    setQuery('')
    setFilter('all')
    setOpen(focusKey.key)
    setEditing(null)
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-ref-key="${CSS.escape(focusKey.key!)}"]`)?.scrollIntoView({ block: 'nearest' }))
  }, [focusKey])

  const uncitedCount = useMemo(() => list.filter(({ e }) => !(uses.get(e.key)?.length)).length, [list, uses])
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const filtered = list.filter(({ e, s }) => {
      const count = uses.get(e.key)?.length ?? 0
      if (filter === 'cited' && !count) return false
      if (filter === 'uncited' && count > 0) return false
      return words.every((w) => `${e.key} ${plainTex(s.author)} ${s.year} ${plainTex(s.title)} ${venue(e)}`.toLowerCase().includes(w))
    })
    if (sort === 'order') return filtered
    return [...filtered].sort((a, b) => {
      if (sort === 'author') return plainTex(a.s.author || a.e.key).localeCompare(plainTex(b.s.author || b.e.key))
      if (sort === 'year') return (Number(b.s.year) || 0) - (Number(a.s.year) || 0)
      return (uses.get(b.e.key)?.length ?? 0) - (uses.get(a.e.key)?.length ?? 0)
    })
  }, [list, uses, filter, sort, query])
  const attempt = async (job: () => Promise<void>) => {
    setError('')
    try {
      await job()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }

  return (
    <>
      <div className="ref-find">
        <Icon name="search" />
        <input type="text" aria-label={t('文献を絞り込む')} placeholder={t('著者、題名、年で絞り込む')} spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="count num">{shown.length}</span>
      </div>
      {list.length > 0 && (
        <div className="ref-bar">
          <span className="seg" role="group" aria-label={t('引用状態で絞り込む')}>
            {(['all', 'cited', 'uncited'] as const).map((id) => (
              <button key={id} type="button" aria-pressed={filter === id} className={filter === id ? 'is-on' : ''} onClick={() => setFilter(id)}>
                {id === 'all' ? t('すべて') : id === 'cited' ? t('引用済み') : uncitedCount > 0 ? t('未引用 ({n})', { n: uncitedCount }) : t('未引用')}
              </button>
            ))}
          </span>
          <select aria-label={t('並び順')} value={sort} onChange={(e) => setSort(e.target.value as RefSort)}>
            <option value="order">{t('登録順')}</option>
            <option value="author">{t('著者順')}</option>
            <option value="year">{t('新しい順')}</option>
            <option value="cited">{t('引用数順')}</option>
          </select>
        </div>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {!list.length && <p className="empty">{t('文献はまだありません。「文献を追加…」から、題名や DOI で検索して登録できます。')}</p>}
      {!!list.length && !shown.length && <p className="empty">{t('見つかりません。')}</p>}
      <ul className="biblio" ref={listRef}>
        {shown.map(({ e, s }) => {
          const places = uses.get(e.key) ?? []
          const on = open === e.key
          const doi = fieldOf(e, 'doi')
          const url = fieldOf(e, 'url')
          const href = doi ? doiUrl(doi) : /^https?:\/\//i.test(url) ? url : ''
          return (
            <li key={`${e.file}:${e.key}`} data-ref-key={e.key} className={on ? 'is-on' : ''}>
              <button type="button" className="bib-row" aria-expanded={on} onClick={() => (setOpen(on ? null : e.key), setEditing(null), setError(''))}>
                <span className="who">
                  <b>{shortCite({ ...s, author: plainTex(s.author) })}</b>
                  {places.length > 0 && <span className="count">{t('引用 {n}か所', { n: places.length })}</span>}
                </span>
                <span className="title">{plainTex(s.title) || e.key}</span>
              </button>
              {on && editing === null && (
                <div className="bib-detail">
                  <p>{plainTex(s.author.replace(/\s+and\s+/g, '; '))}</p>
                  <p>{[venue(e), fieldOf(e, 'volume') && `${fieldOf(e, 'volume')}${fieldOf(e, 'number') ? `(${fieldOf(e, 'number')})` : ''}`, plainTex(fieldOf(e, 'pages')), s.year].filter(Boolean).join(', ')}</p>
                  <p className="bib-key">
                    {e.key}
                    {href && (
                      <>
                        {' · '}
                        <a href={href} target="_blank" rel="noreferrer">
                          {doi || url}
                        </a>
                      </>
                    )}
                  </p>
                  {places.length > 0 && (
                    <ul>
                      {places.map((p, i) => (
                        <li key={i}>
                          <button type="button" onClick={() => desk.reveal(p.path, { block: p.block, quote: null })}>
                            <Icon name="goto" />
                            <span>{project.title(p.path)}</span>
                            <span className="line" dangerouslySetInnerHTML={{ __html: qmdInlineHtml(p.text) }} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="replies">
                    <button type="button" className="btn is-small is-on" onClick={() => desk.cite(e.key)}>
                      {t('引用を挿入')}
                    </button>
                    <button
                      type="button"
                      className="btn is-small"
                      onClick={() => {
                        void navigator.clipboard?.writeText(`[@${e.key}]`)
                        desk.say(t('引用キーをコピーしました（@{key}）', { key: e.key }))
                      }}
                    >
                      {t('キーをコピー')}
                    </button>
                    <button type="button" className="btn is-small" onClick={() => setEditing(project.referenceText(e.file, e.key))}>
                      {t('編集')}
                    </button>
                    {!places.length && (
                      <button
                        type="button"
                        className="btn is-small"
                        onClick={() =>
                          void attempt(async () => {
                            const text = project.referenceText(e.file, e.key)
                            await project.dropReference(e.file, e.key)
                            desk.say(t('文献を削除しました'), { name: t('取り消す'), run: () => void attempt(() => project.addReference(text)) })
                          })
                        }
                      >
                        {t('削除')}
                      </button>
                    )}
                  </div>
                </div>
              )}
              {on && editing !== null && (
                <EntryEditor
                  text={editing}
                  close={() => setEditing(null)}
                  save={(text) =>
                    attempt(async () => {
                      const [next, ...more] = readEntries(text)
                      if (!next || more.length) throw new Error(t('BibTeX の書き方が正しくありません。括弧の対応を確認してください。'))
                      if (next.key !== e.key && project.bib.some((b) => b.key === next.key)) throw new Error(t('キー {key} は、すでに使われています。', { key: next.key }))
                      await project.changeReference(e.file, e.key, text)
                      if (next.key !== e.key) desk.rename(e.key, next.key)
                      setOpen(next.key)
                    })
                  }
                />
              )}
            </li>
          )
        })}
      </ul>
      {query.trim() && (
        <button type="button" className="btn add-found" onClick={() => add({ query: query.trim(), insert: false })}>
          <Icon name="plus" />
          {t('「{x}」を検索して追加…', { x: query.trim() })}
        </button>
      )}
    </>
  )
}

function EntryEditor({ text, save, close }: { text: string; save: (text: string) => Promise<boolean>; close: () => void }) {
  const [now, setNow] = useState(text)
  const [busy, setBusy] = useState(false)
  const done = async () => {
    setBusy(true)
    if (await save(now)) close()
    setBusy(false)
  }
  return (
    <div className="bib-detail">
      <textarea
        aria-label="BibTeX"
        className="bibtex"
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        rows={Math.min(16, now.split('\n').length + 1)}
        value={now}
        autoFocus
        onChange={(e) => setNow(e.target.value)}
        onKeyDown={(e) => {
          if (composing(e)) return
          if (e.key === 'Escape') (e.stopPropagation(), close())
          if (e.key === 'Enter' && cmdKey(e)) (e.preventDefault(), void done())
        }}
      />
      <div className="replies">
        <button type="button" className="btn is-small is-on" disabled={busy} onClick={() => void done()}>
          {t('保存')}
        </button>
        <button type="button" className="btn is-small" onClick={close}>
          {t('キャンセル')}
        </button>
      </div>
    </div>
  )
}

const MANUAL_TYPES = [
  ['book', '書籍'],
  ['article', '論文'],
  ['inproceedings', '会議論文'],
  ['online', 'Web ページ'],
  ['misc', 'その他'],
] as const

/** 文献を足す。題名、DOI、arXiv の番号で調べるか、BibTeX を貼るか、手入力で登録する。 */
export function ReferenceDialog({ citing, close }: { citing: Citing; close: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const [mode, setMode] = useState<'search' | 'manual'>('search')
  const [text, setText] = useState(citing.query)
  const [insert, setInsert] = useState(citing.insert)
  const [found, setFound] = useState<Found[] | null>(null)
  const [chosen, setChosen] = useState<number>(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [slow, setSlow] = useState(false)
  // 手入力の項目
  const [mType, setMType] = useState<string>('book')
  const [mTitle, setMTitle] = useState('')
  const [mAuthor, setMAuthor] = useState('')
  const [mYear, setMYear] = useState('')
  const [mVenue, setMVenue] = useState('')
  const [mLink, setMLink] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const asked = useRef(0)
  const ask = readAsk(text)
  const pasted = ask?.kind === 'bibtex' ? ask.entries : null
  const have = useMemo(() => project.references, [project.bib])
  const list: (Found & { key?: string })[] = pasted ?? found ?? []

  const search = async () => {
    if (!ask || ask.kind === 'bibtex') return
    const id = ++asked.current
    setBusy(true)
    setError('')
    setFound(null)
    try {
      const answer = await lookUp(ask, project.bibManner.short)
      if (id !== asked.current) return
      setFound(answer)
      setChosen(0)
      if (!answer.length) setError(t('該当する文献が見つかりません。'))
    } catch (e) {
      if (id === asked.current) setError(e instanceof Error ? e.message : String(e))
    }
    if (id === asked.current) setBusy(false)
  }
  // `@` のあとに打った言葉から来たときは、すぐに調べる。
  useEffect(() => {
    field.current?.setSelectionRange(text.length, text.length)
    if (citing.query && !pasted) void search()
  }, [])
  useEffect(() => {
    setSlow(false)
    if (!busy) return
    const timer = setTimeout(() => setSlow(true), 5000)
    return () => clearTimeout(timer)
  }, [busy])

  const manualEntry = useMemo((): Found | null => {
    if (mode !== 'manual') return null
    const cleanText = (s: string) => s.replace(/[{}]/g, '').replace(/(?<!\\)([&%#])/g, '\\$1').trim()
    const title = cleanText(mTitle)
    const author = cleanText(mAuthor)
    if (!title && !author) return null
    const venueField = mType === 'article' ? 'journaltitle' : mType === 'inproceedings' ? 'booktitle' : mType === 'book' ? 'publisher' : 'howpublished'
    const link = mLink.replace(/[{}]/g, '').trim()
    const doiMatch = /\b(10\.\d{4,9}\/[^\s"<>]+)/.exec(link)
    const fields: [string, string][] = [
      ['author', author],
      ['title', title],
      [venueField, cleanText(mVenue)],
      ['year', mYear.replace(/[{}]/g, '').trim()],
      ...(doiMatch ? [['doi', doiMatch[1]] as [string, string]] : link ? [['url', link] as [string, string]] : []),
    ].filter((f): f is [string, string] => !!f[1])
    return { type: mType, fields }
  }, [mode, mType, mTitle, mAuthor, mYear, mVenue, mLink])

  const pick: (Found & { key?: string })[] = mode === 'manual' ? (manualEntry ? [manualEntry] : []) : pasted ? pasted : list[chosen] ? [list[chosen]] : []
  const add = async () => {
    setBusy(true)
    setError('')
    try {
      const keys: string[] = []
      for (const e of pick) {
        const known = already(project.references, e)
        if (known) keys.push(known.key)
        else {
          const { key, text } = project.reference(e)
          await project.addReference(text)
          keys.push(key)
        }
      }
      close()
      if (insert) keys.forEach((key) => desk.cite(key))
      desk.say(pick.length === 1 ? t('文献を追加しました（{key}）', { key: keys[0] }) : t('{n}件の文献を追加しました', { n: pick.length }))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  const loadBibFile = async (file: File) => {
    setError('')
    try {
      const content = await file.text()
      const entries = readEntries(content)
      if (!entries.length) return setError(t('このファイルに BibTeX の文献が見つかりません。'))
      setMode('search')
      setText(content)
      setFound(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <Dialog name={t('文献を追加')} wide close={close}>
      <form
        className="fields cite-add"
        onSubmit={(e) => {
          e.preventDefault()
          if (pick.length && !busy) void add()
          else if (mode === 'search') void search()
        }}
      >
        <div className="cite-mode">
          <span className="seg" role="tablist" aria-label={t('追加の方法')}>
            <button type="button" role="tab" aria-selected={mode === 'search'} className={mode === 'search' ? 'is-on' : ''} onClick={() => (setMode('search'), setError(''))}>
              {t('検索・BibTeX')}
            </button>
            <button type="button" role="tab" aria-selected={mode === 'manual'} className={mode === 'manual' ? 'is-on' : ''} onClick={() => (setMode('manual'), setError(''))}>
              {t('手入力')}
            </button>
          </span>
          {mode === 'search' && (
            <label className="btn is-small">
              {t('.bib を読み込む')}
              <input
                type="file"
                hidden
                accept=".bib,text/plain"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void loadBibFile(f)
                }}
              />
            </label>
          )}
        </div>
        {mode === 'search' ? (
          <>
            <div className="ask">
              <textarea
                ref={field}
                aria-label={t('題名、DOI、arXiv の番号、BibTeX')}
                placeholder={t('題名、DOI、arXiv の番号、または BibTeX')}
                rows={pasted ? 6 : 2}
                spellCheck={false}
                autoCapitalize="none"
                value={text}
                autoFocus
                onChange={(e) => (setText(e.target.value), setFound(null), setError(''), asked.current++, setBusy(false))}
                onKeyDown={(e) => {
                  if (composing(e) || pasted) return
                  if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), pick.length ? void add() : void search())
                  else if (found && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) (e.preventDefault(), setChosen(Math.max(0, Math.min(list.length - 1, chosen + (e.key === 'ArrowDown' ? 1 : -1)))))
                }}
              />
              {!pasted && (
                <button type="button" className="btn is-fill" disabled={!ask || busy} onClick={() => void search()}>
                  {t('検索|実行')}
                </button>
              )}
            </div>
            {busy && !found && !pasted && <p role="status">{slow ? t('検索サービスの応答を待っています…') : t('検索中…')}</p>}
            {list.length > 0 && (
              <div className="candidates" role="radiogroup" aria-label={t('候補')}>
                {list.map((e, i) => {
                  const s = summary(e)
                  const known = already(have, e)
                  const on = pasted ? true : i === chosen
                  return (
                    <button key={i} type="button" role="radio" aria-checked={on} className={on ? 'is-on' : ''} onClick={() => !pasted && setChosen(i)} onDoubleClick={() => !pasted && void add()}>
                      <span className="title">{plainTex(s.title) || t('（題名なし）')}</span>
                      <span className="who">{[shortCite({ ...s, author: plainTex(s.author) }), venue(e)].filter(Boolean).join(' · ')}</span>
                      {known && <span className="known">{t('登録済み（{key}）', { key: known.key })}</span>}
                    </button>
                  )
                })}
              </div>
            )}
            {!list.length && !error && !busy && <p className="quiet">{t('題名と DOI は Crossref、arXiv は DataCite で検索します。送信するのは、入力した文字列だけです。')}</p>}
          </>
        ) : (
          <div className="cite-manual">
            <label>
              <span>{t('種類')}</span>
              <select value={mType} onChange={(e) => setMType(e.target.value)}>
                {MANUAL_TYPES.map(([id, name]) => (
                  <option key={id} value={id}>
                    {t(name)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t('題名')}</span>
              <input type="text" value={mTitle} autoFocus onChange={(e) => setMTitle(e.target.value)} placeholder={t('書籍や論文の題名')} />
            </label>
            <label>
              <span>{t('著者')}</span>
              <input type="text" value={mAuthor} onChange={(e) => setMAuthor(e.target.value)} placeholder={t('例: 山田太郎 / Lamport, Leslie')} />
            </label>
            <div className="cite-manual-row">
              <label>
                <span>{t('年')}</span>
                <input type="text" inputMode="numeric" value={mYear} onChange={(e) => setMYear(e.target.value)} placeholder="2026" />
              </label>
              <label>
                <span>{mType === 'article' ? t('掲載誌') : mType === 'inproceedings' ? t('会議名') : t('出版社・サイト名')}</span>
                <input type="text" value={mVenue} onChange={(e) => setMVenue(e.target.value)} />
              </label>
            </div>
            <label>
              <span>URL / DOI</span>
              <input type="text" spellCheck={false} value={mLink} onChange={(e) => setMLink(e.target.value)} placeholder="https://... / 10.xxxx/..." />
            </label>
          </div>
        )}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <label className="check">
            <input type="checkbox" checked={insert} onChange={(e) => setInsert(e.target.checked)} />
            {t('カーソル位置に引用を挿入')}
          </label>
          <button type="button" className="btn" onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={!pick.length || busy}>
            {pick.length > 1 ? t('{n}件を追加', { n: pick.length }) : t('追加')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
