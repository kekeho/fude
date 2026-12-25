import { expect, it } from 'vitest'
import { cmdKey } from '../src/platform/keys'
import { keys } from '../src/i18n'
import { commandOf } from '../src/ui/commands'

it('Windows と Linux では、キーを Ctrl や Alt で書く', () => {
  const pc = (s: string) => keys(s, false)
  expect(['⌘1', '⇧⌘M', '⌥⌘P', '⌃⌘↑', '⌥↓', '⌘↩', '⇧Tab', '設定 ⌘,', '戻る ⌘['].map(pc)).toEqual(['Ctrl+1', 'Ctrl+Shift+M', 'Ctrl+Alt+P', 'Ctrl+Alt+↑', 'Alt+↓', 'Ctrl+Enter', 'Shift+Tab', '設定 Ctrl+,', '戻る Ctrl+['])
  expect(keys('⇧⌘M', true)).toBe('⇧⌘M')
})

it('ショートカットの修飾キーは、Mac では ⌘ だけ、Windows と Linux では Ctrl', () => {
  const ctrl = { metaKey: false, ctrlKey: true }
  const meta = { metaKey: true, ctrlKey: false }
  expect([cmdKey(ctrl, true), cmdKey(meta, true), cmdKey(ctrl, false), cmdKey(meta, false)]).toEqual([false, true, true, false])
})

it('段落の移動は、表示どおり Mac では ⌃⌘↑、Windows と Linux では Ctrl+Alt+↑ で効く', () => {
  const press = (key: string, m: { ctrl?: boolean; alt?: boolean; meta?: boolean; shift?: boolean }) => ({ key, code: key, ctrlKey: !!m.ctrl, altKey: !!m.alt, metaKey: !!m.meta, shiftKey: !!m.shift })
  const ctrlAlt = press('ArrowUp', { ctrl: true, alt: true })
  const ctrlMeta = press('ArrowUp', { ctrl: true, meta: true })
  expect([commandOf(ctrlAlt, false), commandOf(press('ArrowDown', { ctrl: true, alt: true }), false), commandOf(ctrlMeta, false)]).toEqual(['up', 'down', undefined])
  expect([commandOf(ctrlMeta, true), commandOf(press('ArrowDown', { ctrl: true, meta: true }), true), commandOf(ctrlAlt, true)]).toEqual(['up', 'down', undefined])
  // ほかの操作の受け方は変わらない。
  expect([commandOf({ ...press('f', { ctrl: true, alt: true }), code: 'KeyF' }, false), commandOf(press('z', { ctrl: true }), false), commandOf(press('z', { meta: true }), true)]).toEqual(['replace', 'undo', 'undo'])
})
