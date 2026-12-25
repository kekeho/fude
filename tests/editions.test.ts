import { EditorState } from '@tiptap/pm/state'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { digests, markText } from '../src/editions/marks'
import { hasWords, leftOf, pair, unitsOf, type Pairing } from '../src/editions/pairs'
import { idPlugin } from '../src/editor/idPlugin'
import { sha256 } from '../src/editions/sha256'
import { along } from '../src/ui/Twin'
import { isLanguage } from '../src/editions/edition'
import { Project } from '../src/project'
import { parse } from '../src/qmd/parse'
import { mergeSidecar } from '../src/sidecar/merge'
import { emptySidecar, readSidecar, writeSidecar } from '../src/sidecar/types'
import { memory, open } from './helpers'

const text = (p: Pairing) => p.targets.map((t) => [t.text.slice(0, 12), (p.back.get(t.bid) ?? []).map((b) => p.sources.find((s) => s.bid === b)!.text.slice(0, 8)).join('+')])

describe('要約', () => {
  it('SHA-256 が標準のものと同じ', () => {
    for (const s of ['', 'abc', '日本語の原稿。', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'あ'.repeat(1000)]) expect(sha256(s)).toBe(createHash('sha256').update(s).digest('hex'))
  })
  it('空行で分けて要約する。囲み、コード、表の説明の前では分けない', () => {
    const of = (s: string) => createHash('sha256').update(s.replace(/\s+/g, ' ')).digest('hex').slice(0, 12)
    expect(digests('段落．\n二行目．')).toEqual([of('段落． 二行目．')])
    expect(digests('- 一\n\n- 二')).toEqual([of('- 一'), of('- 二')])
    for (const whole of ['::: {.x}\n一\n\n二\n:::', '```\n一\n\n二\n```', '| a |\n|---|\n| b |\n\n: 説明 {#tbl-x}']) expect(digests(whole)).toHaveLength(1)
  })
  it('言語の名前だけを、言語版とみなす', () => {
    expect(['en', 'ja', 'zh-TW', 'pt-BR', 'fr'].filter(isLanguage)).toHaveLength(5)
    expect(['app', 'css', 'xq', 'qmd'].filter(isLanguage)).toEqual([])
  })
})

describe('段落の対応', () => {
  const ja = '# 時計 {#sec-a}\n\n分散システムには、共通の時計がない。\n\n$$\nx < y\n$$\n\n先行関係は、半順序である [@lamport]。\n\n## 節\n\n最後の段落。\n'
  const en = '# Clocks {#sec-a}\n\nA distributed system has no shared clock.\n\n$$\nx < y\n$$\n\nHappened-before is a partial order [@lamport].\n\n## Section\n\nThe last paragraph.\n'
  it('記録がなければ、並び順のまま組にする', () => {
    const p = pair(open(ja).doc, open(en).doc, {})
    expect(text(p).map(([, s]) => s)).toEqual(['時計', '分散システムには', 'x < y', '先行関係は、半順', '節', '最後の段落。'])
    expect(leftOf(p)).toEqual({ missing: 0, stale: 0, all: 6 })
  })
  it('訳のない段落と、原文のない段落が分かる', () => {
    const p = pair(open(ja).doc, open(en.replace('Happened-before is a partial order [@lamport].\n\n', '').replace(/The last.*/, 'The last paragraph.\n\nA note for English readers, which has no counterpart in the original edition at all.')).doc, {})
    expect(p.missing.map((u) => u.text.slice(0, 4))).toEqual(['先行関係'])
    expect(p.extra.map((u) => u.text.slice(0, 6))).toEqual(['A note'])
  })
  it('原文のまま写した段落は、まだ訳していないとみなす。式や区切り線は写してよい', () => {
    const p = pair(open(ja).doc, open('# 時計 {#sec-a}\n\nA distributed system has no shared clock.\n\n$$\nx < y\n$$\n').doc, {})
    expect([...p.copied].map((b) => p.targets.find((t) => t.bid === b)!.text)).toEqual(['時計'])
  })
  it('マニュアルの日本語版と英語版で、すべての段落が正しい相手と組になる', () => {
    let n = 0
    for (const f of readdirSync('manual/chapters')) {
      const [a, b] = ['manual', 'manual-en'].map((d) => open(readFileSync(`${d}/chapters/${f}`, 'utf8')).doc)
      const p = pair(a, b, {})
      if (p.sources.length !== p.targets.length || !p.sources.every((u, i) => u.type === p.targets[i].type)) continue
      p.targets.forEach((t, i) => (expect(p.back.get(t.bid), `${f}: ${t.text.slice(0, 40)}`).toEqual([p.sources[i].bid]), n++))
    }
    expect(n).toBeGreaterThan(80)
  })
  it('目印（<!-- src:… -->）があれば、それで組にし、原文が変わったものも分かる', () => {
    const [head, first, , fourth] = ja.split('\n\n')
    const marked = `# Clocks {#sec-a}\n\n${markText(digests(head)[0])}\n\nHappened-before.\n\n${markText(digests(fourth)[0])}\n\nNo shared clock.\n\n${markText(digests(first)[0])}\n`
    const of = (src: string, target: string) => pair(open(src).doc, open(target).doc, {}, (u) => digests({ 時計: head }[u.text] ?? src.split('\n\n').find((x) => x.startsWith(u.text.slice(0, 6))) ?? u.text))
    // 並びが違っていても、目印のとおりに組む。
    expect(text(of(ja, marked)).map(([, s]) => s)).toEqual(['時計', '先行関係は、半順', '分散システムには'])
    const p = of(ja.replace('共通の時計がない', '共有された時計がない'), marked)
    expect([...p.stale.keys()].map((b) => p.targets.find((t) => t.bid === b)!.text)).toEqual(['No shared clock.'])
  })
  it('訳す言葉のない段落を見分ける', () => {
    const units = unitsOf(open('---\n\n$$\nx\n$$\n\n$$\nx \\text{ のとき}\n$$\n\n$x$ [@a]\n\n```py\nx = 1\n```\n\n```py\nx = 1  # 注\n```\n\n本文．\n').doc)
    expect(units.map((u) => [u.type, hasWords(u)])).toEqual([['horizontalRule', false], ['mathBlock', false], ['mathBlock', true], ['paragraph', false], ['codeBlock', false], ['codeBlock', true], ['paragraph', true]])
  })
})

describe('対応の記録', () => {
  const yml = (lang: string) => `lang: ${lang}\nbook:\n  chapters:\n    - index.qmd\n    - a.qmd\n`
  const book = {
    '_quarto.yml': yml('ja'),
    'en/_quarto.yml': yml('en'),
    'index.qmd': '# はじめに\n',
    'en/index.qmd': '# Preface\n',
    'a.qmd': '# 時計 {#sec-a}\n\n一つ目の段落。\n\n二つ目の段落。\n',
    'en/a.qmd': '# Clocks {#sec-a}\n\nThe first paragraph.\n\nThe second paragraph.\n',
  }
  const setup = async (files: Record<string, string> = book) => {
    const m = memory(files)
    return { ...m, p: await Project.open(m.backend, (await m.backend.currentProject())!) }
  }
  const write = (p: Project, path: string, i: number, said: string) => {
    const c = p.chapter(path)
    p.settlePairs(path)
    const children = [...c.doc.children]
    children[i] = children[i].type.create(children[i].attrs, c.doc.type.schema.text(said))
    c.doc = c.doc.type.create(c.doc.attrs, children)
    c.dirty = true
  }
  const states = (p: Project) => {
    const x = p.pairing('a.qmd', 'en/a.qmd')
    return { stale: [...x.stale].map(([b, old]) => [x.targets.find((t) => t.bid === b)!.text, old]), missing: x.missing.map((u) => u.text), extra: x.extra.map((u) => u.text) }
  }

  it('版ごとに、章の並び、参照先、言葉を分けて持つ', async () => {
    const { p } = await setup()
    expect(p.editions.map((e) => [e.folder, e.lang, e.book])).toEqual([['', 'ja', ['index.qmd', 'a.qmd']], ['en', 'en', ['en/index.qmd', 'en/a.qmd']]])
    expect(p.order).toEqual(['index.qmd', 'a.qmd', 'en/index.qmd', 'en/a.qmd'])
    expect(p.labels.get('sec-a')).toMatchObject({ path: 'a.qmd', title: '時計', chapter: '第2章' })
    p.attend('en/a.qmd')
    expect(p.labels.get('sec-a')).toMatchObject({ path: 'en/a.qmd', title: 'Clocks', chapter: 'Chapter 2' })
    expect(p.book).toEqual(['en/index.qmd', 'en/a.qmd'])
    p.attend('en/a.qmd', 'a.qmd')
    expect(p.book).toEqual(['index.qmd', 'a.qmd'])
    p.attend('a.qmd')
    expect([p.counterpart('a.qmd', 'en'), p.counterpart('en/a.qmd', ''), p.counterpart('a.qmd', 'fr')]).toEqual(['en/a.qmd', 'a.qmd', null])
  })

  it('原文を書き換えると、その訳だけが古くなる。確かめると消える。開き直しても残る', async () => {
    const { p, files, backend } = await setup()
    write(p, 'a.qmd', 1, '一つ目の段落を、書き直した。')
    expect(states(p)).toEqual({ stale: [['The first paragraph.', '一つ目の段落。']], missing: [], extra: [] })
    await p.saveAll()
    expect(files.get('en/a.qmd')).toBe(book['en/a.qmd'])
    const again = await Project.open(backend, (await backend.currentProject())!)
    expect(states(again).stale).toEqual([['The first paragraph.', '一つ目の段落。']])
    const { stale } = again.pairing('a.qmd', 'en/a.qmd')
    again.confirmPair('en/a.qmd', [...stale.keys()][0])
    expect(states(again).stale).toEqual([])
    await again.saveAll()
    const third = await Project.open(backend, (await backend.currentProject())!)
    expect(states(third).stale).toEqual([])
  })
  it('fude の外で原文を直しても、次に開いたときに分かる', async () => {
    const { p, files, backend } = await setup()
    write(p, 'a.qmd', 2, '二つ目の段落。')
    write(p, 'a.qmd', 1, '一つ目の段落。')
    await p.saveAll()
    files.set('a.qmd', '# 時計 {#sec-a}\n\n前に足した、まったく新しい段落。ここには訳がない。\n\n一つ目の段落。\n\n二つ目の段落は、外で書き直した。\n')
    const again = await Project.open(backend, (await backend.currentProject())!)
    expect(states(again)).toEqual({ stale: [['The second paragraph.', '二つ目の段落。']], missing: ['前に足した、まったく新しい段落。ここには訳がない。'], extra: [] })
  })
  it('句読点だけの違いは数えず、式の中の違いは記号1つでも数える', async () => {
    const { p } = await setup({ ...book, 'a.qmd': '# 時計\n\n値は $a<b$ を満たす、いつも。\n', 'en/a.qmd': '# Clocks\n\nThe value always satisfies $a<b$.\n' })
    const say = (qmd: string) => {
      p.settlePairs('a.qmd')
      const c = p.chapter('a.qmd')
      const fresh = c.doc.type.schema.nodeFromJSON(parse(qmd).doc)
      c.doc = c.doc.copy(c.doc.content.replaceChild(1, fresh.child(0).type.create(c.doc.child(1).attrs, fresh.child(0).content)))
    }
    say('値は $a<b$ を満たす，いつも．')
    expect(states(p).stale).toEqual([])
    say('値は $a>b$ を満たす，いつも．')
    expect(states(p).stale).toHaveLength(1)
  })
  it('訳さないと決めた段落と、原文のないままでよい段落', async () => {
    const { p, backend } = await setup({ ...book, 'a.qmd': `${book['a.qmd']}\n日本語版だけに載せる、国内の事情についての長い補足の段落。\n` })
    const [only] = p.pairing('a.qmd', 'en/a.qmd').missing
    p.skip('en/a.qmd', only.bid)
    expect(states(p).missing).toEqual([])
    await p.saveAll()
    const again = await Project.open(backend, (await backend.currentProject())!)
    expect(states(again).missing).toEqual([])
    again.unskip('en/a.qmd')
    expect(states(again).missing).toHaveLength(1)
  })
  it('2つの端末で確かめた記録を、両方とも残す。片方で変えたものは、変えたほうを採る', () => {
    const a = (text: string) => [{ type: 'paragraph', text, label: null, at: 0 }]
    const base = { ...emptySidecar(), pairs: { x: a('前'), y: a('前') } }
    const got = mergeSidecar({ ...base, pairs: { x: a('前'), y: a('Mac'), z: a('新') } }, { ...base, pairs: { x: a('iPad'), y: a('前') } }, base)
    expect(got.pairs).toEqual({ x: a('iPad'), y: a('Mac'), z: a('新') })
  })
  it('訳のない章のメタデータは、これまでと同じ形で書く', () => {
    const plain = writeSidecar(emptySidecar())
    expect(plain).not.toMatch(/pairs|skipped|proposals/)
    expect(writeSidecar({ ...readSidecar(plain), pairs: {}, skipped: [], proposals: [] })).toBe(plain)
  })
})

describe('開き直しても同じ段落を見つける', () => {
  const a = (text: string, more = {}) => ({ type: 'paragraph', text, label: null, at: 0, ...more })
  const say = (source: string, pairs: Record<string, ReturnType<typeof a>[]>) => {
    const [s, t] = [open(source).doc, open('One.\n\nTwo.\n').doc]
    const ids = t.children.map((n) => n.attrs.bid as string)
    const p = pair(s, t, { pairs: Object.fromEntries(Object.entries(pairs).map(([i, list]) => [ids[Number(i)], list])) })
    return ids.map((id) => [p.back.get(id)?.map((b) => p.sources.find((u) => u.bid === b)!.text).join(), p.stale.has(id) ? '要更新' : p.gone.has(id) ? '原文なし' : 'よし'])
  }
  it('大きく書き換えた原文も、最後に保存した文から見つけ、要更新のままにする', () => {
    expect(say('まるで違う文にした。\n\n二つ目の文。\n', { 0: [a('一つ目の文。', { now: 'まるで違う文にした。' })], 1: [a('二つ目の文。', { at: 1 })] })).toEqual([['まるで違う文にした。', '要更新'], ['二つ目の文。', 'よし']])
  })
  it('訳したときのままの文が別の所にあれば、そちらと組にする', () => {
    expect(say('書き換えた文。\n\n一つ目の文。\n', { 0: [a('一つ目の文。', { now: '書き換えた文。' })] })[0]).toEqual(['一つ目の文。', 'よし'])
  })
  it('空の引用や式は、訳す段落に数えない', () => {
    expect(unitsOf(open('一つ目の文。\n\n$$\n$$\n').doc)).toHaveLength(1)
  })
})

describe('見出しを途中で分ける', () => {
  it('ラベルは、IDの残る側だけに付く', () => {
    const { doc } = open('## 時計のずれ {#sec-drift .unnumbered}\n')
    const split = (at: number) => {
      const state = EditorState.create({ doc, plugins: [idPlugin()] })
      return state.apply(state.tr.split(at)).doc.children.map((n) => [n.textContent, n.attrs.attrs])
    }
    expect(split(4)).toEqual([['時計の', '{#sec-drift .unnumbered}'], ['ずれ', '{.unnumbered}']])
    expect(split(1)).toEqual([['', '{.unnumbered}'], ['時計のずれ', '{#sec-drift .unnumbered}']])
  })
})

describe('記録のない本の、段落の対応', () => {
  // 付属のマニュアルと見本は、日本語版と英語版の段落が1つずつ対応している。訳を2割抜いても、残りを正しく組にし、抜いた所を見逃さない。
  for (const way of ['日本語から英語', '英語から日本語'] as const)
    it(way, () => {
      let seed = 7
      const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
      const n = { good: 0, all: 0, hidden: 0, dropped: 0 }
      for (const [ja, en] of [['manual/', 'manual-en/'], ['sample/', 'site/book-en/']])
        for (const f of readdirSync(`${ja}chapters`)) {
          const [a, b] = (way === '日本語から英語' ? [ja, en] : [en, ja]).map((d) => open(readFileSync(`${d}chapters/${f}`, 'utf8')).doc)
          const [s, t] = [unitsOf(a), unitsOf(b)]
          if (s.length !== t.length || !s.every((u, i) => u.type === t[i].type)) continue
          for (let round = 0; round < 6; round++) {
            const drop = new Set(t.filter(() => rnd() < 0.2).map((u) => u.bid))
            const p = pair(a, b.type.create(b.attrs, b.children.filter((x) => !drop.has(x.attrs.bid))), {})
            t.forEach((u, i) => {
              if (drop.has(u.bid)) (n.dropped++, p.forth.has(s[i].bid) && n.hidden++)
              else (n.all++, p.back.get(u.bid)?.join() === s[i].bid && n.good++)
            })
          }
        }
      expect(n.all).toBeGreaterThan(600)
      expect(n.good / n.all).toBeGreaterThan(0.98)
      expect(n.hidden / n.dropped).toBeLessThan(0.07)
    })
})

describe('左右の高さ', () => {
  it('段落の頭は同じ速さで進み、終わりでは次の段落の頭がそろう。戻ることはない', () => {
    expect([along(0, 100, 60), along(50, 100, 60), along(100, 100, 60)]).toEqual([0, 50, 60])
    expect([along(0, 60, 100), along(30, 60, 100), along(60, 60, 100)]).toEqual([0, 30, 100])
    for (const [a, b] of [[100, 60], [60, 100], [1, 500], [500, 1]]) for (let t = 1, was = 0; t <= a; t++) (expect(along(t, a, b)).toBeGreaterThanOrEqual(was), (was = along(t, a, b)))
  })
})
