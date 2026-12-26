import { useState } from 'react'
import { chapterPath, insertChapter, removeChapter } from '../chapters'
import { bare } from '../editions/edition'
import { t } from '../i18n'
import { why } from './ChapterDialog'
import { useDesk } from './hooks'
import { Dialog } from './Sync'

export interface Moving {
  path: string
  bid: string
  /** そこから章の終わりまでを、新しい章にする。 */
  split?: boolean
}

/** 節を別の章へ移すか、そこで章を分ける。メモや根拠も一緒に移ることを、先に伝える。 */
export function MoveDialog({ path, bid, split = false, close }: Moving & { close: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const [title] = useState(() => project.block({ file: path, block: bid })?.textContent ?? '')
  const others = project.shelf.filter((p) => p !== path)
  const [to, setTo] = useState(others[Math.max(0, project.shelf.indexOf(path))] ?? others.at(-1) ?? '')
  const stem = path.split('/').at(-1)!.replace(/\.qmd$/, '')
  const free = (() => {
    for (let n = 2; ; n++) if (!project.chapters.has(chapterPath(path, `${stem}-${n}`))) return `${stem}-${n}`
  })()
  const [name, setName] = useState(free)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const number = project.numbers()
  const own = (p: string) => bare(p, project.here.folder)
  const run = async () => {
    setBusy(true)
    setError('')
    try {
      let goal = to
      if (split) {
        goal = chapterPath(path, name)
        if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
        await project.arrange((quarto) => insertChapter(quarto, own(goal), own(path), 'after'), { path: goal, text: '# …\n' })
      }
      const back = await (async () => {
        try {
          const back = await desk.relocate(bid, path, goal, split ? { rest: true, top: true } : {})
          if (back) return back
          throw new Error(t('この見出しは移動できません。'))
        } catch (e) {
          if (split) await project.arrange((quarto) => removeChapter(quarto, own(goal)))
          throw e
        }
      })()
      close()
      desk.reveal(goal, { block: bid, quote: null })
      const undo = async () => {
        if (back()) return desk.say(t('そのあとで編集した章があるため、元に戻せませんでした。'))
        await desk.save()
        if (split) await project.arrange((quarto) => removeChapter(quarto, own(goal))).catch(() => {})
        desk.reveal(path, { block: bid, quote: null })
        desk.say(split ? t('元に戻しました。{path} は、目次にない原稿として残っています', { path: goal }) : t('元に戻しました'))
      }
      if (desk.crossing) desk.crossing.undo = () => void undo()
      desk.say(split ? t('「{title}」から後ろを、新しい章にしました', { title }) : t('「{title}」を「{to}」の終わりに移動しました', { title, to: project.title(goal) }), { name: t('元に戻す'), run: () => void undo() }, 20_000)
    } catch (e) {
      setError(why(e))
      setBusy(false)
    }
  }
  return (
    <Dialog name={split ? t('ここから新しい章にする') : t('別の章へ移動')} close={() => !busy && close()}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          void run()
        }}
      >
        <p>{split ? t('「{title}」から章の終わりまでを、新しい章に移します。見出しは、章のタイトルになります。', { title }) : t('「{title}」を、選んだ章の終わりに移します。', { title })}</p>
        {split ? (
          <input type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label={t('ファイル名')} value={name} disabled={busy} onChange={(e) => setName(e.target.value.replace(/[\s/\\:*?"<>|#{}]/g, ''))} autoFocus />
        ) : (
          <select aria-label={t('移動先の章')} value={to} disabled={busy} onChange={(e) => setTo(e.target.value)} autoFocus>
            {others.map((p) => (
              <option key={p} value={p}>
                {[number.get(p), project.title(p)].filter(Boolean).join(' ')}
              </option>
            ))}
          </select>
        )}
        <p className="quiet">{t('メモ、根拠、論理関係も一緒に移ります。')}</p>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={busy || (split ? !name || project.chapters.has(chapterPath(path, name)) : !to)}>
            {split ? t('新しい章にする') : t('移動')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
