import { expect, it } from 'vitest'
import { blockTypes, INSERTS } from '../src/editor/extensions'
import { inBook, withBookLang } from '../src/i18n'
import { blockType, divLabel, refKind, retype, typeName } from '../src/qmd/attrs'
import { renameKey } from '../src/qmd/markdown'

it('題の付いた囲みは、その題で見せる', () => {
  expect(divLabel('{.callout-tip title="fudeで開いて試す"}')).toEqual({ kind: 'callout', name: 'fudeで開いて試す', id: null })
  expect(divLabel('{.callout-tip}').name).toBe('ヒント')
})

const label = (raw: string, key: string, ...taken: string[]) => retype(raw, key, (l) => taken.includes(l))

it('種類を替えても、名前、題、ほかの属性は残る', () => {
  expect(label('{#thm-flp}', 'def')).toBe('{#def-flp}')
  expect(label('{#thm-flp .wide data-x="a #b .c"}', 'lem')).toBe('{#lem-flp .wide data-x="a #b .c"}')
  expect(label('{#thm-flp name="FLP の定理"}', 'callout-note')).toBe('{#nte-flp .callout-note title="FLP の定理"}')
  expect(label('{.callout-tip title="試す" collapse="true"}', 'callout-warning')).toBe('{.callout-warning title="試す" collapse="true"}')
  expect(label('{#tip-a .callout-tip title="試す"}', 'exm')).toBe('{#exm-a name="試す"}')
  expect(label('{.memo-x #own .proof}', 'callout-tip')).toBe('{#own .callout-tip .memo-x}')
  expect(label('proof', 'callout-note')).toBe('{.callout-note}')
})

it('証明にはラベルの接頭辞がない。戻すと、もとのラベルになる', () => {
  expect(label('{#thm-flp}', 'proof')).toBe('{#proof-flp .proof}')
  expect(label('{#proof-flp .proof}', 'thm')).toBe('{#thm-flp}')
  expect(label('{.proof}', 'thm')).toBe('{#thm-}')
  expect(label('{#thm-}', 'def')).toBe('{#def-}')
  expect(label('{#thm-}', 'proof')).toBe('{.proof}')
  expect(label('{#own .proof}', 'thm')).toBe('{#thm-own}')
})

it('使われているラベルは避ける', () => {
  expect(label('{#thm-a}', 'def', 'def-a')).toBe('{#def-a-2}')
  expect(label('{#thm-a}', 'def', 'def-a', 'def-a-2')).toBe('{#def-a-3}')
  expect(label('{#thm-}', 'def', 'def-')).toBe('{#def-}')
})

it('種類を替えられる囲みだけを見分ける', () => {
  expect(['{#thm-a}', '{.proof}', '{#nte-a .callout-note}', 'callout-tip', '{#own .remark}'].map(blockType)).toEqual(['thm', 'proof', 'callout-note', 'callout-tip', 'remark'])
  expect(['{#fig-a layout-ncol=2}', '{.column width="50%"}', '{.tosecond to=sec-a}', '{#refs}', '{.plan}', '', '{'].map(blockType)).toEqual([null, null, null, null, null, null, null])
  for (const { key, name } of blockTypes('cnj')) expect([blockType(retype('', key)), typeName(key)]).toEqual([key, name])
})

it('ノートなどのラベルも、参照できるものとして読む', () => {
  expect(divLabel('{#tip-a .callout-tip title="試す"}')).toEqual({ kind: 'callout', name: '試す', id: 'tip-a' })
  expect(refKind('nte-a')).toBe('ノート')
})

it('引用符の中に波括弧があっても、種類が分かる', () => {
  expect(blockType('{#thm-a name="集合 {x}"}')).toBe('thm')
  expect(blockType("{.proof name='{x}'}")).toBe('proof')
  expect(blockType('{.proof name=it\'s}')).toBe('proof')
  expect(['{#thm-a} {.b}', '{#thm-a {x}}', '{#thm-a'].map(blockType)).toEqual([null, null, null])
  expect(retype('{#thm-a name="集合 {x}"}', 'def')).toBe('{#def-a name="集合 {x}"}')
})

it('ラベルを替えるとき、波括弧で書いた参照も、全体が同じものだけを替える', () => {
  expect(renameKey('[@{thm-a}; @thm-a, 3; -@thm-a-b]', 'thm-a', 'lem-a')).toBe('[@{lem-a}; @lem-a, 3; -@thm-a-b]')
  expect(renameKey('[@{thm-a.}]', 'thm-a', 'lem-a')).toBe('[@{thm-a.}]')
  expect(renameKey('[@{thm-a.}]', 'thm-a.', 'lem-a')).toBe('[@{lem-a}]')
})

// quarto-cli の `src/resources/language/_language-ja.yml` と `_language.yml` にある `callout-*-title`。
const PRINTED = {
  'callout-note': ['nte', 'ノート', 'Note'],
  'callout-tip': ['tip', 'ヒント', 'Tip'],
  'callout-warning': ['wrn', '警告', 'Warning'],
  'callout-important': ['imp', '重要', 'Important'],
  'callout-caution': ['cau', '注意', 'Caution'],
}
it.each(Object.entries(PRINTED))('%s は、Quarto が本に印刷するのと同じ名前で呼ぶ', (key, [prefix, ja, en]) => {
  for (const [lang, name] of [['ja', ja], ['en', en]] as const)
    withBookLang(lang, () => {
      expect(divLabel(`{.${key}}`).name).toBe(name)
      expect(refKind(`${prefix}-a`)).toBe(name)
    })
  // `/` の一覧と、種類の一覧。
  for (const { name } of [...INSERTS, ...blockTypes(key)].filter((x) => x.key === key)) expect([inBook(name, {}, 'ja'), inBook(name, {}, 'en')]).toEqual([ja, en])
})
