import { expect, it } from 'vitest'
import { cmdKey } from '../src/platform/keys'
import { keys } from '../src/i18n'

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
