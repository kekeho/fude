import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { addTerm, dropTerm, loadTerms, marksOf, readable, readTerms, slipsOf } from '../src/review/terms'
import { open } from './helpers'

const PRH = `version: 1
rules:
  - expected: ，
    pattern: 、
  - expected: 合意
    pattern: コンセンサス
  - expected: クォーラム
    pattern: /クオラム|クオーラム|定足数/
  - expected: サーバー
    pattern: /サーバ(?!ー)/
  - expected: リーダー
    pattern: リーダ
    prh: 長音を付ける
  - expected: GitHub
    pattern: /[Gg]ithub/
  - expected: $1番目
    pattern: /([0-9]+)つ目/
  - pattern: 途中
`
const found = (yaml: string, text: string) => slipsOf(open(text).doc, readTerms(yaml).terms).map((s) => `${s.now}→${s.fixed}`)

describe('表記のルール', () => {
  it('prh.yml のルールと違う書き方を見つける', () => {
    expect(found(PRH, 'コンセンサスと定足数．サーバとサーバー、クオラム．\n')).toEqual(['コンセンサス→合意', '定足数→クォーラム', 'サーバ→サーバー', '、→，', 'クオラム→クォーラム'])
    expect(found(PRH, 'githubとGitHub，3つ目．\n')).toEqual(['github→GitHub', '3つ目→3番目'])
  })
  it('文字のままのルールでも、もう直っている所は挙げない', () => {
    expect(found(PRH, 'リーダーとリーダ．リーダーシップ．\n')).toEqual(['リーダ→リーダー'])
  })
  it('数式、参照、コード、表の中は見ない。強調の中は見る', () => {
    expect(found(PRH, '$サーバ$と`サーバ`と[@サーバ]．\n\n```\nサーバ\n```\n\n| サーバ |\n|---|\n| 1 |\n')).toEqual([])
    expect(found(PRH, '**サーバ**と，サー**バ**．\n')).toEqual(['サーバ→サーバー', 'サーバ→サーバー'])
  })
  it('書き方のないルールは、全角と大文字の違いを直す。単語の区切りも守る', () => {
    const yaml = 'rules:\n  - Cookie\n  - expected: go\n    pattern: Go\n    options:\n      wordBoundary: true\n'
    expect(found(yaml, 'cookie，ＣＯＯＫＩＥ，Cookie，Go，Google．\n')).toEqual(['cookie→Cookie', 'ＣＯＯＫＩＥ→Cookie', 'Go→go'])
  })
  it('壊れたファイルや書きかけの正規表現で止まらない', () => {
    expect(readTerms('rules: [').terms).toEqual([])
    expect(readTerms('rules:\n  - expected: a\n    pattern: /(/\n').terms).toEqual([])
  })
  it('textlint の設定が指すファイルと、そこから読むファイルを集める', async () => {
    const files: Record<string, string> = {
      '.textlintrc.json': '{ "rules": { "prh": { "rulePaths": ["dict/a.yml"] } } }',
      'dict/a.yml': 'imports:\n  - b.yml\n  - path: a.yml\nrules:\n  - expected: 甲\n    pattern: 乙\n',
      'dict/b.yml': 'rules:\n  - expected: 丙\n    pattern: 丁\n',
      'prh.yml': 'rules:\n  - expected: 使わない\n    pattern: x\n',
    }
    expect((await loadTerms(async (p) => files[p] ?? null)).map((t) => t.expected)).toEqual(['甲', '丙'])
    expect((await loadTerms(async (p) => (p === 'prh.yml' ? files[p] : null))).map((t) => t.expected)).toEqual(['使わない'])
  })
  it('句読点だけを、打ったときに替えるものとして選ぶ', () => {
    expect([...marksOf(readTerms(PRH).terms)]).toEqual([['、', '，']])
  })
})

describe('ルールの追加', () => {
  it('ファイルがなければつくり、あれば最後に足す。前の行は変えない', () => {
    expect(parse(addTerm(null, '合意', 'コンセンサス'))).toEqual({ version: 1, rules: [{ expected: '合意', pattern: 'コンセンサス' }] })
    const next = addTerm(PRH, 'C++', "it's")
    expect(next.startsWith(PRH)).toBe(true)
    expect(parse(next).rules.at(-1)).toEqual({ expected: 'C++', pattern: "it's" })
  })
  it('後ろに別の見出しがあっても、rules の中に入れる。字下げも合わせる', () => {
    const next = addTerm('rules:\n- expected: a\n  pattern: b\n\nimports:\n  - x.yml\n', '甲', '乙')
    expect(parse(next)).toEqual({ rules: [{ expected: 'a', pattern: 'b' }, { expected: '甲', pattern: '乙' }], imports: ['x.yml'] })
  })
  it('1行で書かれた並びには足せない', () => {
    expect(addTerm('rules: []\n', '甲', '乙')).toBe('')
  })
})

describe('ルールの一覧', () => {
  it('正規表現のルールも、読める言葉で出す', () => {
    expect(['コンセンサス', '/サーバ(?!ー)/', '/ベクトルクロック|ベクトル時計/', '/([0-9]+)つ目/', ''].map(readable)).toEqual([['コンセンサス'], ['サーバ'], ['ベクトルクロック', 'ベクトル時計'], ['/([0-9]+)つ目/'], []])
  })
  it('1つだけ消す。ほかのルールと注釈は残す', () => {
    const yaml = '# 注\nversion: 1\nrules:\n  - expected: 甲\n    pattern: 乙\n  # 丙の注\n  - expected: 丙\n    pattern: 丁\n  - Cookie\nend: 1\n'
    expect(dropTerm(yaml, 1)).toBe('# 注\nversion: 1\nrules:\n  - expected: 甲\n    pattern: 乙\n  # 丙の注\n  - Cookie\nend: 1\n')
    expect(dropTerm(yaml, 2)).toBe(yaml.replace('  - Cookie\n', ''))
    expect(readTerms(dropTerm(yaml, 0)!).terms.map((x) => x.expected)).toEqual(['丙', 'Cookie'])
    expect(dropTerm('rules: [a, b]\n', 0)).toBeNull()
  })
})
