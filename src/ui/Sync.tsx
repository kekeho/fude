import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { compareChapter } from '../history/compare'
import { clock, day } from '../history/when'
import { NEEDS_TOKEN, type Backend, type Choice, type Clash, type Rival } from '../platform/backend'
import { TOUCH } from '../platform/screen'
import { readCanvas } from '../canvas/model'
import { CANVAS_FILE, LOGIC_FILE, readLogic, writeLogic } from '../logic/graph'
import { mergeMeta, reconcileLogicWithCanvas } from '../sidecar/merge'
import { ChangeCard } from './Diff'
import { composing, useDesk } from './hooks'
import { Icon } from './icons'
import type { GitView } from './useGit'
import { t } from '../i18n'

const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** 真ん中に出す窓。Esc と「やめる」で閉じる。 */
export function Dialog({ name, wide = false, close, children }: { name: string; wide?: boolean; close: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!box.current!.contains(document.activeElement)) box.current!.focus()
  }, [])
  return (
    <>
      <div className="scrim" />
      <div
        ref={box}
        className={`dialog migrate sync${wide ? ' is-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={name}
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape' && !composing(e)) close()
        }}
      >
        <h2>{name}</h2>
        {children}
      </div>
    </>
  )
}

const TokenHelp = () => <p className="quiet">{t('GitHub の場合は、Settings → Developer settings → Personal access tokens で、リポジトリの Contents の読み書きを許可したトークンを作成してください。入力したトークンは、このデバイスのキーチェーンに保存されます。')}</p>

// ───── 送り先と合わせる ─────

export interface SyncView {
  run: () => void
  busy: boolean
  error: string
  /** 送り先を尋ねる。 */
  choose: () => void
  /** 送り先、トークン、ぶつかった版を尋ねる窓。 */
  dialogs: ReactNode
}

/** 送り先との同期。履歴の欄からも、原稿の上の知らせからも呼ぶ。 */
export function useSync(git: GitView): SyncView {
  const desk = useDesk()
  const { project } = desk
  const remote = git.state?.remote ?? ''
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [asking, setAsking] = useState<'remote' | 'token' | null>(null)
  const [clash, setClash] = useState<{ left: Clash[]; choices: Record<string, Choice>; secret: string | null } | null>(null)

  const go = async (secret: string | null, choices: Record<string, Choice>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      const done = await project.backend.git.sync(secret, choices)
      if (done.clashes.length) {
        // メモなどは、両方の分を残して自動で合わせる。
        const known = { ...choices }
        const left = done.clashes.filter((c) => {
          const text = mergeMeta(c)
          if (text !== undefined) known[c.path] = { text }
          return text === undefined
        })
        const logicChoice = known[LOGIC_FILE]
        const canvasChoice = known[CANVAS_FILE]
        if (typeof logicChoice === 'object' && 'text' in logicChoice && typeof canvasChoice === 'object' && 'text' in canvasChoice) {
          try {
            const mergedLogic = readLogic(logicChoice.text)
            const mergedCanvas = readCanvas(canvasChoice.text)
            const reconciled = reconcileLogicWithCanvas(mergedLogic, mergedCanvas, { pruneMissing: true })
            if (reconciled !== mergedLogic) known[LOGIC_FILE] = { text: writeLogic(reconciled) }
          } catch {
            // どちらかが壊れていればそのまま返す
          }
        }
        if (left.length) setClash({ left, choices: known, secret })
        else if (Object.keys(known).length > Object.keys(choices).length) return await go(secret, known)
        else throw new Error(t('同期できませんでした'))
        return
      }
      await desk.checkDisk()
      await git.refresh()
      const { pulled, sent } = done
      desk.say(pulled && sent ? t('コミットを{pulled}件取得し、{sent}件プッシュしました', { pulled, sent }) : pulled ? t('コミットを{n}件取得しました', { n: pulled }) : sent ? t('コミットを{n}件プッシュしました', { n: sent }) : t('最新の状態です'))
    } catch (e) {
      if (why(e).includes(NEEDS_TOKEN)) {
        setAsking('token')
        if (secret) setError(t('このトークンでは接続できませんでした。'))
      } else setError(why(e))
    } finally {
      setBusy(false)
    }
  }

  const dialogs = (
    <>
      {asking === 'remote' && (
        <RemoteDialog
          now={remote}
          close={() => setAsking(null)}
          save={async (url) => {
            await project.backend.git.setRemote(url)
            await git.refresh()
            setAsking(null)
          }}
        />
      )}
      {asking === 'token' && <TokenDialog url={remote} error={error} close={() => (setAsking(null), setError(''))} use={(secret) => (setAsking(null), void go(secret, {}))} />}
      {clash && (
        <ClashDialog
          name={t('同じ箇所がリモートでも変更されています')}
          items={clash.left}
          ours={t('このデバイスの内容')}
          theirs={t('リモートの内容')}
          note={t('選択しなかった内容も履歴に残ります。')}
          close={() => setClash(null)}
          use={(picked) => (setClash(null), void go(clash.secret, { ...clash.choices, ...picked }))}
        />
      )}
    </>
  )
  return { run: () => void go(null, {}), busy, error: asking ? '' : error, choose: () => setAsking('remote'), dialogs }
}

/** 履歴の欄の下に、枝と、送り先とのずれを出す。 */
export function SyncBar({ git, sync }: { git: GitView; sync: SyncView }) {
  const state = git.state!
  return (
    <>
      {sync.error && (
        <div className="failed" role="alert">
          {t('同期できませんでした。')}
          <pre>{sync.error}</pre>
        </div>
      )}
      <footer>
        <Icon name="branch" />
        <span className="gap num">
          {state.branch ?? t('ブランチなし')}
          {!!state.ahead && `${t('　・　')}${t('未プッシュのコミット {n}件', { n: state.ahead })}`}
          {!!state.behind && `${t('　・　')}${t('未取得のコミット {n}件', { n: state.behind })}`}
        </span>
        {state.remote ? (
          <>
            <button type="button" className="btn is-small" title={t('{url} から取得し、未プッシュのコミットをプッシュします', { url: state.remote })} disabled={sync.busy || !!state.busy} onClick={sync.run}>
              <Icon name="swap" />
              {sync.busy ? t('同期中…') : t('同期')}
            </button>
            <button type="button" className="icon is-small" aria-label={t('リモートを変更')} title={state.remote} onClick={sync.choose}>
              <Icon name="gear" />
            </button>
          </>
        ) : (
          <button type="button" className="btn is-small" onClick={sync.choose}>
            {t('リモートを設定…')}
          </button>
        )}
      </footer>
    </>
  )
}

function RemoteDialog({ now, close, save }: { now: string; close: () => void; save: (url: string) => Promise<void> }) {
  const [url, setUrl] = useState(now)
  const [error, setError] = useState('')
  return (
    <Dialog name={t('リモートリポジトリ')} close={close}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          void save(url).catch((x) => setError(why(x)))
        }}
      >
        <p>{t('GitHub などのリポジトリの URL を設定すると、「同期」でコミットをプッシュし、ほかのデバイスのコミットを取得できます。自動ではプッシュしません。')}</p>
        <input type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label={t('URL')} placeholder="https://github.com/…/….git" value={url} onChange={(e) => setUrl(e.target.value)} autoFocus />
        {!TOUCH && <p className="quiet">{t('認証には、この Mac の Git の設定を使用します。')}</p>}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={!url.trim() && !now}>
            {url.trim() || !now ? t('保存') : t('リモートを削除')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function TokenDialog({ url, error, close, use }: { url: string; error: string; close: () => void; use: (secret: string) => void }) {
  const [secret, setSecret] = useState('')
  return (
    <Dialog name={t('アクセストークン')} close={close}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          use(secret.trim())
        }}
      >
        <p className="where">{url}</p>
        <input type="password" autoComplete="off" aria-label={t('トークン')} placeholder={t('トークン')} value={secret} onChange={(e) => setSecret(e.target.value)} autoFocus />
        <TokenHelp />
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={!secret.trim()}>
            {t('接続')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

// ───── ぶつかった版を選ぶ ─────

interface ClashProps {
  name: string
  items: { path: string; ours: string | null; theirs: string | null }[]
  ours: string
  theirs: string
  note: string
  close: () => void
  use: (picked: Record<string, 'ours' | 'theirs'>) => void
}

/** 2つの版を見比べて、章ごとに選ぶ。全部選ぶまで、何も変えない。 */
function ClashDialog({ name, items, ours, theirs, note, close, use }: ClashProps) {
  const { project } = useDesk()
  const [picked, setPicked] = useState<Record<string, 'ours' | 'theirs'>>({})
  const title = (path: string) => (project.chapters.has(path) ? project.title(path) : path)
  return (
    <Dialog name={name} wide close={close}>
      <p>{t('残す内容を選択してください。差分は、「{theirs}」を選んだ場合に変わる箇所を示しています。', { theirs })}</p>
      <div className="detail" tabIndex={0} role="region" aria-label={t('2つのバージョンの差分')}>
        {items.map((c) => {
          const changes = c.path.endsWith('.qmd') && c.ours !== null && c.theirs !== null ? compareChapter(c.ours, c.theirs).changes : null
          const option = (which: 'ours' | 'theirs', label: string, gone: boolean) => (
            <label>
              <input type="radio" name={c.path} checked={picked[c.path] === which} onChange={() => setPicked({ ...picked, [c.path]: which })} />
              {gone ? t('{name}（削除）', { name: label }) : label}
            </label>
          )
          return (
            <section key={c.path}>
              <h3>{title(c.path)}</h3>
              <div className="choice" role="radiogroup" aria-label={title(c.path)}>
                {option('ours', ours, c.ours === null)}
                {option('theirs', theirs, c.theirs === null)}
              </div>
              {changes?.slice(0, 40).map((x, i) => <ChangeCard key={i} change={x} />)}
              {changes && changes.length > 40 && <p className="quiet">{t('ほか{n}段落', { n: changes.length - 40 })}</p>}
            </section>
          )
        })}
      </div>
      <p className="quiet">{note}</p>
      <div className="end">
        <button type="button" className="btn" onClick={close}>
          {t('後で決める')}
        </button>
        <button type="button" className="btn is-main" disabled={items.some((c) => !picked[c.path])} onClick={() => use(picked)}>
          {t('この内容で同期')}
        </button>
      </div>
    </Dialog>
  )
}

// ───── iCloud Drive ─────

const EVERY = 15_000
const MINUTE = 60_000

/** iCloud Drive の本で、ほかの端末の記録を受け取り、同時に書き換えられた原稿がないかを調べる。 */
export function useShared(git: GitView): { rivals: Rival[]; clear: (path: string) => void } {
  const desk = useDesk()
  const { backend } = desk.project
  const [rivals, setRivals] = useState<Rival[]>([])
  const last = useRef(-EVERY)
  const refresh = useRef(git.refresh)
  refresh.current = git.refresh
  const remote = useRef<string | null>(null)
  remote.current = git.state?.remote ?? null
  const peeked = useRef(-MINUTE)
  const meet = useCallback(async () => {
    if (document.visibilityState !== 'visible' || performance.now() - last.current < EVERY) return
    last.current = performance.now()
    if (await backend.git.exchange().catch(() => 0)) void refresh.current()
    // 送り先に、ほかの端末で書いた記録がないかを見る。取り込むのは、本人が押したとき。
    if (TOUCH && remote.current && performance.now() - peeked.current > MINUTE) {
      peeked.current = performance.now()
      if (await backend.git.peek().then(() => true, () => false)) void refresh.current()
    }
    const found = await backend.rivals().catch(() => [])
    for (const r of found.filter((x) => x.path.startsWith('.fude/'))) {
      // メモなどは、両方の分を残す。
      if (desk.absorb(r.path, r.text) && (await desk.save())) await backend.settle(r.path).catch(() => {})
    }
    setRivals(found.filter((x) => x.path.endsWith('.qmd')))
  }, [desk, backend])
  useEffect(() => {
    const run = () => void meet()
    run()
    const timer = setInterval(run, EVERY * 2)
    window.addEventListener('focus', run)
    document.addEventListener('visibilitychange', run)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', run)
      document.removeEventListener('visibilitychange', run)
    }
  }, [meet])
  return { rivals, clear: (path) => setRivals((list) => list.filter((r) => r.path !== path)) }
}

/** 同じ章が、ほかの端末でも同時に書き換えられていたとき。 */
export function RivalBanner({ rivals, clear, keep }: { rivals: Rival[]; clear: (path: string) => void; keep: () => Promise<unknown> }) {
  const desk = useDesk()
  const { project } = desk
  const [open, setOpen] = useState(false)
  const [rival] = rivals
  if (!rival) return null
  const device = rival.device ?? t('ほかのデバイス')
  const at = rival.at === null ? '' : new Date(rival.at * 1000).toISOString()
  const use = async (which: 'ours' | 'theirs') => {
    setOpen(false)
    try {
      await desk.save()
      await keep()
      // 選ばなかったほうを失わないよう、控えに残してから片付ける。
      const lost = which === 'ours' ? rival.text : project.chapter(rival.path).disk
      const folder = await project.stash(rival.path, lost)
      if (which === 'theirs') {
        desk.rewriteChapter(rival.path, rival.text)
        if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      }
      await project.backend.settle(rival.path)
      clear(rival.path)
      desk.say(t('選択しなかったバージョンは {folder} に保存しました', { folder }))
    } catch (e) {
      desk.say(t('同期できませんでした。{why}', { why: why(e) }))
    }
  }
  return (
    <>
      <div className="banner is-warning" role="alert">
        <p>{t('「{title}」は、{device}でも同時に編集されていました。', { title: project.title(rival.path), device })}</p>
        <button type="button" className="btn is-fill" onClick={() => setOpen(true)}>
          {t('比較して選択…')}
        </button>
      </div>
      {open && (
        <ClashDialog
          name={t('同じ章が2台のデバイスで編集されています')}
          items={[{ path: rival.path, ours: project.chapter(rival.path).disk, theirs: rival.text }]}
          ours={t('現在のバージョン')}
          theirs={at ? t('{device}のバージョン（{at}）', { device, at: `${day(at)} ${clock(at)}` }) : t('{device}のバージョン', { device })}
          note={t('選択しなかったバージョンは .fude/backup/ に保存されます。')}
          close={() => setOpen(false)}
          use={(picked) => void use(picked[rival.path])}
        />
      )}
    </>
  )
}

// ───── git から取り込む（iPhone と iPad） ─────

export function CloneDialog({ backend, close, clone }: { backend: Backend; close: () => void; clone: (url: string, secret: string | null) => Promise<void> }) {
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [locked, setLocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [[got, all], setGot] = useState<[number, number]>([0, 0])
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => void backend.git.progress().then(setGot, () => {}), 300)
    return () => clearInterval(timer)
  }, [busy, backend])
  return (
    <Dialog name={t('Git から本をクローン')} close={() => !busy && close()}>
      <form
        className="fields"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          setGot([0, 0])
          try {
            await clone(url.trim(), secret.trim() || null)
          } catch (x) {
            const needs = why(x).includes(NEEDS_TOKEN)
            setLocked(locked || needs)
            setError(needs ? (secret ? t('このトークンでは接続できませんでした。') : t('このリポジトリへの接続にはトークンが必要です。')) : why(x))
          }
          setBusy(false)
        }}
      >
        <p>{t('リポジトリの URL を入力してください。本はこのデバイスに保存され、「ファイル」アプリからも開けます。')}</p>
        <input type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label={t('URL')} placeholder="https://github.com/…/….git" value={url} disabled={busy} onChange={(e) => setUrl(e.target.value)} autoFocus />
        {locked && (
          <>
            <input type="password" autoComplete="off" aria-label={t('トークン')} placeholder={t('トークン')} value={secret} disabled={busy} onChange={(e) => setSecret(e.target.value)} />
            <TokenHelp />
          </>
        )}
        {busy && (
          <span className="progress" role="status" aria-label={t('クローン中')}>
            <i style={{ width: `${all ? (100 * got) / all : 4}%` }} />
          </span>
        )}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={busy || !url.trim()}>
            {busy ? t('クローン中…') : t('クローン')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
