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

/** 相互参照の種類。接頭辞は Quarto の決まり。使うときに、本の言語に直す。 */
export const REF_KINDS: Record<string, string> = {
  thm: '定理',
  lem: '補題',
  cor: '系',
  prp: '命題',
  cnj: '予想',
  def: '定義',
  exm: '例',
  exr: '演習',
  sol: '解答',
  rem: '注意|所見',
  alg: 'アルゴリズム',
  fig: '図',
  tbl: '表',
  eq: '式',
  sec: '節',
  lst: 'コード|番号付き',
}

const DIV_CLASSES: Record<string, string> = {
  tofirst: '1周目への案内',
  tosecond: '2周目への案内',
  plan: '章の構成案',
  memo: '構想メモ',
  todo: '未決事項',
  proof: '証明',
  remark: '注意|所見',
  solution: '解答',
  'callout-note': '補足',
  'callout-tip': 'ヒント',
  'callout-warning': '注意',
  'callout-important': '重要',
  'callout-caution': '警告',
}

export const refKind = (key: string): string | null => {
  const m = /^([a-z]+)-./.exec(key)
  return (m && REF_KINDS[m[1]] && inBook(REF_KINDS[m[1]])) || null
}

/** `:::` の囲みの見出し。 */
export function divLabel(raw: string): { kind: string; name: string; id: string | null } {
  const { id, classes, values } = parseAttrs(raw)
  const prefix = id && /^([a-z]+)-/.exec(id)?.[1]
  if (prefix && REF_KINDS[prefix]) return { kind: prefix, name: inBook(REF_KINDS[prefix]), id }
  // 題の付いた囲みは、本に載るのと同じ題で見せる。
  if (values.title && classes.some((c) => c.startsWith('callout-'))) return { kind: 'callout', name: values.title, id }
  for (const c of classes) if (DIV_CLASSES[c]) return { kind: /^(plan|memo|todo)$/.test(c) ? 'other' : c.replace(/^callout-.*/, 'callout'), name: /^(plan|memo|todo)$/.test(c) ? t(DIV_CLASSES[c]) : inBook(DIV_CLASSES[c]), id }
  return { kind: 'other', name: classes[0] ?? id ?? t('ブロック'), id }
}
