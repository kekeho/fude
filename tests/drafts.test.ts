import { describe, expect, it } from 'vitest'
import { countDrafts, liftDrafts, lowerDrafts } from '../src/qmd/drafts'
import { faithful, serialize } from '../src/qmd/serialize'
import { Project } from '../src/project'
import type { Note, Sidecar } from '../src/sidecar/types'
import { memory, open } from './helpers'

const lift = (text: string) => {
  const { doc, source } = open(text)
  const r = liftDrafts(doc, source)
  const blocks = new Map<string, string>()
  r.doc.descendants((n) => void (n.attrs.bid && blocks.set(n.attrs.bid, n.textContent)))
  const out = serialize(r.doc, source)
  expect(faithful(r.doc, out)).toBe(true)
  return { out, drafts: r.drafts.map((d) => [d.kind, blocks.get(d.block), d.body]) }
}

describe('執筆メモを原稿から抜く', () => {
  it('見出しに結び、ほかの行は変えない', () => {
    const { out, drafts } = lift('# 章 {#sec-a}\n\n::: plan\n- **ねらい**：x\n- 文献：[@a; @b]\n:::\n\n## 節\n\n::: memo\n一．$x$\n\n二．\n:::\n\n本文  \n続き\n')
    expect(out).toBe('# 章 {#sec-a}\n\n## 節\n\n本文  \n続き\n')
    expect(drafts).toEqual([
      ['plan', '章', '- **ねらい**：x\n- 文献：[@a; @b]'],
      ['memo', '節', '一．$x$\n\n二．'],
    ])
  })
  it('段落の後ろのメモは、その段落に結ぶ。続いたメモは同じ所に、順番どおり', () => {
    const { out, drafts } = lift('## 節\n\n本文\n\n::: {.memo}\n甲\n:::\n\n::: {.todo when="later"}\n乙\n:::\n\n## 次\n')
    expect(out).toBe('## 節\n\n本文\n\n## 次\n')
    expect(drafts).toEqual([['memo', '本文', '甲'], ['todo', '本文', '乙']])
  })
  it('頭にあるメモは、すぐ後ろに結ぶ', () => {
    const { out, drafts } = lift('---\ntitle: a\n---\n\n::: memo\n甲\n:::\n\n本文\n')
    expect(out).toBe('---\ntitle: a\n---\n\n本文\n')
    expect(drafts).toEqual([['memo', '本文', '甲']])
  })
  it('囲みの中のメモも抜く', () => {
    const { out, drafts } = lift(':::: {#thm-a}\n## 題\n\n::: memo\n甲\n:::\n\n中身\n::::\n')
    expect(out).toBe(':::: {#thm-a}\n## 題\n\n中身\n::::\n')
    expect(drafts).toEqual([['memo', '題', '甲']])
  })
  it.each([
    ['似た名前の囲み', '::: {.memory}\n甲\n:::\n\n::: {.tosecond to="sec-c2-time"}\n乙\n:::\n'],
    ['結ぶ相手がない', '::: memo\n甲\n:::\n'],
    ['コードの中', '```\n::: memo\n甲\n:::\n```\n'],
  ])('%sは、そのまま残す', (_, text) => {
    const { out, drafts } = lift(text)
    expect(out).toBe(text)
    expect(drafts).toEqual([])
  })
})

const files = {
  '_quarto.yml': 'book:\n  chapters: [a.qmd, b.qmd]\n',
  'a.qmd': '# 甲 {#sec-a}\n\n::: plan\n設計\n:::\n\n## 証明\n\n::: memo\n一つ目\n:::\n\n## 証明\n\n::: memo\n二つ目\n:::\n',
  'b.qmd': '# 乙\n\n本文だけ．\n',
}
const at = new Date('2026-12-24T03:00:00Z')

describe('本全体で移す', () => {
  it('控えを残し、読み直しても同じ見出しに付く', async () => {
    const m = memory(files)
    const p = await Project.open(m.backend, m.info)
    expect(p.draftCount).toBe(3)
    const lifted = await p.liftDrafts(at)
    expect(lifted).toMatchObject({ count: 3, backup: '.fude/backup/20261224-030000' })
    expect(await m.backend.readText('a.qmd')).toBe('# 甲 {#sec-a}\n\n## 証明\n\n## 証明\n')
    expect(await m.backend.readText('b.qmd')).toBe(files['b.qmd'])
    expect(await m.backend.readText('.fude/backup/20261224-030000/a.qmd')).toBe(files['a.qmd'])
    expect(await m.backend.readText('.fude/backup/20261224-030000/b.qmd')).toBeNull()
    expect(p.dirty).toBe(false)

    const again = await Project.open(m.backend, m.info)
    const { doc, sidecar } = again.chapter('a.qmd')
    const order = Array.from({ length: doc.childCount }, (_, i) => doc.child(i).attrs.bid)
    expect(sidecar.notes.map((n) => [n.kind, n.body, order.indexOf(n.block)])).toEqual([['plan', '設計', 0], ['memo', '一つ目', 1], ['memo', '二つ目', 2]])
    expect(again.draftCount).toBe(0)
  })

  it('元に戻せる。あとから書き換えた章は戻さず、名前を返す', async () => {
    const m = memory({ ...files, 'b.qmd': '# 乙\n\n::: memo\n丙\n:::\n' })
    const p = await Project.open(m.backend, m.info)
    const lifted = await p.liftDrafts(at)
    const b = p.chapter('b.qmd')
    b.doc = open('# 乙\n\n書いた本文．\n').doc
    p.touch('b.qmd')
    expect(await p.restoreDrafts(lifted)).toEqual(['b.qmd'])
    expect(await m.backend.readText('a.qmd')).toBe(files['a.qmd'])
    expect(p.chapter('a.qmd').sidecar.notes).toEqual([])
    expect(p.chapter('b.qmd').sidecar.notes).toHaveLength(1)
  })

  it('ほかの道具が書き換えていたら、何も変えない', async () => {
    const m = memory(files)
    const p = await Project.open(m.backend, m.info)
    await m.backend.writeText('a.qmd', 'よそで変えた\n', files['a.qmd'])
    await expect(p.liftDrafts(at)).rejects.toThrow('別のアプリで変更されています')
    expect(await m.backend.readText('a.qmd')).toBe('よそで変えた\n')
    expect(await m.backend.readText('.fude/a.qmd.json')).toBeNull()
  })

  it('メモをメタデータに書いてから、原稿を書く', async () => {
    const m = memory(files)
    const p = await Project.open(m.backend, m.info)
    const written: string[] = []
    const write = m.backend.writeText
    m.backend.writeText = (path, text, expected) => (written.push(path), write(path, text, expected))
    await p.liftDrafts(at)
    expect(written).toEqual(['.fude/backup/20261224-030000/a.qmd', '.fude/.gitignore', '.fude/a.qmd.json', 'a.qmd'])
  })

  it('途中で書けなくなったら、1つも移さなかった状態に戻す', async () => {
    const two = { ...files, 'b.qmd': '# 乙\n\n::: memo\n丙\n:::\n' }
    const m = memory(two)
    const p = await Project.open(m.backend, m.info)
    const write = m.backend.writeText
    m.backend.writeText = async (path, text, expected) => {
      if (path === 'b.qmd') throw new Error('ディスクがいっぱい')
      return write(path, text, expected)
    }
    await expect(p.liftDrafts(at)).rejects.toThrow('ディスクがいっぱい')
    m.backend.writeText = write
    for (const path of ['a.qmd', 'b.qmd'] as const) {
      expect(await m.backend.readText(path)).toBe(two[path])
      expect((JSON.parse((await m.backend.readText(`.fude/${path}.json`))!) as Sidecar).notes).toEqual([])
    }
    expect(p.draftCount).toBe(4)
    expect(p.dirty).toBe(false)
  })

  it('あとからでも、原稿に戻せる', async () => {
    const m = memory(files)
    const p = await Project.open(m.backend, m.info)
    await p.liftDrafts(at)
    const again = await Project.open(m.backend, m.info)
    expect(again.noteCount).toBe(3)
    expect(await again.lowerDrafts(new Date('2026-12-25T03:00:00Z'))).toBe(3)
    expect(await m.backend.readText('a.qmd')).toBe(files['a.qmd'])
    expect(again.noteCount).toBe(0)
    expect((await Project.open(m.backend, m.info)).draftCount).toBe(3)
  })
})

it('章の設計は、案内があっても章の題に結ぶ。戻すと元の並びになる', () => {
  const text = '# 題\n\n::: {.tosecond to="sec-b"}\n案内．\n:::\n\n::: plan\n設計\n:::\n\n::: memo\n前書きに書くこと\n:::\n\n## 節\n\n::: todo\n未決\n:::\n'
  const opened = open(text)
  const { doc, drafts } = liftDrafts(opened.doc, opened.source)
  const bids = Array.from({ length: doc.childCount }, (_, i) => doc.child(i).attrs.bid)
  expect(drafts.map((d) => [d.kind, bids.indexOf(d.block)])).toEqual([['plan', 0], ['memo', 0], ['todo', 2]])
  const notes = drafts.map((d, i): Note => ({ id: String(i), kind: d.kind, block: d.block, quote: null, body: d.body, created: '' }))
  const back = lowerDrafts(doc, opened.source, notes.map((n) => (n.kind === 'todo' ? { ...n, done: 'きのう' } : n)))
  expect(back.lowered).toEqual(['0', '1'])
  expect(serialize(back.doc, opened.source)).toBe(text.replace('\n\n::: todo\n未決\n:::', ''))
  expect(serialize(lowerDrafts(doc, opened.source, notes).doc, opened.source)).toBe(text)
})

it('数は、囲みの中まで数える', () => {
  expect(countDrafts(open(':::: {#thm-a}\n## 題\n\n::: memo\n甲\n:::\n\n中身\n::::\n\n::: todo\n乙\n:::\n').doc)).toBe(2)
})
