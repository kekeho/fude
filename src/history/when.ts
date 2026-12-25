import { getLang, t } from '../i18n'

/** 「今日 14:02」「昨日 22:41」「12月24日 15:03」。年が違えば年も付ける。 */
export function day(date: string, now = new Date()): string {
  const d = new Date(date)
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const ago = Math.round((start(now) - start(d)) / 86_400_000)
  if (ago === 0) return t('今日')
  if (ago === 1) return t('昨日')
  const year = d.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return d.toLocaleDateString(getLang() === 'ja' ? 'ja-JP' : 'en-US', { year, month: getLang() === 'ja' ? 'long' : 'short', day: 'numeric' })
}
export const clock = (date: string): string => {
  const d = new Date(date)
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}
export const when = (date: string, now = new Date()): string => `${day(date, now)} ${clock(date)}`

/** 「今日 14:02 から 15:20 まで」。同じ時刻なら1つだけ。 */
export function span(from: string, to: string, now = new Date()): string {
  const [a, b] = [when(from, now), when(to, now)]
  if (a === b) return a
  return t('{a}〜{b}', { a, b: day(from, now) === day(to, now) ? clock(to) : b })
}
