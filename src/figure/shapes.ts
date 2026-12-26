/**
 * 図形の表。形は 0〜100 の座標のパス（M L H V C Q Z、大文字だけ）で書き、置く四角に合わせて伸ばす。
 * 1本目は塗る輪郭、2本目からは線だけ。増やすときは、ここに足すだけでよい。
 */
export interface Form {
  name: string
  paths: string[]
  /** クリックだけで置いたときの大きさ。 */
  size?: [number, number]
  /** 縦横の比を保つ絵。ラベルは下に書く。 */
  icon?: boolean
  /** ラベルを上下にずらす割合。 */
  lift?: number
  /** ラベルを中に書けない細い形で、書く側。 */
  beside?: 'left' | 'right' | 'below'
  /** 矢印を留める輪郭。書かなければ、置く四角。 */
  edge?: [number, number][] | 'ellipse'
}

const K = 0.5523
const round = (v: number) => Math.round(v * 10) / 10
/** 円か楕円。 */
const oval = (x: number, y: number, a: number, b = a) => `M${x - a} ${y}C${x - a} ${y - b * K} ${x - a * K} ${y - b} ${x} ${y - b}C${x + a * K} ${y - b} ${x + a} ${y - b * K} ${x + a} ${y}C${x + a} ${y + b * K} ${x + a * K} ${y + b} ${x} ${y + b}C${x - a * K} ${y + b} ${x - a} ${y + b * K} ${x - a} ${y}Z`
/** 中央に置いて傾けた楕円。 */
const tilted = (a: number, b: number, deg: number) => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
  return oval(0, 0, a, b).replace(/(-?[\d.]+(?:e-?\d+)?) (-?[\d.]+(?:e-?\d+)?)/g, (_, x, y) => `${round(50 + x * c - y * s)} ${round(50 + x * s + y * c)}`)
}
const box = (x: number, y: number, X: number, Y: number) => `M${x} ${y}H${X}V${Y}H${x}Z`
const poly = (...p: [number, number][]) => `M${p.map((q) => q.join(' ')).join('L')}Z`
/** 正多角形。上の頂点から始める。 */
const regular = (n: number, turn = 0): [number, number][] => {
  const p = Array.from({ length: n }, (_, i) => [Math.sin((2 * Math.PI * (i + turn)) / n), -Math.cos((2 * Math.PI * (i + turn)) / n)])
  const [xs, ys] = [p.map((q) => q[0]), p.map((q) => q[1])]
  const fit = (v: number, all: number[]) => round((100 * (v - Math.min(...all))) / (Math.max(...all) - Math.min(...all)))
  return p.map(([x, y]) => [fit(x, xs), fit(y, ys)])
}
const polygon = (name: string, p: [number, number][], more: Partial<Form> = {}): Form => ({ name, paths: [poly(...p)], edge: p, ...more })
const star: [number, number][] = Array.from({ length: 10 }, (_, i) => [round(50 + (i % 2 ? 21 : 52) * Math.sin((Math.PI * i) / 5)), round(54 - (i % 2 ? 21 : 54) * Math.cos((Math.PI * i) / 5))])
const gear = poly(...Array.from({ length: 32 }, (_, i): [number, number] => { const a = (2 * Math.PI * (i + 0.5)) / 32, r = i % 4 < 2 ? 50 : 38; return [round(50 + r * Math.cos(a)), round(50 + r * Math.sin(a))] }))
const CLOUD = 'M24 88C8 88 0 77 0 64C0 51 9 42 20 41C20 22 34 10 51 10C66 10 77 19 80 33C92 34 100 45 100 60C100 77 90 88 76 88Z'
const icon = (name: string, ...paths: string[]): Form => ({ name, paths, icon: true, size: [56, 56] })

export const FORMS: Record<string, Form> = {
  // 基本
  circle: { name: '円', paths: [oval(50, 50, 50)], size: [80, 80], edge: 'ellipse' },
  triangle: polygon('三角形', [[50, 0], [100, 100], [0, 100]], { size: [104, 88], lift: 0.16 }),
  rtriangle: polygon('直角三角形', [[0, 0], [100, 100], [0, 100]], { size: [104, 80], lift: 0.18 }),
  trapezoid: polygon('台形', [[20, 0], [80, 0], [100, 100], [0, 100]]),
  pentagon: polygon('五角形', regular(5), { size: [88, 84] }),
  hexagon: polygon('六角形', [[20, 0], [80, 0], [100, 50], [80, 100], [20, 100], [0, 50]]),
  octagon: polygon('八角形', [[29, 0], [71, 0], [100, 29], [100, 71], [71, 100], [29, 100], [0, 71], [0, 29]], { size: [80, 80] }),
  star: { name: '星', paths: [poly(...star)], size: [88, 84], edge: 'ellipse' },
  plus: { name: '十字', paths: ['M34 0H66V34H100V66H66V100H34V66H0V34H34Z'], size: [72, 72] },
  ring: { name: '二重丸', paths: [oval(50, 50, 50), oval(50, 50, 41)], size: [72, 72], edge: 'ellipse' },
  sector: { name: '扇形', paths: ['M50 100L0 30C28 -10 72 -10 100 30Z'], size: [96, 80], lift: -0.12 },
  heart: { name: 'ハート', paths: ['M50 100C20 74 0 54 0 29C0 10 13 0 27 0C38 0 46 6 50 15C54 6 62 0 73 0C87 0 100 10 100 29C100 54 80 74 50 100Z'], size: [80, 72], lift: -0.06 },
  // 矢印とかっこ
  'arrow-right': { name: '右矢印', paths: ['M0 26H66V0L100 50L66 100V74H0Z'], size: [112, 56] },
  'arrow-left': { name: '左矢印', paths: ['M100 26H34V0L0 50L34 100V74H100Z'], size: [112, 56] },
  'arrow-up': { name: '上矢印', paths: ['M26 100V34H0L50 0L100 34H74V100Z'], size: [56, 96], beside: 'right' },
  'arrow-down': { name: '下矢印', paths: ['M26 0V66H0L50 100L100 66H74V0Z'], size: [56, 96], beside: 'right' },
  'arrow-both': { name: '左右矢印', paths: ['M0 50L25 0V26H75V0L100 50L75 100V74H25V100Z'], size: [128, 56] },
  chevron: polygon('山形', [[0, 0], [82, 0], [100, 50], [82, 100], [0, 100], [18, 50]], { size: [128, 48] }),
  tag: polygon('ホームベース', [[0, 0], [80, 0], [100, 50], [80, 100], [0, 100]], { size: [120, 48] }),
  'brace-left': { name: '左中かっこ', paths: ['', 'M100 0C45 0 50 12 50 26V38C50 46 40 50 0 50C40 50 50 54 50 62V74C50 88 45 100 100 100'], size: [24, 112], beside: 'left' },
  'brace-right': { name: '右中かっこ', paths: ['', 'M0 0C55 0 50 12 50 26V38C50 46 60 50 100 50C60 50 50 54 50 62V74C50 88 55 100 0 100'], size: [24, 112], beside: 'right' },
  'brace-down': { name: '下中かっこ', paths: ['', 'M0 0C0 55 12 50 26 50H38C46 50 50 60 50 100C50 60 54 50 62 50H74C88 50 100 55 100 0'], size: [144, 24], beside: 'below' },
  // 流れ図
  pill: { name: '端子', paths: ['M22 0H78C108 0 108 100 78 100H22C-8 100 -8 0 22 0Z'], size: [112, 44] },
  process2: { name: '定義済み処理', paths: [box(0, 0, 100, 100), 'M10 0V100M90 0V100'] },
  manual: polygon('手入力', [[0, 26], [100, 0], [100, 100], [0, 100]], { lift: 0.08 }),
  documents: { name: '複数の書類', paths: ['M8 0H100V72H92V82H84V92C64 78 30 112 0 92V20H8Z', 'M0 20H84V92M8 10H92V82'], size: [112, 72], lift: 0.06 },
  tape: { name: '紙テープ', paths: ['M0 10C25 26 25 26 50 10C75 -6 75 -6 100 10V90C75 74 75 74 50 90C25 106 25 106 0 90Z'], size: [112, 64] },
  // 吹き出しと紙
  thought: { name: '考え', paths: ['M24 74C8 74 0 65 0 53C0 42 9 34 20 33C20 15 34 4 51 4C66 4 77 12 80 25C92 26 100 36 100 49C100 64 90 74 76 74Z', `${oval(24, 84, 6, 5)}${oval(14, 95, 4, 3.4)}`], size: [144, 88], lift: -0.11 },
  sticky: { name: '付箋', paths: ['M0 0H100V74L76 100H0Z', 'M100 74H76V100'], size: [96, 88] },
  scroll: { name: '帯', paths: ['M0 12H18V0H82V12H100L90 50L100 88H82V76H18V88H0L10 50Z', 'M18 12V76M82 12V76'], size: [160, 56], lift: -0.1 },
  // もの
  people: icon('人々', `${oval(50, 26, 15)}M22 92C22 58 34 48 50 48C66 48 78 58 78 92Z`, `${oval(17, 36, 10)}${oval(83, 36, 10)}M0 84C0 62 6 53 17 53M100 84C100 62 94 53 83 53`),
  house: icon('家', 'M50 6L98 48H86V94H14V48H2Z', 'M40 94V64H60V94'),
  building: icon('建物', box(18, 4, 82, 96), 'M32 20H42M58 20H68M32 38H42M58 38H68M32 56H42M58 56H68M42 96V76H58V96'),
  laptop: icon('ノートパソコン', 'M14 16H86V70H100V82H0V70H14Z', `${box(22, 24, 78, 62)}M14 70H86`),
  phone: icon('スマートフォン', 'M32 2H68C72 2 74 4 74 8V92C74 96 72 98 68 98H32C28 98 26 96 26 92V8C26 4 28 2 32 2Z', 'M26 14H74M26 84H74M46 91H54'),
  server: icon('サーバー', box(10, 6, 90, 94), 'M10 35H90M10 65H90M20 20H26M20 50H26M20 80H26M60 20H80M60 50H80M60 80H80'),
  cloud: { name: '雲', paths: [CLOUD], size: [120, 72], lift: 0.04, edge: 'ellipse' },
  folder: { name: 'フォルダ', paths: ['M0 12H38L48 24H100V100H0Z', 'M0 36H100'], size: [88, 64], lift: 0.16 },
  mail: icon('メール', box(2, 18, 98, 82), 'M2 18L50 56L98 18'),
  book: icon('本', 'M50 20C36 8 18 8 2 14V84C18 78 36 78 50 90C64 78 82 78 98 84V14C82 8 64 8 50 20Z', 'M50 20V90'),
  gear: icon('歯車', gear, oval(50, 50, 16)),
  bulb: icon('電球', 'M36 72C36 62 18 56 18 34C18 14 32 2 50 2C68 2 82 14 82 34C82 56 64 62 64 72Z', 'M36 80H64M39 89H61M44 98H56'),
  lock: icon('錠前', box(16, 44, 84, 96), 'M30 44V28C30 14 38 4 50 4C62 4 70 14 70 28V44M50 64V78'),
  clock: icon('時計', oval(50, 50, 46), 'M50 20V50L70 62'),
  lens: icon('虫眼鏡', oval(40, 40, 34), 'M65 65L96 96'),
  flag: icon('旗', 'M18 8H86L70 30L86 52H18Z', 'M18 4V98'),
  pin: icon('地図のピン', 'M50 98C30 68 16 54 16 36C16 16 31 2 50 2C69 2 84 16 84 36C84 54 70 68 50 98Z', oval(50, 36, 13)),
  check: icon('チェック', 'M4 54L20 38L40 58L80 14L96 30L40 90Z'),
  xmark: icon('ばつ', 'M20 6L50 36L80 6L94 20L64 50L94 80L80 94L50 64L20 94L6 80L36 50L6 20Z'),
  warning: icon('注意|記号', 'M50 6L98 92H2Z', 'M50 36V64M50 76V80'),
  question: icon('疑問', oval(50, 50, 46), 'M36 38C36 28 42 22 50 22C59 22 65 28 65 36C65 48 50 48 50 60M50 72V76'),
  // 機器
  monitor: icon('モニター', box(4, 10, 96, 74), 'M50 74V90M30 92H70'),
  tablet: icon('タブレット', box(12, 4, 88, 96), 'M12 82H88M47 89H53'),
  printer: icon('プリンター', 'M6 34H94V76H78V94H22V76H6Z', 'M22 34V8H78V34M22 62H78V76M30 70H70M30 80H60'),
  camera: icon('カメラ', 'M4 26H28L36 12H64L72 26H96V86H4Z', oval(50, 55, 19)),
  disk: icon('記憶装置', 'M6 8H78L94 24V92H6Z', 'M26 8V34H70V8M22 92V56H78V92'),
  battery: icon('電池', 'M4 28H88V42H96V58H88V72H4Z', 'M20 40V60M36 40V60M52 40V60'),
  wifi: icon('無線', oval(50, 82, 7), 'M8 42C32 18 68 18 92 42M22 56C39 40 61 40 78 56M35 69C44 61 56 61 65 69'),
  globe: icon('インターネット', oval(50, 50, 46), `${oval(50, 50, 20, 46)}M4 50H96M10 28H90M10 72H90`),
  cube: icon('立方体', 'M50 4L92 26V74L50 96L8 74V26Z', 'M8 26L50 48L92 26M50 48V96'),
  // 人と暮らし
  cart: icon('買い物かご', 'M4 12H20L26 26H96L86 64H34L26 26', `${oval(42, 82, 8)}${oval(76, 82, 8)}M34 64V72H84`),
  coin: icon('お金', oval(50, 50, 46), 'M32 22L50 48L68 22M50 48V80M34 52H66M34 64H66'),
  cup: icon('カップ', 'M12 32H74V72C74 84 66 92 54 92H32C20 92 12 84 12 72Z', 'M74 42H84C96 42 96 68 84 68H74M30 22V10M44 22V10M58 22V10'),
  key: icon('鍵', oval(28, 50, 24), 'M52 50H96V68M80 50V64M20 50H28'),
  gift: icon('贈り物', 'M6 34H94V52H86V94H14V52H6Z', 'M50 34V94M14 52H86M50 34C30 34 24 10 38 10C48 10 50 24 50 34C50 24 52 10 62 10C76 10 70 34 50 34'),
  hospital: icon('病院', box(10, 14, 90, 94), 'M50 28V60M34 44H66M42 94V74H58V94'),
  school: icon('学校', 'M50 6L94 34V94H6V34Z', 'M6 34H94M42 94V70H58V94M20 48H30V60H20ZM70 48H80V60H70Z'),
  factory: icon('工場', 'M6 94V40L32 56V40L58 56V8H78V56H94V94Z', 'M20 74H32M44 74H56M68 74H80'),
  // 自然と乗り物
  sun: icon('太陽', oval(50, 50, 21), 'M50 4V18M50 82V96M4 50H18M82 50H96M17 17L27 27M73 73L83 83M83 17L73 27M27 73L17 83'),
  moon: icon('月', 'M60 4C28 10 12 36 20 64C28 90 60 102 88 82C56 84 40 60 44 36C46 22 52 12 60 4Z'),
  drop: icon('水', 'M50 4C68 32 84 48 84 66C84 84 69 96 50 96C31 96 16 84 16 66C16 48 32 32 50 4Z'),
  flame: icon('火', 'M52 4C56 26 84 40 84 66C84 84 69 96 50 96C31 96 16 84 16 66C16 52 24 46 28 32C36 38 38 44 40 50C50 38 54 22 52 4Z'),
  bolt: icon('電気', 'M58 4L16 56H46L38 96L84 40H52Z'),
  tree: icon('木', 'M50 4L80 40H66L90 74H10L34 40H20Z', 'M50 74V96'),
  leaf: icon('葉', 'M10 90C4 40 36 8 92 8C94 62 64 96 24 80Z', 'M4 98L66 34'),
  mountain: icon('山', 'M2 90L36 22L54 56L66 38L98 90Z', 'M26 42L36 50L44 38'),
  car: icon('車', 'M4 44H16L28 22H70L84 44H96V74H4Z', `M16 44H84M49 22V44${oval(26, 76, 10)}${oval(74, 76, 10)}`),
  train: icon('電車', 'M20 6H80C86 6 88 10 88 16V78H12V16C12 10 14 6 20 6Z', `M12 22H88M12 52H88M50 22V52${oval(28, 65, 5)}${oval(72, 65, 5)}M28 78L16 96M72 78L84 96`),
  ship: icon('船', 'M4 56H96L82 90H18Z', 'M24 56V34H76V56M50 34V10H66V22H50'),
  rocket: icon('ロケット', 'M50 2C70 20 74 46 68 72H32C26 46 30 20 50 2Z', `${oval(50, 36, 9)}M31 54L14 74V88L33 74M69 54L86 74V88L67 74M42 82V96M58 82V96`),
  // 仕事と学び
  chart: icon('棒グラフ', 'M14 56H32V88H14ZM41 34H59V88H41ZM68 14H86V88H68Z', 'M4 88H96'),
  trend: icon('折れ線グラフ', '', 'M6 6V94H96M16 74L38 48L56 60L90 18M72 18H90V36'),
  piechart: icon('円グラフ', oval(50, 50, 46), 'M50 50V4M50 50L88 76'),
  calendar: icon('カレンダー', box(6, 14, 94, 94), 'M6 36H94M28 4V24M72 4V24M24 52H34M46 52H56M68 52H78M24 72H34M46 72H56'),
  pencil: icon('鉛筆', 'M70 6L94 30L34 90L4 96L10 66Z', 'M58 18L82 42M10 66L34 90'),
  clip: icon('クリップボード', 'M14 12H86V96H14Z', 'M34 4H66V22H34ZM30 42H70M30 58H70M30 74H56'),
  trophy: icon('トロフィー', 'M26 6H74V36C74 54 64 62 50 62C36 62 26 54 26 36Z', 'M26 14H8C8 34 16 42 28 42M74 14H92C92 34 84 42 72 42M50 62V82M30 94H70M36 94C36 86 42 82 50 82C58 82 64 86 64 94'),
  target: icon('的', oval(50, 50, 46), `${oval(50, 50, 29)}${oval(50, 50, 11)}`),
  puzzle: icon('パズル', 'M8 28H36C28 10 40 2 48 2C56 2 68 10 60 28H88V54C72 46 62 56 62 65C62 74 72 84 88 76V98H8Z'),
  flask: icon('フラスコ', 'M36 6H64V36L92 88C94 94 90 96 86 96H14C10 96 6 94 8 88L36 36Z', 'M30 6H70M22 66H78'),
  atom: icon('原子', oval(50, 50, 7), tilted(46, 17, 0) + tilted(46, 17, 60) + tilted(46, 17, 120)),
  scale: icon('天びん', '', 'M50 8V92M28 94H72M12 24H88M12 24L0 58H28L12 24M88 24L72 58H100L88 24M0 58C2 72 26 72 28 58M72 58C74 72 98 72 100 58'),
  // 印
  info: icon('情報', oval(50, 50, 46), 'M50 46V74M50 28V31'),
  forbidden: icon('禁止', oval(50, 50, 46), 'M18 18L82 82'),
  add: icon('加える', oval(50, 50, 46), 'M50 26V74M26 50H74'),
  trash: icon('ごみ箱', 'M16 24H84L76 96H24Z', 'M6 24H94M36 24V8H64V24M40 42V78M60 42V78'),
  bell: icon('通知', 'M50 6C70 6 78 22 78 42C78 64 84 70 92 78H8C16 70 22 64 22 42C22 22 30 6 50 6Z', 'M40 86C42 98 58 98 60 86'),
  share: icon('共有', oval(20, 50, 15), `${oval(80, 18, 14)}${oval(80, 82, 14)}M34 43L67 25M34 57L67 75`),
  refresh: icon('更新', '', 'M8 50C8 26.8 26.8 8 50 8C65 8 78.5 16 86 30M88 8V30H66M92 50C92 73.2 73.2 92 50 92C35 92 21.5 84 14 70M12 92V70H34'),
  // 理科（力学・回路・光学・実験器具）
  axes: { name: '座標軸', paths: ['', 'M12 88H96M12 88V4M88 82L96 88L88 94M6 12L12 4L18 12'], size: [96, 96], beside: 'below' },
  'spring-h': { name: 'ばね（横）', paths: ['', 'M0 50H14L20 20L32 80L44 20L56 80L68 20L80 80L86 50H100'], size: [112, 32], beside: 'below' },
  'spring-v': { name: 'ばね（縦）', paths: ['', 'M50 0V14L20 20L80 32L20 44L80 56L20 68L80 80L50 86V100'], size: [32, 112], beside: 'right' },
  pulley: icon('滑車', oval(50, 50, 38), `${oval(50, 50, 8)}M50 12V2M12 50V98M88 50V98`),
  slope: polygon('斜面', [[0, 100], [100, 100], [100, 20]], { size: [128, 80], lift: 0.2 }),
  'ground-h': { name: '床', paths: ['', 'M0 20H100M10 20L0 60M26 20L16 60M42 20L32 60M58 20L48 60M74 20L64 60M90 20L80 60'], size: [128, 24], beside: 'below' },
  'wall-v': { name: '壁', paths: ['', 'M80 0V100M80 10L40 0M80 26L40 16M80 42L40 32M80 58L40 48M80 74L40 64M80 90L40 80'], size: [24, 112], beside: 'left' },
  'resistor-h': { name: '抵抗（横）', paths: ['', 'M0 50H18L24 22L36 78L48 22L60 78L72 22L78 50H100'], size: [96, 32], beside: 'below' },
  'resistor-v': { name: '抵抗（縦）', paths: ['', 'M50 0V18L22 24L78 36L22 48L78 60L22 72L50 78V100'], size: [32, 96], beside: 'right' },
  capacitor: { name: 'コンデンサー', paths: ['', 'M0 50H42M58 50H100M42 14V86M58 14V86'], size: [72, 48], beside: 'below' },
  inductor: { name: 'コイル', paths: ['', 'M0 55H14C14 20 32 20 32 55C32 20 50 20 50 55C50 20 68 20 68 55C68 20 86 20 86 55H100'], size: [96, 36], beside: 'below' },
  'dc-source': { name: '電源', paths: ['', 'M0 50H40M60 50H100M40 14V86M60 30V70'], size: [72, 48], beside: 'below' },
  earth: { name: '接地', paths: ['', 'M50 0V44M16 44H84M28 64H72M40 84H60'], size: [48, 48], beside: 'below' },
  'switch-el': { name: 'スイッチ', paths: ['', `M0 64H28L74 26M72 64H100${oval(28, 64, 5)}${oval(72, 64, 5)}`], size: [80, 40], beside: 'below' },
  'convex-lens': { name: '凸レンズ', paths: ['M50 4C78 24 78 76 50 96C22 76 22 24 50 4Z'], size: [32, 104], beside: 'right' },
  'concave-lens': { name: '凹レンズ', paths: ['M14 4H86C62 28 62 72 86 96H14C38 72 38 28 14 4Z'], size: [32, 104], beside: 'right' },
  mirror: { name: '鏡', paths: ['', 'M50 4V96M50 12L74 4M50 28L74 20M50 44L74 36M50 60L74 52M50 76L74 68M50 92L74 84'], size: [28, 104], beside: 'right' },
  'light-source': icon('光源', oval(50, 50, 22), 'M50 4V20M50 80V96M4 50H20M80 50H96M18 18L29 29M71 71L82 82M82 18L71 29M29 71L18 82'),
  beaker: icon('ビーカー', 'M14 14H86V86C86 92 82 96 76 96H24C18 96 14 92 14 86Z', 'M8 14H86M22 36H34M22 54H34M22 72H34M14 62H86'),
  'test-tube': icon('試験管', 'M34 8H66V78C66 90 58 96 50 96C42 96 34 90 34 78Z', 'M28 8H72M34 56H66'),
  burette: icon('ビュレット', 'M38 6H62V72L50 96L38 72Z', 'M32 6H68M42 22H52M42 36H52M42 50H52M30 68H70'),
  burner: icon('バーナー', 'M24 84H76L82 96H18ZM42 46H58V84H42Z', 'M50 8C58 22 62 32 58 42C54 46 46 46 42 42C38 32 42 22 50 8Z'),
}

/** パスを、置く四角に合わせる。 */
export function stretch(d: string, x: number, y: number, w: number, h: number): string {
  let axis = 0
  let mode = 'M'
  return d.replace(/[A-Z]|-?\d+(?:\.\d+)?/g, (tok, at: number) => {
    if (/[A-Z]/.test(tok)) {
      mode = tok
      axis = 0
      return tok
    }
    const across = mode === 'H' || (mode !== 'V' && axis++ % 2 === 0)
    const v = across ? x + (Number(tok) * w) / 100 : y + (Number(tok) * h) / 100
    return `${/[\d.]/.test(d[at - 1] ?? '') ? ' ' : ''}${round(v)}`
  })
}
/** 絵の形は、置く四角の中に、縦横の比を保って収める。 */
export function frameOf(form: Form, x: number, y: number, w: number, h: number) {
  if (!form.icon) return { x, y, w, h }
  const s = Math.min(w, h)
  return { x: x + (w - s) / 2, y: y + (h - s) / 2, w: s, h: s }
}

/** 中心から `dx, dy` の向きへ出た線が、多角形の辺と交わるまでの割合。 */
export function polygonEdge(p: [number, number][], w: number, h: number, dx: number, dy: number): number {
  let best = Infinity
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length]
    const [ax, ay, bx, by] = [((a[0] - 50) * w) / 100, ((a[1] - 50) * h) / 100, ((b[0] - 50) * w) / 100, ((b[1] - 50) * h) / 100]
    const [ex, ey] = [bx - ax, by - ay]
    const det = dx * ey - dy * ex
    if (Math.abs(det) < 1e-9) return
    const k = (ax * ey - ay * ex) / det
    const u = (ax * dy - ay * dx) / det
    if (k > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, k)
  })
  return Number.isFinite(best) ? best : 1
}
