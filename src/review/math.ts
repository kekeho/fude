import katex from 'katex'
import type { Macros } from '../qmd/macros'
import { t } from '../i18n'

const known = new Map<string, string | null>()

/** KaTeX の言い分と、書き手に見せる言葉。 */
const SURE: [RegExp, () => string][] = [
  [/Double (sub|super)script/, () => t('数式の中で、添字が2つ続いています。a_{b_c} のように、波括弧でまとめてください。')],
  [/got '&'/, () => t('数式の中の & は、aligned などの環境の中でだけ使えます。')],
  [/(expected|got) '\}'/, () => t('数式の中で、波括弧の数が合っていません。')],
]

/**
 * 書き出すと必ず失敗する式なら、その理由。
 * 知らない命令や環境は言わない。本人が組み込んだ TeX の部品かもしれないため。
 */
export function mathTrouble(tex: string, macros: Macros = {}): string | null {
  if (!tex.trim()) return null
  const hit = known.get(tex)
  if (hit !== undefined) return hit
  let said: string | null = null
  try {
    katex.renderToString(tex, { throwOnError: true, strict: false, displayMode: true, macros: { ...macros } })
  } catch (e) {
    const why = String((e as Error).message)
    said = SURE.find(([sign]) => sign.test(why))?.[1]() ?? null
  }
  // 書いている途中の式が次々にたまるので、増えすぎたら捨てる。
  if (known.size > 50_000) known.clear()
  known.set(tex, said)
  return said
}
