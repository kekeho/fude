import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { it } from 'vitest'
import { newBook } from '../src/newbook'
it('本を書き出す', () => {
  const files = newBook({ title: '試し', author: '著者', kind: 'story', lang: 'ja', vertical: true, paper: 'a5' })
  files['chapters/chapter-1.qmd'] = String.raw`# 国3国12国8.6国

国1国50国8.6国$\rho$国x国!?国12国$N$国

**国1国50国8.6国$\rho$国x国!?国12国$N$国**
`
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(`tmpbook/${path}`), { recursive: true })
    writeFileSync(`tmpbook/${path}`, text)
  }
})
