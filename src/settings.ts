import { useSyncExternalStore } from 'react'
import { getLang, setLang, systemLang, t, type Lang } from './i18n'

export const THEMES = [
  { id: 'hakushi', name: '白紙', scheme: 'light' },
  { id: 'kinari', name: '生成り', scheme: 'light' },
  { id: 'usuzumi', name: '薄墨', scheme: 'light' },
  { id: 'sumi', name: '墨', scheme: 'dark' },
  { id: 'ai', name: '藍', scheme: 'dark' },
  { id: 'hojicha', name: '焙茶', scheme: 'dark' },
] as const
export type ThemeId = (typeof THEMES)[number]['id']

export const FONTS = [
  { id: 'hiragino', name: 'ヒラギノ明朝', family: "'STIX Two Text', 'Hiragino Mincho ProN', 'Noto Serif CJK JP', serif" },
  { id: 'yu', name: '游明朝', family: "'STIX Two Text', 'YuMincho', 'Yu Mincho', 'Hiragino Mincho ProN', serif" },
  { id: 'gothic', name: 'ヒラギノ角ゴ', family: "-apple-system, 'Hiragino Sans', 'Noto Sans CJK JP', sans-serif" },
] as const

/** アプリの側に覚えておく好み。本の中には書かない（git に入り、別の Mac の好みと混ざるため）。 */
export interface Settings {
  /** 画面の言語。`auto` は端末に合わせる。 */
  lang: 'auto' | Lang
  /** Mac の明暗に合わせる。false なら、いつも `fixed`。 */
  follow: boolean
  light: ThemeId
  dark: ThemeId
  fixed: ThemeId
  font: (typeof FONTS)[number]['id']
  /** 文字の大きさ（px）、1行の字数、行間（文字の大きさの何倍か）。 */
  size: number
  chars: number
  leading: number
  /** 読み上げの声の名前。空なら自動で選ぶ。 */
  voice: string
  rate: number
  /** 書いている途中の控えを自動で残す。 */
  snapshots: boolean
  /** 新しい版のアプリを、自動で取り込む。 */
  updates: boolean
  /** 打った句読点を、本の表記ルールに合わせる。 */
  punctuation: boolean
  /** 校正と翻訳に使う AI と、それぞれのモデル。鍵はここに入れない。 */
  ai: { via: string; models: Record<string, string> }
}

export const DEFAULTS: Settings = {
  lang: 'auto',
  follow: true,
  light: 'hakushi',
  dark: 'sumi',
  fixed: 'hakushi',
  font: 'hiragino',
  size: 17,
  chars: 36,
  leading: 1.95,
  voice: '',
  rate: 1,
  snapshots: true,
  updates: true,
  punctuation: true,
  ai: { via: 'claude', models: {} },
}

export const LIMITS = { size: [14, 22, 1], chars: [30, 44, 1], leading: [1.6, 2.2, 0.05], rate: [0.6, 2, 0.1] } as const

/** 端末に覚えておく値。読めないときは `fallback`。 */
export function remember<T>(key: string, fallback: T) {
  const name = `fude.${key}`
  return {
    get(): T {
      try {
        const text = localStorage.getItem(name)
        return text === null ? fallback : (JSON.parse(text) as T)
      } catch {
        return fallback
      }
    },
    set(value: T) {
      try {
        localStorage.setItem(name, JSON.stringify(value))
      } catch {
        // 覚えられなくても、いまの動作には響かない。
      }
    },
  }
}

/** 知らない値や範囲の外の値は、既定に戻す。 */
export function sane(raw: Partial<Settings>): Settings {
  const out = { ...DEFAULTS }
  const put = <K extends keyof Settings>(k: K, ok: (v: Settings[K]) => boolean) => {
    const v = raw[k]
    if (typeof v === typeof DEFAULTS[k] && ok(v as Settings[K])) out[k] = v as Settings[K]
  }
  const theme = (scheme?: string) => (id: ThemeId) => THEMES.some((t) => t.id === id && (!scheme || t.scheme === scheme))
  const within = (k: keyof typeof LIMITS) => (n: number) => n >= LIMITS[k][0] && n <= LIMITS[k][1]
  put('lang', (l) => l === 'auto' || l === 'ja' || l === 'en')
  put('follow', () => true)
  put('light', theme('light'))
  put('dark', theme('dark'))
  put('fixed', theme())
  put('font', (id) => FONTS.some((f) => f.id === id))
  put('size', within('size'))
  put('chars', within('chars'))
  put('leading', within('leading'))
  put('rate', within('rate'))
  put('voice', () => true)
  put('snapshots', () => true)
  put('updates', (on) => typeof on === 'boolean')
  put('punctuation', () => true)
  put('ai', (a) => typeof a?.via === 'string' && !!a.models && typeof a.models === 'object')
  return out
}

const stored = remember<Partial<Settings>>('settings', {})
const listeners = new Set<() => void>()
let current = DEFAULTS

export const settings = {
  get: () => current,
  set(change: Partial<Settings>) {
    current = sane({ ...current, ...change })
    stored.set(current)
    apply()
    listeners.forEach((f) => f())
  },
  /** 画面を描く前に呼ぶ。 */
  start() {
    current = sane(stored.get())
    apply()
    dark().addEventListener('change', apply)
  },
}

const dark = () => matchMedia('(prefers-color-scheme: dark)')
export const themeOf = (s: Settings, isDark: boolean): ThemeId => (s.follow ? (isDark ? s.dark : s.light) : s.fixed)

function apply() {
  const root = document.documentElement
  setLang(current.lang === 'auto' ? systemLang() : current.lang)
  root.lang = getLang()
  // CSS から出す言葉
  root.style.setProperty('--caption-here', JSON.stringify(t('図の説明を入力')))
  root.style.setProperty('--write-here', JSON.stringify(t('クリックして入力')))
  root.dataset.theme = themeOf(current, dark().matches)
  const { family } = FONTS.find((f) => f.id === current.font)!
  root.style.setProperty('--serif', family)
  root.style.setProperty('--serif-tate', family.replace("'STIX Two Text'", "'STIX Tate'"))
  root.style.setProperty('--size', `${current.size}px`)
  root.style.setProperty('--measure', `${current.size * current.chars}px`)
  root.style.setProperty('--leading', String(current.leading))
}

export const useSettings = () =>
  useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => current,
  )
