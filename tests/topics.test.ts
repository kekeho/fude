import { describe, expect, it } from 'vitest'
import { setLang } from '../src/i18n'
import { Project } from '../src/project'
import { sentences } from '../src/qmd/sentences'
import { designJobs, readDesign, rowsOf, topicAt } from '../src/topics'
import { mergeSidecar } from '../src/sidecar/merge'
import { emptySidecar } from '../src/sidecar/types'
import { memory, open } from './helpers'

const TEXT = `# 時計 {#sec-clock}

::: {.plan}
ずれの話から入る
:::

どちらが先に起きたのか。1台なら時計で分かる。だが、分散システムでは分からない。

- 箇条書き。

計算機の時計はずれる。$x$は3.14である。

## 先行関係

![図の説明](a.svg){#fig-a}

一文だけの段落。
`
const show = (rows: ReturnType<typeof rowsOf>) => rows.map((r) => (r.kind === 'text' ? `${r.n} ${r.topic < 0 ? 'なし' : r.sentences[r.topic].text} ${r.sentences.length}${r.chosen ? ' 選' : ''}${r.role && ` ${r.role}`}` : `${r.label || '見出し'} ${r.text}`))
const paragraph = (doc: ReturnType<typeof open>['doc'], n: number) => rowsOf(doc).find((r) => r.n === n)!.bid

describe('パラグラフ設計表', () => {
  it('段落に番号を振り、決めていない段落では一文目を採る。執筆メモは入れない', () => {
    expect(show(rowsOf(open(TEXT).doc))).toEqual(['見出し 時計', '1 どちらが先に起きたのか。 3', '箇条書き 箇条書き。', '2 計算機の時計はずれる。 2', '見出し 先行関係', '図 図の説明', '3 一文だけの段落。 1'])
  })
  it('数字で始まる文や、式で終わる文の前でも切る。小数では切らない', () => {
    const cut = (s: string) => sentences(s).map((x) => s.slice(x.from, x.to))
    expect(cut('起きたのか．1台なら分かる．値は３．１４だ．')).toEqual(['起きたのか．', '1台なら分かる．', '値は３．１４だ．'])
    expect(cut('It sends $m_2$. The first event is 3.14 units. $x$ holds.')).toEqual(['It sends $m_2$.', 'The first event is 3.14 units.', '$x$ holds.'])
  })
  it('選んだ文は、前後が書き換わっても付いていく。文が消えたら一文目に戻る', () => {
    const { doc } = open(TEXT)
    const bid = paragraph(doc, 1)
    const quote = topicAt(doc, bid, 2)
    expect(show(rowsOf(doc, { [bid]: { quote, role: '主張' } }))[1]).toBe('1 だが、分散システムでは分からない。 3 選 主張')
    const again = open(TEXT.replace('だが、分散システムでは分からない。', '足した文。だが、分散システムでは誰にも分からない。')).doc
    expect(show(rowsOf(again, { [paragraph(again, 1)]: { quote } }))[1]).toBe('1 だが、分散システムでは誰にも分からない。 4 選')
    const gone = open(TEXT.replace('だが、分散システムでは分からない。', '')).doc
    expect(show(rowsOf(gone, { [paragraph(gone, 1)]: { quote } }))[1]).toBe('1 どちらが先に起きたのか。 2')
    expect(show(rowsOf(doc, { [bid]: { quote: null } }))[1]).toBe('1 なし 3 選')
  })
  it('AI の答えを読む。範囲の外の番号は捨て、書き手が選んだものは残す', () => {
    const { doc } = open(TEXT)
    const [a, b] = [paragraph(doc, 1), paragraph(doc, 2)]
    const mine = { [b]: { quote: topicAt(doc, b, 1), role: '定義' } }
    const rows = rowsOf(doc, mine)
    const found = readDesign(rows, mine, { paragraphs: [{ n: 1, topic: 3, role: '主張', note: '話題が2つあります。' }, { n: 2, topic: 1, role: '説明', note: null }, { n: 3, topic: 9, role: 'x', note: null }, { n: 7, topic: 1, role: 'x', note: null }] })
    expect(Object.keys(found)).toEqual([a, b])
    expect(found[a]).toMatchObject({ role: '主張', by: 'ai', quote: { exact: 'だが、分散システムでは分からない。' } })
    expect(found[b]).toEqual({ quote: mine[b].quote, role: '定義' })
    const after = rowsOf(doc, found)
    expect(after[1].note).toBe('話題が2つあります。')
    // 段落を直したら、指摘は出さない。
    const changed = open(TEXT.replace('1台なら', '1台だけなら')).doc
    expect(rowsOf(changed, { [paragraph(changed, 1)]: found[a] })[1]).toMatchObject({ topic: 2, note: '' })
    expect(readDesign(rows, {}, { nonsense: 1 })).toEqual({})
  })
  it('依頼文には文の番号を付ける。長い章は分け、前の段落を添える', () => {
    const rows = rowsOf(open(TEXT).doc)
    const [job] = designJobs(rows, '時計')
    expect(job.prompt).toContain('[1] (1) どちらが先に起きたのか。 (2) 1台なら時計で分かる。 (3) だが、分散システムでは分からない。')
    expect(job.system).toContain('主張, 理由, 具体例')
    const parts = designJobs(rows, '時計', 30)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts[1].prompt).toMatch(/<earlier>\n\n\[1\]/)
    setLang('en')
    expect(designJobs(rows, 'Clocks')[0].system).toMatch(/Claim, Reason.*in English/s)
    setLang('ja')
  })
  it('原稿には何も足さず、メタデータに残る。段落が消えれば記録も消え、2台の変更は合わせる', async () => {
    const { files, backend } = memory({ '_quarto.yml': 'project:\n  type: book\nbook:\n  chapters: [a.qmd]\n', 'a.qmd': TEXT })
    const project = await Project.open(backend, (await backend.currentProject())!)
    const { doc } = project.chapter('a.qmd')
    const [a, b] = [paragraph(doc, 1), paragraph(doc, 2)]
    project.setTopics('a.qmd', { [a]: { quote: topicAt(doc, a, 1) }, [b]: { role: '説明' } })
    await project.saveAll()
    expect(files.get('a.qmd')).toBe(TEXT)
    const again = await Project.open(backend, (await backend.currentProject())!)
    const c = again.chapter('a.qmd')
    expect(show(rowsOf(c.doc, c.sidecar.topics)).filter((x) => /^[12]/.test(x))).toEqual(['1 1台なら時計で分かる。 3 選', '2 計算機の時計はずれる。 2 説明'])
    again.setTopics('a.qmd', { [a]: undefined, [b]: undefined })
    await again.saveAll()
    expect(files.get('.fude/a.qmd.json')).not.toContain('topics')
    const base = { ...emptySidecar(), topics: { x: { role: '主張' }, y: { role: '理由' } } }
    expect(mergeSidecar({ ...base, topics: { ...base.topics, x: { role: '問い' } } }, { ...base, topics: { ...base.topics, y: { role: '定義' } } }, base).topics).toEqual({ x: { role: '問い' }, y: { role: '定義' } })
  })
})
