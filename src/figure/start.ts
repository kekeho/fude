import { EMPTY, type Figure, type Item } from './model'

const line = (id: string, label: string, y: number, x = 48, w = 560): Item => ({ id, kind: 'process', label, x, y, w, arrow: true })
const event = (id: string, on: string, x: number, label = '', side: 'up' | 'down' = 'up'): Item => ({ id, kind: 'event', on, x, label, mark: 'dot', side })
const link = (id: string, from: string, to: string, label = '', more: Partial<Item> = {}): Item => ({ id, kind: 'link', from: { on: from, x: 0, y: 0 }, to: { on: to, x: 0, y: 0 }, label, head: 'end', ...more }) as Item
const box = (id: string, label: string, x: number, y: number, w = 112, h = 48, more: Partial<Item> = {}): Item => ({ id, kind: 'box', shape: 'rect', label, x, y, w, h, ...more }) as Item
const SOFT = '#eef3f8'

/** 描き始めのテンプレート。どの分野でも使うものを先に置く。文字は、本の言語で入れる。 */
export const STARTS: { id: string; name: string; make: (word: (ja: string) => string) => Figure }[] = [
  {
    id: 'flow',
    name: 'フローチャート',
    make: (word) => ({
      v: 1,
      items: [
        box('s', word('開始'), 32, 72, 96, 48, { shape: 'round' }),
        box('a', word('下書きを書く'), 176, 72, 120),
        box('q', word('十分か'), 344, 56, 128, 80, { shape: 'diamond', fill: SOFT }),
        box('e', word('完成'), 528, 72, 96, 48, { shape: 'round' }),
        link('1', 's', 'a'),
        link('2', 'a', 'q'),
        link('3', 'q', 'e', word('はい')),
        link('4', 'q', 'a', word('いいえ'), { bend: 88 }),
      ],
    }),
  },
  {
    id: 'system',
    name: '構成図',
    make: (word) => ({
      v: 1,
      items: [
        box('u', word('利用者'), 40, 72, 48, 56, { shape: 'person' }),
        box('a', word('アプリ'), 200, 76, 120, 48, { fill: SOFT }),
        box('d', word('データベース'), 448, 24, 128, 64, { shape: 'cylinder' }),
        box('f', word('ファイル'), 456, 128, 112, 64, { shape: 'document' }),
        link('1', 'u', 'a', word('操作')),
        link('2', 'a', 'd', '', { head: 'both' }),
        link('3', 'a', 'f'),
      ],
    }),
  },
  {
    id: 'tree',
    name: '階層図',
    make: (word) => ({
      v: 1,
      items: [
        box('r', word('本'), 264, 16, 112, 40, { fill: SOFT }),
        ...[0, 1, 2].map((i) => box(`p${i}`, word(['第1部', '第2部', '第3部'][i]), 64 + i * 200, 104, 112, 40)),
        ...[0, 1, 2, 3].map((i) => box(`c${i}`, word(['第1章', '第2章', '第3章', '第4章'][i]), 8 + i * 120 + (i > 1 ? 20 : 0), 192, 96, 40)),
        ...[0, 1, 2].map((i) => link(`l${i}`, 'r', `p${i}`, '', { head: 'none' })),
        ...[0, 1, 2, 3].map((i) => link(`m${i}`, i < 2 ? 'p0' : 'p1', `c${i}`, '', { head: 'none' })),
      ],
    }),
  },
  {
    id: 'cycle',
    name: 'サイクル図',
    make: (word) => ({
      v: 1,
      items: [
        box('a', word('計画'), 216, 8, 112, 48, { shape: 'round', fill: SOFT }),
        box('b', word('実行'), 392, 104, 112, 48, { shape: 'round', fill: SOFT }),
        box('c', word('確認'), 216, 200, 112, 48, { shape: 'round', fill: SOFT }),
        box('d', word('改善'), 40, 104, 112, 48, { shape: 'round', fill: SOFT }),
        link('1', 'a', 'b', '', { bend: 40 }),
        link('2', 'b', 'c', '', { bend: 40 }),
        link('3', 'c', 'd', '', { bend: 40 }),
        link('4', 'd', 'a', '', { bend: 40 }),
      ],
    }),
  },
  {
    id: 'timeline',
    name: '年表',
    make: (word) => ({
      v: 1,
      items: [
        line('t', '', 88, 32, 584),
        { id: 'w', kind: 'interval', on: 't', x: 96, w: 176, label: word('執筆'), side: 'down' },
        event('a', 't', 96, word('構想')),
        event('b', 't', 272, word('初稿')),
        event('c', 't', 416, word('校正')),
        event('d', 't', 552, word('刊行')),
      ],
    }),
  },
  {
    id: 'states',
    name: '状態遷移図',
    make: (word) => ({
      v: 1,
      items: [
        box('a', word('下書き'), 40, 72, 120, 56, { shape: 'ellipse' }),
        box('b', word('確認中'), 264, 72, 120, 56, { shape: 'ellipse' }),
        box('c', word('公開'), 488, 72, 120, 56, { shape: 'ellipse' }),
        link('1', 'a', 'b', word('提出'), { bend: 32 }),
        link('2', 'b', 'c', word('承認'), { bend: 32 }),
        link('3', 'b', 'a', word('差し戻し'), { bend: 32 }),
      ],
    }),
  },
  {
    id: 'spacetime',
    name: '時空図',
    make: () => ({
      v: 1,
      items: [line('p1', '$p_1$', 48), line('p2', '$p_2$', 112), line('p3', '$p_3$', 176), event('a', 'p1', 144), event('b', 'p2', 232), event('c', 'p2', 320), event('d', 'p3', 408), link('m1', 'a', 'b', '$m_1$'), link('m2', 'c', 'd', '$m_2$')],
    }),
  },
  { id: 'blank', name: '白紙|図', make: () => EMPTY },
]
