import { useEffect, useState } from 'react'
import type { CoverStore } from '../../cover/store'
import { FILES } from '../../cover/wiring'
import { t } from '../../i18n'
import { Dialog } from './parts'
import type { Page } from './Start'

/** 本に入れる前に、何を書き換えるかを見せる。押すまで、本の設定には触らない。 */
export function Insert({ store, printed, close, done }: { store: CoverStore; printed: Page | null; close: () => void; done: (text: string) => void }) {
  const [plan, setPlan] = useState<{ before: string; after: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const why = (e: unknown) => {
    const m = e instanceof Error ? e.message : String(e)
    if (m === 'no _quarto.yml') return t('本のフォルダに _quarto.yml がありません。')
    if (m === 'unsaved') return t('表紙が保存されていません。')
    if (m === 'changed') return t('_quarto.yml が別のアプリで変更されました。もう一度お試しください。')
    if (/_quarto\.yml|metadata-files/.test(m)) return t('_quarto.yml の形式を解析できません。metadata-files に {file} を手動で追加してください。', { file: FILES.yml })
    return m
  }
  useEffect(() => void store.plan().then(setPlan, (e) => setError(why(e))), [store])
  const on = !store.wired
  const { width, height } = store.cover!
  const other = printed && (Math.abs(printed.width / printed.height - width / height) > 0.01 ? printed : null)
  return (
    <Dialog name={on ? t('本の表紙に設定') : t('本の表紙から解除')} className="insert" close={busy ? () => {} : close}>
      <h2>{on ? t('このデザインを本の表紙に設定しますか？') : t('本の表紙の設定を解除しますか？')}</h2>
      {on ? (
        <>
          <dl>
            <dt>PDF</dt>
            <dd>{t('1ページ目の全面に配置します。現在のタイトルページは、その次のページに残ります。')}</dd>
            <dt>Web</dt>
            <dd>{t('トップページ（index）のタイトルの横に配置します。')}</dd>
            <dt>EPUB</dt>
            <dd>{t('電子書籍の表紙として使用します。')}</dd>
          </dl>
          <p>{t('本の設定（_quarto.yml）には、色の付いた行だけを追加します。')}</p>
        </>
      ) : (
        <p>{t('本の設定（_quarto.yml）から、色の付いた行を削除します。表紙のデザインは {dir} に残ります。', { dir: 'cover/' })}</p>
      )}
      {plan && <Lines before={plan.before} after={plan.after} />}
      {on && <p className="quiet">{t('{dir} に PDF、PNG、配置の設定を作成します。以降は、表紙を保存するたびに更新します。', { dir: 'cover/' })}</p>}
      {on && other && (
        <p className="warn">
          {t('書き出し済みの PDF（{a} mm）と表紙（{b} mm）で縦横比が異なります。このまま設定すると、表紙が用紙に合わせて変形します。', { a: `${other.width}×${other.height}`, b: `${Math.round(width)}×${Math.round(height)}` })}
        </p>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="end">
        <button type="button" className="btn is-fill" disabled={busy} onClick={close}>
          {t('キャンセル')}
        </button>
        <button
          type="button"
          className="btn is-main"
          disabled={busy || !plan}
          onClick={() => {
            setBusy(true)
            setError('')
            store.wire(on).then(
              () => done(on ? t('本の表紙に設定しました。次回の PDF・Web の書き出しから反映されます') : t('本の表紙の設定を解除しました')),
              (e) => (setError(why(e)), setBusy(false)),
            )
          }}
        >
          {busy ? t('設定中…') : on ? t('設定する') : t('解除する')}
        </button>
      </div>
    </Dialog>
  )
}

/** 変わった行と、その前後の2行。 */
function Lines({ before, after }: { before: string; after: string }) {
  const [a, b] = [before.split(/\r?\n/), after.split(/\r?\n/)]
  let from = 0
  while (from < a.length && a[from] === b[from]) from++
  let tail = 0
  while (tail < Math.min(a.length, b.length) - from && a.at(-1 - tail) === b.at(-1 - tail)) tail++
  const rows = [
    ...a.slice(Math.max(0, from - 3), from).map((text) => ({ kind: '', text })),
    ...a.slice(from, a.length - tail).map((text) => ({ kind: 'del', text })),
    ...b.slice(from, b.length - tail).map((text) => ({ kind: 'ins', text })),
    ...a.slice(a.length - tail, a.length - tail + 2).map((text) => ({ kind: '', text })),
  ]
  return (
    <pre className="yml">
      {rows.map((r, i) => (
        <span key={i} className={r.kind}>
          {r.kind === 'ins' ? '+ ' : r.kind === 'del' ? '− ' : '\u2007 '}
          {r.text}
          {'\n'}
        </span>
      ))}
    </pre>
  )
}
