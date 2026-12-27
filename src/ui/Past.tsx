import { useEffect, useMemo, useState } from 'react'
import { legible, takeOne } from '../history/diff'
import type { Keeper } from '../history/keeper'
import { walk, type Wording } from '../history/track'
import { span, when } from '../history/when'
import type { Ref } from '../logic/graph'
import type { Version } from '../platform/backend'
import { bare, isProse, Pieces } from './Diff'
import { useDesk } from './hooks'
import { Icon } from './icons'
import type { GitView } from './useGit'
import { t } from '../i18n'

const VERSIONS = 500
/** これだけ続けて働いたら、画面に手を譲る。 */
const TURN = 12

/** 1つの段落の、過去の表現。開いた段落に固定し、カーソルを動かしても切り替えない。 */
export function Past({ git, keeper, pinned, pin }: { git: GitView; keeper: Keeper; pinned: Ref | null; pin: (r: Ref | null) => void }) {
  const desk = useDesk()
  const { project } = desk
  const [versions, setVersions] = useState<{ file: string; list: Version[] } | null>(null)
  const [found, setFound] = useState<{ list: Wording[]; done: boolean }>({ list: [], done: false })
  const [stepwise, setStepwise] = useState(false)
  const [error, setError] = useState('')
  const here = desk.wordingHere()

  useEffect(() => {
    if (!pinned && here) pin(here)
  }, [pinned, here?.block])
  // いまの表現も控えに入れてから、さかのぼる。戻したあとで、ここにまた戻ってこられる。
  useEffect(() => void keeper.keep(), [keeper])
  useEffect(() => {
    if (!pinned) return
    let live = true
    project.backend.git
      .versions(pinned.file, VERSIONS)
      .then((list) => live && setVersions({ file: pinned.file, list }))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)))
    return () => void (live = false)
  }, [project, pinned?.file, keeper.made, git.state?.head])

  const node = pinned && project.block(pinned)
  const now = useMemo(() => (pinned && node ? project.trace(pinned) : null), [pinned, node])
  const ready = versions && versions.file === pinned?.file ? versions.list : null
  useEffect(() => {
    if (!now || !ready) return
    let live = true
    void (async () => {
      const list: Wording[] = []
      const steps = walk(now, ready, list)
      let start = performance.now()
      while (!steps.next().done) {
        if (performance.now() - start < TURN) continue
        await new Promise((next) => setTimeout(next))
        if (!live) return
        setFound({ list: [...list], done: false })
        start = performance.now()
      }
      if (live) setFound({ list, done: true })
    })()
    return () => void (live = false)
  }, [now?.src, now?.type, ready])

  const origins = useMemo(() => (pinned ? project.originWordings(pinned) : []), [pinned, project, project.version])

  if (!pinned) return <p className="empty">{t('段落にカーソルを置くと、その段落の過去の表現が表示されます。')}</p>
  const current = found.list[0]?.src === now?.src ? found.list[0] : null
  const gitPast = current ? found.list.slice(1) : found.list
  const seenGit = new Set(gitPast.map((w) => w.src))
  const past = [...gitPast, ...origins.filter((o) => !seenGit.has(o.src))]
  const elsewhere = here && here.block !== pinned.block
  const restore = (src: string, whole: boolean) => {
    if (desk.rewrite(pinned, src)) desk.sayUndoable(whole ? t('過去の表現に戻しました') : t('該当箇所を元に戻しました'))
  }

  // 一覧の位置が動かないよう、いつもある行の右端に置く。
  const follow = elsewhere && (
    <button type="button" className="btn is-small is-on" onClick={() => pin(here)}>
      {t('現在の段落を表示')}
    </button>
  )

  return (
    <div className="body">
      {error && <p role="alert">{error}</p>}
      {!now && <p className="empty">{t('この段落は現在の原稿にありません。')}</p>}
      {now && past.length > 0 && (
        <div className="how">
          <p>{stepwise ? t('1つ前の表現から削除・追加された箇所を示しています。') : t('過去の表現が{n}件あります。現在と異なる箇所に色が付いています。クリックすると、その箇所だけを元に戻せます。', { n: past.length })}</p>
          <div className="line">
            <div className="seg" role="group" aria-label={t('比較対象')}>
              <button type="button" className={stepwise ? '' : 'is-on'} aria-pressed={!stepwise} onClick={() => setStepwise(false)}>
                {t('現在との差分')}
              </button>
              <button type="button" className={stepwise ? 'is-on' : ''} aria-pressed={stepwise} onClick={() => setStepwise(true)}>
                {t('1つ前との差分')}
              </button>
            </div>
            {follow}
          </div>
        </div>
      )}
      {!(now && past.length > 0) && follow}
      {now && current && past.length > 0 && <p className="since">{current.from.auto ? t('現在の表現（{when} のスナップショットから）', { when: when(current.from.date) }) : t('現在の表現（{when} のコミットから）', { when: when(current.from.date) })}</p>}
      {now &&
        past.map((w, i) => (
          <article key={w.from.id} className="wording" aria-label={t('{when} の表現', { when: when(w.from.date) })}>
            <header>
              <i className={w.from.auto ? 'is-auto' : ''} />
              {span(w.from.date, w.to.date)}
              <b>{w.origin ? w.from.message : w.from.auto ? t('自動スナップショット') : w.from.message.split('\n', 1)[0]}</b>
              {w.far && <small>{t('このあと大幅に書き換え')}</small>}
            </header>
            {stepwise ? <Steps type={now.type} before={past[i + 1]?.src} after={w.src} /> : <Beside type={now.type} now={now.src} then={w.src} take={(src) => restore(src, false)} />}
            <div className="acts">
              <button type="button" className="btn is-small" onClick={() => restore(w.src, true)}>
                <Icon name="restore" />
                {t('この表現に戻す')}
              </button>
              <button type="button" className="btn is-small" onClick={() => void navigator.clipboard.writeText(bare(now.type, w.src)).then(() => desk.say(t('コピーしました')))}>
                {t('コピー')}
              </button>
            </div>
          </article>
        ))}
      {now && !(found.done && ready) && !error && <p className="quiet">{t('履歴を検索中…')}</p>}
      {now && found.done && ready && (past.length > 0 ? <p className="quiet">{found.list.at(-1)?.from === ready.at(-1) ? t('これより前の履歴はありません。') : t('これより前のバージョンに、似た段落は見つかりませんでした。')}</p> : <p className="empty">{t('この段落の過去の表現はまだありません。書き換えると、ここに履歴が残ります。')}</p>)}
    </div>
  )
}

/** そのときの文を、そのまま読めるように出す。いまと違う所だけに色を付ける。 */
function Beside({ type, now, then, take }: { type: string; now: string; then: string; take: (src: string) => void }) {
  const pieces = useMemo(() => legible(now, then), [now, then])
  return (
    <Pieces
      type={type}
      pieces={pieces}
      draw={(p, body, hunk, i) => {
        const alone = p.kind === '-' && pieces[i + 1]?.kind !== '+'
        if (p.kind === '-' && !alone) return null
        const tip = alone ? t('「{x}」は、このあとに追加された部分です。クリックすると、現在の文から削除します', { x: p.text.trim().slice(0, 40) }) : t('クリックすると、この部分だけを当時の表現に戻します')
        return (
          // button にすると、WebKit が箱として扱い、文の途中で改行する。
          <span
            key={i}
            role="button"
            tabIndex={0}
            className={alone ? 'absent' : 'then'}
            title={tip}
            aria-label={alone ? tip : undefined}
            onClick={() => take(takeOne(pieces, hunk))}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), take(takeOne(pieces, hunk)))}
          >
            {alone ? t('＋{n}字', { n: [...p.text.trim()].length }) : body}
          </span>
        )
      }}
    />
  )
}

function Steps({ type, before, after }: { type: string; before: string | undefined; after: string }) {
  const pieces = before === undefined ? [{ kind: '=' as const, text: isProse(type) ? bare(type, after) : after }] : legible(bare(type, before), bare(type, after))
  return <Pieces type={type} pieces={pieces} />
}
