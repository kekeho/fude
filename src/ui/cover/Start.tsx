import { useEffect, useState } from 'react'
import { isSvg, picture, spread } from '../../cover/picture'
import { begin, startsFor, type BookText } from '../../cover/start'
import type { CoverStore } from '../../cover/store'
import { node, parseCover, serializeCover, type Cover } from '../../cover/svg'
import { PAPERS } from '../../cover/wiring'
import { t } from '../../i18n'
import type { Font } from '../../platform/backend'
import { choose } from '../../platform/files'

export type Page = { width: number; height: number }

/** はじめの案を並べて選ばせる。題と著者は、本の設定から入れてある。 */
export function Starts({ store, page, setPage, printed, book, fonts, done, fail }: { store: CoverStore; page: Page; setPage: (p: Page) => void; printed: Page | null; book: BookText; fonts: Font[]; done: () => void; fail: (e: unknown) => void }) {
  const [made, setMade] = useState<Record<string, Cover>>({})
  useEffect(() => {
    if (!fonts.length) return
    let live = true
    void (async () => {
      for (const s of startsFor(book)) {
        const c = await begin(s, page, book, store.backend.cover.shape)
        if (!live) return
        setMade((m) => ({ ...m, [s.id]: c }))
      }
    })().catch(fail)
    return () => void (live = false)
  }, [page.width, page.height, fonts.length, book.title, book.subtitle, book.author])
  const use = (c: Cover) => {
    store.start(c)
    done()
  }
  /** SVG は、そのまま表紙の元にする。写真や絵は、ページの全体に敷く。 */
  const take = async (f: File) => {
    if (isSvg(f)) return use(parseCover(await store.backend.cover.outlined(await f.text())))
    const { url } = await picture(f)
    use({ ...page, attrs: {}, items: [node('rect', { x: 0, y: 0, width: page.width, height: page.height, fill: '#ffffff' }), spread(url, page)] })
  }
  const at = PAPERS.findIndex((p) => Math.abs(p.width - page.width) < 0.5 && Math.abs(p.height - page.height) < 0.5)
  return (
    <div className="starts">
      <p>
        {t('タイトルと著者名は、本の設定から読み込みました。文字、色、図形は、テンプレートを選んだあとで編集できます。')}
      </p>
      <label className="pick">
        <span>{t('用紙サイズ')}</span>
        <select aria-label={t('用紙サイズ')} value={at} onChange={(e) => setPage(PAPERS[Number(e.target.value)] ?? page)}>
          {PAPERS.map((p, i) => (
            <option key={p.name} value={i}>
              {t('{name}（{size}mm）', { name: t(p.name), size: `${p.width}×${p.height}` })}
            </option>
          ))}
          {at < 0 && <option value={-1}>{`${page.width}×${page.height}mm`}</option>}
        </select>
        {printed && Math.abs(printed.width - page.width) < 0.5 && Math.abs(printed.height - page.height) < 0.5 && <small className="quiet">{t('書き出した PDF と同じサイズです')}</small>}
      </label>
      <div className="choices">
        {startsFor(book).map((s) => (
          <button key={s.id} type="button" disabled={!made[s.id]} onClick={() => use(made[s.id])}>
            <span className="thumb" style={{ aspectRatio: `${page.width} / ${page.height}` }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: made[s.id] ? serializeCover(made[s.id]).replace(/ width="[^"]*mm" height="[^"]*mm"/, '') : '' }} />
            {t(s.name)}
          </button>
        ))}
      </div>
      <div className="end">
        <button type="button" className="btn is-fill" title={t('SVG、PNG、JPEG の画像を、表紙の元にします')} onClick={() => void choose().then(([f]) => f && take(f)).catch(fail)}>
          {t('画像から作成…')}
        </button>
      </div>
    </div>
  )
}
