import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { editFrontmatter, readFrontmatter, splitKeywords } from '../src/qmd/frontmatter'

describe('frontmatter 読み書き (#49)', () => {
  it('表題・著者・所属・連絡先・要旨・キーワードを読み書きできる', () => {
    const src = `title: 論理時刻と合意
author:
  - name: 田中 太郎
    email: taro@example.edu
    affiliations:
      - name: 東京大学
  - name: 鈴木 花子
    affiliation: 京都大学
abstract: |
  分散システムにおける順序付けを扱う。
keywords:
  - 分散システム
  - 合意
`
    const data = readFrontmatter(src)!
    expect(data.title).toBe('論理時刻と合意')
    expect(data.authors).toEqual([
      { name: '田中 太郎', affiliation: '東京大学', email: 'taro@example.edu', sourceIndex: 0 },
      { name: '鈴木 花子', affiliation: '京都大学', email: '', sourceIndex: 1 },
    ])
    expect(data.abstract).toBe('分散システムにおける順序付けを扱う。')
    expect(data.keywords).toEqual(['分散システム', '合意'])

    const edited = editFrontmatter(src, {
      title: '改訂版タイトル',
      keywords: splitKeywords('分散, 論理時刻、合意'),
    })
    const back = readFrontmatter(edited)!
    expect(back.title).toBe('改訂版タイトル')
    expect(back.keywords).toEqual(['分散', '論理時刻', '合意'])
    expect(back.authors).toHaveLength(2)
  })

  it('入力欄で扱えない設定や著者の追加項目（orcid, format, csl など）をそのまま残す', () => {
    const src = `# 論文のメタデータ
title: 元タイトル
author:
  - name: Alice
    orcid: 0000-0001-2345-6789
    corresponding: true
    affiliations:
      - name: Univ A
        city: Tokyo
bibliography: refs.bib
csl: ieee.csl
format:
  pdf:
    keep-tex: true
`
    const edited = editFrontmatter(src, {
      title: '新しいタイトル',
      authors: [{ name: 'Alice Tanaka', affiliation: 'Univ B', email: 'alice@example.edu', sourceIndex: 0 }],
      abstract: 'A concise abstract.',
    })
    const parsed = parse(edited)
    expect(parsed.title).toBe('新しいタイトル')
    expect(parsed.author[0].name).toBe('Alice Tanaka')
    expect(parsed.author[0].orcid).toBe('0000-0001-2345-6789')
    expect(parsed.author[0].corresponding).toBe(true)
    expect(parsed.author[0].affiliations[0]).toEqual({ name: 'Univ B', city: 'Tokyo' })
    expect(parsed.author[0].email).toBe('alice@example.edu')
    expect(parsed.bibliography).toBe('refs.bib')
    expect(parsed.csl).toBe('ieee.csl')
    expect(parsed.format.pdf['keep-tex']).toBe(true)
    expect(edited).toContain('# 論文のメタデータ')
  })

  it('文字列単体の author や空 YAML も安全に扱える', () => {
    expect(readFrontmatter('')).toEqual({ title: '', authors: [], abstract: '', keywords: [] })
    expect(readFrontmatter('author: 単著 太郎')).toEqual({
      title: '',
      authors: [{ name: '単著 太郎', affiliation: '', email: '', sourceIndex: 0 }],
      abstract: '',
      keywords: [],
    })
    expect(readFrontmatter('title: [broken')).toBeNull()
  })

  it('先頭の著者を削除しても、後ろの著者が削除された著者の追加項目（orcid 等）を引き継がない', () => {
    const src = `author:
  - name: Alice
    orcid: 0000-0001-1111-1111
  - name: Bob
    orcid: 0000-0002-2222-2222
`
    const data = readFrontmatter(src)!
    const edited = editFrontmatter(src, { authors: [data.authors[1]] })
    const parsed = parse(edited)
    expect(parsed.author).toHaveLength(1)
    expect(parsed.author[0].name).toBe('Bob')
    expect(parsed.author[0].orcid).toBe('0000-0002-2222-2222')
  })

  it('affiliations が ref 参照の著者のメールだけ変えても参照が消えない', () => {
    const src = `author:
  - name: Alice
    affiliations:
      - ref: uni
`
    const data = readFrontmatter(src)!
    const edited = editFrontmatter(src, { authors: [{ ...data.authors[0], email: 'alice@example.edu' }] })
    const parsed = parse(edited)
    expect(parsed.author[0].email).toBe('alice@example.edu')
    expect(parsed.author[0].affiliations).toEqual([{ ref: 'uni' }])
  })
})
