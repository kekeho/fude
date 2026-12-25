import { describe, expect, it } from 'vitest'
import { Project } from '../src/project'
import { checkAcronyms } from '../src/review/acronyms'
import { checkRetractions, extractDoi, parseCrossrefNotices } from '../src/review/retractions'
import type { Backend } from '../src/platform/backend'

function memoryBackend(files: Record<string, string>): Backend {
  return {
    kind: 'web',
    readText: async (p: string) => (p in files ? files[p] : null),
    readBytes: async (p: string) => new TextEncoder().encode(files[p] ?? ''),
    writeText: async () => true,
  } as unknown as Backend
}

describe('略語チェック (#53)', () => {
  it('未定義・重複定義・正式名称の揺れを検出し、一般的な略語や見送り対象を除外する', async () => {
    const qmd = `# Intro

We use CPU and JSON without defining them.
However, FLP is used before definition.
Network Time Protocol (NTP) synchronizes clocks.
Later we describe New Network Time Protocol (NTP) again.
Byzantine Fault Tolerance (BFT) is introduced here, and later Binary File Transfer (BFT) appears.
`
    const project = await Project.open(memoryBackend({ 'paper.qmd': qmd }), { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const issues = checkAcronyms(project)

    expect(issues.find((x) => x.acronym === 'CPU')).toBeUndefined()
    expect(issues.find((x) => x.acronym === 'JSON')).toBeUndefined()
    expect(issues.find((x) => x.acronym === 'FLP')?.kind).toBe('undefined')
    expect(issues.find((x) => x.acronym === 'NTP')?.kind).toBe('duplicate')
    expect(issues.find((x) => x.acronym === 'BFT')?.kind).toBe('conflict')

    // 見送りリストに入れた略語は出ない
    const filtered = checkAcronyms(project, project.book, new Set(['FLP']))
    expect(filtered.find((x) => x.acronym === 'FLP')).toBeUndefined()
  })
})

describe('撤回・訂正文献チェック (#53)', () => {
  it('BibTeX から DOI を抽出し、Crossref の撤回・懸念・訂正レコードを解釈する', () => {
    expect(extractDoi('@article{a, doi = {10.1145/359545.359563}, year = {1978}}')).toBe('10.1145/359545.359563')
    expect(extractDoi('@article{b, doi = "https://doi.org/10.1000/xyz"}')).toBe('10.1000/xyz')
    expect(extractDoi('@article{c, title = {No DOI}}')).toBeNull()

    const notices = parseCrossrefNotices('bad', 'Bad Paper', '10.1000/bad', {
      'updated-by': [
        { type: 'retraction', label: 'Retraction', DOI: '10.1000/retract-notice' },
        { type: 'expression_of_concern', label: 'Expression of concern', DOI: '10.1000/concern' },
      ],
    })
    expect(notices).toHaveLength(2)
    expect(notices[0].kind).toBe('retraction')
    expect(notices[0].noticeUrl).toBe('https://doi.org/10.1000/retract-notice')
    expect(notices[1].kind).toBe('concern')
  })

  it('checkRetractions が DOI のある文献だけを照会する', async () => {
    const bib = `@article{a, author={A}, title={Paper A}, doi={10.1000/a}, year={2020}}
@article{a_dup, author={A}, title={Paper A Copy}, doi={10.1000/A}, year={2020}}
@article{b, author={B}, title={Paper B}, year={2021}}
`
    const qmd = `---\nbibliography: refs.bib\n---\n\n# Intro\n\nSee [@a; @b].\n`
    const project = await Project.open(memoryBackend({ 'paper.qmd': qmd, 'refs.bib': bib }), { name: 'p', path: '/tmp/p', files: ['paper.qmd'], quarto: null })
    const queried: string[] = []
    const res = await checkRetractions(project, async (doi) => {
      queried.push(doi)
      return { 'updated-by': [{ type: 'correction', label: 'Erratum', DOI: '10.1000/err1' }] }
    })
    expect(queried).toEqual(['10.1000/a'])
    expect(res.checked).toBe(1)
    expect(res.failed).toBe(0)
    expect(res.notices).toHaveLength(1)
    expect(res.notices[0].kind).toBe('correction')

    // 通信失敗時は checked に含めず failed として数える
    const failedRes = await checkRetractions(project, async () => {
      throw new Error('network error')
    })
    expect(failedRes.checked).toBe(0)
    expect(failedRes.failed).toBe(1)
  })
})
