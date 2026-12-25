import { useEffect, useState, type ReactNode } from 'react'
import { qmdHtml, qmdInlineHtml } from '../editor/render'
import { walk, type Wording } from '../history/track'
import { when } from '../history/when'
import type { Ref } from '../logic/graph'
import type { Evidence } from '../sidecar/types'
import { bare } from './Diff'
import { useDesk } from './hooks'
import { targetName } from '../evidence/name'
import { Dialog } from './Sync'
import { Reading } from './Unit'
import { t } from '../i18n'

/** これだけ続けて働いたら、画面に手を譲る。 */
const TURN = 12

/** いまと違う、いちばん近い過去の表現。見つからなければ null、探している間は undefined。 */
function useBefore(block: Ref): Wording | null | undefined {
  const { project } = useDesk()
  const [found, setFound] = useState<Wording | null>()
  useEffect(() => {
    const now = project.trace(block)
    if (!now) return setFound(null)
    let live = true
    void (async () => {
      const list: Wording[] = []
      const versions = await project.backend.git.versions(block.file, 500).catch(() => [])
      const steps = walk(now, versions, list)
      let start = performance.now()
      while (live && !list.some((w) => w.src !== now.src) && !steps.next().done) {
        if (performance.now() - start < TURN) continue
        await new Promise((next) => setTimeout(next))
        start = performance.now()
      }
      if (live) setFound(list.find((w) => w.src !== now.src) ?? null)
    })()
    return () => void (live = false)
  }, [project, block.file, block.block])
  return found
}

export interface ReasonActions {
  note: () => void
  evidence: () => void
  premise: () => void
  past: () => void
  openEvidence: (e: Evidence) => void
}

/** 1つの段落に残した理由。四つの問いに、いま答えられることだけを並べる。答えがなくても、責めない。 */
export function Reasons({ block, close, actions }: { block: Ref; close: () => void; actions: ReasonActions }) {
  const desk = useDesk()
  const { project } = desk
  const { sidecar } = project.chapter(block.file)
  const notes = sidecar.notes.filter((n) => n.block === block.block)
  const evidence = sidecar.evidence.filter((e) => e.block === block.block)
  const { premises, consequences } = project.edgesOf(block)
  const before = useBefore(block)
  const type = project.block(block)?.type.name ?? 'paragraph'
  /** 窓を閉じてから動かす。どれも、いまの段落に働く。 */
  const then = (run: () => void) => () => (close(), run())
  const go = (ref: Ref) => then(() => desk.reveal(ref.file, { block: ref.block, quote: null }))
  const part = (question: string, answers: ReactNode, add: string, run: () => void) => (
    <section>
      <h3>{question}</h3>
      {answers}
      <button type="button" className="btn is-small" onClick={then(run)}>
        {add}
      </button>
    </section>
  )
  return (
    <Dialog name={t('この段落の理由')} wide close={close}>
      <div className="reasons">
        <blockquote>
          <Reading block={block} />
        </blockquote>
        {part(
          t('なぜ、こう書いたのか'),
          notes.map((n) => <div key={n.id} className={`answer${n.done ? ' is-done' : ''}`} dangerouslySetInnerHTML={{ __html: qmdHtml(n.body) }} />),
          t('メモを追加'),
          actions.note,
        )}
        {part(
          t('何を根拠にしているのか'),
          evidence.map((e) => (
            <button key={e.id} type="button" className="answer is-link" onClick={then(() => actions.openEvidence(e))}>
              <b>{targetName(e, project.bib)}</b>
              {[e.quote?.exact && t('「{text}」', { text: e.quote.exact }), e.comment].filter(Boolean).join(' ')}
            </button>
          )),
          t('根拠を追加'),
          actions.evidence,
        )}
        {part(
          t('何を前提にしているのか'),
          <>
            {premises.map((e) => (
              <button key={e.id} type="button" className="answer is-link" onClick={go(e.from)}>
                <Reading block={e.from} />
                {e.note && <small>{e.note}</small>}
                {project.stale.some((s) => s.edge.id === e.id) && <small>{t('結んだあとで、この前提は書き換わっています')}</small>}
              </button>
            ))}
            {consequences.length > 0 && <p className="quiet">{t('この段落を前提にしている段落が{n}件あります。', { n: consequences.length })}</p>}
          </>,
          t('前提となる段落を追加'),
          actions.premise,
        )}
        {part(
          t('前はどう書いていたのか'),
          before ? (
            <div className="answer">
              <small>{when(before.from.date)}</small>
              <div dangerouslySetInnerHTML={{ __html: qmdInlineHtml(bare(type, before.src)) }} />
            </div>
          ) : (
            <p className="quiet">{before === undefined ? t('履歴を検索中…') : t('過去の表現は見つかりませんでした。')}</p>
          ),
          t('過去の表現を表示'),
          actions.past,
        )}
      </div>
      <div className="end">
        <button type="button" className="btn is-main" onClick={close}>
          {t('閉じる')}
        </button>
      </div>
    </Dialog>
  )
}
