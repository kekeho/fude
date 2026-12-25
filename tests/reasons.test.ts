import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Project } from '../src/project'
import { reasonsText, writeReasons } from '../src/reasons'
import { parse } from '../src/qmd/parse'
import { memory } from './helpers'

const files: Record<string, string> = {}
const walk = (d: string) =>
  readdirSync(d).forEach((n) => {
    const p = join(d, n)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(qmd|yml|bib|json)$/.test(n)) files[relative('manual', p).replace(/^dot-fude/, '.fude')] = readFileSync(p, 'utf8')
  })
walk('manual')
const open = async (more: Record<string, string> = {}) => {
  const m = memory({ ...files, ...more })
  return { ...m, project: await Project.open(m.backend, (await m.backend.currentProject())!) }
}

describe('残した理由の書き出し', () => {
  it('メモ、根拠、前提を、段落の文と一緒に載せる', async () => {
    const { project } = await open()
    const text = reasonsText(project, '題')
    expect(text).toMatch(/^# 「題」に残した理由\n\n## 1 文が理由を覚えている\n\n> /)
    expect(text).toContain('- **メモ** 「残さなかった文があっても、fudeは何も言いません」 メモを書くよう促す表示は')
    expect(text).toContain('- **根拠** speed.pdf　1ページ 「1文字を処理する時間は約6ミリ秒」')
    expect(text).toContain('- **未決事項** 校正のパネルの')
    expect(text.match(/^- \*\*前提\*\*/gm)).toHaveLength(project.logic.edges.length)
    // 何も残していない章は、見出しも出さない
    expect(text).not.toContain('最初の一冊を作る')
    // 普通の Markdown として読める
    expect(parse(text).doc.content!.filter((n) => n.type === 'heading')).toHaveLength(4)
  })
  it('段落が消えたメモも落とさない', async () => {
    const why = files['chapters/why.qmd'].replace(/理由を文に預けて[\s\S]*$/, '')
    const { project } = await open({ 'chapters/why.qmd': why })
    expect(reasonsText(project, '題')).toContain('義務だと感じると')
  })
  it('前に書いたものを上書きしない', async () => {
    const { project, backend } = await open()
    const now = new Date(2026, 11, 25)
    expect(await writeReasons(project, '題', now)).toBe('reasons-2026-12-25.md')
    expect(await writeReasons(project, '題', now)).toBe('reasons-2026-12-25-2.md')
    expect(await backend.readText('reasons-2026-12-25.md')).toBe(await backend.readText('reasons-2026-12-25-2.md'))
  })
})
