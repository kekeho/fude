import { inBook, t } from '../i18n'

/** Quarto / pandoc の属性 `{#id .class key="value"}`。中身は原文のまま持ち回り、読むだけに使う。 */
export interface Attrs {
  id: string | null
  classes: string[]
  values: Record<string, string>
}

/** 本には出ない、HTML のコメントだけのブロック。ほかの道具が付けた目印や、書き手の覚え書き。 */
export const isComment = (text: string) => /^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/.test(text)

/** ラベルを外した属性。`{#sec-a .unnumbered}` は `{.unnumbered}`、`{#sec-a}` は空。 */
export function dropLabel(raw: string): string {
  const out = raw.replace(/(^|[\s{])#[^\s}]+\s*/, '$1')
  return /^[\s{}]*$/.test(out) ? '' : out
}

export function parseAttrs(raw: string): Attrs {
  const body = raw.trim().replace(/^\{([\s\S]*)\}$/, '$1')
  const out: Attrs = { id: null, classes: [], values: {} }
  const bare = raw.trim()
  if (bare && !bare.startsWith('{')) {
    out.classes.push(bare)
    return out
  }
  for (const m of body.matchAll(/#([^\s}]+)|\.([^\s}]+)|([\w:-]+)=(?:"([^"]*)"|'([^']*)'|([^\s}]+))|(-)(?=\s|$)/g)) {
    if (m[1]) out.id ??= m[1]
    else if (m[2]) out.classes.push(m[2])
    else if (m[3]) out.values[m[3]] = m[4] ?? m[5] ?? m[6] ?? ''
    else if (m[7]) out.classes.push('unnumbered')
  }
  return out
}

/** 相互参照の種類。接頭辞は Quarto の決まり。使うときに、本の言語に直す。囲みの名前は、Quarto が本に印刷するものに合わせる。 */
export const REF_KINDS: Record<string, string> = {
  thm: '定理',
  lem: '補題',
  cor: '系',
  prp: '命題',
  cnj: '予想',
  def: '定義',
  exm: '例',
  exr: '練習',
  sol: '解答',
  rem: '注釈|所見',
  alg: 'アルゴリズム',
  fig: '図',
  tbl: '表',
  eq: '式',
  sec: '節',
  lst: 'コード|番号付き',
  nte: 'ノート',
  tip: 'ヒント',
  wrn: '警告',
  imp: '重要',
  cau: '注意',
}

/** 定理のように、ラベルの接頭辞だけで種類が決まる囲み。 */
const THEOREMS = ['def', 'thm', 'lem', 'cor', 'prp', 'cnj', 'exm', 'exr', 'sol', 'rem']
/** クラスで種類が決まる囲みと、そのラベルの接頭辞。証明などには番号が付かず、参照できないので、接頭辞がない。 */
const CLASSED: Record<string, string | null> = {
  proof: null,
  remark: null,
  solution: null,
  'callout-note': 'nte',
  'callout-tip': 'tip',
  'callout-warning': 'wrn',
  'callout-important': 'imp',
  'callout-caution': 'cau',
}
const CALLOUTS = new Set(Object.values(CLASSED))

const DIV_CLASSES: Record<string, string> = {
  tofirst: '1周目への案内',
  tosecond: '2周目への案内',
  plan: '章の構成案',
  memo: '構想メモ',
  todo: '未決事項',
  proof: '証明',
  remark: '注釈|所見',
  solution: '解答',
  'callout-note': 'ノート',
  'callout-tip': 'ヒント',
  'callout-warning': '警告',
  'callout-important': '重要',
  'callout-caution': '注意',
}

export const refKind = (key: string): string | null => {
  const m = /^([a-z]+)-./.exec(key)
  return (m && REF_KINDS[m[1]] && inBook(REF_KINDS[m[1]])) || null
}

/** `:::` の囲みの見出し。 */
export function divLabel(raw: string): { kind: string; name: string; id: string | null } {
  const { id, classes, values } = parseAttrs(raw)
  const prefix = id && /^([a-z]+)-/.exec(id)?.[1]
  if (prefix && REF_KINDS[prefix] && !CALLOUTS.has(prefix)) return { kind: prefix, name: inBook(REF_KINDS[prefix]), id }
  // 題の付いた囲みは、本に載るのと同じ題で見せる。
  if (values.title && classes.some((c) => c.startsWith('callout-'))) return { kind: 'callout', name: values.title, id }
  for (const c of classes) if (DIV_CLASSES[c]) return { kind: /^(plan|memo|todo)$/.test(c) ? 'other' : c.replace(/^callout-.*/, 'callout'), name: /^(plan|memo|todo)$/.test(c) ? t(DIV_CLASSES[c]) : inBook(DIV_CLASSES[c]), id }
  return { kind: 'other', name: classes[0] ?? id ?? t('ブロック'), id }
}

export const isBlockType = (key: string) => THEOREMS.includes(key) || key in CLASSED
/** 種類の名前。`t` か `inBook` に渡す。 */
export const typeName = (key: string) => REF_KINDS[key] ?? DIV_CLASSES[key]
/** 番号が付いて、`@` で参照できる種類か。 */
export const isNumbered = (key: string) => THEOREMS.includes(key) || !!CLASSED[key]
/** 種類を表す接頭辞を除いた、ラベルの名前。`thm-flp` は `flp`。ほかの付け方のラベルは null。 */
function bareName(label: string): string | null {
  const m = /^([a-z]+)-(.*)$/.exec(label)
  return m && (THEOREMS.includes(m[1]) || CALLOUTS.has(m[1]) || CLASSED[m[1]] === null) ? m[2] : null
}

/** 案内などの参照先（`to=`）を替える。ほかの属性の値に、同じ文字が入っていても触らない。 */
export const retarget = (raw: string, from: string, to: string) =>
  raw.replace(/([\w:-]+)=("[^"]*"|'[^']*'|[^\s}]+)/g, (all, name: string, value: string) => (name === 'to' && value.replace(/^(["'])(.*)\1$/, '$2') === from ? `to=${value.replace(from, () => to)}` : all))

/** 接頭辞だけで、名前がまだないラベル（`{#thm-}`）か。 */
export const isUnnamed = (raw: string) => /^[a-z]+-$/.test(parseAttrs(raw).id ?? '')

/** 囲みの種類。図の囲みや段組みのように、種類を替えると意味がなくなるものは null。 */
export function blockType(raw: string): string | null {
  // 引用符の中の波括弧は、値の文字。
  if (!/^\s*(\{[^{}]*\}|[^\s{}]+)\s*$/.test(raw.replace(/=(?:"[^"]*"|'[^']*')/g, '='))) return null
  const { id, classes } = parseAttrs(raw)
  const prefix = id && /^([a-z]+)-/.exec(id)?.[1]
  if (prefix && THEOREMS.includes(prefix)) return prefix
  if (prefix && REF_KINDS[prefix] && !CALLOUTS.has(prefix)) return null
  return classes.find((c) => c in CLASSED) ?? null
}

/**
 * 囲みの種類を替えた属性。題とほかの属性は残し、ラベルは接頭辞だけを替える。
 * `taken` のラベルは避けて、`-2` などを付ける。`was` は、番号の付かない種類にする前のラベル。
 */
export function retype(raw: string, key: string, taken: (label: string) => boolean = () => false, was = parseAttrs(raw).id): string {
  const body = raw.trim().startsWith('{') ? raw.trim().slice(1, -1) : raw.trim() && `.${raw.trim()}`
  const { id, values } = parseAttrs(raw)
  const name = was && bareName(was)
  let label = was
  if (THEOREMS.includes(key)) label = `${key}-${name ?? was ?? ''}`
  else if (name === '') label = null
  else if (name !== null) label = `${CLASSED[key] ?? key}-${name}`
  if (label && label !== id && !label.endsWith('-')) for (let n = 2, base = label; taken(label); n++) label = `${base}-${n}`

  // 題は、ノートなどでは title、定理や証明では name に書く。
  const [from, to] = key.startsWith('callout-') ? ['name', 'title'] : ['title', 'name']
  const rest = (body.match(/[\w:-]+=(?:"[^"]*"|'[^']*'|\S+)|\S+/g) ?? [])
    .filter((x) => x !== `#${id}` && !(x.startsWith('.') && x.slice(1) in CLASSED))
    .map((x) => (x.startsWith(`${from}=`) && values[to] === undefined ? to + x.slice(from.length) : x))
  return `{${[...(label ? [`#${label}`] : []), ...(key in CLASSED ? [`.${key}`] : []), ...rest].join(' ')}}`
}

/** 図や表が二段組で2段にまたがる指定（`fig-env="figure*"` / `tbl-env="table*"` / `column=page`）を持つか。 */
export function isTwoCol(raw: string, kind: 'fig' | 'tbl'): boolean {
  const { values } = parseAttrs(raw)
  const env = values[`${kind}-env`]
  return env === `${kind === 'fig' ? 'figure' : 'table'}*` || values.column === 'page'
}

/** 図や表の属性に、1段／2段通しの指定を付け外しする。ほかの属性（ラベルや幅など）は残す。 */
export function setTwoCol(raw: string, kind: 'fig' | 'tbl', wide: boolean): string {
  const key = `${kind}-env`
  const env = `${kind === 'fig' ? 'figure' : 'table'}*`
  const trimmed = raw.trim()
  const body = trimmed.startsWith('{') && trimmed.endsWith('}') ? trimmed.slice(1, -1).trim() : trimmed
  const tokens = (body.match(/[\w:-]+=(?:"[^"]*"|'[^']*'|\S+)|\S+/g) ?? []).filter((x) => !x.startsWith(`${key}=`) && x !== 'column=page' && x !== 'column="page"')
  if (wide) tokens.push(`${key}="${env}"`)
  return tokens.length ? `{${tokens.join(' ')}}` : ''
}

/** 表の説明行（`: 説明 {#tbl-name}`）に2段通し指定があるか。 */
export function isTableTwoCol(captionText: string): boolean {
  const m = /\{([^{}]*)\}\s*$/.exec(captionText.trim())
  return !!m && isTwoCol(`{${m[1]}}`, 'tbl')
}

/** 表の説明行（`: 説明 {#tbl-name}`）の1段／2段通し指定を切り替える。 */
export function setTableTwoCol(captionText: string, wide: boolean): string {
  const trimmed = captionText.trimEnd()
  const m = /\s*\{([^{}]*)\}\s*$/.exec(trimmed)
  const head = m ? trimmed.slice(0, m.index) : trimmed
  const next = setTwoCol(m ? `{${m[1]}}` : '', 'tbl', wide)
  return next ? `${head} ${next}` : head
}
