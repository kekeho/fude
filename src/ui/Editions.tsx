import { useEffect, useMemo, useState } from 'react'
import { ready } from '../ai'
import { partTitle } from '../book'
import { readBook } from '../bookSettings'
import { createEdition, LANGUAGES, partTitles, type EditionPlan } from '../editions/create'
import { isLanguage, languageName, ownName } from '../editions/edition'
import type { Term } from '../editions/glossary'
import { leftOf } from '../editions/pairs'
import { translateNames } from '../editions/translate'
import { useDesk } from './hooks'
import { Icon } from './icons'
import { Dialog } from './Sync'
import { t } from '../i18n'

const said = (e: unknown) => (e instanceof Error ? e.message : String(e))
const OTHER = '…'

/** 言語版を加える。決めるのは言語と書名だけで、章立ては元の本から写す。 */
export function NewEdition({ close, made }: { close: () => void; made: (folder: string) => void }) {
  const desk = useDesk()
  const { project } = desk
  const main = project.editions[0]
  const now = useMemo(() => readBook(main.quarto ?? ''), [main])
  const parts = useMemo(() => partTitles(main.quarto), [main])
  const taken = project.editions.map((e) => e.lang)
  const free = LANGUAGES.filter((l) => !taken.includes(l) && !project.editions.some((e) => e.folder === l))
  const [plan, setPlan] = useState<EditionPlan>({ lang: free[0], title: '', subtitle: '', author: now.author, parts: parts.map(() => '') })
  const [other, setOther] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const change = (next: Partial<EditionPlan>) => setPlan({ ...plan, ...next })
  const usable = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(plan.lang) && isLanguage(plan.lang) && !taken.includes(plan.lang)
  const fill = async () => {
    setBusy(t('翻訳中…'))
    setError('')
    try {
      if (!(await ready(project.backend))) throw new Error(t('使用する AI を、設定で選択してください'))
      const names = [now.title, now.subtitle, ...parts]
      const [title, subtitle, ...rest] = await translateNames(project, plan.lang, names)
      change({ title, subtitle: now.subtitle && subtitle, parts: rest })
    } catch (e) {
      setError(said(e))
    }
    setBusy('')
  }
  const create = async () => {
    setBusy(t('作成中…'))
    setError('')
    try {
      await desk.save()
      made(await createEdition(project, { ...plan, title: plan.title.trim() || now.title }))
    } catch (e) {
      setError(said(e))
      setBusy('')
    }
  }
  return (
    <Dialog name={t('言語版を追加')} close={() => !busy && close()}>
      <form
        className="fields new-edition"
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <p>{t('元の本と同じ章立てで、別の言語の原稿を作ります。左右に並べて、段落ごとに見比べながら書けます。')}</p>
        <div className="choices">
          <label>
            <span>{t('言語')}</span>
            <select autoFocus value={other ? OTHER : plan.lang} disabled={!!busy} onChange={(e) => (setOther(e.target.value === OTHER), change({ lang: e.target.value === OTHER ? '' : e.target.value }))}>
              {free.map((l) => (
                <option key={l} value={l}>
                  {languageName(l) === ownName(l) ? ownName(l) : t('{name}（{id}）', { name: languageName(l), id: ownName(l) })}
                </option>
              ))}
              <option value={OTHER}>{t('ほかの言語…')}</option>
            </select>
          </label>
          {other && (
            <label>
              <span>{t('言語コード')}</span>
              <input type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="sv, pt-BR" value={plan.lang} disabled={!!busy} onChange={(e) => change({ lang: e.target.value.trim() })} />
            </label>
          )}
        </div>
        <label className="named">
          <span>{t('書名')}</span>
          <input type="text" lang={plan.lang} placeholder={now.title} value={plan.title} disabled={!!busy} onChange={(e) => change({ title: e.target.value })} />
        </label>
        {now.subtitle && (
          <label className="named">
            <span>{t('副題')}</span>
            <input type="text" lang={plan.lang} placeholder={now.subtitle} value={plan.subtitle} disabled={!!busy} onChange={(e) => change({ subtitle: e.target.value })} />
          </label>
        )}
        {!now.locked.includes('author') && (
          <label className="named">
            <span>{t('著者')}</span>
            <input type="text" lang={plan.lang} value={plan.author} disabled={!!busy} onChange={(e) => change({ author: e.target.value })} />
          </label>
        )}
        {parts.map((name, i) => (
          <label key={i} className="named">
            <span>{t('部のタイトル')}</span>
            <input type="text" lang={plan.lang} placeholder={name} value={plan.parts[i]} disabled={!!busy} onChange={(e) => change({ parts: plan.parts.map((x, k) => (k === i ? e.target.value : x)) })} />
          </label>
        ))}
        <p className="quiet">{t('本のフォルダの中に、フォルダ「{name}」を作成します。元の原稿は変更しません。', { name: plan.lang || '…' })}</p>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn is-left" disabled={!!busy || !usable} title={t('書名、副題、部のタイトルを AI で翻訳')} onClick={() => void fill()}>
            {busy || t('タイトルを AI で翻訳')}
          </button>
          <button type="button" className="btn" disabled={!!busy} onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={!!busy || !usable}>
            {t('作成')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** 訳語の決まりごと。表計算などからの貼り付けも受ける。 */
export function GlossaryDialog({ close }: { close: () => void }) {
  const desk = useDesk()
  const [rows, setRows] = useState<Term[]>(() => [...desk.glossary, ['', '']])
  const [error, setError] = useState('')
  const [main, twin] = [desk.project.editions[0], desk.project.editionOf(desk.twin?.path || desk.main.path)]
  const other = twin.folder ? twin : desk.project.editionOf(desk.main.path)
  // 最後の行は、いつも空けておく。
  const put = (next: Term[]) => setRows(next.at(-1)?.some((x) => x?.trim()) ?? true ? [...next, ['', '']] : next)
  const set = (i: number, k: number, value: string) => put(rows.map((r, n) => (n === i ? (Object.assign([...r], { [k]: value }) as unknown as Term) : r)))
  const paste = (i: number, e: React.ClipboardEvent) => {
    const text = e.clipboardData.getData('text/plain')
    if (!/[\t\n]/.test(text.trim())) return
    e.preventDefault()
    const made = text.trim().split(/\r?\n/).map((l) => l.replace(/^\s*\||\|\s*$/g, '').split(/\t|\s*\|\s*/).map((x) => x.trim())).filter((c) => c.length > 1 && !/^:?-+:?$/.test(c[0])).map((c) => [c[0], c[1], c[2] ?? ''] as Term)
    put([...rows.slice(0, i), ...made, ...rows.slice(i).filter((r) => r.some((x) => x?.trim()))])
  }
  const save = async () => {
    try {
      await desk.saveGlossary(rows.filter(([a, b]) => a.trim() && b.trim()))
      close()
    } catch (e) {
      setError(said(e))
    }
  }
  return (
    <Dialog name={t('訳語集')} wide close={close}>
      <p>{t('訳し方を決めた言葉を登録します。AI の翻訳がこれに従い、違う訳になっている段落も分かります。')}</p>
      <div className="glossary" role="table" aria-label={t('訳語集')}>
        <div role="row" className="heads">
          <span role="columnheader">{languageName(main.lang)}</span>
          <span role="columnheader">{languageName(other.lang)}</span>
          <span role="columnheader">{t('補足')}</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div role="row" key={i}>
            {[main.lang, other.lang, main.lang].map((lang, k) => (
              <input key={k} type="text" lang={lang} aria-label={[languageName(main.lang), languageName(other.lang), t('補足')][k]} autoFocus={i === rows.length - 1 && k === 0} value={r[k] ?? ''} onPaste={(e) => k === 0 && paste(i, e)} onChange={(e) => set(i, k, e.target.value)} />
            ))}
            <button type="button" className="icon is-small" aria-label={t('この行を削除')} disabled={i === rows.length - 1} onClick={() => setRows(rows.filter((_, n) => n !== i))}>
              <Icon name="x" />
            </button>
          </div>
        ))}
      </div>
      <p className="quiet">{t('訳が2つ以上あるときは、「/」で区切ります。表計算ソフトの2列を、そのままペーストすることもできます。')}</p>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="end">
        <button type="button" className="btn" onClick={close}>
          {t('キャンセル')}
        </button>
        <button type="button" className="btn is-main" onClick={() => void save()}>
          {t('保存')}
        </button>
      </div>
    </Dialog>
  )
}

/** 章ごとの、未訳と要更新の数。 */
export function Survey({ close, go }: { close: () => void; go: (path: string) => void }) {
  const desk = useDesk()
  const { project } = desk
  const others = project.editions.slice(1)
  const folder = desk.twinFolder || project.editionOf(desk.main.path).folder || others[0].folder
  const own = others.find((e) => e.folder === folder)!
  const number = project.numbers()
  const [rows, setRows] = useState<{ path: string; left: ReturnType<typeof leftOf> | null }[]>([])
  useEffect(() => {
    setRows(project.editions[0].book.map((path) => {
      const peer = project.counterpart(path, folder)
      return { path, left: peer ? leftOf(project.pairing(path, peer)) : null }
    }))
  }, [project, project.version, folder])
  const sum = rows.reduce((n, r) => ({ all: n.all + (r.left?.all ?? 0), rest: n.rest + (r.left ? r.left.missing + r.left.stale : 0) }), { all: 0, rest: 0 })
  return (
    <Dialog name={t('{lang}版の翻訳状況', { lang: languageName(own.lang) })} wide close={close}>
      <p className="num">{t('{all}段落中{done}段落が翻訳済みです。', { all: sum.all, done: sum.all - sum.rest })}</p>
      <div className="by-chapter survey">
        {project.editions[0].parts
          .filter((p) => p.chapters.some((c) => project.editions[0].book.includes(c)))
          .map((part) => (
            <section key={part.title + part.chapters[0]}>
              {part.title && <h3>{partTitle(part.title)}</h3>}
              {part.chapters.map((path) => {
                const left = rows.find((r) => r.path === path)?.left
                const done = left ? left.all - left.missing - left.stale : 0
                return (
                  <button key={path} type="button" onClick={() => go(path)}>
                    <span className="num no">{number.get(path)}</span>
                    <span className="name">{project.title(path)}</span>
                    <span className="meter">
                      <i style={{ width: `${left?.all ? (100 * done) / left.all : 0}%` }} />
                    </span>
                    <span className="num size">{!left ? t('原稿なし') : left.missing ? t('未訳 {n}', { n: left.missing }) : ''}</span>
                    <span className="num part">{left?.stale ? t('要更新 {n}', { n: left.stale }) : ''}</span>
                  </button>
                )
              })}
            </section>
          ))}
      </div>
      <div className="end">
        <button type="button" className="btn is-main" onClick={close}>
          {t('閉じる')}
        </button>
      </div>
    </Dialog>
  )
}
