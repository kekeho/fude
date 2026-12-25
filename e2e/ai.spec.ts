import { expect, test } from './app'

test('設定で AI を選ぶ。API の鍵は、入れたら画面に戻さない', async ({ app, page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { __keys: [string, string | null][] }
    w.__keys = []
    const keys = new Set<string>()
    Object.assign(window.__desk!.project.backend, {
      kind: 'app',
      aiState: async () => ({ commands: ['claude', 'agy'], keys: [...keys] }),
      keepAiKey: async (api: string, key: string | null) => (w.__keys.push([api, key]), void (key ? keys.add(api) : keys.delete(api))),
      aiModels: async () => ['claude-opus-5-6', 'claude-sonnet-5-6'],
    })
  })
  await page.keyboard.press('Meta+,')
  const dialog = page.getByRole('dialog', { name: '設定' })
  const via = dialog.getByRole('combobox', { name: '使用する AI' })
  await expect(via).toHaveValue('claude')
  await expect(via.locator('option', { hasText: 'Codex' })).toHaveText('Codex（未インストール）')
  await via.selectOption('agy')
  await expect(dialog).toContainText('選んだ範囲の原稿を Antigravity に渡します')

  await via.selectOption('anthropic')
  const key = dialog.getByRole('textbox', { name: 'API キー' }).or(dialog.locator('input[type=password]'))
  await expect(key).toHaveAttribute('type', 'password')
  await key.fill('test-only-key')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toContainText('キーチェーンに保存済み')
  await expect(dialog.locator('input[type=password]')).toHaveCount(0)
  expect(await dialog.innerHTML()).not.toContain('test-only-key')
  await expect(dialog.locator('datalist option')).toHaveCount(2)
  await dialog.getByRole('combobox', { name: 'モデル' }).fill('claude-sonnet-5-6')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('fude.settings')!).ai)).toEqual({ via: 'anthropic', models: { anthropic: 'claude-sonnet-5-6' } })
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-only-key')

  // 鍵がないものを選んだまま頼むと、設定へ案内する。
  await via.selectOption('openai')
  await dialog.getByRole('button', { name: '閉じる' }).click()
  await app.bar('校正').click()
  await app.pane('校正').getByRole('button', { name: 'AI で校正' }).click()
  await page.locator('.toast').getByRole('button', { name: '設定を開く' }).click()
  await expect(dialog).toBeVisible()
})
