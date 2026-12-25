import type { CoverTools } from './backend'

/** ブラウザからは書体の形を読めない。1文字を1つの四角で表す。 */
export const blocks: CoverTools = {
  fonts: async () => [
    { family: 'Hiragino Mincho ProN', name: 'ヒラギノ明朝 ProN', weights: [300, 600], italic: false, japanese: true },
    { family: 'Hiragino Sans', name: 'ヒラギノ角ゴシック', weights: [300, 400, 500, 600, 700, 800], italic: false, japanese: true },
    { family: 'Helvetica', name: 'Helvetica', weights: [400, 700], italic: true, japanese: false },
  ],
  shape: async (lines, { vertical }) =>
    lines.map((line) =>
      [...line].map((c) => {
        const w = c.charCodeAt(0) < 0x2000 ? 0.5 : 1
        if (c === ' ' || c === '　') return { d: '', adv: w }
        return { d: vertical ? `M-0.42 0.08L0.42 0.08L0.42 0.92L-0.42 0.92Z` : `M0.06 -0.8L${w - 0.06} -0.8L${w - 0.06} 0.08L0.06 0.08Z`, adv: vertical ? 1 : w }
      }),
    ),
  outlined: async (svg) => svg,
  export: async () => {},
}
