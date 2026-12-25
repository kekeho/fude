import { useEffect, useMemo, useRef, useState } from 'react'
import { DRAFT_NAMES } from '../book'
import { qmdHtml } from '../editor/render'
import { liftDrafts } from '../qmd/drafts'
import type { DraftKind } from '../sidecar/types'
import { composing, useDesk } from './hooks'
import { Icon } from './icons'
import { t } from '../i18n'

const KINDS: { kind: DraftKind; name: string; icon: 'plan' | 'note' | 'flag' }[] = [
  { kind: 'plan', name: '章の構成案', icon: 'plan' },
  { kind: 'memo', name: '節の構想メモ', icon: 'note' },
  { kind: 'todo', name: '未決事項', icon: 'flag' },
]

/** 原稿の中の執筆メモを、fude のメモに移すかを尋ねる。押すまで、原稿には触らない。 */
export function Migrate({ close, keep, lift }: { close: () => void; keep: () => void; lift: () => Promise<string | null> }) {
  const desk = useDesk()
  const { project } = desk
  const box = useRef<HTMLDivElement>(null)
  const [detail, setDetail] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => box.current!.focus(), [])

  const plans = useMemo(
    () =>
      project.book.flatMap((path) => {
        const c = project.chapter(path)
        const { drafts } = liftDrafts(c.doc, c.opened.source)
        const near = new Map<string, string>()
        let head = ''
        c.doc.forEach((n) => {
          if (n.type.name === 'heading') head = n.textContent
          near.set(n.attrs.bid, head)
        })
        return drafts.length ? [{ path, title: project.title(path), drafts: drafts.map((d) => ({ ...d, near: near.get(d.block) ?? '' })) }] : []
      }),
    [project],
  )
  const count = (kind: DraftKind) => plans.reduce((n, p) => n + p.drafts.filter((d) => d.kind === kind).length, 0)
  const total = plans.reduce((n, p) => n + p.drafts.length, 0)

  return (
    <>
      <div className="scrim" />
      <div
        ref={box}
        className={`dialog migrate${detail ? ' is-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={t('執筆メモの移動')}
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape' && !busy && !composing(e)) close()
        }}
      >
        <h2>{t('原稿に執筆メモが{n}件含まれています', { n: total })}</h2>
        {!detail && (
          <>
            <p>{t('執筆メモを原稿（.qmd）から取り出し、fude のメモとして管理しますか？ メモは本文の横に表示され、下書きの PDF や Web には出力されなくなります。')}</p>
            <div className="kinds">
              {KINDS.filter((k) => count(k.kind)).map((k) => (
                <div key={k.kind} className={`is-${k.kind}`}>
                  <Icon name={k.icon} />
                  {t(k.name)}
                  <span className="num">{count(k.kind)}</span>
                </div>
              ))}
            </div>
            <p>
              {t('別の周への案内（tofirst、tosecond）は本の一部なので、原稿に残します。現在の原稿は .fude/backup/ にバックアップされます。メモは「ファイル」メニューから、いつでも原稿に戻せます。')}
            </p>
          </>
        )}
        {detail && (
          <div className="detail" tabIndex={0} role="region" aria-label={t('移動するメモ')}>
            {plans.map((p) => (
              <section key={p.path}>
                <h3>
                  {p.title}
                  <span>{p.path}</span>
                </h3>
                {p.drafts.map((d, i) => (
                  <div key={i} className={`is-${d.kind}`}>
                    <span className="where">
                      {t(DRAFT_NAMES[d.kind])}
                      <small>{d.kind === 'plan' ? t('章タイトルの横') : t('「{near}」の横', { near: d.near })}</small>
                    </span>
                    <div className="body" dangerouslySetInnerHTML={{ __html: qmdHtml(d.body) }} />
                  </div>
                ))}
              </section>
            ))}
          </div>
        )}
        {error && (
          <p className="alert" role="alert">
            {t('移動できませんでした。原稿は変更されていません。{why}', { why: error })}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" disabled={busy} style={{ marginRight: 'auto' }} onClick={() => setDetail(!detail)}>
            {detail ? t('戻る') : t('変更内容を確認')}
          </button>
          <button type="button" className="btn is-fill" disabled={busy} title={t('次回から確認しません。「ファイル」メニューから、いつでも移動できます')} onClick={keep}>
            {t('移動しない')}
          </button>
          <button
            type="button"
            className="btn is-main"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError((await lift()) ?? '')
              setBusy(false)
            }}
          >
            {busy ? t('移動中…') : t('メモに移動')}
          </button>
        </div>
      </div>
    </>
  )
}
