import { useState } from 'react'
import { chapterLabel, chapterPath, Unmovable } from '../chapters'
import { parseAttrs } from '../qmd/attrs'
import { useDesk } from './hooks'
import { Dialog } from './Sync'
import { t } from '../i18n'

const stem = (path: string) => path.split('/').at(-1)!.replace(/\.qmd$/, '')
/** 英数字の題なら、そのままファイル名の案にする。 */
const slug = (title: string) => (/^[\w\s-]+$/.test(title) ? title.trim().toLowerCase().replace(/[\s_]+/g, '-') : '')

/** 章を足す。題とファイル名を決めると、原稿をつくり、目次に1行足して、そこから書き始める。 */
export function ChapterDialog({ after, close }: { after: string; close: () => void }) {
  const desk = useDesk()
  const { project } = desk
  const [title, setTitle] = useState('')
  const [named, setNamed] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const name = (named ?? slug(title)).trim()
  const path = chapterPath(after, name || '…')

  const label = () => {
    const head = project.chapter(after).doc.children.find((n) => n.type.name === 'heading')
    const want = chapterLabel(name, head ? parseAttrs(head.attrs.attrs).id : null, stem(after))
    let free = want
    for (let n = 2; project.labels.has(free); n++) free = `${want}-${n}`
    return free
  }
  const add = async () => {
    setBusy(true)
    setError('')
    try {
      await desk.save()
      await project.addChapter(path, after, `# ${title.trim()} {#${label()}}\n`)
      close()
      desk.open(path)
      desk.startWriting()
    } catch (e) {
      setError(why(e))
      setBusy(false)
    }
  }
  return (
    <Dialog name={t('章を追加')} close={() => !busy && close()}>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <p>{t('「{title}」の後ろに追加します。', { title: project.title(after) })}</p>
        <input type="text" aria-label={t('章のタイトル')} placeholder={t('章のタイトル')} value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} autoFocus />
        <input
          type="text"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-label={t('ファイル名')}
          placeholder={t('ファイル名（例: replication）')}
          value={named ?? slug(title)}
          disabled={busy}
          onChange={(e) => setNamed(e.target.value.replace(/[\s/\\:*?"<>|#{}]/g, ''))}
        />
        <p className="quiet">{name ? path : t('ファイル名は、章のラベルや Web のアドレスにも使われます。')}</p>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="end">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {t('キャンセル')}
          </button>
          <button type="submit" className="btn is-main" disabled={busy || !title.trim() || !name}>
            {t('追加')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** 目次を変えられなかった理由。 */
export function why(e: unknown): string {
  if (e instanceof Unmovable) return e.reason === 'empty' ? t('部や付録に章が1つも残らなくなるため、変更できません。') : t('この章の位置は、fude では変更できません。_quarto.yml を直接編集してください。')
  return e instanceof Error ? e.message : String(e)
}
