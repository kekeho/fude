import { getBookLang } from '../i18n'

/** 数式の読み方。正確さより、耳で追えることを優先する。 */
interface Words {
  names: Record<string, string>
  signs: Record<string, string>
  /** 分数、根、累乗、囲みや参照のつなぎ方。 */
  over: (top: string, bottom: string) => string
  root: (x: string) => string
  power: (x: string) => string
  prime: string
  comma: string
  and: string
  stop: string
}

const JA: Words = {
  names: {
    alpha: 'アルファ', beta: 'ベータ', gamma: 'ガンマ', Gamma: 'ガンマ', delta: 'デルタ', Delta: 'デルタ', epsilon: 'イプシロン', varepsilon: 'イプシロン',
    zeta: 'ゼータ', eta: 'イータ', theta: 'シータ', Theta: 'シータ', iota: 'イオタ', kappa: 'カッパ', lambda: 'ラムダ', Lambda: 'ラムダ', mu: 'ミュー', nu: 'ニュー',
    xi: 'クサイ', Xi: 'クサイ', pi: 'パイ', Pi: 'パイ', rho: 'ロー', sigma: 'シグマ', Sigma: 'シグマ', tau: 'タウ', phi: 'ファイ', varphi: 'ファイ', Phi: 'ファイ',
    chi: 'カイ', psi: 'プサイ', Psi: 'プサイ', omega: 'オメガ', Omega: 'オメガ',
    to: '矢印', rightarrow: '矢印', gets: '左矢印', leftarrow: '左矢印', mapsto: '写像', Rightarrow: 'ならば', implies: 'ならば', Leftrightarrow: '同値', iff: '同値',
    le: '小なりイコール', leq: '小なりイコール', ge: '大なりイコール', geq: '大なりイコール', ne: 'ノットイコール', neq: 'ノットイコール', equiv: '合同', approx: 'ほぼ等しい', prec: '先行', sim: 'チルダ',
    times: 'かける', cdot: 'かける', div: '割る', pm: 'プラスマイナス', cup: '和集合', cap: '共通部分', setminus: '引く', subseteq: '部分集合', subset: '部分集合', in: '属する', notin: '属さない', emptyset: '空集合',
    forall: 'すべての', exists: '存在する', land: 'かつ', wedge: 'かつ', lor: 'または', vee: 'または', lnot: 'でない', neg: 'でない', parallel: '並行', bot: 'ボトム', top: 'トップ',
    max: 'マックス', min: 'ミン', log: 'ログ', ln: 'ログ', sum: 'シグマ', prod: 'パイ', lim: 'リミット', infty: '無限大', ldots: 'てんてんてん', dots: 'てんてんてん', cdots: 'てんてんてん', mid: '',
  },
  signs: { '=': 'イコール', '<': '小なり', '>': '大なり', '+': 'プラス', '-': 'マイナス', '*': 'かける', '/': 'スラッシュ', "'": 'ダッシュ', '|': '', '!': 'の階乗' },
  over: (top, bottom) => `${bottom} 分の ${top}`,
  root: (x) => `ルート ${x}`,
  power: (x) => `の ${x} 乗`,
  prime: 'ダッシュ',
  comma: '、',
  and: 'と',
  stop: '。',
}

const EN: Words = {
  names: {
    varepsilon: 'epsilon', varphi: 'phi',
    to: 'to', rightarrow: 'to', gets: 'from', leftarrow: 'from', mapsto: 'maps to', Rightarrow: 'implies', implies: 'implies', Leftrightarrow: 'if and only if', iff: 'if and only if',
    le: 'is at most', leq: 'is at most', ge: 'is at least', geq: 'is at least', ne: 'is not equal to', neq: 'is not equal to', equiv: 'is equivalent to', approx: 'is about', prec: 'precedes', sim: 'tilde',
    times: 'times', cdot: 'times', div: 'divided by', pm: 'plus or minus', cup: 'union', cap: 'intersection', setminus: 'minus', subseteq: 'is a subset of', subset: 'is a subset of', in: 'in', notin: 'not in', emptyset: 'the empty set',
    forall: 'for all', exists: 'there exists', land: 'and', wedge: 'and', lor: 'or', vee: 'or', lnot: 'not', neg: 'not', parallel: 'is concurrent with', bot: 'bottom', top: 'top',
    max: 'max', min: 'min', log: 'log', ln: 'log', sum: 'the sum', prod: 'the product', lim: 'the limit', infty: 'infinity', ldots: 'and so on', dots: 'and so on', cdots: 'and so on', mid: 'such that',
  },
  signs: { '=': 'equals', '<': 'is less than', '>': 'is greater than', '+': 'plus', '-': 'minus', '*': 'times', '/': 'over', "'": 'prime', '|': '', '!': 'factorial' },
  over: (top, bottom) => `${top} over ${bottom}`,
  root: (x) => `the square root of ${x}`,
  power: (x) => (x === '2' ? 'squared' : `to the ${x}`),
  prime: 'prime',
  comma: ', ',
  and: ' and ',
  stop: '.',
}

export const words = (): Words => (getBookLang() === 'ja' ? JA : EN)
