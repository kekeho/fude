import { chromium, webkit } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const [dir, label] = process.argv.slice(2)
const out = `${process.cwd()}/out`
mkdirSync(out, { recursive: true })
const server = spawn('npx', ['vite'], { cwd: dir, stdio: 'inherit', detached: true })
for (let i = 0; i < 60; i++) { try { if ((await fetch('http://localhost:5178')).ok) break } catch {} await new Promise((r) => setTimeout(r, 1000)) }
try {
  for (const [name, type] of [['webkit', webkit], ['chromium', chromium]]) {
    const browser = await type.launch()
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width: 1600, height: 1260 }, deviceScaleFactor: 2, locale: 'ja-JP', colorScheme })
      const page = await context.newPage()
      page.on('pageerror', (e) => console.log(label, name, 'error', e.message))
      await page.addInitScript({ path: 'site/book.js' })
      await page.addInitScript(() => localStorage.setItem('fude.beside:tate', 'true'))
      await page.goto('http://localhost:5178')
      await page.waitForFunction(() => window.__desk)
      await page.waitForTimeout(3000)
      await page.addStyleTag({ content: '.app { --pane: 583px !important }' })
      await page.keyboard.press('Meta+Alt+5')
      await page.locator('.is-vertical').waitFor()
      await page.waitForTimeout(3000)
      const shoot = async (find, file) => {
        const info = await page.evaluate((find) => {
          const view = document.querySelector('.is-vertical')
          const walk = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
          while (walk.nextNode()) {
            const at = walk.currentNode.data.indexOf(find)
            if (at < 0) continue
            const r = document.createRange()
            r.setStart(walk.currentNode, at); r.setEnd(walk.currentNode, at + 1)
            const [a, b] = [r.getBoundingClientRect(), view.getBoundingClientRect()]
            view.scrollLeft += a.right - (b.right - 5)
            const c = document.querySelector('.chapter-pane').getBoundingClientRect()
            return { body: [b.x, b.y, b.width, b.height], pane: [c.x, c.y, c.width, c.height], font: getComputedStyle(view).font, size: [a.width, a.height] }
          }
          return null
        }, find)
        console.log(label, name, colorScheme, file, JSON.stringify(info))
        await page.waitForTimeout(500)
        await page.locator('.chapter-pane').screenshot({ path: `${out}/${label}-${name}-${colorScheme}-${file}.png` })
      }
      await shoot('込みのほうが', 'drift')
      if (colorScheme === 'light') await shoot('イベント', 'def')
      await context.close()
    }
    if (label === 'after' && process.env.EPUB) {
      const page = await browser.newPage({ viewport: { width: 700, height: 600 }, deviceScaleFactor: 2 })
      await page.goto(pathToFileURL(process.env.EPUB).href)
      await page.screenshot({ path: `${out}/epub-${name}.png` })
    }
    await browser.close()
  }
} finally { process.kill(-server.pid) }
