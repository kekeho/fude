import { chromium, webkit } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
for (const [name, type] of [['webkit', webkit], ['chromium', chromium]]) {
  const b = await type.launch()
  const p = await b.newPage({ viewport: { width: 500, height: 700 }, deviceScaleFactor: 4 })
  await p.goto(pathToFileURL(process.argv[2]).href)
  await p.addStyleTag({ content: 'body, h1 { font-size: 30px !important }' })
  await p.waitForTimeout(800)
  await p.screenshot({ path: `out/epub-${name}.png` })
  await b.close()
}
