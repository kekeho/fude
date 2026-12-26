import { useCallback, useEffect, useRef, useState } from 'react'
import { Desk } from '../desk'
import { canArrange } from '../chapters'
import type { Taken } from '../intake'
import type { Backend, ProjectInfo } from '../platform/backend'
import type { Voice } from '../speech/speaker'
import { BookMenu, Welcome } from './BookMenu'
import { Guard } from './Guard'
import { useCommands } from './commands'
import { useUpdates } from './updates'
import { BookSettings } from './BookSettings'
import { Intake } from './Intake'
import { NewBook } from './NewBook'
import { DeskContext } from './hooks'
import { Settings } from './Settings'
import { CloneDialog } from './Sync'
import { Workspace } from './Workspace'
import { TOUCH } from '../platform/screen'
import { getLang, t } from '../i18n'
import { settings, useSettings, type Settings as Values } from '../settings'

declare global {
  interface Window {
    __desk?: Desk
    __fudeVoice?: Voice
  }
}

/** どの本を開いているか。本の中身は Workspace が受け持つ。 */
export function App({ backend }: { backend: Backend }) {
  const [desk, setDesk] = useState<Desk | null>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [setting, setSetting] = useState(false)
  const [cloning, setCloning] = useState(false)
  const [taken, setTaken] = useState<Taken | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const [creating, setCreating] = useState(false)
  useSettings()
  const now = useRef<Desk | null>(null)
  /** iCloud から取り寄せている本。 */
  const [arriving, setArriving] = useState<{ name: string; left: number; all: number } | null>(null)
  const stopped = useRef(false)
  /** 前の本を離れる前にすること（控えを取るなど）。 */
  const leaving = useRef<() => Promise<unknown>>(async () => {})

  /** 中身がまだこの端末に来ていない本は、全部来るまで待つ。欠けたまま開くと、章が消えたように見える。 */
  const arrived = async (info: ProjectInfo): Promise<ProjectInfo> => {
    if (!info.away) return info
    stopped.current = false
    const all = info.away
    try {
      for (let left = all; left > 0; left = await backend.awaited()) {
        setArriving({ name: info.name, left, all: Math.max(all, left) })
        await new Promise((done) => setTimeout(done, 700))
        if (stopped.current) throw new Error(t('ダウンロードをキャンセルしました'))
      }
      return await backend.openRecent(info.path)
    } finally {
      setArriving(null)
    }
  }

  const open = useCallback(
    async (get: () => Promise<ProjectInfo | null>) => {
      const old = now.current
      let name = ''
      try {
        const info = await get()
        if (!info) return
        name = info.name
        // ここから先、読み書きの相手は新しいフォルダになっている。
        old?.hold(true)
        const next = await Desk.open(backend, await arrived(info))
        old?.destroy()
        now.current = next
        // 本を替えたときは、新しい本が画面に出る前に、テストに渡すものも替えておく。
        if (old) window.__desk = next
        setDesk(next)
        setError('')
      } catch (e) {
        const why = t('{name}を開けません: {why}', { name: name || t('本'), why: e instanceof Error ? e.message : String(e) })
        if (!old) return setError(why)
        if (name) await backend.openRecent(old.project.info.path).catch(() => {})
        old.hold(false)
        old.say(why)
      }
    },
    [backend],
  )
  // 画面のテストが使う。画面が出て、キーを受け取れるようになってから渡す。
  useEffect(() => void (desk && (window.__desk = desk)), [desk])
  useEffect(() => void open(() => backend.currentProject()).finally(() => setReady(true)), [backend, open])

  /** いまの本を保存してから、ほかの本に移る。 */
  const move = async (get: () => Promise<ProjectInfo | null>) => {
    if (desk && !(await desk.save()) && !(await backend.confirm(t('未保存の変更があります。保存せずに別の本を開きますか？'), t('保存せずに開く')))) return
    await leaving.current()
    await open(get)
  }
  /** 画面の言語を替える。編集画面の中の言葉も替わるよう、本を開き直す。 */
  const speak = async (lang: Values['lang']) => {
    settings.set({ lang })
    await backend.setLanguage(getLang())
    if (desk) await move(() => backend.openRecent(desk.project.info.path))
  }
  /** git から取り込んで、その本を開く。 */
  const clone = async (url: string, secret: string | null) => {
    if (desk && !(await desk.save()) && !(await backend.confirm(t('未保存の変更があります。保存せずに別の本を開きますか？'), t('保存せずに開く')))) return
    await leaving.current()
    desk?.hold(true)
    let info: ProjectInfo
    try {
      info = await backend.git.clone(url, secret)
    } catch (e) {
      desk?.hold(false)
      throw e
    }
    setCloning(false)
    await open(async () => info)
  }
  const askClone = TOUCH ? () => setCloning(true) : undefined
  /** 作ったばかりの本は、最初の章の、本文を書く所から始める。 */
  const begin = (next: Desk | null) => {
    const first = next?.project.book[1]
    if (!next || !first) return
    next.open(first)
    requestAnimationFrame(() => next.startWriting())
  }
  const create = () => setCreating(true)
  /** 作る前に、いまの本を保存しておく。作ったら、もう読み書きの相手は新しい本になっている。 */
  const makeBackend: Backend = {
    ...backend,
    async createProject(name, files) {
      if (desk && !(await desk.save()) && !(await backend.confirm(t('未保存の変更があります。保存せずに別の本を開きますか？'), t('保存せずに開く')))) return null
      await leaving.current()
      desk?.hold(true)
      try {
        const info = await backend.createProject(name, files)
        if (!info) desk?.hold(false)
        return info
      } catch (e) {
        desk?.hold(false)
        throw e
      }
    },
  }
  /** 章を1行ずつ並べてある本でだけ、取り込んだ章を足せる。 */
  const intake = desk && canArrange(desk.project.here.quarto) ? () => void backend.takeManuscript().then(setTaken, (e) => desk.say(e instanceof Error ? e.message : String(e), undefined, 12_000)) : undefined
  const pick = () => void move(() => backend.pickProject())
  const manual = () => void move(() => backend.openManual())
  const recent = (path: string) => void move(() => backend.openRecent(path))

  /** 原稿を保存してから、新しい版で起動し直す。 */
  const restart = async () => {
    if (desk && !(await desk.save()) && !(await backend.confirm(t('未保存の変更があります。保存せずに再起動しますか？'), t('保存せずに再起動')))) return
    await leaving.current()
    await backend.updates!.restart().catch((e) => desk?.say(t('アップデートできませんでした: {why}', { why: String(e) }), undefined, 12_000))
  }
  const update = useUpdates(backend, desk, restart)

  const empty = desk && !desk.project.order.length
  useCommands(backend, { 'close-tab': !desk || empty ? backend.closeWindow : undefined, settings: () => setSetting((on) => !on), open: pick, manual, update, new: create, intake, book: desk?.project.info.quarto ? () => setAdjusting(true) : undefined }, (id) => id.startsWith('recent:') && recent(id.slice('recent:'.length)))

  return (
    <>
      {!desk || empty ? (
        ready && <Welcome backend={backend} error={error} message={empty ? t('{name} に .qmd ファイルが見つかりません。', { name: desk.project.info.name }) : ''} create={create} manual={manual} pick={pick} recent={recent} clone={askClone} />
      ) : (
        <DeskContext value={desk}>
          <Guard whole save={() => desk.save()} key={`guard:${desk.project.info.path}`}>
            <Workspace key={`${desk.project.info.path}:${getLang()}`} leaving={leaving} settings={() => setSetting(true)} book={<BookMenu backend={backend} name={desk.project.info.name} path={desk.project.info.path} adjust={desk.project.info.quarto ? () => setAdjusting(true) : undefined} language={canArrange(desk.project.info.quarto) ? () => desk.addLanguage() : undefined} intake={intake} create={create} manual={manual} pick={pick} recent={recent} clone={askClone} />} />
          </Guard>
        </DeskContext>
      )}
      {taken && desk && <Intake desk={desk} taken={taken} close={() => setTaken(null)} />}
      {adjusting && desk && <BookSettings desk={desk} close={() => setAdjusting(false)} />}
      {creating && <NewBook backend={makeBackend} close={() => setCreating(false)} made={(info) => (setCreating(false), void open(async () => info).then(() => begin(now.current)))} />}
      {cloning && <CloneDialog backend={backend} close={() => setCloning(false)} clone={clone} />}
      {arriving && (
        <>
          <div className="scrim" />
          <div className="dialog arriving" role="dialog" aria-label={t('iCloud からダウンロード')}>
            <p>{t('「{name}」を iCloud からダウンロード中', { name: arriving.name })}</p>
            <span className="progress">
              <i style={{ width: `${(100 * (arriving.all - arriving.left)) / arriving.all}%` }} />
            </span>
            <p className="quiet num" role="status">
              {t('残り {n}ファイル', { n: arriving.left })}
            </p>
            <button type="button" className="btn is-fill" onClick={() => (stopped.current = true)}>
              {t('キャンセル')}
            </button>
          </div>
        </>
      )}
      {setting && <Settings backend={backend} close={() => setSetting(false)} speak={(lang) => void speak(lang)} />}
    </>
  )
}
