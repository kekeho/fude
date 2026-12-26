import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Quarto の代わりに、書き出す形式だけを答えるものを置いて、フィルターを Pandoc で動かす。
 * macOS の UTF-8 ロケールでは Lua の %w や %s が日本語のバイトにも一致するので、そのロケールに固定する。
 */
function run(filter: string, format: 'latex' | 'epub' | 'html', markdown: string, args: string[] = []): string {
  const wrap = join(mkdtempSync(join(tmpdir(), 'fude-')), 'wrap.lua')
  writeFileSync(wrap, `quarto = { doc = { is_format = function(f) return f == '${format}' end, include_text = function() end } }\ndofile(${JSON.stringify(resolve(`src/${filter}`))})\n`)
  return execFileSync('pandoc', ['-f', 'markdown', '-t', format === 'latex' ? 'latex' : 'html', '--wrap=none', '--lua-filter', wrap, ...args], { input: markdown, encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }).trim()
}
const latex = (markdown: string, pdf = true) => run('ja-refs.lua', pdf ? 'latex' : 'html', markdown)

describe('日本語の PDF の「……」と「――」', () => {
  it('点は和文の字に、線はつながった1本にする', () => {
    expect(latex('「……もう」')).toBe('「\\wadots{}\\wadots{}もう」')
    expect(latex('栞は――声を')).toBe('栞は\\mbox{\\wabar\\walap\\wabar\\walap\\wabar}声を')
    expect(latex('栞は――――声を').match(/\\wabar/g)).toHaveLength(7)
    expect(latex('ええ――')).toMatch(/^ええ\\mbox\{.*\}$/)
    // 「—」（U+2014）を2つ続ける書き方も、同じ線にする
    expect(latex('栞は\u2014\u2014声を')).toBe(latex('栞は――声を'))
  })
  it('英文の中の … と — は変えない', () => {
    expect(latex('She said… and left\u2014quietly.')).toBe('She said\\ldots{} and left---quietly.')
    expect(latex('範囲は A\u2014B とする')).toContain('A---B')
  })
  it('PDF でなければ、原稿の文字のまま', () => {
    expect(latex('「……もう――」', false)).not.toContain('wa')
  })
})

describe('縦書きの本の、短い数字と「!?」', () => {
  const tate = '---\nclassoption: [book, tate]\npage-progression-direction: rtl\n---\n\n'
  const story = (text: string, format: 'latex' | 'epub' = 'latex') => run('ja-story.lua', format, text)
  it('和文に接した短い数字と記号を、横に倒さず並べる', () => {
    expect(story(`${tate}もう12時の3階で、えっ!?と言う。`)).toContain('もう\\tatechuyoko{12}時の\\tatechuyoko{3}階で、えっ\\tatechuyoko{!?}と言う。')
    expect(story(`${tate}もう12時`, 'epub')).toContain('もう<span class="tcy">12</span>時')
    expect(story(`${tate}最大で8.6秒、約 50 個`)).toContain('最大で\\tatechuyoko{\\fudenarrow{8.6}}秒、約 \\tatechuyoko{50} 個')
  })
  it('1字だけの欧字と、1字だけの数式も立てる', () => {
    expect(story(`${tate}ρとx軸とTシャツ`)).toContain('\\tatechuyoko{ρ}と\\tatechuyoko{x}軸と\\tatechuyoko{T}シャツ')
    expect(story(`${tate}最大で$\\rho$のとき、$n$ 個`)).toContain('最大で\\tatechuyoko{\\(\\rho\\)}のとき、\\tatechuyoko{\\(n\\)} 個')
    expect(story(`${tate}最大で$\\rho$、$\\mathbf{v}$は`, 'epub')).toContain('最大で<i class="tcy">ρ</i>、<b class="tcy">v</b>は')
  })
  it('桁の多い数、時刻、欧文の単語、英文の中の字、長い式には触らない', () => {
    expect(story(`${tate}2026年に12.5冊、10:30にA4の紙を100円で、I am 20 now と。`)).not.toContain('tatechuyoko')
    expect(story(`${tate}3 apples、I'm a cat、H~2~OとNTPは$2\\rho\\tau$と$x_1$`)).not.toContain('tatechuyoko')
  })
  it('見出しの立てた数字や記号は、PDF のしおり（\\texorpdfstring）でも落ちない', () => {
    const out = story(`${tate}# 第1章 12時の8.6秒と!?と$x$軸`)
    expect(out).toContain('\\texorpdfstring{第\\tatechuyoko{1}章 \\tatechuyoko{12}時の\\tatechuyoko{\\fudenarrow{8.6}}秒と\\tatechuyoko{!?}と\\tatechuyoko{\\(x\\)}軸}{第1章 12時の8.6秒と!?とx軸}')
  })
  it('横書きの本では、何もしない', () => {
    expect(story('もう12時')).not.toContain('tatechuyoko')
    expect(story('もう12時', 'epub')).not.toContain('tcy')
  })
})

describe('ルビ', () => {
  it('読みが「だ」で終わっても、文字を壊さない', () => {
    expect(run('qmd/fude-ruby.lua', 'latex', '[肌]{ruby="はだ"}')).toBe('\\fuderuby{肌}{はだ}')
  })
})

describe('英語の小説の場面転換', () => {
  it('区切り線を3つの星にし、次の段落は字下げしない', () => {
    const out = run('en-story.lua', 'latex', 'One.\n\n---\n\nTwo.\n\nThree.')
    expect(out).toContain('*\\quad *\\quad *')
    expect(out).toContain('\\noindent Two.')
    expect(out).not.toContain('\\noindent Three.')
    expect(out).not.toContain('rule')
  })
})
