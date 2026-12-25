import { describe, expect, it } from 'vitest'
import { jobs, lintFindings, review, toFindings, units, type Scope } from '../src/review/review'
import { memory, open, sample } from './helpers'

const scope = (text: string, path = 'a.qmd', more: Partial<Scope> = {}): Scope => ({ path, title: path, doc: open(text).doc, ...more })

describe('校正の範囲', () => {
  it('段落に通し番号を振り、文書情報は渡さない', () => {
    const list = units([scope('---\ntitle: x\n---\n\n# 見出し\n\n一つ目．\n'), scope('二つ目．\n', 'b.qmd')])
    expect(list.map((u) => [u.n, u.path, u.text])).toEqual([
      [1, 'a.qmd', '見出し'],
      [2, 'a.qmd', '一つ目．'],
      [3, 'b.qmd', '二つ目．'],
    ])
  })
  it('選んだところに触れる段落だけ', () => {
    const s = scope('一．\n\n二．\n\n三．\n')
    const at = s.doc.child(0).nodeSize
    expect(units([{ ...s, from: at + 1, to: at + 2 }]).map((u) => u.text)).toEqual(['二．'])
  })
  it('定理の中だと分かるようにする', () => {
    expect(units([scope('::: {#thm-a}\n中身．\n:::\n')])[0].context).toBe('定理')
  })
})

describe('依頼文', () => {
  const a = scope('前提の段落．\n\n帰結の段落．\n')
  const edge = { id: 'e', from: { file: 'a.qmd', block: a.doc.child(0).attrs.bid }, to: { file: 'a.qmd', block: a.doc.child(1).attrs.bid }, note: '理由' }
  it('論理を見るときだけ、つながりを渡す', () => {
    expect(jobs([a], ['論理'], [edge])[0].job.prompt).toContain('[1] を前提に [2] を述べている（理由）')
    expect(jobs([a], ['表記'], [edge])[0].job.prompt).not.toContain('を前提に')
  })
  it('長ければ章で分け、ほかの章は要点だけ添える', () => {
    const list = jobs([a, scope('# 別の章\n\n要点の文．二文目．\n', 'b.qmd')], ['用語'], [], 12)
    expect(list).toHaveLength(2)
    expect(list[0].job.prompt).toContain('要点の文．')
    expect(list[0].job.prompt).not.toContain('二文目．')
    expect(list[1].units[0].n).toBe(3)
  })
})

describe('答えを原稿に結ぶ', () => {
  const list = units([scope('時計はは必ずずれる．\n')])
  const one = (f: object) => toFindings({ findings: [{ block: 1, quote: 'はは', category: '表記', message: '重複', suggestion: 'は', ...f }] }, list)
  it('引用した場所に付く', () => {
    expect(one({})[0].finding).toMatchObject({ by: 'ai', quote: { exact: 'はは', prefix: '時計' }, suggestion: 'は' })
  })
  it('原稿にない引用は、段落への指摘にして修正案は捨てる', () => {
    expect(one({ quote: 'ない文字' })[0].finding).toMatchObject({ quote: null, suggestion: null, message: '重複' })
  })
  it('変わらない修正案は出さない。ない番号は捨てる', () => {
    expect(one({ suggestion: 'はは' })[0].finding.suggestion).toBeNull()
    expect(one({ block: 9 })).toEqual([])
  })
  it('形の違う答えは、わかる言葉で知らせる', () => {
    expect(() => toFindings({ text: 'x' }, list)).toThrow('読み取れませんでした')
  })
  it('全部の章を頼み、進み具合を知らせる', async () => {
    const seen: string[] = []
    const { backend } = memory({}, { askAi: async (job) => (seen.push(job.prompt), { findings: [] }) })
    const long = 'あ'.repeat(30_000)
    const steps: number[] = []
    await review(backend, [scope(`${long}\n`), scope(`${long}\n`, 'b.qmd'), scope('短い．\n', 'c.qmd')], ['文章'], [], (d) => steps.push(d))
    expect(seen).toHaveLength(2)
    expect(steps).toEqual([0, 1, 2])
  })
})

describe('textlint の結果', () => {
  const source = '# 題\n\nこれは**とても**長い文である。\n次の行に全て書く。\n'
  const list = units([scope(source)])
  const at = source.indexOf('全て')
  const lint = (messages: object[]) => lintFindings(JSON.stringify([{ messages }]), source, list)
  it('直し方があれば修正案にする', () => {
    const [f] = lint([{ ruleId: 'prh', message: '全て => すべて', line: 4, column: 6, fix: { range: [at, at + 2], text: 'すべて' } }])
    expect(f).toMatchObject({ by: 'textlint', suggestion: 'すべて', quote: { exact: '全て' } })
    expect(f.block).toBe(open(source).doc.childCount ? list[1].block : '')
  })
  it('直し方がなければ場所だけ', () => {
    const [f] = lint([{ ruleId: 'x', message: '長い', line: 3, column: 1, range: [source.indexOf('これは'), source.indexOf('これは') + 2] }])
    expect(f).toMatchObject({ suggestion: null, quote: { exact: 'これ' } })
  })
  it('段落に結べないものは捨て、空なら空', () => {
    expect(lint([])).toEqual([])
    expect(lintFindings('[]', source, list)).toEqual([])
  })
  it('見本の章でも番号が重ならない', () => {
    const ns = units([scope(sample('chapters/time.qmd'))]).map((u) => u.n)
    expect(new Set(ns).size).toBe(ns.length)
  })
})
