import { bookParts, isNumbered, UNLISTED, type Part } from '../book'
import { getLang, type Lang } from '../i18n'
import type { Label } from '../project'

/**
 * 本の版。元の本と、その中の `en/` などに置いた言語版。
 * 言語版は自分の `_quarto.yml` を持つ、ふつうの Quarto ブックで、章の場所は元の本と同じ（`chapters/a.qmd` と `en/chapters/a.qmd`）。
 */
export interface Edition {
  /** 本のフォルダの中の場所。元の本では空。 */
  folder: string
  /** 言語の符号（`ja`、`en`、`zh-TW`）。 */
  lang: string
  quarto: string | null
  /** 部ごとの章。最後に、目次に載っていない原稿。 */
  parts: Part[]
  /** 本の章。並びが決まっていなければ、すべての原稿。 */
  book: string[]
  /** 目次に載っていないものも含めた、この版のすべての原稿。 */
  shelf: string[]
  numbered: boolean
  labels: Map<string, Label>
}

export function editionFrom(folder: string, lang: string, files: string[], quarto: string | null): Edition {
  const head = folder && `${folder}/`
  const own = files.map((f) => f.slice(head.length))
  const parts = bookParts(own, quarto).map((p) => ({ ...p, chapters: p.chapters.map((c) => head + c) }))
  const listed = parts.flatMap((x) => x.chapters)
  const rest = files.filter((f) => !listed.includes(f))
  const shelf = [...listed, ...rest]
  if (rest.length) parts.push({ title: listed.length ? UNLISTED : '', chapters: rest })
  return { folder, lang, quarto, parts, book: listed.length ? listed : shelf, shelf, numbered: isNumbered(quarto), labels: new Map() }
}

/** 章の場所から、版のフォルダを除いたもの。 */
export const bare = (path: string, folder: string) => (folder ? path.slice(folder.length + 1) : path)
/** 同じ章の、別の版での場所。 */
export const inFolder = (path: string, from: string, to: string) => (to ? `${to}/` : '') + bare(path, from)

const names = (inLang: string) => new Intl.DisplayNames([inLang], { type: 'language', fallback: 'none', languageDisplay: 'standard' })
/** 言語の符号として読めるか。`src` のような、ただのフォルダの名前を除く。 */
export const isLanguage = (code: string) => {
  try {
    return !!names('en').of(code)
  } catch {
    return false
  }
}
/** 言語の名前。画面の言語で書く。 */
export const languageName = (code: string): string => {
  try {
    return names(getLang()).of(code) ?? code
  } catch {
    return code
  }
}
/** その言語での名前（Français など）。 */
export const ownName = (code: string): string => {
  try {
    return names(code).of(code) ?? code
  } catch {
    return code
  }
}

/** 「定理」「第3章」などの言葉。fude が持つのは日本語と英語だけなので、ほかの言語では英語で出す。 */
export const wordsFor = (lang: string): Lang => (/^ja\b/i.test(lang) ? 'ja' : 'en')
/** 分量を、字ではなく語で数える言語か。 */
export const countsWords = (lang: string) => !/^(ja|zh|yue|th)\b/i.test(lang)
