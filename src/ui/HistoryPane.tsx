import { cmdKey } from '../platform/keys'
import { useEffect, useMemo, useRef, useState } from 'react'
import { compareChapter, compareMeta, describe, weigh, type Change } from '../history/compare'
import type { Keeper } from '../history/keeper'
import { span, when } from '../history/when'
import { readCanvas } from '../canvas/model'
import { CANVAS_FILE, isCanvasRef, LOGIC_FILE, readLogic, type Ref } from '../logic/graph'
import type { Commit, FileChange } from '../platform/backend'
import { sidecarPath } from '../project'
import { readSidecar } from '../sidecar/types'
import { ChangeCard } from './Diff'
import { composing, useDesk } from './hooks'
import { Icon } from './icons'
import { Past } from './Past'
import { SyncBar, type SyncView } from './Sync'
import { ofBook, type GitView } from './useGit'
import { TOUCH } from '../platform/screen'
import { t, keys } from '../i18n'

export type HistoryTab = 'changes' | 'past'

/** 履歴の欄。言葉は「記録」（一言を添えて自分で残すもの）と「控え」（自動で残るもの）の2つだけにする。 */
export function HistoryPane({ git, sync, keeper, tab, setTab, pinned, pin, writing, wrote }: { git: GitView; sync: SyncView; keeper: Keeper; tab: HistoryTab; setTab: (t: HistoryTab) => void; pinned: Ref | null; pin: (r: Ref | null) => void; writing: number; wrote: () => void }) {
  // 欄を開いたとき、メモを移したときなども取りこぼさないよう、いまの状態を調べる。
  useEffect(() => void git.refresh(), [])
  return (
    <section className="pane history" aria-label={t('履歴')}>
      <header>
        <div className="seg" role="group" aria-label={t('履歴の表示切り替え')}>
          <button type="button" className={tab === 'changes' ? 'is-on' : ''} aria-pressed={tab === 'changes'} onClick={() => setTab('changes')}>
            {t('変更とコミット')}
          </button>
          <button type="button" className={tab === 'past' ? 'is-on' : ''} aria-pressed={tab === 'past'} onClick={() => setTab('past')}>
            {t('この段落')}
          </button>
        </div>
      </header>
      <Ready git={git}>{tab === 'changes' ? <Changes git={git} keeper={keeper} writing={writing} wrote={wrote} /> : <Past git={git} keeper={keeper} pinned={pinned} pin={pin} />}</Ready>
      {git.state?.repo && <SyncBar git={git} sync={sync} />}
    </section>
  )
}

/** git が使えないときの案内。 */
function Ready({ git, children }: { git: GitView; children: React.ReactNode }) {
  const desk = useDesk()
  const [error, setError] = useState('')
  if (git.error === 'NO_GIT')
    return (
      <div className="body notice">
        <p>{t('履歴機能には Git が必要です。ターミナルで次のコマンドを実行してインストールしてください。')}</p>
        <code>xcode-select --install</code>
        <button type="button" className="btn is-fill" onClick={() => void git.refresh()}>
          {t('再確認')}
        </button>
      </div>
    )
  if (git.error)
    return (
      <div className="body notice">
        <p role="alert">{t('履歴を読み込めません。')}</p>
        <pre>{git.error}</pre>
        <button type="button" className="btn is-fill" onClick={() => void git.refresh()}>
          {t('再試行')}
        </button>
      </div>
    )
  if (!git.state) return <div className="body" />
  const { exposed, repo } = git.state
  if (!repo && exposed && TOUCH)
    return (
      <div className="body notice">
        <p>{t('この本の履歴（.git）は iCloud Drive の中にあります。同期中に壊れるおそれがあるため、このデバイスからは変更しません。Mac 版の fude で「履歴」を開き、「履歴を iCloud の外へ移動」をクリックすると、ここにもコミットが表示されます。')}</p>
      </div>
    )
  if (!repo)
    return (
      <div className="body notice">
        <p>{t('このフォルダでは、まだバージョン管理を始めていません。')}</p>
        <button
          type="button"
          className="btn is-main"
          onClick={() =>
            void desk.project.backend.git
              .init()
              .then(git.refresh)
              .catch((e) => setError(String(e)))
          }
        >
          {t('バージョン管理を開始')}
        </button>
        <p className="quiet">{TOUCH ? t('原稿は変更されません。') : t('フォルダに Git リポジトリ（.git）を作成します。原稿は変更されません。')}</p>
        {error && <p role="alert">{error}</p>}
      </div>
    )
  if (exposed)
    return (
      <>
        <div className="notice is-warning exposed">
          <p>{t('この本は iCloud Drive の中にあり、履歴（.git）も一緒に同期されています。同期中に壊れるおそれがあるため、履歴だけをこの Mac の中へ移動できます。コミットは、移動後もほかのデバイスの fude に届きます。')}</p>
          <button
            type="button"
            className="btn is-fill"
            onClick={() =>
              void desk.project.backend.git
                .moveOut()
                .then(() => desk.project.backend.git.exchange())
                .then(git.refresh)
                .catch((e) => setError(e instanceof Error ? e.message : String(e)))
            }
          >
            {t('履歴を iCloud の外へ移動')}
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
        {children}
      </>
    )
  return <>{children}</>
}

interface Changed {
  path: string
  kind: FileChange['kind']
  changes: Change[]
  /** 原稿から外した執筆メモの数。 */
  lifted: number
}

const isCanvas = (path: string) => path === CANVAS_FILE
const isMeta = (path: string) => path.startsWith('.fude/') && !isCanvas(path)
const isManuscript = (path: string) => path.endsWith('.qmd')
const isCover = (path: string) => path.startsWith('cover/')

/** 「15 時間の理論」。本にない原稿は、題か場所だけ。 */
function useTitle() {
  const { project } = useDesk()
  const numbers = useMemo(() => project.numbers(), [project, project.version])
  return (path: string) => (project.chapter(path) ? [numbers.get(path), project.title(path)].filter(Boolean).join(' ') : path)
}
/** 本の章とほかの原稿を分けて数える。 */
/** 図や文献だけを変えたときの、メッセージの案。 */
const describeParts = (paths: string[]) => {
  const figures = paths.filter((p) => p.startsWith('figures/')).length
  if (figures === paths.length) return t('図を編集')
  return paths.every((p) => p.endsWith('.bib')) ? t('文献を編集') : t('図・文献・設定を編集')
}
const howMany = (paths: string[], book: string[]) => {
  const chapters = paths.filter((p) => book.includes(p)).length
  const others = paths.length - chapters
  return chapters && others ? t('{chapters}章とその他{others}ファイル', { chapters, others }) : chapters ? t('{chapters}章', { chapters }) : t('{others}ファイル', { others })
}

/** 変わった原稿を、前の記録と段落ごとに比べる。 */
function useChanged(git: GitView): Changed[] | null {
  const desk = useDesk()
  const { project } = desk
  const { head, changes } = git.state!
  const [list, setList] = useState<Changed[] | null>(null)
  const cache = useRef(new Map<string, { after: string; changes: Change[]; lifted: number }>())
  useEffect(() => cache.current.clear(), [head])
  useEffect(() => {
    let live = true
    const files = changes.filter((c) => isManuscript(c.path))
    const order = (p: string) => (project.order.includes(p) ? project.order.indexOf(p) : 1e6)
    files.sort((a, b) => order(a.path) - order(b.path))
    void (async () => {
      const out: Changed[] = []
      for (const { path, kind } of files) {
        const after = kind === 'deleted' ? '' : ((project.chapter(path)?.disk ?? (await project.backend.readText(path).catch(() => null))) ?? '')
        let known = cache.current.get(path)
        if (known?.after !== after) {
          const before = kind === 'new' || !head ? '' : ((await project.backend.git.show(head, path, false).catch(() => null)) ?? '')
          if (!live) return
          // 比べるのは重いので、先に欄を画面に出し、章ごとに手を空ける。
          await new Promise((done) => setTimeout(done, 20))
          if (!live) return
          cache.current.set(path, (known = { after, ...compareChapter(before, after) }))
        }
        out.push({ path, kind, changes: known.changes, lifted: known.lifted })
      }
      if (live) setList(out)
    })()
    return () => void (live = false)
  }, [git.stamp, head])
  return list
}

/** メモなどのファイルの変化を、数でまとめる。 */
function useMeta(git: GitView): string {
  const desk = useDesk()
  const { head, changes } = git.state!
  const [text, setText] = useState('')
  useEffect(() => {
    let live = true
    const files = changes.filter((c) => isMeta(c.path) && c.path.endsWith('.json'))
    const { backend } = desk.project
    void Promise.all(
      files.map(async ({ path, kind }) =>
        compareMeta(head && kind !== 'new' ? await backend.git.show(head, path, false).catch(() => null) : null, kind === 'deleted' ? null : await backend.readText(path).catch(() => null)),
      ),
    ).then((all) => {
      if (!live) return
      const sum = (key: keyof (typeof all)[number]) => all.reduce((n, x) => n + x[key], 0)
      const parts = [
        [sum('notes'), t('メモ')],
        [sum('evidence'), t('根拠')],
        [sum('edges'), t('論理関係')],
        [sum('findings'), t('指摘')],
      ] as const
      setText(parts.flatMap(([n, name]) => (n ? [`${name} ${n}`] : [])).join(t('、')))
    })
    return () => void (live = false)
  }, [git.stamp, head])
  return text
}

/** キャンバスの変化を、数でまとめる。 */
function useCanvasMeta(git: GitView): string {
  const desk = useDesk()
  const { head, changes } = git.state!
  const [text, setText] = useState('')
  useEffect(() => {
    let live = true
    const entry = changes.find((c) => isCanvas(c.path))
    if (!entry) {
      setText('')
      return
    }
    const { backend } = desk.project
    void Promise.all([
      head && entry.kind !== 'new' ? backend.git.show(head, entry.path, false).catch(() => null) : Promise.resolve(null),
      entry.kind === 'deleted' ? Promise.resolve(null) : backend.readText(entry.path).catch(() => null),
    ]).then(([before, after]) => {
      if (!live) return
      const diff = compareMeta(before, after)
      const parts = [
        [diff.cards, t('カード')],
        [diff.groups, t('グループ')],
        [diff.edges, t('ゆるい')],
      ] as const
      setText(parts.flatMap(([n, name]) => (n ? [`${name} ${n}`] : [])).join(t('、')))
    })
    return () => void (live = false)
  }, [git.stamp, head])
  return text
}

const signed = (n: number) => (n > 0 ? t('＋{n}字', { n }) : n < 0 ? t('−{n}字', { n: -n }) : '')

function Changes({ git, keeper, writing, wrote }: { git: GitView; keeper: Keeper; writing: number; wrote: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const state = git.state!
  const changed = useChanged(git)
  const meta = useMeta(git)
  const canvasMeta = useCanvasMeta(git)
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [withMeta, setWithMeta] = useState(true)
  const [withCanvas, setWithCanvas] = useState(true)
  const [withCover, setWithCover] = useState(true)
  const [withParts, setWithParts] = useState(true)
  const [extra, setExtra] = useState<ReadonlySet<string>>(new Set())
  const [message, setMessage] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const none = useRef<HTMLParagraphElement>(null)
  // 「記録する…」。書いたばかりの文も入るように、保存して調べ直す。待つ間も、打った文字は一言の欄で受ける。
  useEffect(() => {
    if (!writing) return
    wrote()
    setChecking(true)
    void (async () => {
      await desk.save()
      await git.refresh()
      setChecking(false)
    })()
  }, [writing])
  useEffect(() => {
    if (checking) field.current?.focus()
    // 変わったところがなければ、そう書いた行に移る。原稿に戻すと、続けて打った一言が本文に入る。
    else if (nothing && !message && document.activeElement === field.current) none.current?.focus()
  }, [checking])

  const nothing = !!state.head && !ofBook(state.changes, project.isPart)
  const metas = state.changes.filter((c) => isMeta(c.path)).map((c) => c.path)
  const canvases = state.changes.filter((c) => isCanvas(c.path)).map((c) => c.path)
  const covers = state.changes.filter((c) => isCover(c.path)).map((c) => c.path)
  const parts = state.changes.filter((c) => !isManuscript(c.path) && project.isPart(c.path)).map((c) => c.path)
  const others = state.changes.filter((c) => !isMeta(c.path) && !isCanvas(c.path) && !isManuscript(c.path) && !isCover(c.path) && !project.isPart(c.path))
  const picked = (changed ?? []).filter((c) => !off.has(c.path))
  const suggestion = useMemo(
    () =>
      !state.head
        ? t('最初のコミット')
        : !picked.length && !withMeta && withCanvas && canvases.length
          ? t('キャンバスを編集')
          : !picked.length && withCover && covers.length
            ? t('表紙を編集')
            : !picked.length && withParts && parts.length
              ? describeParts(parts)
              : describe(
                  picked.map((c) => ({ title: project.chapter(c.path) ? project.title(c.path) : c.path, changes: c.changes, lifted: c.lifted })),
                  (withMeta && metas.length > 0) || (withCanvas && canvases.length > 0),
                ),
    [changed, off, withMeta, withCanvas, withCover, withParts, state.head, metas.length, canvases.length, covers.length, parts.join()],
  )
  const paths = [...picked.map((c) => c.path), ...(withMeta ? metas : []), ...(withCanvas ? canvases : []), ...(withCover ? covers : []), ...(withParts ? parts : []), ...others.filter((c) => extra.has(c.path)).map((c) => c.path)]
  const flip = (set: ReadonlySet<string>, path: string) => {
    const next = new Set(set)
    if (!next.delete(path)) next.add(path)
    return next
  }

  const record = async () => {
    if (busy || state.busy || !state.identity) return
    setBusy(true)
    setError('')
    try {
      if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      // 見えている一覧は、少し前のものかもしれない。保存したあとの状態から選び直す。
      const latest = await git.refresh()
      if (!latest) throw new Error(t('履歴を読み込めません。'))
      const qmd = latest.changes.filter((c) => isManuscript(c.path) && !off.has(c.path)).map((c) => c.path)
      const excludedChapters = latest.changes.filter((c) => isManuscript(c.path) && off.has(c.path)).map((c) => c.path)
      const excludedSidecars = new Set(excludedChapters.map(sidecarPath))
      const meta = withMeta ? latest.changes.filter((c) => isMeta(c.path) && !excludedSidecars.has(c.path)).map((c) => c.path) : []
      const canvas = withCanvas ? latest.changes.filter((c) => isCanvas(c.path)).map((c) => c.path) : []
      const cover = withCover ? latest.changes.filter((c) => isCover(c.path)).map((c) => c.path) : []
      const part = withParts ? latest.changes.filter((c) => !isManuscript(c.path) && project.isPart(c.path)).map((c) => c.path) : []
      const rest = latest.changes.filter((c) => extra.has(c.path)).map((c) => c.path)
      if (canvas.length > 0 || meta.includes(LOGIC_FILE)) {
        const readAt = async (file: string, selected: boolean) => {
          if (selected) return project.backend.readText(file).catch(() => null)
          return latest.head ? project.backend.git.show(latest.head, file, false).catch(() => null) : null
        }
        const [nextCanvasRaw, nextLogicRaw] = await Promise.all([
          readAt(CANVAS_FILE, canvas.length > 0),
          readAt(LOGIC_FILE, meta.includes(LOGIC_FILE)),
        ])
        const nextCanvas = readCanvas(nextCanvasRaw)
        const nextLogic = readLogic(nextLogicRaw)
        const committedIdeaIds = new Set(nextCanvas.cards.filter((c) => c.kind === 'idea').map((c) => c.id))
        const missingIdeaEdge = nextLogic.edges.some(
          (e) => (isCanvasRef(e.from) && !committedIdeaIds.has(e.from.block)) || (isCanvasRef(e.to) && !committedIdeaIds.has(e.to.block)),
        )
        if (missingIdeaEdge) {
          if (canvas.length > 0 && !meta.includes(LOGIC_FILE)) {
            throw new Error(t('削除したキャンバスカードを結ぶ論理関係が残るため、「メモ・論理関係」も一緒にコミットしてください。'))
          }
          throw new Error(t('キャンバスのカードを結ぶ論理関係があるため、キャンバスを除いてコミットできません。'))
        }

        // コミット対象のキャンバス・論理関係が参照する章のサイドカー（アンカー・メモ・根拠）が HEAD に揃っているか確認する。
        const neededBlocks = new Map<string, Set<string>>()
        const neededNotes = new Map<string, Set<string>>()
        const neededEvidence = new Map<string, Set<string>>()
        const addNeed = (map: Map<string, Set<string>>, file: string, id: string) => {
          let s = map.get(file)
          if (!s) map.set(file, (s = new Set()))
          s.add(id)
        }
        if (canvas.length > 0) {
          for (const card of nextCanvas.cards) {
            if (card.kind === 'paragraph') addNeed(neededBlocks, card.ref.file, card.ref.block)
            else if (card.kind === 'note') addNeed(neededNotes, card.file, card.noteId)
            else if (card.kind === 'source' && card.file && card.evidenceId) addNeed(neededEvidence, card.file, card.evidenceId)
          }
        }
        if (meta.includes(LOGIC_FILE)) {
          for (const e of nextLogic.edges) {
            if (!isCanvasRef(e.from)) addNeed(neededBlocks, e.from.file, e.from.block)
            if (!isCanvasRef(e.to)) addNeed(neededBlocks, e.to.file, e.to.block)
          }
        }
        const chaptersToCheck = new Set([...neededBlocks.keys(), ...neededNotes.keys(), ...neededEvidence.keys()])
        for (const chPath of chaptersToCheck) {
          if (meta.includes(sidecarPath(chPath))) continue
          const headSidecarRaw = latest.head ? await project.backend.git.show(latest.head, sidecarPath(chPath), false).catch(() => null) : null
          const headSidecar = readSidecar(headSidecarRaw)
          const headAnchors = new Set(Object.keys(headSidecar.anchors))
          const headNotes = new Set(headSidecar.notes.map((n) => n.id))
          const headEvidence = new Set(headSidecar.evidence.map((ev) => ev.id))
          const missing =
            [...(neededBlocks.get(chPath) ?? [])].some((id) => !headAnchors.has(id)) ||
            [...(neededNotes.get(chPath) ?? [])].some((id) => !headNotes.has(id)) ||
            [...(neededEvidence.get(chPath) ?? [])].some((id) => !headEvidence.has(id))
          if (missing) {
            if (excludedChapters.includes(chPath)) {
              throw new Error(
                t('キャンバスや論理関係が参照する新しい段落を含むため、「{chapter}」も一緒にコミットしてください。', {
                  chapter: project.chapter(chPath) ? project.title(chPath) : chPath,
                }),
              )
            }
            throw new Error(t('キャンバスや論理関係が参照する新しい段落・メモ・根拠を含むため、「メモ・論理関係」も一緒にコミットしてください。'))
          }
        }
      }
      if (!qmd.length && !meta.length && !canvas.length && !cover.length && !part.length && !rest.length) desk.say(t('前回のコミットから変更はありません'))
      else {
        await project.backend.git.commit(message.trim() || suggestion || t('原稿を編集'), [...qmd, ...meta, ...canvas, ...cover, ...part, ...rest])
        setMessage('')
        setOff(new Set())
        setExtra(new Set())
        desk.say(t('コミットしました（{what}）', { what: [qmd.length && howMany(qmd, project.order), meta.length && t('メモなど'), canvas.length && t('キャンバス'), cover.length && t('表紙'), part.length && t('図・文献・設定'), rest.length && t('その他{n}ファイル', { n: rest.length })].filter(Boolean).join(t('、')) }))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    await git.refresh()
    setBusy(false)
  }
  const go = (path: string, c: Change) => {
    const block = project.chapter(path) && project.blockWith(path, c.after, c.type)
    if (block) desk.reveal(path, { block, quote: null })
    else if (project.chapter(path)) desk.open(path)
  }

  const writable = !nothing || checking || !!message || paths.length > 0
  return (
    <div className="body">
      {state.busy && <p className="notice is-warning">{t('Git の操作が完了していません（{what}）。ターミナルで完了させてからコミットしてください。', { what: state.busy })}</p>}
      {!state.head && <p className="first">{t('コミットはまだありません。現在の原稿をコミットしておくと、これ以降の変更を確認できるようになります。')}</p>}
      {nothing ? (
        <p className="same" ref={none} tabIndex={-1}>
          {checking ? t('比較中…') : t('前回のコミットから変更はありません。')}
        </p>
      ) : (
        <h3 className="cap">
          {state.head ? t('前回のコミットからの変更') : t('最初のコミットに含める内容')}
          {changed && changed.length > 0 && <span className="num">{howMany(changed.map((c) => c.path), project.order)}</span>}
        </h3>
      )}
      {state.changes.length > 0 && (
        <>
          {/* 最初のコミットの前は、下のボタンが動かないように、行の中に出す。 */}
          {state.head && !nothing && !changed && <p className="quiet">{t('比較中…')}</p>}
          {state.head ? (
            changed?.map((c) => (
              <ChapterRow key={c.path} path={c.path} kind={c.kind} changes={c.changes} lifted={c.lifted} open={open === c.path} toggle={() => setOpen(open === c.path ? null : c.path)} go={(x) => go(c.path, x)} checked={!off.has(c.path)} check={() => setOff(flip(off, c.path))} />
            ))
          ) : (
            <div className="change">
              <input type="checkbox" checked disabled aria-label={t('原稿')} />
              <Icon name="doc" />
              <span className="t">{t('原稿')}</span>
              <span className="count num">{changed?.length ?? t('比較中…')}</span>
            </div>
          )}
          {metas.length > 0 && (
            <label className="change">
              <input type="checkbox" checked={withMeta} onChange={() => setWithMeta(!withMeta)} />
              <Icon name="note" />
              <span className="t">{t('メモ・根拠・論理関係')}</span>
              <span className="count num">{meta}</span>
            </label>
          )}
          {canvases.length > 0 && (
            <label className="change">
              <input type="checkbox" checked={withCanvas} onChange={() => setWithCanvas(!withCanvas)} />
              <Icon name="canvas" />
              <span className="t">{t('キャンバス')}</span>
              <span className="count num">{canvasMeta}</span>
            </label>
          )}
          {covers.length > 0 && (
            <label className="change">
              <input type="checkbox" checked={withCover} onChange={() => setWithCover(!withCover)} />
              <Icon name="cover" />
              <span className="t">{t('表紙')}</span>
            </label>
          )}
          {parts.length > 0 && (
            <label className="change" title={parts.join('\n')}>
              <input type="checkbox" checked={withParts} onChange={() => setWithParts(!withParts)} />
              <Icon name="image" />
              <span className="t">{t('図・文献・設定')}</span>
              <span className="count num">{t('{n}ファイル', { n: parts.length })}</span>
            </label>
          )}
          {others.length > 0 && <Others files={others} chosen={extra} set={setExtra} />}
        </>
      )}
      <form
        className="record"
        hidden={!writable}
        onSubmit={(e) => {
          e.preventDefault()
          void record()
        }}
      >
        <textarea
          ref={field}
          rows={1}
          aria-label={t('コミットメッセージ')}
          placeholder={suggestion}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e) || e.key !== 'Enter' || !cmdKey(e)) return
            e.preventDefault()
            void record()
          }}
        />
        <button type="submit" className="btn is-main" disabled={busy || (!paths.length && !checking) || !!state.busy || !state.identity}>
          {state.head ? t('コミット') : t('最初のコミットを作成')}
          <span className="key">{keys('⌘↩')}</span>
        </button>
      </form>
      {!state.identity && writable && <Identity done={git.refresh} />}
      {error && (
        <div className="failed" role="alert">
          {t('コミットできませんでした。')}
          <pre>{error}</pre>
        </div>
      )}
      <Records git={git} keeper={keeper} />
    </div>
  )
}

function ChapterRow({ path, kind, changes, lifted = 0, open, toggle, go, checked, check, restore }: { path: string; kind: FileChange['kind']; changes: Change[] | null; lifted?: number; open: boolean; toggle: () => void; go?: (c: Change) => void; checked?: boolean; check?: () => void; restore?: () => void }) {
  const title = useTitle()(path)
  const { count, chars } = weigh(changes ?? [])
  const moved = lifted ? t('移動した執筆メモ {lifted}件', { lifted }) : ''
  const shown = (changes ?? []).slice(0, 60)
  return (
    <>
      <div className="change">
        {check && <input type="checkbox" aria-label={t('{title}をコミットに含める', { title })} checked={checked} onChange={check} />}
        <button type="button" className="t" aria-expanded={open} title={path} onClick={toggle}>
          <Icon name={open ? 'down' : 'right'} />
          <span>{title}</span>
          <span className="count num">{changes && (kind === 'new' ? t('新規の原稿') : kind === 'deleted' ? t('削除した原稿') : [count || !lifted ? t('{n}段落', { n: count }) : moved, signed(chars)].filter(Boolean).join(t('　')))}</span>
        </button>
      </div>
      {open && (
        <div className="diffs">
          {changes === null && <p className="quiet">{t('比較中…')}</p>}
          {shown.map((c, i) => (
            <ChangeCard key={i} change={c} go={go && c.kind !== 'gone' ? () => go(c) : undefined} />
          ))}
          {changes && changes.length > shown.length && <p className="quiet">{t('ほか{n}段落', { n: changes.length - shown.length })}</p>}
          {changes?.length === 0 && !lifted && <p className="quiet">{t('段落の内容に変更はありません。')}</p>}
          {lifted > 0 && <p className="quiet">{t('原稿から移動した執筆メモ（{n}件）', { n: lifted })}</p>}
          {restore && (
            <button type="button" className="btn is-small" onClick={restore}>
              <Icon name="restore" />
              {t('この章をこの時点の内容に戻す')}
            </button>
          )}
        </div>
      )}
    </>
  )
}

const KIND_NAMES = { new: '新規', changed: '変更', deleted: '削除|変更', conflict: '競合' }

/** 原稿でもメモでもないファイル。はじめは記録に入れない。 */
function Others({ files, chosen, set }: { files: FileChange[]; chosen: ReadonlySet<string>; set: (s: ReadonlySet<string>) => void }) {
  const [open, setOpen] = useState(false)
  const some = files.filter((f) => chosen.has(f.path)).length
  return (
    <>
      <div className="change is-quiet">
        <input
          type="checkbox"
          aria-label={t('原稿以外のファイルをすべてコミットに含める')}
          checked={some === files.length}
          ref={(el) => void (el && (el.indeterminate = some > 0 && some < files.length))}
          onChange={() => set(new Set(some === files.length ? [] : files.map((f) => f.path)))}
        />
        <button type="button" className="t" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'down' : 'right'} />
          <span>{t('原稿以外のファイル')}</span>
          <span className="count num">{some ? `${some}/${files.length}` : files.length}</span>
        </button>
      </div>
      {open && (
        <div className="files">
          {files.slice(0, 200).map((f) => (
            <label key={f.path} title={f.path}>
              <input
                type="checkbox"
                checked={chosen.has(f.path)}
                onChange={() => {
                  const next = new Set(chosen)
                  if (!next.delete(f.path)) next.add(f.path)
                  set(next)
                }}
              />
              <span>{f.path}</span>
              <small>{t(KIND_NAMES[f.kind])}</small>
            </label>
          ))}
          {files.length > 200 && <p className="quiet">{t('ほか{n}件', { n: files.length - 200 })}</p>}
        </div>
      )}
    </>
  )
}

/** 記録に付ける名前とメール。git の設定にまだないときだけ聞く。 */
function Identity({ done }: { done: () => Promise<unknown> }) {
  const { project } = useDesk()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  return (
    <form
      className="identity"
      onSubmit={(e) => {
        e.preventDefault()
        void project.backend.git
          .identify(name, email)
          .then(done)
          .catch((x) => setError(String(x)))
      }}
    >
      <p>{t('コミットに使う名前とメールアドレスが設定されていません。ここで設定した内容は、この本だけに使われます。')}</p>
      <input type="text" aria-label={t('名前')} placeholder={t('名前')} value={name} onChange={(e) => setName(e.target.value)} />
      <input type="text" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label={t('メールアドレス')} placeholder={t('メールアドレス')} value={email} onChange={(e) => setEmail(e.target.value)} />
      <button type="submit" className="btn is-fill" disabled={!name.trim() || !email.trim()}>
        {t('保存')}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  )
}

type Item = { auto: false; commit: Commit } | { auto: true; commits: Commit[] }
const PAGE = 50

/** これまでの記録。自動の控えは、続くものを1行に畳む。 */
function Records({ git, keeper }: { git: GitView; keeper: Keeper }) {
  const desk = useDesk()
  const { head } = git.state!
  const [all, setAll] = useState<Commit[] | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [more, setMore] = useState(false)
  const [here, setHere] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const title = useTitle()
  useEffect(() => {
    let live = true
    const { git: g } = desk.project.backend
    void Promise.all([g.log(limit, 0), g.log(limit * 4, 0, true)])
      .then(([hand, auto]) => {
        if (!live) return
        setMore(hand.length === limit || auto.length === limit * 4)
        setAll([...hand, ...auto].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)))
      })
      .catch(() => live && setAll([]))
    return () => void (live = false)
  }, [head, keeper.made, limit])

  const items = useMemo(() => {
    const out: Item[] = []
    for (const c of all ?? []) {
      if (here && !c.files.some((f) => f.path === desk.path)) continue
      const last = out.at(-1)
      if (!c.auto) out.push({ auto: false, commit: c })
      else if (last?.auto) last.commits.push(c)
      else out.push({ auto: true, commits: [c] })
    }
    return out
  }, [all, here, desk.path])

  if (!all?.length) return keeper.error ? <p className="quiet">{t('自動スナップショットを作成できませんでした。{why}', { why: keeper.error })}</p> : null
  const about = (c: Commit) => {
    const chapters = c.files.filter((f) => isManuscript(f.path))
    if (chapters.length === 1) return title(chapters[0].path)
    if (!chapters.length && c.files.some((f) => isCover(f.path))) return t('表紙')
    return howMany((chapters.length ? chapters : c.files).map((f) => f.path), desk.project.order)
  }
  return (
    <section className="records" aria-label={t('コミット履歴')}>
      <h3 className="cap">
        {t('コミット履歴')}
        <span className="seg">
          <button type="button" className={here ? 'is-on' : ''} aria-pressed={here} onClick={() => setHere(true)}>
            {t('この章')}
          </button>
          <button type="button" className={here ? '' : 'is-on'} aria-pressed={!here} onClick={() => setHere(false)}>
            {t('本全体')}
          </button>
        </span>
      </h3>
      {!items.length && <p className="empty">{t('この章のコミットはまだありません。')}</p>}
      <div className="line-up">
        {items.map((item) => {
          const key = item.auto ? item.commits.at(-1)!.id : item.commit.id
          const on = open === key
          return (
            <div key={key} className={`entry${item.auto ? ' is-auto' : ''}`}>
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : key)}>
                {item.auto ? (
                  <>
                    {t('自動スナップショット {n}件', { n: item.commits.length })}
                    <small>{span(item.commits.at(-1)!.date, item.commits[0].date)}</small>
                  </>
                ) : (
                  <>
                    <span className="message">{item.commit.message.split('\n', 1)[0]}</span>
                    <small>
                      {[when(item.commit.date), about(item.commit)].filter(Boolean).join(t('　・　'))}
                    </small>
                  </>
                )}
              </button>
              {on &&
                (item.auto ? (
                  item.commits.slice(0, 40).map((c) => <Detail key={c.id} commit={c} name={when(c.date)} keeper={keeper} few />)
                ) : (
                  <Detail commit={item.commit} keeper={keeper} />
                ))}
            </div>
          )
        })}
      </div>
      {more && (
        <button type="button" className="btn is-small" onClick={() => setLimit(limit * 2)}>
          {t('さらに表示')}
        </button>
      )}
    </section>
  )
}

/** 1つの記録で変わった章。開くと段落の違いが出て、章をその時点に戻せる。 */
function Detail({ commit, name, keeper, few = false }: { commit: Commit; name?: string; keeper: Keeper; few?: boolean }) {
  const desk = useDesk()
  const { project } = desk
  const [open, setOpen] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<Record<string, { changes: Change[]; lifted: number; after: string | null }>>({})
  const files = commit.files.filter((f) => isManuscript(f.path))
  // 控えは続けて並ぶので、章は3つまで出す。最初の控えには、すべての原稿が入っている。
  const [limit, setLimit] = useState(few ? 3 : 80)
  const rest = commit.files.length - files.length
  const toggle = (path: string) => {
    setOpen(open === path ? null : path)
    if (loaded[path]) return
    const { git } = project.backend
    void Promise.all([git.show(commit.id, path, true), git.show(commit.id, path, false)]).then(([before, after]) => setLoaded((l) => ({ ...l, [path]: { ...compareChapter(before ?? '', after ?? ''), after } })))
  }
  // 1つの章だけの記録は、開いてすぐ違いを見せる。
  useEffect(() => void (!few && files.length === 1 && toggle(files[0].path)), [])
  const restore = async (path: string, text: string) => {
    await keeper.keep()
    const drafts = desk.rewriteChapter(path, text)
    const back = { title: project.title(path), when: when(commit.date), n: drafts }
    desk.sayUndoable(drafts ? t('「{title}」を {when} の内容に戻しました（執筆メモ{n}件は余白に残しています）', back) : t('「{title}」を {when} の内容に戻しました', back))
  }
  return (
    <div className="detail">
      {name && <h4>{name}</h4>}
      {commit.message.includes('\n') && !commit.auto && <p className="more">{commit.message.split('\n').slice(1).join('\n').trim()}</p>}
      {files.slice(0, limit).map((f) => {
        const l = loaded[f.path]
        return <ChapterRow key={f.path} path={f.path} kind={f.kind} changes={l?.changes ?? null} lifted={l?.lifted} open={open === f.path} toggle={() => toggle(f.path)} restore={l?.after != null && project.chapter(f.path) ? () => void restore(f.path, l.after!) : undefined} />
      })}
      {files.length > limit && (
        <button type="button" className="btn is-small" onClick={() => setLimit(files.length)}>
          {t('ほか{n}章', { n: files.length - limit })}
        </button>
      )}
      {rest > 0 && <p className="quiet">{t('メモなど {n}ファイル', { n: rest })}</p>}
    </div>
  )
}
