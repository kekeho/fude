import { EditorState } from '@tiptap/pm/state'
import { describe, expect, test } from 'vitest'
import { annotations, annotationsPlugin, currentPlace } from '../src/editor/annotations'
import { idPlugin } from '../src/editor/idPlugin'
import { buildOutline, moveItem, shiftItem, shiftLevel } from '../src/editor/outline'
import { sentences } from '../src/qmd/sentences'
import { serialize } from '../src/qmd/serialize'
import { open, sample } from './helpers'

const split = (s: string) => sentences(s).map((x) => s.slice(x.from, x.to))

describe('文の切れ目', () => {
  test.each([
    ['一文目。二文目．三文目', ['一文目。', '二文目．', '三文目']],
    ['「はい。」と言った。次。', ['「はい。」と言った。', '次。']],
    ['値は３．１である．次．', ['値は３．１である．', '次．']],
    ['本当か？！そうだ。', ['本当か？！', 'そうだ。']],
    ['One is here. Two is there. See Fig. 3 of it.', ['One is here.', 'Two is there.', 'See Fig. 3 of it.']],
    ['', []],
  ])('%s', (text, want) => expect(split(text)).toEqual(want))
})

const text = `# 章

導入．続き．

## 一

一の段落．補足．

### 一の一

細かい話．

## 二

::: {#thm-a}
## 名前
中身．
:::

二の段落$x$の話．後．
`
const start = (qmd = text) => {
  const { doc, source } = open(qmd)
  return { state: EditorState.create({ doc, plugins: [idPlugin(), annotationsPlugin()] }), source }
}
const shape = (state: EditorState) => buildOutline(state.doc).map((i) => `${i.level}${i.kind[0]}${i.label && `[${i.label}]`} ${i.text}`)
const id = (state: EditorState, part: string) => buildOutline(state.doc).find((i) => i.text.includes(part))!.bid

describe('アウトライン', () => {
  test('見出しと、段落の一文目', () => {
    expect(shape(start().state)).toEqual(['1h 章', '2t 導入．', '2h 一', '3t 一の段落．', '3h 一の一', '4t 細かい話．', '2h 二', '3b[定理] 名前', '3t 二の段落$x$の話．'])
  })

  test('節を下げると、下の段落と小節も一緒に動く', () => {
    const { state, source } = start()
    const next = state.apply(shiftItem(state, id(state, '一'), 1)!)
    expect(shape(next)).toEqual(['1h 章', '2t 導入．', '2h 二', '3b[定理] 名前', '3t 二の段落$x$の話．', '2h 一', '3t 一の段落．', '3h 一の一', '4t 細かい話．'])
    const back = next.apply(shiftItem(next, id(next, '一'), -1)!)
    expect(serialize(back.doc, source)).toBe(text)
  })

  test('端では動かない', () => {
    const { state } = start()
    expect(shiftItem(state, id(state, '二'), 1)).toBeNull()
    expect(shiftItem(state, id(state, '一の一'), -1)).toBeNull()
    expect(shiftItem(state, id(state, '章'), -1)).toBeNull()
  })

  test('段落は見出しを越えて動く', () => {
    const { state } = start()
    const next = state.apply(shiftItem(state, id(state, '一の段落'), -1)!)
    expect(shape(next).slice(0, 4)).toEqual(['1h 章', '2t 導入．', '2t 一の段落．', '2h 一'])
    const down = state.apply(shiftItem(state, id(state, '一の段落'), 1)!)
    expect(shape(down).slice(2, 6)).toEqual(['2h 一', '3h 一の一', '4t 一の段落．', '4t 細かい話．'])
  })

  test('自分の中へは動かせない', () => {
    const { state } = start()
    expect(moveItem(state, id(state, '一'), id(state, '細かい'))).toBeNull()
  })

  test('深さは下の見出しごと変わる', () => {
    const { state } = start()
    expect(shape(state.apply(shiftLevel(state, id(state, '一'), 1)!)).slice(2, 6)).toEqual(['3h 一', '4t 一の段落．', '4h 一の一', '5t 細かい話．'])
    expect(shiftLevel(state, id(state, '章'), -1)).toBeNull()
  })

  test('見本の章がそのまま読める', () => {
    const items = buildOutline(open(sample('chapters/time.qmd')).doc)
    expect(items.filter((i) => i.kind === 'heading').map((i) => i.text)).toEqual(['時間と順序', '時計はずれる', '先行関係', 'Lamportクロック'])
    expect(items.map((i) => i.label).filter(Boolean)).toEqual(['箇条書き', '定義', '図', '擬似コード', '定理', '証明', '表', '表の説明', 'コード'])
  })
})

describe('メモなどの場所', () => {
  const pinned = () => {
    const { state } = start()
    const block = id(state, '一の段落')
    const place = { block, quote: { exact: '補足', prefix: '一の段落．', suffix: '．' } }
    return { state: state.apply(state.tr.setMeta(annotations, { type: 'reset', items: [{ id: 'n', kind: 'note', ...place }] })), block }
  }
  const pin = (s: EditorState) => annotations.getState(s)!.pins.get('n')!
  const covered = (s: EditorState) => s.doc.textBetween(pin(s).from, pin(s).to)

  test('前で書いても、中で書いても、付いていく', () => {
    const { state, block } = pinned()
    expect(covered(state)).toBe('補足')
    const before = state.apply(state.tr.insertText('とても長い前置き．', 5))
    expect(covered(before)).toBe('補足')
    const inside = before.apply(before.tr.insertText('の説', pin(before).from + 1))
    expect(covered(inside)).toBe('補の説足')
    expect(currentPlace(inside, 'n')).toMatchObject({ block, quote: { exact: '補の説足', prefix: '一の段落．' } })
  })

  test('節ごと動かしても付いていく', () => {
    const { state } = pinned()
    const moved = state.apply(shiftItem(state, id(state, '一'), 1)!)
    expect(pin(moved).lost).toBe(false)
    expect(covered(moved)).toBe('補足')
  })

  test('段落を割ったら、引用のあるほうの段落に付く', () => {
    const { state, block } = pinned()
    const next = state.apply(state.tr.split(pin(state).from))
    expect(covered(next)).toBe('補足')
    expect(currentPlace(next, 'n')!.block).not.toBe(block)
    expect(currentPlace(next, 'n')!.block).toBeTruthy()
  })

  test('消したら「見つからない」になり、戻せば元の場所に付く', () => {
    const { state, block } = pinned()
    const { from, to } = pin(state)
    const gone = state.apply(state.tr.delete(from, to))
    expect(pin(gone).lost).toBe(true)
    expect(currentPlace(gone, 'n')).toMatchObject({ block, quote: { exact: '補足' } })
    const back = gone.apply(gone.tr.insertText('補足', from))
    expect(pin(back).lost).toBe(false)
    expect(covered(back)).toBe('補足')
  })
})

describe('段落ID', () => {
  test('段落の先頭で改行しても、IDは中身のあるほうに残る', () => {
    const { state } = start()
    const block = id(state, '一の段落')
    const at = buildOutline(state.doc).find((i) => i.bid === block)!.pos + 1
    const next = state.apply(state.tr.split(at))
    expect(id(next, '一の段落')).toBe(block)
  })

  test('複製した段落には新しいIDが付く', () => {
    const { state } = start()
    const next = state.apply(state.tr.insert(0, state.doc.child(1)))
    const ids: string[] = []
    next.doc.descendants((n) => void (n.attrs.bid && ids.push(n.attrs.bid)))
    expect(new Set(ids).size).toBe(ids.length)
  })
})
