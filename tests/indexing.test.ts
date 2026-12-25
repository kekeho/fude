import { describe, expect, it } from 'vitest'
import { firstPlace, indexIn, orderOf, readIndex, rowOf, writeIndex } from '../src/qmd/indexing'
import { open } from './helpers'

describe('索引', () => {
  it('読みと語を読み、同じ形に書く', () => {
    for (const raw of ['\\index{せんこうかんけい@先行関係}', '\\index{Paxos}', '\\index{a"@b@A"!}']) expect(writeIndex(readIndex(raw)!)).toBe(raw)
    expect(readIndex('\\index{a"@b@A"!}')).toEqual({ yomi: 'a@b', term: 'A!' })
    expect(writeIndex({ yomi: 'Raft', term: 'Raft ' })).toBe('\\index{Raft}')
    expect(readIndex('\\emph{x}')).toBeNull()
  })
  it('下の項目やページの書き方は、書いてあるまま残す', () => {
    expect(readIndex('\\index{ごうい@合意!FLP}')).toEqual({ yomi: '', term: 'ごうい@合意!FLP' })
  })
  it('読みの順と、五十音の行', () => {
    const rows = ['ごうい', 'カット', 'Paxos', 'ばらばら', 'っ', 'やくそく', 'ん', '3']
    expect(rows.map((yomi) => rowOf({ yomi, term: '' }))).toEqual(['か', 'か', 'A–Z', 'は', 'た', 'や', 'わ', '#'])
    expect(orderOf({ yomi: '', term: 'クォーラム' })).toBe('くぉーらむ')
  })
  it('本文で最初に出てくる所を見つける。見出しは飛ばす', () => {
    const { doc } = open('# 合意 {#sec-a}\n\n**合意**とは，合意\\index{ごうい@合意}である．\n')
    const at = firstPlace(doc, '合意')!
    expect(doc.textBetween(at - 2, at)).toBe('合意')
    expect(at).toBeLessThan(indexIn(doc)[0].pos)
    expect(firstPlace(doc, '複製')).toBeNull()
  })
})
