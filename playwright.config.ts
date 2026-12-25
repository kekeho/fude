import { defineConfig } from '@playwright/test'

// 画面の動作テスト。見本をメモリに載せたブラウザ版で行うので、手元のファイルは変わらない。
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 6,
  timeout: process.env.SLOW ? 120_000 : 20_000,
  expect: { timeout: process.env.SLOW ? 20_000 : 5_000 },
  reporter: 'list',
  outputDir: 'test-results',
  use: { baseURL: 'http://localhost:5178', viewport: { width: 1440, height: 900 }, locale: 'ja-JP', colorScheme: 'light', trace: 'off' },
  webServer: { command: 'npm run dev', url: 'http://localhost:5178', reuseExistingServer: true },
})
