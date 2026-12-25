import type { Node } from '@tiptap/pm/model'
import { useMemo, useState } from 'react'
import { flatten } from '../editor/flatten'
import { quoteAt } from '../sidecar/match'
import type { Place } from '../sidecar/types'
import { insertChapter } from '../chapters'
import type { Desk } from '../desk'
import { bare as bareName, inFolder } from '../editions/edition'
import { bare, draftsOf, freeNames, frontOf, liftComments, type Taken } from '../intake'
import { getBookLang, getLang, t } from '../i18n'
import { lengthOf } from '../progress'
import { redline } from '../review/redline'
import { why } from './ChapterDialog'
import { Dialog } from './Sync'

/** コメントの付いていた文の場所。見つからなければ、章の題に付ける。 */
function placeOf(doc: Node, exact: string): Place {
  let place: Place | null = null
  if (exact)
    doc.descendants((node, pos) => {
      if (place || !node.isTextblock || !node.attrs.bid) return !place
      const { text } = flatten(node, pos)
      const at = text.indexOf(exact)
      if (at >= 0) place = { block: node.attrs.bid, quote: quoteAt(text, at, at + exact.length) }
      else if (node.textContent.includes(exact)) place = { block: node.attrs.bid, quote: null }
      return false
    })
  return place ?? { block: doc.children.find((n) => n.attrs.bid)!.attrs.bid, quote: null }
}

/** 取り込む前に、どう章に分かれるかを見せる。 */
export function Intake({ desk, taken, close }: { desk: Desk; taken: Taken; close: () => void }) {
  const { project } = desk
  const drafts = useMemo(() => draftsOf(taken, getBookLang() === 'ja'), [taken])
  const [off, setOff] = useState<ReadonlySet<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // 編集者から戻ってきた赤入れなら、いまの原稿への提案として受け取れる。
  const marks = useMemo(() => (taken.commented ? redline(taken.text, project.book.map((path) => ({ path, doc: project.chapter(path).doc }))) : null), [taken])
  const [asMarks, setAsMarks] = useState(!!marks?.fits)
  const chosen = drafts.filter((_, i) => !off.has(i))
  const after = project.book.at(-1)!
  // 作ったばかりの本の、まだ何も書いていない章には、最初の章をそのまま入れる。
  const blank = project.book.length > 1 && project.chapter(after).doc.childCount <= 2 && lengthOf(project.chapter(after).doc) === [...project.title(after).replace(/\s/g, '')].length
  // 章に入らない題は、消えることを先に伝える。
  const { title, subtitle } = taken.kind === 'markdown' ? frontOf(taken.text) : { title: '', subtitle: '' }
  const left = [title, subtitle].map((x) => x && bare(taken.commented ? liftComments(x).text : x)).filter((x) => x && !drafts.some((d) => d.title === x))
  const comments = chosen.reduce((n, d) => n + d.notes.length, 0)
  const add = async () => {
    if (marks && asMarks) {
      desk.takeRedline(marks)
      return close()
    }
    setBusy(true)
    setError('')
    try {
      const { folder, quarto } = project.here
      const own = (path: string) => bareName(path, folder)
      const paths = [...(blank ? [after] : []), ...freeNames(chosen.length - (blank ? 1 : 0), project.here.shelf.map(own)).map((path) => inFolder(path, '', folder))]
      const edit = (quarto: string) => paths.reduce((q, path, i) => (path === after ? q : insertChapter(q, own(path), own(i ? paths[i - 1] : after), 'after')), quarto)
      // 目次に足せない本なら、ファイルを作る前に断る。
      edit(quarto ?? '')
      await desk.save()
      for (const [i, path] of paths.entries()) if (!(await project.backend.writeText(path, chosen[i].qmd, path === after ? project.chapter(after).disk : null))) throw new Error(t('{path} は、すでにあります。別のファイル名にしてください。', { path }))
      if (blank) await desk.reload(after)
      await project.arrangeTwins(edit, await project.arrange(edit, undefined, folder), folder)
      for (const [i, path] of paths.entries()) for (const n of chosen[i].notes) project.addNote(path, placeOf(project.chapter(path).doc, n.exact), n.body)
      close()
      desk.open(paths[0])
      // ルビのある原稿なら、書き出しの準備もここで済ませる。
      await desk.save()
      desk.say(t('{n}章を取り込みました', { n: paths.length }))
    } catch (e) {
      setError(why(e))
      setBusy(false)
    }
  }
  return (
    <Dialog name={t('原稿を取り込む')} close={() => !busy && close()}>
      <form
        className="fields intake"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        {marks && (
          <fieldset className="choices">
            <legend>{t('「{name}」には、変更履歴やコメントがあります。', { name: taken.name })}</legend>
            <label>
              <input type="radio" name="how" checked={asMarks} onChange={() => setAsMarks(true)} />
              {t('いまの原稿への提案として取り込む')}
            </label>
            <label>
              <input type="radio" name="how" checked={!asMarks} onChange={() => setAsMarks(false)} />
              {t('新しい章として追加する')}
            </label>
          </fieldset>
        )}
        {marks && asMarks ? (
          <p className="quiet">
            {[
              marks.findings.length > 0 && t('変更{n}件は「校正」に表示され、1つずつ反映できます。', { n: marks.findings.length }),
              marks.notes.length > 0 && t('コメントなど{n}件は、メモになります。', { n: marks.notes.length }),
              t('原稿はまだ変わりません。'),
              !marks.fits && t('ただし、もとの文が、いまの原稿にほとんど見つかりません。'),
            ]
              .filter(Boolean)
              .join(getLang() === 'en' ? ' ' : '')}
          </p>
        ) : (
          <>
            <p>{drafts.length ? (blank ? t('「{name}」を{n}章に分けて追加します。元のファイルは変更しません。', { name: taken.name, n: chosen.length }) : t('「{name}」を{n}章に分けて、「{title}」の後ろに追加します。元のファイルは変更しません。', { name: taken.name, n: chosen.length, title: project.title(after) })) : t('「{name}」には、取り込む文章がありません。', { name: taken.name })}</p>
            {left.length > 0 && <p className="quiet">{t('原稿の題「{x}」は、どの章にも入りません。', { x: left.join(getLang() === 'en' ? ': ' : '　') })}</p>}
            {comments > 0 && <p className="quiet">{t('コメント{n}件は、メモとして取り込みます。', { n: comments })}</p>}
            <div className="drafts">
              {drafts.map((d, i) => (
                <label key={i}>
                  <input type="checkbox" checked={!off.has(i)} disabled={busy} onChange={(e) => setOff(new Set(e.target.checked ? [...off].filter((x) => x !== i) : [...off, i]))} />
                  <span>{d.title}</span>
                  <small className="num">{t('{n}字|字数', { n: d.size.toLocaleString(getLang()) })}</small>
                </label>
              ))}
            </div>
          </>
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
          <button type="submit" className="btn is-main" disabled={busy || !(marks && asMarks ? marks.findings.length + marks.notes.length : chosen.length)}>
            {t('取り込む')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
