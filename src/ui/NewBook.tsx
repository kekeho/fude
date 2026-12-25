import { useState } from 'react'
import type { Backend, ProjectInfo } from '../platform/backend'
import { folderName, newBook, papersOf, usualPaper, type Kind, type Plan } from '../newbook'
import { getLang, t } from '../i18n'
import { Dialog } from './Sync'

const KINDS: { id: Kind; name: string; about: string }[] = [
  { id: 'story', name: '小説・読み物', about: '章番号を付けない。小説、エッセイ、伝記など' },
  { id: 'practical', name: '実用書・技術書', about: '章と節に番号を付け、参考文献を使える' },
  { id: 'paper', name: '論文', about: '1つの原稿で書き、著者・所属・要旨や参考文献を扱える' },
]

/** 新しい本を作る。決めることは少なくし、どれもあとから変えられる。 */
export function NewBook({ backend, close, made }: { backend: Backend; close: () => void; made: (info: ProjectInfo) => void }) {
  const [plan, setPlan] = useState<Plan>(() => ({ title: '', author: '', kind: 'story', lang: getLang(), vertical: true, paper: '' }))
  const [busy, setBusy] = useState(false)
  /** 過去の表現は、残していなかった分をあとから作れない。はじめから残す。 */
  const [history, setHistory] = useState(true)
  const [error, setError] = useState('')
  const change = (next: Partial<Plan>) => setPlan({ ...plan, ...next })
  const folder = folderName(plan.title)
  const papers = papersOf(plan.lang)
  const paper = papers.some((p) => p.id === plan.paper) ? plan.paper : usualPaper(plan.lang, plan.kind)
  const create = async () => {
    setBusy(true)
    setError('')
    try {
      const info = await backend.createProject(folder, newBook({ ...plan, paper }))
      if (info) {
        // 履歴を始められなくても、本はもうできている。あとから「履歴」で始められる。
        if (history) await backend.git.state().then((now) => (now.repo ? undefined : backend.git.init())).catch(() => {})
        return made(info)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }
  return (
    <Dialog name={t('新しい本を作成')} close={() => !busy && close()}>
      <form
        className="fields new-book"
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        <input type="text" aria-label={t('書名')} placeholder={t('書名')} value={plan.title} disabled={busy} onChange={(e) => change({ title: e.target.value })} autoFocus />
        <input type="text" aria-label={t('著者名（省略可）')} placeholder={t('著者名（省略可）')} value={plan.author} disabled={busy} onChange={(e) => change({ author: e.target.value })} />
        <div className="book-kinds" role="radiogroup" aria-label={t('本の種類')}>
          {KINDS.map((k) => (
            <button key={k.id} type="button" role="radio" aria-checked={plan.kind === k.id} className={plan.kind === k.id ? 'is-on' : ''} disabled={busy} onClick={() => change({ kind: k.id })}>
              <b>{t(k.name)}</b>
              <small>{t(k.about)}</small>
            </button>
          ))}
        </div>
        <div className="choices">
          <label>
            <span>{t('本の言語')}</span>
            <select value={plan.lang} disabled={busy} onChange={(e) => change({ lang: e.target.value as Plan['lang'] })}>
              <option value="ja">日本語</option>
              <option value="en">English</option>
            </select>
          </label>
          {plan.lang === 'ja' && plan.kind === 'story' && (
            <label>
              <span>{t('組み方向')}</span>
              <select value={plan.vertical ? 'v' : 'h'} disabled={busy} onChange={(e) => change({ vertical: e.target.value === 'v' })}>
                <option value="v">{t('縦書き')}</option>
                <option value="h">{t('横書き')}</option>
              </select>
            </label>
          )}
          <label>
            <span>{t('判型')}</span>
            <select value={paper} disabled={busy} onChange={(e) => change({ paper: e.target.value })}>
              {papers.map((p) => (
                <option key={p.id} value={p.id}>
                  {t('{name}（{w} × {h} mm）', { name: t(p.name), w: p.width, h: p.height })}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="tick-field">
          <input type="checkbox" checked={history} disabled={busy} onChange={(e) => setHistory(e.target.checked)} />
          {t('書きながら履歴を残す（過去の表現を見られます）')}
        </label>
        <p className="quiet">{folder ? t('選択した場所に、フォルダ「{name}」を作成します。書名や判型は、あとから「本の設定」で変更できます。', { name: folder }) : t('縦書きと判型は、PDF と EPUB に反映されます。編集画面は横書きです。')}</p>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={busy || !folder}>
            {t('保存場所を選択…')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
