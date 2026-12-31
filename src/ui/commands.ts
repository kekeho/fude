import { APPLE, cmdKey } from '../platform/keys'
import { useEffect, useRef } from 'react'
import type { Backend } from '../platform/backend'
import { composing } from './hooks'

/** 操作の名前とキー。メニューバーの項目も、同じ名前で届く。 */
type Key = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
type Match = (e: Key, apple: boolean) => boolean
/** `ctrl` は ⌃⌘ の操作。Windows と Linux には ⌘ がないので、メニューと表示に合わせて Ctrl+Alt で受ける。 */
const held = (e: Key, apple: boolean, alt: boolean, ctrl: boolean) =>
  ctrl ? (apple ? e.metaKey && e.ctrlKey && e.altKey === alt : e.ctrlKey && e.altKey && !e.metaKey) : cmdKey(e, apple) && e.altKey === alt
const cmd =
  (key: string, { shift = false, alt = false, ctrl = false } = {}): Match =>
  (e, apple) =>
    held(e, apple, alt, ctrl) && e.shiftKey === shift && e.key.toLowerCase() === key

const alted =
  (code: string): Match =>
  (e, apple) =>
    cmdKey(e, apple) && e.altKey && !e.shiftKey && e.code === code

const KEYS: [string, Match][] = [
  ['undo', cmd('z')],
  ['redo', cmd('z', { shift: true })],
  ['settings', cmd(',')],
  ['new', cmd('n', { shift: true })],
  ['open', cmd('o')],
  ['save', cmd('s')],
  // JIS キーボードでは、同じ所のキーが ¥ になる。
  ['side', (e, apple) => cmd('\\')(e, apple) || cmd('¥')(e, apple)],
  ['find-book', cmd('p')],
  ['preview', cmd('p', { shift: true })],
  ['find', cmd('f')],
  ['find-all', cmd('f', { shift: true })],
  // ⌥ を押すと、ƒ のような別の文字が届く。
  ['replace', alted('KeyF')],
  ['find-next', cmd('g')],
  ['find-back', cmd('g', { shift: true })],
  ['export', alted('KeyE')],
  ['zen', cmd('.')],
  ['sources', cmd('1')],
  ['logic', cmd('2')],
  ['canvas', alted('KeyC')],
  ['design', alted('KeyP')],
  ['review', cmd('3')],
  ['history', cmd('4')],
  ['beside', cmd('5')],
  ['twin', alted('KeyT')],
  ['tate', alted('Digit5')],
  ['close-tab', cmd('w')],
  ['new-tab', cmd('t')],
  // ⇧ を押すと、括弧の形が変わって届く。⌃Tab は、どの OS でも ⌃ のまま。
  ['tab-back', (e, apple) => cmd('{', { shift: true })(e, apple) || (e.key === 'Tab' && e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey)],
  ['tab-next', (e, apple) => cmd('}', { shift: true })(e, apple) || (e.key === 'Tab' && e.ctrlKey && !e.shiftKey && !e.metaKey && !e.altKey)],
  ['back', cmd('[')],
  ['forward', cmd(']')],
  ['next-blank', cmd('j')],
  ['note', cmd('m', { shift: true })],
  ['evidence', cmd('e', { shift: true })],
  ['past', cmd('h', { shift: true })],
  ['reasons', alted('KeyR')],
  ['link', cmd('l', { shift: true })],
  ['read', cmd('r', { shift: true })],
  ['record', cmd('s', { shift: true })],
  ['up', cmd('arrowup', { ctrl: true })],
  ['down', cmd('arrowdown', { ctrl: true })],
]

/** 押したキーに当たる操作の名前。 */
export const commandOf = (e: Key, apple = APPLE) => KEYS.find(([, match]) => match(e, apple))?.[0]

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
      const id = commandOf(e)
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
