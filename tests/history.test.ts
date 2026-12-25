import { describe, expect, it, test } from 'vitest'
import { compareChapter, withoutDrafts } from '../src/history/compare'
import { diff, legible, takeOne, words } from '../src/history/diff'
import { findAlike, traces, wordings } from '../src/history/track'
import type { Version } from '../src/platform/backend'

const v = (n: number, text: string): Version => ({ id: `v${n}`, date: `2026-12-${String(n).padStart(2, '0')}T00:00:00Z`, message: `版${n}`, auto: false, text })
const find = (qmd: string, part: string) => traces(qmd).find((t) => t.text.includes(part))!
const list = (now: string, part: string, versions: Version[]) => wordings(find(now, part), versions).map((w) => [w.text, w.from.id, w.to.id])

describe('段落の過去の表現', () => {
  const first = '# 時間\n\n時計はずれる．だから順序を決められない．\n\n別の段落．\n'
  const second = '# 時間\n\n時計はずれるので，時刻だけでは順序を決められない．\n\n別の段落．\n'
  const third = '# 時間\n\n前置きを足した．\n\n別の段落を直した．\n\n## 順序\n\n時計はずれるので，時刻だけでは順序を決められない．\n'
  const now = '# 時間\n\n前置きを足した．\n\n別の段落を直した．\n\n## 順序\n\nどの時計もずれるので，時刻だけでは出来事の順序を決められない．\n'
  it('言い回しが変わった版だけを、新しい順に。動かしても追う', () => {
    expect(list(now, 'どの時計も', [v(4, now), v(3, third), v(2, second), v(1, first)])).toEqual([
      ['どの時計もずれるので，時刻だけでは出来事の順序を決められない．', 'v4', 'v4'],
      ['時計はずれるので，時刻だけでは順序を決められない．', 'v2', 'v3'],
      ['時計はずれる．だから順序を決められない．', 'v1', 'v1'],
    ])
  })
  it('まだなかった版より前には、さかのぼらない', () => {
    expect(list(now, '前置きを足した', [v(4, now), v(3, third), v(2, second), v(1, first)])).toEqual([['前置きを足した．', 'v3', 'v4']])
  })
  it('まだ記録していない書きかけは、最新の版との違いとして出る', () => {
    expect(list(now, 'どの時計も', [v(2, second)])).toEqual([['時計はずれるので，時刻だけでは順序を決められない．', 'v2', 'v2']])
    expect(list(now, 'どの時計も', [])).toEqual([])
  })
  it('ラベルのある囲みと見出しは、文が総入れ替えでも追う', () => {
    const a = '# 旧題 {#sec-t}\n\n::: {#thm-x}\n## 甲\n\nまったく違う文．\n:::\n'
    const b = '# 新しい名前 {#sec-t}\n\n::: {#thm-x}\n## 乙\n\nほかのことが書いてある．\n:::\n'
    expect(list(b, '新しい名前', [v(2, b), v(1, a)])).toHaveLength(2)
    expect(findAlike(traces(b).find((t) => t.type === 'div')!, traces(a))!.label).toBe('thm-x')
  })
  it('似ていないほど書き換えても、同じ節で入れ替わった段落なら続ける', () => {
    const a = '# 時間\n\n## 先行関係\n\n先行関係が半順序であることは，定義から明らかである．\n\n次の段落はそのまま残る．\n\n## 別の節\n\n関わりのない文が，ここに置いてある．\n'
    const b = a.replace('先行関係が半順序であることは，定義から明らかである．', '反射的でなく，推移的である．')
    const w = wordings(find(b, '反射的'), [v(2, b), v(1, a)])
    expect(w.map((x) => [x.text, x.far ?? false])).toEqual([
      ['反射的でなく，推移的である．', false],
      ['先行関係が半順序であることは，定義から明らかである．', true],
    ])
    // 足しただけの段落に、ほかの段落の過去を見せない。
    const added = b.replace('次の段落は', '足した文がここに入る．\n\n次の段落は')
    expect(wordings(find(added, '足した文'), [v(2, added), v(1, b)])).toHaveLength(1)
  })
  it('改行の種類が違っても同じとみなす', () => {
    expect(list(first, '時計は', [v(2, first), v(1, first.replace(/\n/g, '\r\n'))])).toHaveLength(1)
  })
  it('長い章の数百版でも速い', () => {
    const body = Array.from({ length: 200 }, (_, i) => `段落${i}では，プロセス${i}が送るメッセージの順序について述べる．遅延に上限はない．`)
    const versions = Array.from({ length: 400 }, (_, i) => v(400 - i, body.map((p, k) => (k === (i % 200) ? `${p}直し${i}．` : p)).join('\n\n') + '\n'))
    const start = performance.now()
    const out = wordings(find(body.join('\n\n') + '\n', '段落7で'), versions)
    expect(out.length).toBeGreaterThan(1)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})

describe('違い', () => {
  const show = (a: string, b: string) => diff(a, b).map((p) => (p.kind === '=' ? p.text : `[${p.kind}${p.text}]`)).join('')
  test.each([
    ['同じ', '時計はずれる．', '時計はずれる．', '時計はずれる．'],
    ['語の入れ替え', '時計はすぐずれる．', '時計は必ずずれる．', '時計は[-すぐ][+必ず]ずれる．'],
    ['文を足す', '甲である．', '甲である．乙でもある．', '甲である．[+乙でもある．]'],
    ['全部消す', '甲である．', '', '[-甲である．]'],
  ])('%s', (_, a, b, want) => expect(show(a, b)).toBe(want))
  it('数式、引用、コードは割らない', () => {
    expect(words('値$x_1 + y$と[@a; @b]と`f(x)`')).toEqual(expect.arrayContaining(['$x_1 + y$', '[@a; @b]', '`f(x)`']))
    expect(show('値$x_1$を送る', '値$x_2$を送る')).toBe('値[-$x_1$][+$x_2$]を送る')
  })
  it('多くを書き足しても、変わっていない文は塗らない', () => {
    const now = '反射的でなく，推移的である．'
    const then = '先行関係は，その定義の形から次の2つの性質を持つことが分かる．反射的でなく，推移的である．したがって狭義の半順序になる．'
    const p = legible(now, then)
    expect(p.find((x) => x.kind === '=')?.text).toBe('反射的でなく，推移的である．')
    expect(takeOne(p, 0)).toBe('先行関係は，その定義の形から次の2つの性質を持つことが分かる．反射的でなく，推移的である．')
  })
  it('足した所と残った所をつなぐと後の文、消した所と残った所をつなぐと前の文になる', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const parts = ['時計', 'は', 'ずれる', '．', '$x$', '順序', 'を', '保存', '，', '[@a]', 'x', ' ', '\n']
    const text = () => Array.from({ length: rnd(14) }, () => parts[rnd(parts.length)]).join('')
    for (let i = 0; i < 500; i++) {
      const [a, b] = [text(), text()]
      for (const d of [diff(a, b), legible(a, b)]) {
        expect(d.filter((p) => p.kind !== '+').map((p) => p.text).join('')).toBe(a)
        expect(d.filter((p) => p.kind !== '-').map((p) => p.text).join('')).toBe(b)
      }
    }
  })
})

describe('執筆メモを移した章の違い', () => {
  const before = '# 章\n\n::: plan\n設計\n:::\n\n本文を書いた．\n\n::: {.memo}\n覚え\n:::\n\n::: {#thm-x}\n定理．\n\n::: todo\n未決\n:::\n:::\n'
  it('抜いた執筆メモは、消した段落に数えない', () => {
    const after = '# 章\n\n本文を書き直した．\n\n::: {#thm-x}\n定理．\n:::\n'
    const { changes, lifted } = compareChapter(before, after)
    expect(lifted).toBe(3)
    expect(changes.map((c) => [c.kind, c.before, c.after])).toEqual([['changed', '本文を書いた．', '本文を書き直した．']])
  })
  it('まだ原稿にあるときは、ふつうに比べる', () => {
    expect(compareChapter(before, before.replace('覚え', '覚えを直した')).lifted).toBe(0)
    expect(withoutDrafts('# 章\n\nmemo という語．\n')).toEqual({ qmd: '# 章\n\nmemo という語．\n', count: 0 })
  })
})
