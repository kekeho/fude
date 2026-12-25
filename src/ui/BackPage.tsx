import { useState } from 'react'
import { citesAll, setCitesAll, type BackPage as Kind } from '../qmd/backmatter'
import { useDesk } from './hooks'
import { t } from '../i18n'

/** 文献と索引の一覧の上に出す、巻末のページの有無。なければ、その場で足せる。 */
export function BackPage({ kind }: { kind: Kind }) {
  const desk = useDesk()
  const { project } = desk
  const [busy, setBusy] = useState(false)
  /** 押した印は、書き換えを待たずに付ける。 */
  const [all, setAll] = useState<boolean | null>(null)
  const page = project.backPage(kind)
  const refs = kind === 'references'
  const attempt = async (job: () => Promise<void>) => {
    setBusy(true)
    try {
      if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      await job()
    } catch (e) {
      desk.say(e instanceof Error ? e.message : String(e), undefined, 12_000)
    }
    setBusy(false)
  }
  const add = () =>
    attempt(async () => {
      // 文献の一覧は本のいちばん後ろに付くので、ページがないと、索引のあとに題もなく続いてしまう。
      const both = !refs && project.bib.length > 0 && project.canAddBackPage('references')
      if (both) await project.addBackPage('references')
      const path = await project.addBackPage(kind)
      desk.say(refs ? t('参考文献のページを、本の終わりに追加しました') : both ? t('参考文献と索引のページを、本の終わりに追加しました') : t('索引のページを、本の終わりに追加しました'), { name: t('表示|操作'), run: () => desk.open(path) }, 10_000)
    })
  if (!page && !project.canAddBackPage(kind)) return null
  return (
    <div className="back-page">
      <p>
        {page ? (refs ? t('引用した文献の一覧が、「{title}」のページに載ります。', { title: project.title(page) }) : t('登録した語が、「{title}」のページに載ります。', { title: project.title(page) })) : refs ? t('引用した文献の一覧は、書き出すと本の最後に付きます。ページを追加すると、目次にも載ります。') : t('索引を本に載せるには、索引のページを追加してください。PDF ではページ番号、EPUB と Web では章へのリンクが並びます。')}
        {page ? (
          <button type="button" className="btn is-small" onClick={() => desk.open(page)}>
            {t('ページを表示')}
          </button>
        ) : (
          <button type="button" className={`btn is-small${refs ? '' : ' is-on'}`} disabled={busy} onClick={() => void add()}>
            {refs ? t('参考文献のページを追加') : t('索引のページを追加')}
          </button>
        )}
      </p>
      {refs && page && (
        <label className="check">
          <input type="checkbox" checked={all ?? citesAll(project.here.quarto)} disabled={busy} onChange={(e) => (setAll(e.target.checked), void attempt(async () => void (await project.arrange((q) => setCitesAll(q, e.target.checked)))).then(() => setAll(null)))} />
          {t('引用していない文献も載せる')}
        </label>
      )}
    </div>
  )
}
