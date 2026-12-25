import { describe, expect, it } from 'vitest'
import { decode, draftsOf, freeNames, liftComments } from '../src/intake'

const text = (t: string, ja = true) => draftsOf({ name: '原稿', kind: 'text', text: t }, ja)

describe('原稿の取り込み', () => {
  it('章の題らしい行で分け、段落と場面の変わり目を保つ', () => {
    const got = text('前書きの文。\r\n\r\n第一章　閉館のあと\r\n　鐘が鳴った。｜栞《しおり》は顔を上げた。\r\n「また明日」\r\n\r\n　　　＊\r\n\r\n　翌朝。\r\nプロローグ\r\n短い文。')
    expect(got.map((d) => d.title)).toEqual(['原稿', '第一章　閉館のあと', 'プロローグ'])
    expect(got[0].qmd.trim()).toBe('# 原稿\n\n前書きの文。')
    expect(got[1].qmd.trim()).toBe('# 第一章　閉館のあと\n\n　鐘が鳴った。[栞]{ruby="しおり"}は顔を上げた。\n\n「また明日」\n\n---\n\n　翌朝。')
    expect(got[1].size).toBe('鐘が鳴った。栞は顔を上げた。「また明日」翌朝。'.length)
  })
  it('本文の中の「第一章」では分けない。記号は、ただの文字として残す', () => {
    const got = text('第一章で述べたように、*印の行は{例}である。\n# これは見出しではない\n1. 番号でもない')
    expect(got).toHaveLength(1)
    expect(got[0].qmd).toContain('*印の行は{例}である。')
    expect(got[0].qmd).toContain('\\# これは見出しではない')
    expect(got[0].qmd).toContain('1\\. 番号でもない')
  })
  it('英文は、空行までを1段落にする', () => {
    const got = text('Chapter One\n\nThe bell rang for\nclosing time.\n\nShe looked up.\n\nCHAPTER 2: Below\n\nA page turned.', false)
    expect(got.map((d) => d.title)).toEqual(['Chapter One', 'CHAPTER 2: Below'])
    expect(got[0].qmd.trim()).toBe('# Chapter One\n\nThe bell rang for closing time.\n\nShe looked up.')
  })
  it('Markdown は、いちばん大きい見出しで分ける', () => {
    const got = draftsOf({ name: 'x', kind: 'markdown', text: '---\ntitle: T\n---\n\n## 甲\n\n本文 **太字**\n\n### 節\n\n- 一\n\n## 乙\n\n| a | b |\n|---|---|\n| 1 | 2 |\n' }, true)
    expect(got.map((d) => d.title)).toEqual(['甲', '乙'])
    expect(got[0].qmd.trim()).toBe('# 甲\n\n本文 **太字**\n\n## 節\n\n- 一')
    expect(got[1].qmd).toContain('| 1 | 2 |')
  })
  it('見出しのない Word の原稿は、章の題らしい段落で分ける', () => {
    const got = draftsOf({ name: 'x', kind: 'markdown', text: '第一章　閉館\n\n鐘が鳴った。\n\n第二章\n\n頁をめくる音。\n' }, true)
    expect(got.map((d) => d.title)).toEqual(['第一章　閉館', '第二章'])
  })
  it('空の原稿からは、何も作らない', () => expect(text('\n　\n')).toEqual([]))
  it('古い符号の文字も読む', () => {
    // 「第一章」の Shift_JIS、EUC-JP、UTF-16
    expect(decode(new Uint8Array([0x91, 0xe6, 0x88, 0xea, 0x8f, 0xcd]))).toBe('第一章')
    expect(decode(new Uint8Array([0xc2, 0xe8, 0xb0, 0xec, 0xbe, 0xcf]))).toBe('第一章')
    expect(decode(new Uint8Array([0xff, 0xfe, 0x2c, 0x7b, 0x00, 0x4e]))).toBe('第一')
    expect(decode(new TextEncoder().encode('第一章'))).toBe('第一章')
  })
  it('空いているファイル名を選ぶ', () => expect(freeNames(2, ['index.qmd', 'chapters/chapter-1.qmd', 'chapters/chapter-3.qmd'])).toEqual(['chapters/chapter-2.qmd', 'chapters/chapter-4.qmd']))
})

describe('Word のコメントと変更の記録', () => {
  const C = (id: number, body: string, on: string) => `[${body}]{.comment-start id="${id}" author="編集者" date="2026-12-01"}${on}[]{.comment-end id="${id}"}`
  it('コメントを取り出し、追加は入れ、削除は落とす', () => {
    const got = liftComments(`鐘が${C(0, '出典は **どこ** ですか？', '鳴った')}。[急いで]{.insertion author="A"}[ゆっくり]{.deletion author="A"}顔を[上げた]{.underline}。\\[印\\] \`[x]{.deletion}\``)
    expect(got.text).toBe('鐘が鳴った。急いで顔を上げた。\\[印\\] `[x]{.deletion}`')
    expect(got.notes).toEqual([{ exact: '鳴った', body: '編集者: 出典は **どこ** ですか？' }])
  })
  it('重なったコメント、段落をまたぐもの、1点に付いたもの、閉じていないもの', () => {
    const text = '[甲]{.comment-start id="1" author=""}あ[乙]{.comment-start id="2" author=""}い[]{.comment-end id="1"}う[]{.comment-end id="2"}\n\n[丙]{.comment-start id="3" author=""}**え**お\n\nか[]{.comment-end id="3"}き[丁]{.comment-start id="4" author=""}[]{.comment-end id="4"}く[戊]{.comment-start id="5" author=""}け'
    const got = liftComments(text)
    expect(got.text).toBe('あいう\n\n**え**お\n\nかきくけ')
    expect(got.notes).toEqual([{ exact: 'あい', body: '甲' }, { exact: 'いう', body: '乙' }, { exact: 'えお', body: '丙' }, { exact: 'かき', body: '丁' }])
  })
  it('章ごとに分けて渡す。Word でないものには触らない', () => {
    const text = `# 甲\n\nあいう${C(0, '一', 'えお')}。\n\n# 乙\n\n${C(1, '二', 'かき')}く。`
    const got = draftsOf({ name: 'x', kind: 'markdown', text, commented: true }, true)
    expect(got.map((d) => d.notes.map((n) => n.body))).toEqual([['編集者: 一'], ['編集者: 二']])
    expect(got[0].qmd).toBe('# 甲\n\nあいうえお。\n')
    expect(draftsOf({ name: 'x', kind: 'markdown', text: '[x]{.underline}' }, true)[0].qmd).toContain('[x]{.underline}')
  })
  it('題のスタイルの段落と要旨を落とさず、HTML の表の中の印も読む', () => {
    const front = '---\nabstract: 要旨。\nauthor: 著者\ntitle: "夜の[図書館]{.insertion author=\\"A\\"}"\n---\n\n'
    const of = (text: string) => draftsOf({ name: 'x', kind: 'markdown', text, commented: true }, true)
    expect(of(`${front}本文。`).map((d) => d.qmd)).toEqual(['# 夜の図書館\n\n要旨。\n\n本文。\n'])
    expect(of(`${front}# 第一章\n\n本文。`).map((d) => d.title)).toEqual(['夜の図書館', '第一章'])
    expect(liftComments('<td>あ<span class="deletion" data-author="A">い</span><span class="insertion" data-author="A">う</span></td>').text).toBe('<td>あう</td>')
  })
})
