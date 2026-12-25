import { t } from '../i18n'
import { shortCite, type BibEntry } from '../qmd/bib'
import type { Evidence } from '../sidecar/types'

export const fileName = (path: string) => path.split('/').at(-1)!
const stem = (path: string) => fileName(path).replace(/\.[^.]*$/, '')
const loose = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\s_:.-]+/g, '')

/** その資料を載せている文献。`.bib` の `file` に書いてあるものか、ファイル名がキーと同じもの。 */
export const referenceOf = (source: string, bib: BibEntry[]): BibEntry | undefined =>
  bib.find((b) => b.files?.some((f) => f.normalize('NFC') === fileName(source).normalize('NFC'))) ?? bib.find((b) => loose(b.key) === loose(stem(source)))

/** 根拠の名前。「Lamport 1978　3ページ」。文献が分からなければ、ファイル名で示す。 */
export const targetName = (e: Evidence, bib: BibEntry[]) => {
  const ref = referenceOf(e.source, bib)
  return (ref ? shortCite(ref) : fileName(e.source)) + (/\.pdf$/i.test(e.source) ? t('　{page}ページ', { page: e.target.page }) : '')
}
