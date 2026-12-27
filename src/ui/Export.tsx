import { useEffect, useMemo, useRef, useState } from 'react'
import { bookFormats } from '../book'
import { bookInfo } from '../cover/wiring'
import { writeReasons } from '../reasons'
import { writeTexBundle } from '../texExport'
import { checkAnonymity, inspectPdf, type AnonymityReport } from '../review/submission'
import { remember } from '../settings'
import type { Desk } from '../desk'
import { checkRefs, type Problem } from '../review/refs'
import { useDesk, useStored } from './hooks'
import { chapterInfo } from './Sidebar'
import { nextUnwritten, progressOf } from './tree'
import { Dialog } from './Sync'
import { explain } from '../exportError'
import { inFolder, languageName, type Edition } from '../editions/edition'
import { lendFigures } from '../editions/figures'
import { leftOf } from '../editions/pairs'
import { resolvePath } from '../qmd/paths'
import { t } from '../i18n'

export interface Exports {
  open: () => void
  /** Quarto が要る仕事の失敗を、窓で知らせる。入れ方の案内があるときだけ true。 */
  explain: (why: string) => boolean
  dialog: React.ReactNode
}
interface Chosen {
  formats: string[]
  profile: string
}

/** 本の書き出し。形式を選んで始めると、あとは知らせで進み具合を見せ、原稿は書き続けられる。 */
export function useExport(): Exports {
  const desk = useDesk()
  const { project } = desk
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState<{ name: string; why: string } | null>(null)
  const busy = useRef(false)

  const run = async (edition: Edition, formats: { id: string; name: string }[], profile: string) => {
    setOpen(false)
    if (busy.current) return
    busy.current = true
    const { exporter } = project.backend
    let made = ''
    let canceled = false
    const cancel = () => ((canceled = true), void exporter.cancel())
    try {
      if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      const outdated = await lendFigures(project, edition)
      for (const f of formats) {
        const tell = (more: string) => !canceled && desk.say(`${t('{name} を書き出しています…', { name: f.name })}${more}`, { name: t('キャンセル'), run: cancel }, 900_000)
        tell('')
        try {
          made = await exporter.run(edition.folder, f.id, profile || null, ({ done, all, stage }) => tell(stage ? ` ${t('組版中（{stage}）', { stage })}` : ` ${done}/${all}`))
        } catch (e) {
          if (canceled) return desk.say(t('書き出しをキャンセルしました'))
          desk.hush()
          return setFailed({ name: f.name, why: e instanceof Error ? e.message : String(e) })
        }
        if (canceled) return desk.say(t('書き出しをキャンセルしました'))
      }
      const path = made
      let pageNote = ''
      if (path.endsWith('.pdf')) {
        try {
          const pdfBytes = await project.backend.readBytes(path)
          const report = await inspectPdf(pdfBytes)
          const storedLimit = Number(remember<string>(`pageLimit:${project.info.path}`, '').get() || 0)
          const over = storedLimit > 0 && report.bodyPages > storedLimit ? t('（上限を{n}ページ超過）', { n: report.bodyPages - storedLimit }) : ''
          const authorWarn = report.pdfAuthor ? t('（PDF作者名: {name}）', { name: report.pdfAuthor }) : ''
          pageNote = t('（全{total}ページ・本文{body}ページ）', { total: report.totalPages, body: report.bodyPages }) + over + authorWarn
        } catch {
          // PDF の読み取りに失敗しても書き出し自体は完了している。
        }
      }
      const note = outdated.length ? t('（元の本で変更された図が{n}点あります: {files}）', { n: outdated.length, files: outdated.join(t('、')) }) : ''
      desk.say(t('{path} に書き出しました', { path }) + pageNote + note, { name: t('開く|ファイル'), run: () => void exporter.open(path, false).catch((e) => desk.say(String(e))) }, 30_000, { name: t('Finder で表示'), run: () => void exporter.open(path, true).catch((e) => desk.say(String(e))) })
    } catch (e) {
      desk.say(e instanceof Error ? e.message : String(e))
    } finally {
      busy.current = false
    }
  }

  return {
    open: () => (busy.current ? undefined : setOpen(true)),
    explain: (why) => !!missing(why) && (setFailed({ name: '', why }), true),
    dialog: open ? <ExportDialog desk={desk} run={run} close={() => setOpen(false)} /> : failed ? <Failed {...failed} close={() => setFailed(null)} /> : null,
  }
}

/** 本に残っている、書きかけの所。あっても書き出せるので、止めずに知らせるだけにする。 */
function Leftovers({ desk, close }: { desk: Desk; close: () => void }) {
  const { project } = desk
  const [problems, setProblems] = useState<Problem[]>([])
  useEffect(() => {
    let live = true
    void checkRefs(project).then(
      (list) => live && setProblems(list.filter((p) => !p.minor)),
      () => {},
    )
    return () => void (live = false)
  }, [project])
  const chapters = project.book.map(chapterInfo(desk))
  const all = progressOf(chapters)
  const todo = project.book.flatMap((path) =>
    project
      .chapter(path)
      .sidecar.notes.filter((n) => n.kind === 'todo' && !n.done)
      .map((n) => ({ path, block: n.block, quote: n.quote })),
  )
  const blank = nextUnwritten(chapters, '', -1)
  const rows = [
    { n: problems.length, name: t('参照と数式の問題 {n}件', { n: problems.length }), at: problems[0] },
    { n: todo.length, name: t('未決事項 {todo}件', { todo: todo.length }), at: todo[0] },
    { n: all.total - all.written, name: t('書いていない節 {n}件', { n: all.total - all.written }), at: blank && { ...blank, quote: null } },
  ].filter((r) => r.n > 0 && r.at)
  if (!rows.length) return null
  return (
    <div className="leftovers" role="group" aria-label={t('書きかけの所')}>
      <span>{t('書きかけの所')}</span>
      {rows.map((r) => (
        <button key={r.name} type="button" className="btn is-small" title={t('最初の1件へ移動')} onClick={() => (close(), desk.reveal(r.at!.path, { block: r.at!.block, quote: r.at!.quote }))}>
          {r.name}
        </button>
      ))}
    </div>
  )
}

/** まだ訳していない段落。あっても書き出せるので、知らせるだけにする。 */
function Untranslated({ desk, folder, close }: { desk: Desk; folder: string; close: () => void }) {
  const { project } = desk
  const left = useMemo(
    () =>
      project.editions[0].book.flatMap((path) => {
        const peer = project.counterpart(path, folder)
        const { missing, stale } = peer ? leftOf(project.pairing(path, peer)) : { missing: 0, stale: 0 }
        return missing + stale ? [{ peer: peer!, missing, stale }] : []
      }),
    [project, folder],
  )
  const sum = (key: 'missing' | 'stale') => left.reduce((n, x) => n + x[key], 0)
  const rows = [
    { n: sum('missing'), name: t('未訳 {n}', { n: sum('missing') }), at: left.find((x) => x.missing) },
    { n: sum('stale'), name: t('要更新 {n}', { n: sum('stale') }), at: left.find((x) => x.stale) },
  ].filter((r) => r.n)
  if (!rows.length) return null
  return (
    <div className="leftovers" role="group" aria-label={t('翻訳が必要な段落')}>
      <span>{t('翻訳が必要な段落')}</span>
      {rows.map((r) => (
        <button key={r.name} type="button" className="btn is-small" title={t('最初の章へ移動')} onClick={() => (close(), desk.open(r.at!.peer))}>
          {r.name}
        </button>
      ))}
    </div>
  )
}

/** 投稿前の点検（ページ上限・匿名投稿の身元漏れ）。必要なときだけ開く。 */
function SubmissionCheck({ desk, edition, close }: { desk: Desk; edition: Edition; close: () => void }) {
  const { project } = desk
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useStored<string>(`pageLimit:${project.info.path}`, '')
  const [extra, setExtra] = useStored<string>(`anonExtra:${project.info.path}`, '')
  const [report, setReport] = useState<AnonymityReport | null>(null)
  useEffect(() => {
    if (!open) return
    let live = true
    const terms = extra
      .split(/[,、，\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
    void checkAnonymity(project, edition.book, terms).then((r) => live && setReport(r), () => {})
    return () => void (live = false)
  }, [open, project, edition, extra])

  return (
    <div className="leftovers" role="group" aria-label={t('投稿前の点検')}>
      <button type="button" className="btn is-small" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('投稿前の点検（ページ数・匿名）')}
      </button>
      {open && (
        <div style={{ width: '100%', display: 'grid', gap: 6, marginTop: 6 }}>
          <label className="labelled">
            <span>{t('本文ページ数の上限')}</span>
            <input type="number" min={0} placeholder={t('例: 12（空欄なら上限なし）')} value={limit} onChange={(e) => setLimit(e.target.value)} />
          </label>
          <label className="labelled">
            <span>{t('匿名点検で追加確認する語')}</span>
            <input type="text" placeholder={t('カンマ区切り（研究室名、システム名など）')} value={extra} onChange={(e) => setExtra(e.target.value)} />
          </label>
          {report && (
            <>
              <p className="quiet" style={{ margin: 0 }}>
                {t('調べた項目: {items}', { items: report.checkedItems.join(t('、')) })}
              </p>
              {report.hits.length === 0 ? (
                <p className="quiet" style={{ margin: 0 }}>
                  {t('上記の項目では該当箇所が見つかりませんでした（「私たちの以前の研究」等の表現は目視で確認してください）。')}
                </p>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {report.hits.slice(0, 12).map((h, i) => (
                    <button key={i} type="button" className="btn is-small" title={h.message} onClick={() => h.block && (close(), desk.reveal(h.path, h))}>
                      {h.term}
                    </button>
                  ))}
                  {report.hits.length > 12 && <span className="quiet">{t('ほか {n}件', { n: report.hits.length - 12 })}</span>}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function ExportDialog({ desk, run, close }: { desk: Desk; run: (edition: Edition, formats: { id: string; name: string }[], profile: string) => void; close: () => void }) {
  const { project } = desk
  const [all, setAll] = useState<{ id: string; name: string }[]>([])
  const [profiles, setProfiles] = useState<string[]>([])
  const [chosen, setChosen] = useStored<Chosen>(`export:${project.info.path}`, { formats: [], profile: '' })
  const [folder, setFolder] = useState(project.front)
  const edition = project.editions.find((e) => e.folder === folder)!
  useEffect(() => {
    const fronts = edition.shelf.map((p) => {
      const first = project.chapter(p)?.doc.firstChild
      return first?.type.name === 'frontmatter' ? String(first.attrs.text ?? '') : null
    })
    void bookFormats(edition.quarto, (p) => project.backend.readText(resolvePath(inFolder('_quarto.yml', '', folder), p) ?? p), fronts).then(setAll)
    void project.backend.exporter.profiles(folder).then(setProfiles, () => {})
  }, [project, folder])
  const picked = all.filter((f) => chosen.formats.includes(f.id))
  // 初めてのときは、最初の1つを選んでおく。
  const formats = picked.length
    ? picked
    : all
        .filter((f) => /pdf/.test(f.id))
        .concat(all)
        .slice(0, 1)
  const profile = profiles.includes(chosen.profile) ? chosen.profile : ''
  const toggle = (id: string) => setChosen({ ...chosen, formats: formats.some((f) => f.id === id) ? formats.filter((f) => f.id !== id).map((f) => f.id) : [...formats.map((f) => f.id), id] })
  /** メモ、根拠、前提を、普通のテキストとして持ち出す。 */
  const reasons = async () => {
    close()
    try {
      const path = await writeReasons(project, bookInfo(project.info.quarto).title || project.info.name)
      desk.say(t('{path} に書き出しました', { path }), { name: t('Finder で表示'), run: () => void project.backend.exporter.open(path, true).catch((e) => desk.say(String(e))) }, 15_000)
    } catch (e) {
      desk.say(e instanceof Error ? e.message : String(e))
    }
  }
  /** 学会公式の TeX テンプレートから \input できる本文断片（_tex/body.tex）と図・文献を書き出す。 */
  const exportTex = async () => {
    close()
    try {
      if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      await lendFigures(project, edition)
      const { path, failedFigures } = await writeTexBundle(project, edition)
      const warn = failedFigures.length ? t('（書き出せなかった図: {files}）', { files: failedFigures.join(t('、')) }) : ''
      desk.say(t('{path} に書き出しました', { path }) + warn, { name: t('Finder で表示'), run: () => void project.backend.exporter.open(path, true).catch((e) => desk.say(String(e))) }, 15_000)
    } catch (e) {
      desk.say(e instanceof Error ? e.message : String(e))
    }
  }
  /** 同じ種類の形式が2つあるときは、設定の名前も添える。 */
  const label = (f: { id: string; name: string }) => (all.some((x) => x !== f && x.name === f.name) ? t('{name}（{id}）', { name: f.name, id: f.id }) : f.name)
  return (
    <Dialog name={t('本を書き出す')} close={close}>
      <form
        className="fields export"
        onSubmit={(e) => {
          e.preventDefault()
          setChosen({ formats: formats.map((f) => f.id), profile })
          run(edition, formats, profile)
        }}
      >
        {project.editions.length > 1 && (
          <label className="labelled">
            <span>{t('言語版')}</span>
            <select value={folder} onChange={(e) => setFolder(e.target.value)}>
              {project.editions.map((e) => (
                <option key={e.folder} value={e.folder}>
                  {languageName(e.lang)}
                </option>
              ))}
            </select>
          </label>
        )}
        <fieldset>
          <legend>{t('形式')}</legend>
          {all.map((f) => (
            <label key={f.id} className="check">
              <input type="checkbox" checked={formats.includes(f)} onChange={() => toggle(f.id)} />
              {label(f)}
            </label>
          ))}
        </fieldset>
        {profiles.length > 0 && (
          <label className="labelled">
            <span>{t('プロファイル')}</span>
            <select value={profile} onChange={(e) => setChosen({ ...chosen, profile: e.target.value })}>
              <option value="">{t('なし')}</option>
              {profiles.map((p) => (
                <option key={p} value={p}>
                  {t('{name}（{id}）', { name: p, id: `_quarto-${p}.yml` })}
                </option>
              ))}
            </select>
          </label>
        )}
        {folder === project.front && <Leftovers desk={desk} close={close} />}
        <SubmissionCheck desk={desk} edition={edition} close={close} />
        {folder && <Untranslated desk={desk} folder={folder} close={close} />}
        <p className="quiet">{t('Quarto で書き出します。書き出し済みのほかの形式は、そのまま残ります。')}</p>
        <p className="quiet">
          {t('学会の公式テンプレートから \\input できる本文と図・文献を書き出せます。')}
          <button type="button" className="btn is-small" onClick={() => void exportTex()}>
            {t('TeX（\\input 用）を書き出す')}
          </button>
        </p>
        {(project.noteCount > 0 || project.logic.edges.length > 0 || project.order.some((p) => project.chapter(p).sidecar.notes.length + project.chapter(p).sidecar.evidence.length > 0)) && (
          <p className="quiet">
            {t('メモと根拠は、本には載りません。')}
            <button type="button" className="btn is-small" onClick={() => void reasons()}>
              {t('Markdown で書き出す')}
            </button>
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={!formats.length}>
            {t('書き出す')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** 書き出しに要るもののうち、まだ入っていないもの。 */
export const missing = (why: string): 'quarto' | 'tex' | null => (/quarto コマンドが見つかりません|quarto command wasn’t found/.test(why) ? 'quarto' : /No TeX installation was detected|quarto install tinytex/.test(why) ? 'tex' : null)

function Failed({ name, why, close }: { name: string; why: string; close: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const trouble = useMemo(() => explain(project, why), [why])
  const [copied, setCopied] = useState(false)
  const [first, ...rest] = why.split('\n')
  const need = missing(why)
  if (need)
    return (
      <Dialog name={need === 'quarto' ? t('Quarto のインストールが必要です') : t('PDF の書き出しには TeX が必要です')} close={close}>
        {need === 'quarto' ? (
          <p>{t('fude は、無料のソフト「Quarto」を使って本を組版します。ダウンロードページから Mac 用のインストーラを入手し、インストールしたら、もう一度書き出してください。')}</p>
        ) : (
          <>
            <p>{t('TeX は、PDF の版面を組む無料のソフトです。ターミナルで次のコマンドを実行し、完了したら、もう一度書き出してください。EPUB、Web ページ、Word は、TeX がなくても書き出せます。')}</p>
            <pre className="log">quarto install tinytex</pre>
          </>
        )}
        <div className="end">
          <button type="button" className="btn" onClick={close}>
            {t('閉じる')}
          </button>
          {need === 'quarto' ? (
            <button type="button" className="btn is-main" onClick={() => void project.backend.exporter.site().then(close, () => {})}>
              {t('ダウンロードページを開く')}
            </button>
          ) : (
            <button
              type="button"
              className="btn is-main"
              onClick={() =>
                void navigator.clipboard.writeText('quarto install tinytex').then(
                  () => setCopied(true),
                  () => {},
                )
              }
            >
              {copied ? t('コピーしました') : t('コマンドをコピー')}
            </button>
          )}
        </div>
      </Dialog>
    )
  return (
    <Dialog name={t('{name} を書き出せませんでした', { name })} wide close={close}>
      {trouble.said && <p>{trouble.said}</p>}
      <p className={trouble.said ? 'quiet' : undefined}>{rest.length ? t('Quarto から次のエラーが報告されました。') : first}</p>
      {rest.length > 0 && <pre className="log">{rest.join('\n')}</pre>}
      <div className="end">
        <button type="button" className={`btn${trouble.place ? '' : ' is-main'}`} onClick={close}>
          {t('閉じる')}
        </button>
        {trouble.place && (
          <button type="button" className="btn is-main" onClick={() => (close(), desk.reveal(trouble.place!.path, { block: trouble.place!.block, quote: null }))}>
            {t('原稿の該当箇所を表示')}
          </button>
        )}
      </div>
    </Dialog>
  )
}
