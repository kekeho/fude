import { useEffect, useRef } from 'react'
import type { Backend } from '../platform/backend'
import { composing } from './hooks'

/** 操作の名前とキー。メニューバーの項目も、同じ名前で届く。 */
type Match = (e: KeyboardEvent) => boolean
const cmd =
  (key: string, { shift = false, alt = false, ctrl = false } = {}): Match =>
  (e) =>
    (e.metaKey || (!ctrl && e.ctrlKey)) && e.shiftKey === shift && e.altKey === alt && (!ctrl || e.ctrlKey) && e.key.toLowerCase() === key

const KEYS: [string, Match][] = [
  ['undo', cmd('z')],
  ['redo', cmd('z', { shift: true })],
  ['settings', cmd(',')],
  ['new', cmd('n', { shift: true })],
  ['open', cmd('o')],
  ['save', cmd('s')],
  // JIS キーボードでは、同じ所のキーが ¥ になる。
  ['side', (e) => cmd('\\')(e) || cmd('¥')(e)],
  ['find-book', cmd('p')],
  ['preview', cmd('p', { shift: true })],
  ['find', cmd('f')],
  ['find-all', cmd('f', { shift: true })],
  // ⌥ を押すと、ƒ のような別の文字が届く。
  ['replace', (e) => e.metaKey && e.altKey && !e.shiftKey && e.code === 'KeyF'],
  ['find-next', cmd('g')],
  ['find-back', cmd('g', { shift: true })],
  ['export', (e) => e.metaKey && e.altKey && !e.shiftKey && e.code === 'KeyE'],
  ['zen', cmd('.')],
  ['sources', cmd('1')],
  ['logic', cmd('2')],
  ['design', (e) => e.metaKey && e.altKey && !e.shiftKey && e.code === 'KeyP'],
  ['review', cmd('3')],
  ['history', cmd('4')],
  ['beside', cmd('5')],
  ['twin', (e) => e.metaKey && e.altKey && !e.shiftKey && e.code === 'KeyT'],
  ['tate', (e) => e.metaKey && e.altKey && !e.shiftKey && e.code === 'Digit5'],
  ['back', cmd('[')],
  ['forward', cmd(']')],
  ['next-blank', cmd('j')],
  ['note', cmd('m', { shift: true })],
  ['evidence', cmd('e', { shift: true })],
  ['past', cmd('h', { shift: true })],
  ['reasons', (e) => e.metaKey && e.altKey && !e.shiftKey && e.code === 'KeyR'],
  ['link', cmd('l', { shift: true })],
  ['read', cmd('r', { shift: true })],
  ['record', cmd('s', { shift: true })],
  ['up', cmd('arrowup', { ctrl: true })],
  ['down', cmd('arrowdown', { ctrl: true })],
]

export type Commands = Record<string, (() => void) | undefined>

/** キーを画面で受けても、メニューの項目が続けて届くことがある。同じ操作を2度しないよう、対になるものを1つずつ消す。続けて押したキーは、どちらも効かせる。 */
let waiting: { id: string; from: 'key' | 'menu'; at: number }[] = []
export const fresh = (id: string, from: 'key' | 'menu', now = performance.now()) => {
  waiting = waiting.filter((w) => now - w.at < 150)
  const twin = waiting.findIndex((w) => w.id === id && w.from !== from)
  if (twin >= 0) waiting.splice(twin, 1)
  else waiting.push({ id, from, at: now })
  return twin < 0
}

/** キーとメニューバーの両方から、同じ操作を呼ぶ。`other` は表にない名前（最近開いたフォルダなど）を受ける。 */
export function useCommands(backend: Backend, table: Commands, other?: (id: string) => void) {
  const ref = useRef({ table, other })
  ref.current = { table, other }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (composing(e)) return
      const id = KEYS.find(([, match]) => match(e))?.[0]
      const run = id && ref.current.table[id]
      if (!run) return
      const steps = id === 'undo' || id === 'redo'
      if (e.repeat && !steps) return
      // 原稿の中の取り消しは、エディタが先に済ませている。あとから来るメニューの分を捨てるために、届いたことだけ覚える。
      const done = steps && e.defaultPrevented
      e.preventDefault()
      if (fresh(id, 'key') && !done) run()
    }
    window.addEventListener('keydown', key)
    const stop = backend.onMenu((id) => {
      const run = ref.current.table[id]
      if (!run) ref.current.other?.(id)
      else if (fresh(id, 'menu')) run()
    })
    return () => {
      window.removeEventListener('keydown', key)
      stop()
    }
  }, [backend])
}
