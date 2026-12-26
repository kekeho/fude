import { readdirSync, readFileSync } from 'node:fs'
import { parseAst } from 'rolldown/parseAst'
import { afterEach, describe, expect, it } from 'vitest'
import { EN } from '../src/en'
import { inBook, setBookLang, setLang, t } from '../src/i18n'
import { day, span } from '../src/history/when'
import { bookLang } from '../src/book'

const JA = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/
/** 訳さなくてよいもの。書き出すファイルの断り書き、探すときの読み、AI への依頼文など。 */
const EXEMPT = new Set(['日本語', 'ぶんけん いんよう bib cite ref literature', 'ぶんけん いんよう bib cite literature', 'さんしょう ref', 'ぶんけん いちらん かんり bib ref references list literature', 'めも memo note', 'nooto note hosoku 補足 callout koramu', 'keikoku warning chuui 注意 callout', 'renshuu enshuu 演習 exercise', '- message は日本語で書く。', 'はじめに', '第一章', '最初の章', '参考文献', '參考文獻', 'fude が作ったファイル', '節', '章', '# 本の設定。章の並びもここで決まる。\n', '# 論文の設定。\n'])
const OWN = /^src\/(en\.ts|speech\/words\.ts|platform\/blocks\.ts)$/

function japanese(file: string): string[] {
  const out: string[] = []
  const visit = (n: any): void => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) return n.forEach(visit)
    const text = n.type === 'Literal' ? n.value : n.type === 'JSXText' ? n.value.trim() : n.type === 'Property' && n.key.type === 'Identifier' ? n.key.name : n.type === 'TemplateLiteral' ? n.quasis.map((q: any) => q.value.raw).join('{}') : null
    if (typeof text === 'string' && JA.test(text)) out.push(text)
    for (const k in n) if (k !== 'type') visit(n[k])
  }
  visit(parseAst(readFileSync(file, 'utf8'), { lang: file.endsWith('x') ? 'tsx' : 'ts' }).body)
  return out
}
const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `src/${f}`)
const slots = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

afterEach(() => (setLang('ja'), setBookLang('ja')))

describe('対訳表', () => {
  const used = new Map<string, string>()
  for (const f of files) if (!OWN.test(f)) for (const text of japanese(f)) used.set(text, f)

  it('画面に出る日本語には、すべて英語がある', () => {
    const missing = [...used].filter(([text]) => !(text in EN) && !EXEMPT.has(text) && !/^(#|%|\/\*) (fude が作った|縦書き)|^あなたは日本語の技術書|^# 言語版の設定。|^You are an experienced book translator/.test(text))
    expect(missing).toEqual([])
  })
  it('使わなくなった訳が残っていない', () => {
    expect(Object.keys(EN).filter((k) => !used.has(k))).toEqual([])
  })
  it('英語に日本語が混ざらず、差し込む所も揃っている', () => {
    for (const [key, entry] of Object.entries(EN)) {
      const names = slots(key)
      const vars = Object.fromEntries(names.map((n) => [n, `<${n}>`]))
      const text = typeof entry === 'function' ? entry(vars) : entry
      expect(text, key).not.toMatch(JA)
      expect(text, key).not.toContain('undefined')
      expect(typeof entry === 'function' ? names.filter((n) => text.includes(`<${n}>`)) : slots(entry), key).toEqual(names)
    }
  })
  it('アプリの側の言葉も、2つの言語で書いてある', () => {
    for (const f of readdirSync('src-tauri/src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.rs') && !f.endsWith('tests.rs'))) {
      const code = readFileSync(`src-tauri/src/${f}`, 'utf8').split(/#\[cfg\((?:all\()?test[^\n]*\nmod /)[0]
      const left = code.split('\n').filter((l) => !/^\s*\/\//.test(l) && JA.test(l.replace(/say\("[^"]*", "[^"\u3000-\u30ff\u4e00-\u9fff]*"\)/g, '').replace(/\/\/.*$/, '')))
      expect(left.filter((l) => !/簡|のア込働|# 根拠の資料|expect\(/.test(l)), f).toEqual([])
    }
  })
})

describe('言語', () => {
  it('画面と本の言語は別に決まる', () => {
    setLang('en')
    expect([t('履歴'), inBook('定理'), inBook('第{n}章', { n: 3 })]).toEqual(['History', '定理', '第3章'])
    setLang('ja')
    setBookLang('en')
    expect([t('履歴'), inBook('定理'), inBook('第{n}章', { n: 3 })]).toEqual(['履歴', 'Theorem', 'Chapter 3'])
  })
  it('訳し分けの印は、日本語では出さない', () => {
    expect(t('削除|変更')).toBe('削除')
    setLang('en')
    expect([t('削除|変更'), t('削除')]).toEqual(['Deleted', 'Delete'])
  })
  it('英語では、数で形が変わる', () => {
    setLang('en')
    expect([t('{n}段落', { n: 1 }), t('{n}段落', { n: 2 }), t('−{n}字', { n: 1 })]).toEqual(['1 paragraph', '2 paragraphs', '−1 character'])
  })
  it('差し込んだ文の中の括弧は、もう一度は読まない', () => {
    expect(t('「{x}」', { x: '{x} と {y}' })).toBe('「{x} と {y}」')
  })
  it('日付', () => {
    const now = new Date(2026, 11, 24, 16)
    const [a, b] = [new Date(2026, 11, 20, 9, 5), new Date(2025, 0, 2)]
    expect([day(a.toISOString(), now), day(b.toISOString(), now), day(now.toISOString(), now)]).toEqual(['12月20日', '2025年1月2日', '今日'])
    setLang('en')
    expect([day(a.toISOString(), now), day(b.toISOString(), now), day(now.toISOString(), now)]).toEqual(['Dec 20', 'Jan 2, 2025', 'Today'])
    expect(span(a.toISOString(), new Date(2026, 11, 20, 10).toISOString(), now)).toBe('Dec 20 9:05 to 10:00')
  })
  it('本の言語は、設定ファイルか、そこから読む設定ファイルで決まる', async () => {
    const read = async (path: string) => ({ 'a.yml': 'theme: x', 'en.yml': 'lang: en-GB' })[path] ?? null
    expect(await bookLang('lang: en', read)).toBe('en')
    expect(await bookLang('metadata-files: [a.yml, en.yml]', read)).toBe('en')
    expect(await bookLang('lang: ja\nmetadata-files: [en.yml]', read)).toBe('ja')
    expect(await bookLang('metadata-files: en.yml', read)).toBe('en')
    expect(await bookLang('metadata-files: [なし.yml]', read)).toBe('ja')
    expect(await bookLang('a: [', read)).toBe('ja')
    expect(await bookLang(null, read)).toBe('ja')
  })
})
