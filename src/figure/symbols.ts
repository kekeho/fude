import { FORMS } from './shapes'
import type { Shape } from './model'

/** 記号の引き出し。どの分野でも使うものを先に、時間を表すものを後に置く。 */
export type SymbolId = Shape
const of = (...ids: string[]) => ids.map((id) => ({ id: id as SymbolId, name: FORMS[id].name }))
export const SYMBOLS: { name: string; items: { id: SymbolId; name: string }[] }[] = [
  {
    name: '基本',
    items: [{ id: 'rect', name: '四角' }, { id: 'round', name: '角丸|形' }, { id: 'ellipse', name: '楕円' }, ...of('circle', 'triangle', 'rtriangle'), { id: 'diamond', name: 'ひし形' }, { id: 'parallelogram', name: '平行四辺形' }, ...of('trapezoid', 'pentagon', 'hexagon', 'octagon', 'star', 'plus', 'ring', 'sector', 'heart'), { id: 'area', name: '枠|形' }],
  },
  { name: '矢印とかっこ', items: of('arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'arrow-both', 'chevron', 'tag', 'brace-left', 'brace-right', 'brace-down') },
  { name: '流れ図', items: [...of('pill', 'process2', 'manual'), { id: 'document', name: '書類' }, ...of('documents', 'tape'), { id: 'cylinder', name: '円柱' }] },
  { name: '吹き出しと紙', items: [{ id: 'balloon', name: '吹き出し' }, ...of('thought', 'sticky', 'scroll')] },
  { name: '人と場所', items: [{ id: 'person', name: '人' }, ...of('people', 'house', 'building', 'school', 'hospital', 'factory', 'pin', 'cart', 'coin', 'cup', 'gift', 'key', 'lock')] },
  { name: '機器', items: of('laptop', 'monitor', 'phone', 'tablet', 'server', 'cloud', 'globe', 'wifi', 'disk', 'printer', 'camera', 'battery') },
  { name: '仕事と学び', items: of('book', 'folder', 'mail', 'calendar', 'clip', 'pencil', 'chart', 'trend', 'piechart', 'target', 'trophy', 'flask', 'atom', 'scale', 'puzzle', 'cube') },
  { name: '自然と乗り物', items: of('sun', 'moon', 'drop', 'flame', 'bolt', 'tree', 'leaf', 'mountain', 'car', 'train', 'ship', 'rocket') },
  { name: '印', items: of('check', 'xmark', 'warning', 'question', 'info', 'forbidden', 'add', 'refresh', 'share', 'bell', 'flag', 'clock', 'lens', 'gear', 'bulb', 'trash') },
  { name: '理科', items: of('axes', 'spring-h', 'spring-v', 'pulley', 'slope', 'ground-h', 'wall-v', 'resistor-h', 'resistor-v', 'capacitor', 'inductor', 'dc-source', 'earth', 'switch-el', 'convex-lens', 'concave-lens', 'mirror', 'light-source', 'beaker', 'test-tube', 'burette', 'burner') },
  { name: '時間', items: [{ id: 'process', name: '時間軸' }, { id: 'event', name: '出来事' }, { id: 'interval', name: '期間' }] },
]

/** クリックだけで置いたときの大きさ。 */
export const SIZES: Record<string, [number, number] | undefined> = {
  diamond: [128, 72], person: [48, 56], balloon: [144, 72], document: [104, 64], cylinder: [96, 64], area: [240, 144],
  ...Object.fromEntries(Object.entries(FORMS).map(([id, f]) => [id, f.size])),
}
