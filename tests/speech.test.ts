import { beforeEach, describe, expect, it, vi } from 'vitest'
import { phrases, readMath } from '../src/speech/reading'
import { Speaker } from '../src/speech/speaker'
import { open, sample } from './helpers'

describe('読み方', () => {
  it.each([
    ['e \\to e\'', 'e 矢印 e ダッシュ'],
    ['L(e) < L(e\')', 'L、e、小なり L、e ダッシュ'],
    ['\\frac{n}{2}', '2 分の n'],
    ['O(n^2)', 'O、n の 2 乗'],
    ['\\max(l, t) + 1', 'マックス、l、t、プラス 1'],
    ['x_1 \\le 3f+1', 'x 1 小なりイコール 3 f プラス 1'],
  ])('%s', (tex, said) => expect(readMath(tex)).toBe(said))

  it('文ごとに分け、文献は読まず、参照は名前で読む', () => {
    const { doc } = open('先行関係は@def-hbで決める．これは[@lamport1978]による．\n')
    expect(phrases(doc).map((p) => p.text)).toEqual(['先行関係は@def-hbで決める．', 'これはによる．'])
    const cited = open('[@def-hb]で決める．次の文．\n').doc
    expect(phrases(cited).map((p) => p.text)).toEqual(['定義で決める．', '次の文．'])
  })
  it('辞書で読みを直す', () => {
    const { doc } = open('冪等である．\n')
    expect(phrases(doc, 0, undefined, { 冪等: 'べきとう' })[0].text).toBe('べきとうである．')
  })
  it('コードと文書情報は飛ばし、見本の章を最後まで読める', () => {
    const { doc } = open(sample('chapters/time.qmd'))
    const list = phrases(doc)
    expect(list.length).toBeGreaterThan(15)
    expect(list.some((p) => /def merge|title:/.test(p.text))).toBe(false)
    for (const p of list) expect(p.from).toBeLessThan(p.to)
  })
  it('途中から読む', () => {
    const { doc } = open('一文目．二文目．\n\n次の段落．\n')
    const second = doc.child(0).nodeSize
    expect(phrases(doc, second).map((p) => p.text)).toEqual(['次の段落．'])
    expect(phrases(doc, 3, 6).map((p) => p.text)).toEqual(['目．', '二'])
  })
})

describe('読み上げの進み方', () => {
  let said: string[]
  let done: () => void
  let fail: (why: string) => void
  const cancel = vi.fn()
  const list = ['一', '二', '三'].map((text, i) => ({ text, from: i, to: i + 1 }))
  let s: Speaker
  beforeEach(() => {
    said = []
    s = new Speaker({ speak: (t, _r, d, f) => (said.push(t), (done = d), (fail = f)), cancel }, () => {})
  })
  it('終わるまで順に読む', () => {
    s.start(list)
    done()
    done()
    expect(s.playing?.index).toBe(2)
    done()
    expect(said).toEqual(['一', '二', '三'])
    expect(s.playing).toBeNull()
  })
  it('止めて続けると、同じ文の頭から読む', () => {
    s.start(list)
    done()
    s.toggle()
    expect(s.playing).toEqual({ index: 1, paused: true })
    s.toggle()
    expect(said).toEqual(['一', '二', '二'])
  })
  it('前後に飛ぶ。頭より前には行かない', () => {
    s.start(list)
    s.skip(1)
    s.skip(-1)
    s.skip(-1)
    expect(said).toEqual(['一', '二', '一', '一'])
  })
  it('失敗したら止めて理由を残す', () => {
    s.start(list)
    fail('synthesis-failed')
    expect(s.playing).toBeNull()
    expect(s.error).toContain('synthesis-failed')
  })
  it('読むものがなければ始めない', () => {
    s.start([])
    expect(s.playing).toBeNull()
  })
})
