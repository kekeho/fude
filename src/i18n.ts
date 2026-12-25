/** 画面の言葉と、原稿の中の言葉。日本語の文がそのまま見出しで、英語は対訳表を引く。 */
import { EN } from './en'

export type Lang = 'ja' | 'en'
export type Vars = Record<string, string | number>
/** 数で形が変わる文は、関数で書く。 */
export type Entry = string | ((v: Record<string, string>) => string)

let screen: Lang = 'ja'
let book: Lang = 'ja'
export const setLang = (l: Lang) => void (screen = l)
export const getLang = () => screen
/** 本の言語。「定理」や「第3章」は、画面が英語でも、本に載るのと同じ言葉で出す。 */
export const setBookLang = (l: Lang) => void (book = l)
export const getBookLang = () => book
/** 端末の言語から選ぶ。日本語でなければ英語。製品ページの試用版では、ページの言語に合わせる。 */
export const systemLang = (): Lang => (globalThis as { __fudeLang?: Lang }).__fudeLang ?? ((typeof navigator === 'undefined' ? 'ja' : navigator.language).toLowerCase().startsWith('ja') ? 'ja' : 'en')

const APPLE = typeof navigator === 'undefined' || !/Windows|Linux|Android/.test(navigator.userAgent)
const PC: Record<string, string> = { '⌃': 'Ctrl', '⌥': 'Alt', '⇧': 'Shift', '⌘': 'Ctrl' }
/** キーの書き方。Windows と Linux では「⇧⌘M」を「Ctrl+Shift+M」にする。 */
export const keys = (text: string, apple = APPLE) =>
  apple
    ? text
    : text.replace(/⌃⌘/g, '⌃⌥').replace(/([⌃⌥⇧⌘]+)(?=(\S?))/g, (_, marks: string, next: string) => ['⌘', '⌃', '⌥', '⇧'].filter((m) => marks.includes(m)).map((m) => PC[m]).join('+') + (next ? '+' : '')).replace(/↩/g, 'Enter')

/** 同じ日本語を訳し分けるときは、見出しの後ろに `|` で区別を書く（`中|太さ`）。 */
function say(lang: Lang, key: string, vars: Vars): string {
  const text = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, String(v)]))
  const entry: Entry = (lang === 'en' && EN[key]) || key.replace(/\|[^|]*$/, '')
  return (typeof entry === 'function' ? entry(text) : entry).replace(/\{(\w+)\}/g, (all, k) => text[k] ?? all)
}
/** 画面の言葉。 */
export const t = (ja: string, vars: Vars = {}) => keys(say(screen, ja, vars))
/** 原稿の中の言葉。 */
export const inBook = (ja: string, vars: Vars = {}, lang = book) => say(lang, ja, vars)
/** `f` のあいだだけ、原稿の言葉を替える。並べた対訳の、もう片方の版を描くのに使う。 */
export function withBookLang<T>(lang: Lang, f: () => T): T {
  const was = book
  book = lang
  try {
    return f()
  } finally {
    book = was
  }
}
/** 英語の数え方。 */
export const count = (n: string | number, one: string, many = `${one}s`) => `${n} ${String(n) === '1' ? one : many}`
