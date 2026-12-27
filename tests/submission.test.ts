import { describe, expect, it } from 'vitest'
import { Project } from '../src/project'
import { checkAnonymity, countBodyPages } from '../src/review/submission'
import type { Backend } from '../src/platform/backend'

function memoryBackend(files: Record<string, string>): Backend {
  return {
    kind: 'web',
    readText: async (p: string) => (p in files ? files[p] : null),
    readBytes: async (p: string) => new TextEncoder().encode(files[p] ?? ''),
    writeText: async () => true,
  } as unknown as Backend
}

describe('投稿前点検：ページ数と匿名漏れ (#52)', () => {
  it('全体ページ数と参考文献を除いた本文ページ数を推定する', () => {
    expect(countBodyPages(['Page 1 intro', 'Page 2 eval', 'References\n[1] Lamport', '[2] Fischer'])).toEqual({
      totalPages: 4,
      bodyPages: 2,
      refsStartPage: 3,
    })
    // 本文の途中から参考文献が始まるページは本文に含める
    expect(countBodyPages(['Page 1', 'A'.repeat(200) + '\nReferences\n[1] Lamport', '[2] Fischer'])).toEqual({
      totalPages: 3,
      bodyPages: 2,
      refsStartPage: 2,
    })
    expect(countBodyPages(['はじめに', '実験結果', '参考文献\n[1] 田中'])).toEqual({
      totalPages: 3,
      bodyPages: 2,
      refsStartPage: 3,
    })
  })

  it('著者名・所属・謝辞・助成金・リポジトリ URL・SVG 図内文字・PDF 作者名を検出する', async () => {
    const qmd = `---
title: "Anonymous Paper"
author:
  - name: Alice Tanaka
    email: alice@example.edu
    affiliations:
      - name: University of Tokyo
---

# Introduction

Our implementation is available at https://github.com/alice/myrepo.
Experiments were conducted at University of Tokyo with Alice Tanaka.

![Architecture](figures/arch.svg){#fig-arch}

# Acknowledgments

This work was supported by JSPS KAKENHI Grant JP25H00001.
`
    const svg = `<svg><text>University of Tokyo Lab</text></svg>`
    const backend = memoryBackend({ 'paper.qmd': qmd, 'figures/arch.svg': svg })
    const project = await Project.open(backend, { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const report = await checkAnonymity(project, project.book, ['MySecretSystem'], 'Alice Tanaka')

    expect(report.checkedItems.length).toBeGreaterThanOrEqual(5)
    expect(report.hits.some((h) => h.kind === 'author' && h.term === 'Alice Tanaka')).toBe(true)
    expect(report.hits.some((h) => h.kind === 'affiliation' && h.term === 'University of Tokyo')).toBe(true)
    expect(report.hits.some((h) => h.kind === 'url' && h.term.includes('github.com/alice/myrepo'))).toBe(true)
    expect(report.hits.some((h) => h.kind === 'ack')).toBe(true)
    expect(report.hits.some((h) => h.kind === 'figure' && h.term === 'University of Tokyo')).toBe(true)
    expect(report.hits.some((h) => h.kind === 'pdf-meta' && h.term === 'Alice Tanaka')).toBe(true)
  })

  it('該当なしでも調べた項目の一覧を返す', async () => {
    const qmd = `---
title: "Clean Paper"
author:
  - name: Alice Tanaka
---

# Introduction

This manuscript contains no identifying strings.
`
    const project = await Project.open(memoryBackend({ 'paper.qmd': qmd }), { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const report = await checkAnonymity(project, project.book)
    expect(report.hits).toEqual([])
    expect(report.checkedItems.length).toBeGreaterThan(0)
    // PDF 未検査のときは PDF 文書情報を調べた項目に含めない
    expect(report.checkedItems.some((x) => x.includes('PDF'))).toBe(false)
  })

  it('日本語の著者名「田中 太郎」を空白なしの「田中太郎」でも検出する', async () => {
    const qmd = `---
title: "日本語論文"
author:
  - name: 田中 太郎
---

# はじめに

本手法は田中太郎の先行研究に基づく。
`
    const project = await Project.open(memoryBackend({ 'paper.qmd': qmd }), { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const report = await checkAnonymity(project, project.book)
    expect(report.hits.some((h) => h.kind === 'author' && h.term === '田中太郎')).toBe(true)
  })

  it('frontmatter の要旨と Markdown リンクの href からも身元漏れを検出する', async () => {
    const qmd = `---
title: "Paper"
author:
  - name: Alice Tanaka
abstract: "This system was built by Alice Tanaka."
---

# Intro

See our [code repository](https://github.com/alice/secret-repo).
`
    const project = await Project.open(memoryBackend({ 'paper.qmd': qmd }), { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const report = await checkAnonymity(project, project.book)
    expect(report.hits.some((h) => h.kind === 'author' && h.term === 'Alice Tanaka')).toBe(true)
    expect(report.hits.some((h) => h.kind === 'url' && h.term.includes('github.com/alice/secret-repo'))).toBe(true)
  })
})
