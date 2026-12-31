import { legible } from '../history/diff'
import { isCanvasRef } from '../logic/graph'
import { Pieces } from './Diff'
import { Reading } from './Unit'
import { useEffect, useMemo, useRef, useState } from 'react'
import { annotations } from '../editor/annotations'
import { qmdInlineHtml } from '../editor/render'
import { ASPECTS, lintFindings, review, units, type Aspect, type Scope } from '../review/review'
import { checkAcronyms } from '../review/acronyms'
import { checkRetractions, type RetractionNotice } from '../review/retractions'
import { captureBaseline, emptyRebuttal, splitReviewText, writeDiffHtml, writeResponseLetter, type PeerComment, type RebuttalState } from '../review/rebuttal'
import { importTexEdits } from '../review/texImport'
import { newId } from '../editor/ids'
import { remember } from '../settings'
import { outlineOf, partTitle } from '../book'
import { fileName } from '../evidence/name'
import { citedIn, type Problem } from '../review/refs'
import { inFolder } from '../editions/edition'
import type { Finding } from '../sidecar/types'
import { useDesk, useStored } from './hooks'
import { TermGroups, type Variant } from './Terms'
import { Icon } from './icons'
import { TOUCH } from '../platform/screen'
import { t } from '../i18n'

export type Range = 'selection' | 'section' | 'chapter' | 'some' | 'all'
const RANGES: Record<Range, string> = { selection: '選択範囲', section: 'この節', chapter: 'この章', some: '章を選択', all: '本全体' }

export function ReviewPane({ range, setRange, problems, variants, addTerm }: { range: Range; setRange: (r: Range) => void; problems: Problem[]; variants: Variant[]; addTerm: () => void }) {
  const desk = useDesk()
  const { project, path, state } = desk
  const [aspects, setAspects] = useState<Aspect[]>(Object.keys(ASPECTS) as Aspect[])
  const [chosen, setChosen] = useState<string[]>([path])
  const [running, setRunning] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  // 原稿の波線を押すと、その指摘を見せる。
  const on = annotations.getState(state)?.active ?? null
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => void (on && list.current?.querySelector(`[data-finding="${on}"]`)?.scrollIntoView({ block: 'nearest' })), [on])

  const section = outlineOf(state.doc).findLast((i) => i.kind === 'heading' && i.pos <= state.selection.from)
  const scope = (p: string): Scope => ({ path: p, title: project.title(p), doc: project.chapter(p).doc })
  const scopes = (): Scope[] => {
    switch (range) {
      case 'selection':
        return [{ ...scope(path), from: state.selection.from, to: Math.max(state.selection.to, state.selection.from + 1) }]
      case 'section':
        return [section ? { ...scope(path), from: section.pos, to: section.end } : scope(path)]
      case 'chapter':
        return [scope(path)]
      case 'some':
        return project.shelf.filter((p) => chosen.includes(p)).map(scope)
      case 'all':
        return project.book.map(scope)
    }
  }

  const finish = (found: { path: string; finding: Finding }[], by: Finding['by'], list: Scope[]) => {
    // 同じ範囲を読み直したら、前の指摘は新しいものに置き換える。
    const covered = new Set(units(list).map((u) => `${u.path}#${u.block}`))
    desk.addFindings(found, (f, p) => f.by === by && covered.has(`${p}#${f.block}`))
    setMessage(found.length ? '' : t('指摘はありませんでした。'))
  }

  const askAi = async () => {
    const list = scopes()
    setMessage('')
    if (!(await desk.aiReady())) return
    setRunning(t('校正中…'))
    try {
      const found = await review(project.backend, list, aspects, project.logic.edges, (done, total) => total > 1 && setRunning(t('校正中… {done}/{total}', { done, total })))
      finish(found, 'ai', list)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    }
    setRunning(null)
  }
  const lint = async () => {
    const list = scopes()
    setMessage('')
    setRunning(t('チェック中…'))
    try {
      await desk.save()
      const found: { path: string; finding: Finding }[] = []
      for (const s of list) {
        const text = project.chapter(s.path).disk
        const json = await project.backend.textlint(s.path, text)
        if (json === null) throw new Error(t('このフォルダに textlint の設定ファイル（.textlintrc.json）がありません'))
        found.push(...lintFindings(json, text, units([s])).map((finding) => ({ path: s.path, finding })))
      }
      finish(found, 'textlint', list)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    }
    setRunning(null)
  }

  const findings = project.shelf.flatMap((p) => project.chapter(p).sidecar.findings.map((f) => ({ p, f })))
  const go = (p: string, f: Finding) => {
    desk.reveal(p, f)
    desk.activate(f.id)
  }
  const drop = (p: string, f: Finding) => (p === path ? desk.unpin(f.id) : project.remove(p, f.id))
  /** 1件片付けたら、次の指摘の同じボタンへ移る。Return を押していけば、順に進められる。 */
  const onward = (f: Finding, which: 'apply' | 'dismiss') => {
    const at = findings.findIndex((x) => x.f.id === f.id)
    const next = findings[at + 1] ?? findings[at - 1]
    if (!next) return
    requestAnimationFrame(() => {
      desk.reveal(next.p, next.f, false)
      desk.activate(next.f.id)
      requestAnimationFrame(() => {
        const card = list.current?.querySelector(`[data-finding="${next.f.id}"]`)
        ;(card?.querySelector<HTMLElement>(`[data-act="${which}"]`) ?? card?.querySelector<HTMLElement>('[data-act]'))?.focus()
      })
    })
  }

  return (
    <section className="pane" aria-label={t('校正')}>
      <div className="body" ref={list}>
        <div className="form">
          <fieldset>
            <legend>{t('範囲')}</legend>
            {(Object.keys(RANGES) as Range[]).map((r) => (
              <label key={r}>
                <input type="radio" name="range" checked={range === r} disabled={r === 'selection' && state.selection.empty} onChange={() => setRange(r)} />
                {t(RANGES[r])}
              </label>
            ))}
            {range === 'section' && section && <p className="quiet">{section.text}</p>}
            {range === 'some' && (
              <div className="chapters">
                {project.parts.map((part) => {
                  const some = part.chapters.filter((p) => chosen.includes(p)).length
                  return (
                    <div key={part.title + part.chapters[0]}>
                      {part.title && (
                        <label className="part">
                          <input
                            type="checkbox"
                            checked={some === part.chapters.length}
                            ref={(el) => void (el && (el.indeterminate = some > 0 && some < part.chapters.length))}
                            onChange={() => setChosen([...chosen.filter((p) => !part.chapters.includes(p)), ...(some === part.chapters.length ? [] : part.chapters)])}
                          />
                          {partTitle(part.title)}
                        </label>
                      )}
                      {part.chapters.map((p) => (
                        <label key={p}>
                          <input type="checkbox" checked={chosen.includes(p)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p] : chosen.filter((x) => x !== p))} />
                          {project.title(p)}
                        </label>
                      ))}
                    </div>
                  )
                })}
              </div>
            )}
          </fieldset>
          <fieldset>
            <legend>{t('チェック項目')}</legend>
            {(Object.keys(ASPECTS) as Aspect[]).map((a) => (
              <label key={a} title={t(ASPECTS[a])}>
                <input type="checkbox" checked={aspects.includes(a)} onChange={(e) => setAspects(e.target.checked ? [...aspects, a] : aspects.filter((x) => x !== a))} />
                {t(a)}
              </label>
            ))}
          </fieldset>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {running ? (
              <>
                <span role="status">{running}</span>
                <button type="button" className="btn is-small" onClick={() => void project.backend.cancelAi()}>
                  {t('キャンセル')}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn is-main" disabled={!aspects.length || (range === 'some' && !chosen.length)} onClick={() => void askAi()}>
                  {t('AI で校正')}
                </button>
                {!TOUCH && (
                  <button type="button" className="btn" title={t('textlint で表記をチェック')} onClick={() => void lint()}>
                    {t('textlint を実行')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        {message && <p className="alert" role="alert">{message}</p>}
        <Problems name={t('参照と数式の問題 {n}件', { n: problems.filter((p) => !p.minor).length })} list={problems.filter((p) => !p.minor)} />
        <AcronymIssues />
        <RetractionCheck />
        <RebuttalSection />
        <TexImportSection />
        <Stale />
        <MissingSources />
        {!project.front && <TermGroups variants={variants} add={addTerm} />}
        <SymbolsSection />
        <Problems name={t('記号と数式の確認 {n}件', { n: problems.filter((p) => p.minor && (p.kind === 'symbol' || p.kind === 'macro' || p.kind === 'export')).length })} list={problems.filter((p) => p.minor && (p.kind === 'symbol' || p.kind === 'macro' || p.kind === 'export'))} folded />
        <Problems name={t('単位の表記のゆれ {n}件', { n: problems.filter((p) => p.minor && p.kind === 'unit').length })} list={problems.filter((p) => p.minor && p.kind === 'unit')} folded />
        <Problems name={t('本文から参照されていない図と表 {n}件', { n: problems.filter((p) => p.minor && (!p.kind || p.kind === 'unreferenced')).length })} list={problems.filter((p) => p.minor && (!p.kind || p.kind === 'unreferenced'))} folded />
        {findings.length > 0 && (
          <div className="group">
            {t('指摘 {n}件', { n: findings.length })}
            <button type="button" className="btn is-small" style={{ marginLeft: 'auto' }} onClick={() => findings.forEach(({ p, f }) => drop(p, f))}>
              {t('すべて無視')}
            </button>
          </div>
        )}
        {findings.map(({ p, f }) => (
          <article key={f.id} data-finding={f.id} className={`finding${on === f.id ? ' is-on' : ''}`} onClick={() => go(p, f)}>
            <header>
              <span className="category">{f.by === 'word' ? f.category : t(f.category)}</span>
              <span>{project.title(p)}</span>
              {f.by === 'textlint' && <span>textlint</span>}
              {f.by === 'word' && <span>{t('変更履歴')}</span>}
            </header>
            {f.quote && (
              <p className="composed">
                {f.suggestion !== null ? (
                  <>
                    <del dangerouslySetInnerHTML={{ __html: qmdInlineHtml(f.quote.exact) }} /> <ins dangerouslySetInnerHTML={{ __html: qmdInlineHtml(f.suggestion || t('（削除）')) }} />
                  </>
                ) : (
                  <span dangerouslySetInnerHTML={{ __html: t('「{x}」', { x: qmdInlineHtml(f.quote.exact) }) }} />
                )}
              </p>
            )}
            {f.message && <p dangerouslySetInnerHTML={{ __html: qmdInlineHtml(f.message) }} />}
            <div className="replies" onClick={(e) => e.stopPropagation()}>
              {f.suggestion !== null && (
                <button type="button" className="btn is-small is-on" data-act="apply" onClick={() => (desk.accept(p, f) ? onward(f, 'apply') : setMessage(t('該当箇所が変更されているため、反映できませんでした。')))}>
                  {t('反映')}
                </button>
              )}
              <button type="button" className="btn is-small" data-act="dismiss" onClick={() => (drop(p, f), onward(f, 'dismiss'))}>
                {t('無視')}
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

/** 略語の未定義・重複定義・正式名称の揺れ（#53）。見送った略語は次から出さない。 */
function AcronymIssues() {
  const desk = useDesk()
  const { project } = desk
  const [open, setOpen] = useState(false)
  const [ignored, setIgnored] = useStored<string[]>(`ignoredAcronyms:${project.info.path}`, [])
  const issues = useMemo(() => checkAcronyms(project, project.book, new Set(ignored)), [project, project.version, ignored])
  if (!issues.length) return null
  const name = t('略語の確認 {n}件', { n: issues.length })
  return (
    <section aria-label={name}>
      <div className="group">
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'right'} />
          {name}
        </button>
      </div>
      {open &&
        issues.map((item, i) => (
          <article key={`${item.path}:${item.block}:${item.acronym}:${i}`} className="finding" onClick={() => desk.reveal(item.path, item)}>
            <header>
              <span className="category">{item.acronym}</span>
              <span>{project.title(item.path)}</span>
            </header>
            <p>{item.message}</p>
            <div className="replies" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="btn is-small" onClick={() => setIgnored([...new Set([...ignored, item.acronym])])}>
                {t('見送る')}
              </button>
            </div>
          </article>
        ))}
    </section>
  )
}

/** 文献の撤回・懸念の表明・訂正を Crossref で確認する（#53）。ボタンを押したときだけ DOI を送る。 */
function RetractionCheck() {
  const desk = useDesk()
  const { project } = desk
  const [checking, setChecking] = useState(false)
  const [status, setStatus] = useState('')
  const [notices, setNotices] = useState<RetractionNotice[]>([])
  const [ignored, setIgnored] = useStored<string[]>(`ignoredRetractions:${project.info.path}`, [])
  useEffect(() => {
    setNotices([])
    setStatus('')
  }, [project])
  if (!project.references.length) return null
  const visible = notices.filter((n) => !ignored.includes(`${n.doi}:${n.kind}`))
  const run = async () => {
    setChecking(true)
    setStatus(t('Crossref に照会中…'))
    try {
      const res = await checkRetractions(project, undefined, (done, total) => setStatus(t('Crossref に照会中… {done}/{total}', { done, total })))
      setNotices(res.notices)
      setStatus(
        res.checked === 0 && res.failed === 0
          ? t('DOI のある文献がありません。')
          : res.failed > 0
            ? t('{checked}件を確認しました（{failed}件は通信エラーで確認できませんでした）。', { checked: res.checked, failed: res.failed })
            : res.notices.length === 0
              ? t('{n}件の文献を確認し、撤回・訂正の記録は見つかりませんでした。', { n: res.checked })
              : '',
      )
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e))
    }
    setChecking(false)
  }
  const jump = (key: string) => {
    const place = citedIn(project).get(key)?.[0]
    if (place) desk.reveal(place.path, { block: place.block, quote: null })
  }
  return (
    <section aria-label={t('撤回された文献の確認')}>
      <div className="group">
        <span>{t('文献の撤回・訂正')}</span>
        <button type="button" className="btn is-small" style={{ marginLeft: 'auto' }} disabled={checking} onClick={() => void run()}>
          {checking ? t('確認中…') : t('撤回・訂正を確認')}
        </button>
      </div>
      {status && <p className="quiet" style={{ margin: '4px 10px' }}>{status}</p>}
      {visible.map((n) => (
        <article key={`${n.doi}:${n.kind}:${n.noticeUrl}`} className="finding" onClick={() => jump(n.key)}>
          <header>
            <span className="category">{n.kind === 'retraction' ? t('撤回') : n.kind === 'concern' ? t('懸念の表明') : t('訂正')}</span>
            <span>{n.title}</span>
          </header>
          <p>{n.message}</p>
          <div className="replies" onClick={(e) => e.stopPropagation()}>
            <a className="btn is-small" href={n.noticeUrl} target="_blank" rel="noreferrer">
              {t('告知を開く')}
            </a>
            <button type="button" className="btn is-small" onClick={() => setIgnored([...new Set([...ignored, `${n.doi}:${n.kind}`])])}>
              {t('見送る')}
            </button>
          </div>
        </article>
      ))}
    </section>
  )
}

/** 査読コメントの紐付け・回答書・色付き差分（#54）。査読文は端末内だけに保存し、Git や AI には送らない。 */
function RebuttalSection() {
  const desk = useDesk()
  const { project, path, state } = desk
  const [open, setOpen] = useState(false)
  const [paste, setPaste] = useState('')
  const [rebuttal, setRebuttal] = useStored<RebuttalState>(`rebuttal:${project.info.path}`, emptyRebuttal())
  const remaining = rebuttal.comments.filter((c) => !c.done).length
  const total = rebuttal.comments.length
  const label = total ? t('査読コメント（残り {left}/{total}件）', { left: remaining, total }) : t('査読コメント')

  const currentBlock = () => {
    const $pos = state.selection.$from
    for (let d = $pos.depth; d >= 1; d--) {
      const bid = $pos.node(d).attrs.bid
      if (bid) return String(bid)
    }
    return null
  }

  const addComments = () => {
    const parsed = splitReviewText(paste)
    if (!parsed.length) return
    const fresh: PeerComment[] = parsed.map((p) => ({ id: newId(), reviewer: p.reviewer, body: p.body, reply: '', target: null, done: false }))
    const baseline = Object.keys(rebuttal.baseline).length ? rebuttal.baseline : captureBaseline(project)
    const baselineAt = rebuttal.baselineAt ?? new Date().toISOString()
    setRebuttal({ baseline, baselineAt, comments: [...rebuttal.comments, ...fresh] })
    setPaste('')
  }

  const patchComment = (id: string, patch: Partial<PeerComment>) =>
    setRebuttal({ ...rebuttal, comments: rebuttal.comments.map((c) => (c.id === id ? { ...c, ...patch } : c)) })
  const removeComment = (id: string) => setRebuttal({ ...rebuttal, comments: rebuttal.comments.filter((c) => c.id !== id) })
  const takeBaseline = () => {
    setRebuttal({ ...rebuttal, baseline: captureBaseline(project), baselineAt: new Date().toISOString() })
    desk.say(t('現在の原稿を査読前の基準版として記録しました'))
  }
  const exportLetter = async () => {
    try {
      const out = await writeResponseLetter(project, rebuttal)
      desk.say(t('{path} に書き出しました', { path: out }), { name: t('Finder で表示'), run: () => void project.backend.exporter.open(out, true).catch((e) => desk.say(String(e))) }, 15_000)
    } catch (e) {
      desk.say(e instanceof Error ? e.message : String(e))
    }
  }
  const exportDiff = async () => {
    try {
      const out = await writeDiffHtml(project, rebuttal)
      desk.say(t('{path} に書き出しました', { path: out }), { name: t('Finder で表示'), run: () => void project.backend.exporter.open(out, true).catch((e) => desk.say(String(e))) }, 15_000)
    } catch (e) {
      desk.say(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <section aria-label={label}>
      <div className="group">
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'right'} />
          {label}
        </button>
      </div>
      {open && (
        <div style={{ display: 'grid', gap: 8, padding: '4px 10px 8px' }}>
          <p className="quiet" style={{ margin: 0 }}>
            {t('査読文は端末内だけに保存され、Git や AI には送られません。')}
          </p>
          <textarea rows={3} value={paste} placeholder={t('査読コメントを貼り付け（Reviewer 1 / 番号 / 箇条書きで自動分割）')} onChange={(e) => setPaste(e.target.value)} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <button type="button" className="btn is-small is-main" disabled={!paste.trim()} onClick={addComments}>
              {t('コメントを取り込む')}
            </button>
            <button type="button" className="btn is-small" onClick={takeBaseline}>
              {t('いまの原稿を基準版にする')}
            </button>
            {total > 0 && (
              <>
                <button type="button" className="btn is-small" onClick={() => void exportLetter()}>
                  {t('回答書を書き出す')}
                </button>
                <button type="button" className="btn is-small" onClick={() => void exportDiff()}>
                  {t('色付き差分を書き出す')}
                </button>
              </>
            )}
          </div>
          {rebuttal.comments.map((c) => (
            <article key={c.id} className="finding">
              <header>
                <span className="category">{c.reviewer || t('コメント')}</span>
                <label style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={c.done} onChange={(e) => patchComment(c.id, { done: e.target.checked })} />
                  {t('対応済み')}
                </label>
              </header>
              <p>{c.body}</p>
              <textarea rows={2} value={c.reply} placeholder={t('回答の下書きを入力')} onChange={(e) => patchComment(c.id, { reply: e.target.value })} />
              <div className="replies">
                {c.target ? (
                  <button type="button" className="btn is-small" onClick={() => desk.reveal(c.target!.path, { block: c.target!.block, quote: null })}>
                    {t('紐付け段落へ移動')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn is-small"
                  onClick={() => {
                    const bid = currentBlock()
                    if (bid) {
                      const node = project.block({ file: path, block: bid })
                      const anchorText = node ? node.textContent.trim() : undefined
                      patchComment(c.id, { target: { path, block: bid, anchorText } })
                    }
                  }}
                >
                  {t('現在の段落に紐付け')}
                </button>
                <button type="button" className="btn is-small" onClick={() => removeComment(c.id)}>
                  {t('削除')}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

/** 書き出した TeX に共著者が加えた修正を「提案」として取り込む（#55）。 */
function TexImportSection() {
  const desk = useDesk()
  const { project } = desk
  const [open, setOpen] = useState(false)
  const [returned, setReturned] = useState('')
  const [status, setStatus] = useState('')
  useEffect(() => {
    setReturned('')
    setStatus('')
  }, [project])
  const apply = () => {
    const base = remember<string>(`texBase:${project.info.path}:${project.front}`, '').get()
    if (!base) {
      setStatus(t('先に「書き出し」から TeX（\\input 用）を書き出してください。'))
      return
    }
    const res = importTexEdits(project, project.book, base, returned)
    const scope = new Set(project.book)
    if (res.findings.length) desk.addFindings(res.findings, (f, p) => scope.has(p) && f.category === t('TeX の修正'))
    let addedNotes = 0
    for (const u of res.unmatched) {
      if (!project.chapter(u.path).sidecar.notes.some((n) => n.block === u.place.block && n.body === u.body)) {
        project.addNote(u.path, u.place, u.body)
        addedNotes++
      }
    }
    setStatus(
      res.findings.length || addedNotes
        ? t('提案 {n}件、メモ {m}件を取り込みました。', { n: res.findings.length, m: addedNotes })
        : t('書き出した TeX との違いは見つかりませんでした。'),
    )
    setReturned('')
  }
  return (
    <section aria-label={t('TeX の修正を取り込む')}>
      <div className="group">
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'right'} />
          {t('TeX の修正を取り込む')}
        </button>
      </div>
      {open && (
        <div style={{ display: 'grid', gap: 6, padding: '4px 10px 8px' }}>
          <input
            type="file"
            accept=".tex"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void file.text().then(setReturned)
              e.target.value = ''
            }}
          />
          <textarea rows={3} value={returned} placeholder={t('共著者が修正した body.tex を選択するか、ここに貼り付け')} onChange={(e) => setReturned(e.target.value)} />
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button type="button" className="btn is-small is-main" disabled={!returned.trim()} onClick={apply}>
              {t('提案として取り込む')}
            </button>
          </div>
          {status && <p className="quiet" style={{ margin: 0 }}>{status}</p>}
        </div>
      )}
    </section>
  )
}

/** 前提の文が、結んだあとで書き換わったもの。間違いとは限らないので、畳んで出し、数の印は付けない。 */
function Stale() {
  const desk = useDesk()
  const { project } = desk
  const [open, setOpen] = useState(false)
  const list = project.stale
  if (!list.length) return null
  const name = t('前提が書き換わった段落 {n}件', { n: list.length })
  return (
    <section aria-label={name}>
      <div className="group">
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'right'} />
          {name}
        </button>
      </div>
      {open &&
        list.map(({ edge, now }) => (
          <article key={edge.id} className="finding" onClick={() => desk.reveal(edge.to.file, { block: edge.to.block, quote: null })}>
            <header>
              <span>{project.title(edge.to.file)}</span>
            </header>
            <Reading block={edge.to} />
            <p className="quiet">{t('この段落が前提にしている文が、次のように変わりました。')}</p>
            <Pieces type="paragraph" pieces={legible(edge.seen!, now)} />
            <div className="replies" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="btn is-small is-on" onClick={() => project.confirmEdge(edge.id)}>
                {t('確認済みにする')}
              </button>
              <button type="button" className="btn is-small" onClick={() => desk.reveal(edge.from.file, { block: edge.from.block, quote: null })}>
                {isCanvasRef(edge.from) ? t('キャンバスで表示') : t('前提の段落を表示')}
              </button>
            </div>
          </article>
        ))}
    </section>
  )
}

/** 名前が変わったか、消えた資料。根拠の記録は残っているので、つなぎ直せるようにする。 */
function MissingSources() {
  const desk = useDesk()
  const { project } = desk
  const [open, setOpen] = useState(false)
  const [there, setThere] = useState<string[] | null>(null)
  useEffect(() => {
    const load = () => void project.backend.listSources().then(setThere, () => {})
    load()
    // ほかのアプリでファイルを動かして戻ってきたとき。
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [project, project.version])
  const list = there ? project.missingSources(there) : []
  const relink = (from: string, to: string) => {
    const back = project.moveSource(from, to)
    desk.say(t('根拠の資料を「{name}」に変更しました', { name: fileName(to) }), { name: t('元に戻す'), run: back }, 10_000)
  }
  if (!list.length) return null
  const name = t('見つからない資料 {n}件', { n: list.length })
  return (
    <section aria-label={name}>
      <div className="group">
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'right'} />
          {name}
        </button>
      </div>
      {open &&
        list.map(({ source, used }) => (
          <article key={source} className="finding" onClick={() => desk.reveal(used[0].path, used[0].evidence)}>
            <header>
              <span>{fileName(source)}</span>
            </header>
            <p>{t('この資料は、sources フォルダにありません。{n}か所で根拠になっています。', { n: used.length })}</p>
            {there!.length > 0 && (
              <div className="replies" onClick={(e) => e.stopPropagation()}>
                <select aria-label={t('{name} の代わりの資料', { name: fileName(source) })} value="" onChange={(e) => relink(source, e.target.value)}>
                  <option value="" disabled>
                    {t('名前が変わった資料を選択…')}
                  </option>
                  {there!.map((f) => (
                    <option key={f} value={f}>
                      {f.replace(/^sources\//, '')}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </article>
        ))}
    </section>
  )
}

/** 自動で見つけたもの。直せば消えるので、無視するボタンは置かない。 */
function Problems({ name, list, folded = false }: { name: string; list: Problem[]; folded?: boolean }) {
  const desk = useDesk()
  const [open, setOpen] = useState(!folded)
  if (!list.length) return null
  return (
    <section aria-label={name}>
      <div className="group">
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'right'} />
          {name}
        </button>
      </div>
      {open &&
        list.map((p, i) => (
          <article key={`${p.path}#${p.block}#${i}`} className="finding" onClick={() => desk.reveal(p.path, p)}>
            <header>
              <span>{desk.project.title(p.path)}</span>
            </header>
            {p.quote && (
              <p className="raw">
                {p.suggestion === null ? (
                  p.quote.exact
                ) : (
                  <>
                    <del>{p.quote.exact}</del> <ins>{p.suggestion}</ins>
                  </>
                )}
              </p>
            )}
            <p dangerouslySetInnerHTML={{ __html: qmdInlineHtml(p.message) }} />
            {p.suggestion !== null && (
              <div className="replies" onClick={(e) => e.stopPropagation()}>
                <button type="button" className="btn is-small is-on" onClick={() => desk.mend(p)}>
                  {t('修正')}
                </button>
              </div>
            )}
          </article>
        ))}
    </section>
  )
}

/** 本で使う記号の一覧。数式のない本では出さず、普段は畳んでおく (#45)。 */
function SymbolsSection() {
  const desk = useDesk()
  const { project, path } = desk
  const [open, setOpen] = useState(false)
  const [sym, setSym] = useState('')
  const [meaning, setMeaning] = useState('')
  const [unit, setUnit] = useState('')
  const entries = project.symbols

  const hasMath = useMemo(() => {
    if (entries.length > 0) return true
    for (const p of project.book) {
      let found = false
      project.chapter(p).doc.descendants((n) => {
        if (n.type.name === 'mathInline' || n.type.name === 'mathBlock') found = true
        return !found
      })
      if (found) return true
    }
    return false
  }, [project, project.version, entries.length])

  if (!hasMath) return null

  // 同じ記号に複数の意味が登録されている組（見送り済みも含めてトグル可能にする）。
  const bySymbol = new Map<string, Set<string>>()
  for (const e of entries) {
    const set = bySymbol.get(e.symbol) ?? new Set<string>()
    set.add(e.meaning)
    bySymbol.set(e.symbol, set)
  }
  const duplicated = new Set([...bySymbol.entries()].filter(([, set]) => set.size > 1).map(([s]) => s))
  const symbolsPath = inFolder('symbols.qmd', '', project.here.folder)
  const hasPage = project.shelf.includes(symbolsPath)
  const label = entries.length ? t('記号一覧 {n}件', { n: entries.length }) : t('記号一覧')

  const add = (ev: React.FormEvent) => {
    ev.preventDefault()
    if (!sym.trim() || !meaning.trim()) return
    const next = [...entries, { id: `sym-${Date.now()}`, symbol: sym.trim(), meaning: meaning.trim(), unit: unit.trim(), chapter: path }]
    void project.saveSymbols(next)
    setSym('')
    setMeaning('')
    setUnit('')
  }
  const remove = (id: string) => {
    const target = entries.find((e) => e.id === id)
    if (!target) return
    const before = entries
    void project.saveSymbols(entries.filter((e) => e.id !== id))
    desk.say(t('記号「{x}」を削除しました', { x: target.symbol }), { name: t('取り消す'), run: () => void project.saveSymbols(before) }, 10_000)
  }
  const toggleAllow = (id: string) => void project.saveSymbols(entries.map((e) => (e.id === id ? { ...e, allowed: !e.allowed } : e)))
  const exportPage = () => {
    void project.writeSymbolsPage().then(
      (pagePath) => desk.say(t('巻末の記号一覧（symbols.qmd）を書き出しました'), { name: t('ページを表示'), run: () => desk.open(pagePath) }, 10_000),
      (e) => desk.say(e instanceof Error ? e.message : String(e)),
    )
  }

  return (
    <section aria-label={label}>
      <div className="group">
        <button type="button" className="fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'right'} />
          {label}
        </button>
      </div>
      {open && (
        <div className="finding symbols-box">
          <form className="symbols-form" onSubmit={add}>
            <input type="text" className="sym-in" placeholder={t('記号')} value={sym} onChange={(e) => setSym(e.target.value)} />
            <input type="text" className="meaning-in" placeholder={t('意味')} value={meaning} onChange={(e) => setMeaning(e.target.value)} />
            <input type="text" className="unit-in" placeholder={t('単位')} value={unit} onChange={(e) => setUnit(e.target.value)} />
            <button type="submit" className="btn is-small is-on" disabled={!sym.trim() || !meaning.trim()}>
              {t('追加')}
            </button>
          </form>
          {entries.length > 0 && (
            <ul className="rules symbols-list">
              {entries.map((e) => (
                <li key={e.id} className={e.allowed ? 'is-allowed' : ''}>
                  <span dangerouslySetInnerHTML={{ __html: qmdInlineHtml(e.symbol.startsWith('$') ? e.symbol : `$${e.symbol}$`) }} />
                  <span>{e.meaning}</span>
                  {e.unit && <span className="quiet">({e.unit})</span>}
                  <span className="symbols-acts">
                    {duplicated.has(e.symbol) && (
                      <button type="button" className="btn is-small" onClick={() => toggleAllow(e.id)}>
                        {e.allowed ? t('見送りを解除') : t('見送る')}
                      </button>
                    )}
                    <button type="button" className="btn is-small" onClick={() => remove(e.id)}>
                      {t('削除')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {entries.length > 0 && (
            <div className="replies">
              <button type="button" className="btn is-small" onClick={exportPage}>
                {t('記号一覧を書き出す')}
              </button>
              {hasPage && (
                <button type="button" className="btn is-small" onClick={() => desk.open(symbolsPath)}>
                  {t('ページを表示')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
