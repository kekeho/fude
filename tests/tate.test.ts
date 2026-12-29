// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { qmdHtml } from '../src/editor/render'
import { upright } from '../src/tate'

/** 立てたところを〈〉で囲んだ、本文の文字。 */
function said(qmd: string): string {
  const box = document.createElement('div')
  box.innerHTML = upright(qmdHtml(qmd))
  box.querySelectorAll('.katex-mathml').forEach((e) => e.remove())
  box.querySelectorAll('.tcy').forEach((e) => (e.textContent = `〈${e.textContent}〉`))
  return box.textContent!.trim()
}

describe('縦書きの表示で、立てるものと倒すもの（ja-story.lua と同じ決まり）', () => {
  it('短い数字と記号を立てる', () => {
    expect(said('もう12時の3階で、えっ!?と言う。')).toBe('もう〈12〉時の〈3〉階で、えっ〈!?〉と言う。')
    expect(said('最大で8.6秒、約 50 個')).toBe('最大で〈8.6〉秒、約 〈50〉 個')
  })
  it('1字だけの欧字と、1字だけの数式も立てる', () => {
    expect(said('ρとx軸とTシャツ')).toBe('〈ρ〉と〈x〉軸と〈T〉シャツ')
    expect(said('最大で$\\rho$のとき、$n$ 個を**$e$**とする')).toBe('最大で〈ρ〉のとき、〈n〉 個を〈e〉とする')
  })
  it('桁の多い数、時刻、欧文の単語、英文の中の字、長い式には触らない', () => {
    for (const s of ['2026年に12.5冊、10:30にA4の紙を100円で、I am 20 now と。', '3 apples、I\'m a cat、NTPは']) expect(said(s)).not.toContain('〈')
    expect(upright(qmdHtml('H~2~Oは$2\\rho\\tau$と$x_1$'))).not.toContain('tcy')
  })
  it('倒したままの式は、字の前に余白を空けない', () => {
    const box = document.createElement('div')
    box.innerHTML = upright(qmdHtml('最大で$2\\rho\\tau$秒'))
    const empty = [...box.querySelectorAll('.katex-html [style]')].filter((e) => !e.textContent)
    expect(empty.length).toBeGreaterThan(0)
    for (const e of empty) expect(e.getAttribute('style')).not.toMatch(/(^|;)\s*height:/)
  })
  it('添え字やプライムの付いた式でも、前の余白を詰め、位置合わせの要素は残す', () => {
    const box = document.createElement('div')
    box.innerHTML = upright(qmdHtml('値は$x_1$と$e\'$と$x_1 + y_2$です'))
    const struts = [...box.querySelectorAll('.katex-html .katex-strut')]
    expect(struts.length).toBeGreaterThanOrEqual(4)
    for (const e of struts) {
      expect(e.getAttribute('style')).not.toMatch(/(^|;)\s*height:/)
      expect(e.getAttribute('style')).toMatch(/(^|;)\s*block-size:/)
    }
    const pstruts = [...box.querySelectorAll('.katex-html .vlist-t .pstrut')]
    expect(pstruts.length).toBeGreaterThan(0)
    for (const e of pstruts) expect(e.getAttribute('style')).toMatch(/(^|;)\s*height:/)
  })
})
