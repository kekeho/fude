import { useMemo, useState } from 'react'
import { editBook, readBook, Uneditable } from '../bookSettings'
import { papersOf, verticalCss } from '../newbook'
import { NUMERIC_CSL, NUMERIC_CSL_PATH, SUPERSCRIPT_CSL, SUPERSCRIPT_CSL_PATH } from '../qmd/citeStyle'
import type { Desk } from '../desk'
import { inFolder, languageName } from '../editions/edition'
import { getBookLang, t } from '../i18n'
import { Dialog } from './Sync'

/** 書名や判型など、本の設定。変えられるのは、書き方の分かる項目だけ。言語版を開いているときは、その版の設定。 */
export function BookSettings({ desk, close }: { desk: Desk; close: () => void }) {
  const { project } = desk
  const [{ folder, quarto, lang }] = useState(project.here)
  const hasBook = /(?:^|\n)book\s*:/m.test(quarto ?? '')
  // 縦書きの体裁のファイルは、元の本だけが持つ。
  const now = useMemo(() => ({ ...readBook(quarto ?? ''), ...(folder && { vertical: null }) }), [quarto])
  const [next, setNext] = useState(now)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const papers = papersOf(getBookLang())
  const at = next.paper ? papers.findIndex((p) => p.width === next.paper!.width && p.height === next.paper!.height) : -1
  const same = JSON.stringify(now) === JSON.stringify(next)
  const citeKind = !next.csl ? 'author-year' : next.csl === NUMERIC_CSL_PATH ? 'numeric' : next.csl === SUPERSCRIPT_CSL_PATH ? 'superscript' : 'custom'
  const [customCsl, setCustomCsl] = useState(citeKind === 'custom')
  const mode = customCsl ? 'custom' : citeKind
  const ensureCslFile = async (cslPath: string) => {
    const content = cslPath === NUMERIC_CSL_PATH ? NUMERIC_CSL : cslPath === SUPERSCRIPT_CSL_PATH ? SUPERSCRIPT_CSL : null
    if (!content) return
    const target = inFolder(cslPath, '', folder)
    const cur = await project.backend.readText(target).catch(() => null)
    if (cur === null) await project.backend.writeText(target, content, null)
  }
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const { locked: _, ...change } = next
      await ensureCslFile(change.csl)
      const before = await project.arrange((quarto) => editBook(quarto, change), undefined, folder)
      if (next.vertical !== now.vertical) await verticalCss(project.backend, !!next.vertical)
      close()
      desk.say(
        t('本の設定を変更しました'),
        {
          name: t('取り消す'),
          run: () =>
            void project
              .arrange(() => before, undefined, folder)
              .then(() => verticalCss(project.backend, !!now.vertical))
              .catch((e) => desk.say(e instanceof Error ? e.message : String(e))),
        },
        10_000,
      )
    } catch (e) {
      setError(e instanceof Uneditable ? t('この本の設定は、fude では変更できない形式で書かれています。_quarto.yml を直接編集してください。') : e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  const text = (key: 'title' | 'subtitle' | 'author', name: string) => (
    <label>
      <span>{name}</span>
      {now.locked.includes(key) ? <small className="quiet">{t('_quarto.yml で編集してください')}</small> : <input type="text" value={next[key]} disabled={busy} onChange={(e) => setNext({ ...next, [key]: e.target.value })} />}
    </label>
  )
  return (
    <Dialog name={t('本の設定')} close={() => !busy && close()}>
      <form
        className="fields book-settings"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {project.editions.length > 1 && <p className="quiet">{t('{lang}版の設定です。', { lang: languageName(lang) })}</p>}
        {hasBook && (
          <>
            {text('title', t('書名'))}
            {text('subtitle', t('副題'))}
            {text('author', t('著者'))}
          </>
        )}
        {next.paper && (
          <label>
            <span>{t('判型')}</span>
            <select value={at} disabled={busy} onChange={(e) => papers[Number(e.target.value)] && setNext({ ...next, paper: { width: papers[Number(e.target.value)].width, height: papers[Number(e.target.value)].height } })}>
              {papers.map((p, i) => (
                <option key={p.id} value={i}>
                  {t('{name}（{w} × {h} mm）', { name: t(p.name), w: p.width, h: p.height })}
                </option>
              ))}
              {at < 0 && <option value={-1}>{`${next.paper.width} × ${next.paper.height} mm`}</option>}
            </select>
          </label>
        )}
        {next.vertical !== null && (
          <label>
            <span>{t('組み方向')}</span>
            <select value={next.vertical ? 'v' : 'h'} disabled={busy} onChange={(e) => setNext({ ...next, vertical: e.target.value === 'v' })}>
              <option value="h">{t('横書き')}</option>
              <option value="v">{t('縦書き')}</option>
            </select>
          </label>
        )}
        <label>
          <span>{t('引用の形式')}</span>
          <select
            value={mode}
            disabled={busy}
            onChange={(e) => {
              const v = e.target.value
              setCustomCsl(v === 'custom')
              if (v === 'author-year') setNext({ ...next, csl: '' })
              else if (v === 'numeric') setNext({ ...next, csl: NUMERIC_CSL_PATH })
              else if (v === 'superscript') setNext({ ...next, csl: SUPERSCRIPT_CSL_PATH })
            }}
          >
            <option value="author-year">{t('著者と年（Lamport 1978）')}</option>
            <option value="numeric">{t('番号（[1]）')}</option>
            <option value="superscript">{t('右肩の番号（¹）')}</option>
            <option value="custom">{t('CSL ファイルを指定…')}</option>
          </select>
        </label>
        {mode === 'custom' && (
          <label>
            <span>{t('CSL')}</span>
            <input type="text" value={next.csl} placeholder={t('例: styles/ieee.csl')} disabled={busy} onChange={(e) => setNext({ ...next, csl: e.target.value })} />
          </label>
        )}
        <label className="tick-field">
          <input type="checkbox" checked={next.numbered} disabled={busy} onChange={(e) => setNext({ ...next, numbered: e.target.checked })} />
          {t('章と節に番号を付ける')}
        </label>
        {!next.paper && <p className="quiet">{t('判型は、この本の体裁の設定で決まっているため、ここでは変更できません。')}</p>}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={busy || same || (!!now.title && !next.title.trim())}>
            {t('変更')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
