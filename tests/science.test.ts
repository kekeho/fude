import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mathHtml, renderTableHtml } from '../src/editor/render'
import { INLINE_INSERTS, INSERTS } from '../src/editor/extensions'
import { normalizeLatex } from '../src/intake'
import { PICTURES } from '../src/platform/files'
import { Project } from '../src/project'
import { expandScienceMath, exportUnsafeCommands, SCIENCE_FILES, scienceReason, usesScience } from '../src/qmd/science'
import { addTableNote, EMPTY_TABLE, mergeDown, mergeRight, readTable, removeTableNote, setCell, unmerge, updateTableNote, writeTable } from '../src/qmd/table'
import { mathTrouble } from '../src/review/math'
import { checkRefs } from '../src/review/refs'
import { readSymbols, symbolConflicts, SYMBOLS_FILE, symbolsMarkdown, writeSymbols } from '../src/review/symbols'
import { checkUnitProblems } from '../src/review/units'
import { buildTexBundle } from '../src/texExport'
import { parse } from '../src/qmd/parse'
import { schema } from '../src/editor/schema'
import { memory } from './helpers'

function runScience(format: 'latex' | 'epub' | 'html' | 'docx', markdown: string): string {
  const wrap = join(mkdtempSync(join(tmpdir(), 'fude-sci-')), 'wrap.lua')
  writeFileSync(wrap, `quarto = { doc = { is_format = function(f) return f == '${format}' end, include_text = function() end } }\ndofile(${JSON.stringify(resolve('src/qmd/fude-science.lua'))})\n`)
  const target = format === 'latex' ? 'latex' : format === 'epub' ? 'html' : format
  const extra = format === 'epub' ? ['--mathml'] : []
  if (format === 'docx') {
    const outDocx = join(mkdtempSync(join(tmpdir(), 'fude-docx-')), 'out.docx')
    execFileSync('pandoc', ['-f', 'markdown', '-t', 'docx', '--lua-filter', wrap, '-o', outDocx], { input: markdown, encoding: 'utf8' })
    return execFileSync('unzip', ['-p', outDocx, 'word/document.xml'], { encoding: 'utf8' })
  }
  return execFileSync('pandoc', ['-f', 'markdown', '-t', target, '--wrap=none', '--lua-filter', wrap, ...extra], { input: markdown, encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }).trim()
}

describe('化学式（\\ce, \\pu）の表示と書き出し (#35)', () => {
  it('KaTeX で \\ce と \\pu が壊れずに表示される', () => {
    const ce = mathHtml('\\ce{2H2 + O2 -> 2H2O}', false)
    expect(ce).not.toContain('class="broken"')
    expect(ce).toContain('katex')

    const pu = mathHtml('\\pu{123 kJ/mol}', true)
    expect(pu).not.toContain('class="broken"')
    expect(pu).toContain('katex')
  })

  it('EPUB (MathML) で \\ce と \\pu が変換エラーにならず MathML になる', () => {
    const out = runScience('epub', '$\\ce{2H2 + O2 -> 2H2O}$ と $\\ce{SO4^2-}$ と $\\ce{A ->[\\text{cat}] B}$ と $\\pu{6.02e23 mol-1}$')
    expect(out).toContain('<math')
    expect(out).not.toContain('\\ce')
    expect(out).not.toContain('\\pu')
  })

  it('Word (docx) で \\ce が数式オブジェクト (m:oMath) になる', () => {
    const xml = runScience('docx', '$$\\ce{2H2 + O2 -> 2H2O}$$')
    expect(xml).toContain('m:oMath')
    expect(xml).not.toContain('\\ce')
  })

  it('LaTeX では \\ce をそのまま残す', () => {
    const out = runScience('latex', '$\\ce{H2O}$')
    expect(out).toContain('\\ce{H2O}')
  })
})

describe('単位・微分・ブラケットの表示と書き出し (#36)', () => {
  it('KaTeX で \\qty, \\SI, \\unit, \\dv, \\pdv, \\bra, \\ket, \\braket, \\degree が表示される', () => {
    for (const tex of [
      '\\qty{9.8}{\\meter\\per\\second\\squared}',
      '\\SI{300}{\\kelvin}',
      '\\unit{\\kilogram\\meter\\per\\second}',
      '\\num{6.02e23}',
      '\\dv{f}{x}',
      '\\dv[2]{y}{t}',
      '\\pdv{u}{x}{y}',
      '\\bra{\\psi}',
      '\\ket{\\phi}',
      '\\braket{\\phi|\\psi}',
      '90\\degree',
    ]) {
      const html = mathHtml(tex, false)
      expect(html, tex).not.toContain('class="broken"')
      expect(html, tex).toContain('katex')
    }
  })

  it('本で定義した同名のマクロがあれば上書き展開しない', () => {
    expect(expandScienceMath('\\dv{x}', { '\\dv': '\\mathrm{D}#1' })).toBe('\\dv{x}')
  })

  it('EPUB (MathML) で単位・微分・ブラケット・度がすべて MathML に変換される', () => {
    const md = '$\\qty{9.8}{\\meter\\per\\second}$ $\\dv{f}{x}$ $\\pdv{u}{t}$ $\\bra{\\psi}$ $\\braket{\\phi|\\psi}$ $90\\degree$'
    const out = runScience('epub', md)
    expect(out).toContain('<math')
    for (const cmd of ['\\qty', '\\dv', '\\pdv', '\\bra', '\\braket', '\\degree']) {
      expect(out).not.toContain(cmd)
    }
  })

  it('Word (docx) でも数式オブジェクトになる', () => {
    const xml = runScience('docx', '$\\braket{\\phi|\\psi}$ and $\\dv{f}{x}$ and $\\qty{9.8}{\\meter\\per\\second}$')
    expect(xml).toContain('m:oMath')
    expect(xml).not.toContain('\\braket')
    expect(xml).not.toContain('\\dv')
  })

  it('書き出しで出ない命令を校正の折りたたみ警告 (minor, kind: export) で知らせる', async () => {
    expect(exportUnsafeCommands('\\oiint_S \\vec{E}\\cdot d\\vec{S}')).toEqual(['\\oiint'])
    // PDF 専用の著者で赤バッジを点けないよう、mathTrouble 自体は null を返す。
    expect(mathTrouble('\\oiint_S dS')).toBeNull()
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [index.qmd]\n',
      'index.qmd': '# テスト\n\n電束は $\\oiint_S dS$。\n',
    })
    const p = await Project.open(m.backend, m.info)
    const problems = await checkRefs(p)
    const exp = problems.find((x) => x.kind === 'export')
    expect(exp?.minor).toBe(true)
    expect(exp?.message).toContain('\\oiint')
  })

  it('usesScience と scienceReason がコードブロックを除外して判定する', () => {
    expect(usesScience('水は $\\ce{H2O}$ である')).toBe(true)
    expect(scienceReason('水は $\\ce{H2O}$ である')).toBe('chem')
    expect(usesScience('$\\qty{9.8}{\\meter\\per\\second}$')).toBe(true)
    expect(usesScience('$\\braket{\\phi|\\psi}$')).toBe(true)
    expect(scienceReason('![グラフ](figures/plot.pdf)')).toBe('pdf')
    expect(scienceReason('<table><tr><th colspan="2">A</th></tr></table>')).toBe('table')
    expect(usesScience('$E = mc^2$')).toBe(false)
    // コードブロックやインラインコード内の解説は発火しない
    expect(usesScience('```tex\n\\ce{H2O}\n```\n\n`\\qty{9.8}{m/s}`')).toBe(false)
  })
})

describe('LaTeX 取り込みの正規化 (#41)', () => {
  it('ラベル・参照・equation 環境を Quarto の書き方に直す', () => {
    const src = '![図](a.png){#fig:wave}\n\n式 \\eqref{eq:e} と図 \\ref{fig:wave}。\n\n$$\\begin{equation}\nE = mc^2 \\label{eq:e}\n\\end{equation}$$\n\n\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}'
    const { text, notes } = normalizeLatex(src)
    expect(text).toContain('{#fig-wave}')
    expect(text).toContain('@eq-e')
    expect(text).toContain('@fig-wave')
    expect(text).toContain('$$\nE = mc^2\n$$ {#eq-e}')
    expect(text).toContain('\\begin{tikzpicture}')
    expect(notes).toHaveLength(1)
    expect(notes[0].body).toContain('tikzpicture')
  })
})

describe('PDF の図 (#42)', () => {
  it('PICTURES に PDF が含まれている', () => {
    expect(PICTURES).toContain('application/pdf')
    expect(PICTURES).toContain('.pdf')
  })

  it('EPUB 書き出し時に同名の PNG があれば PDF を差し替え、LaTeX では PDF のまま残す', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fude-pdf-fig-'))
    const pdfPath = join(dir, 'plot.pdf')
    const pngPath = join(dir, 'plot.png')
    writeFileSync(pdfPath, '%PDF-1.4')
    writeFileSync(pngPath, 'PNG')
    const epub = runScience('epub', `![結果](${pdfPath})`)
    expect(epub).toContain('plot.png')
    const tex = runScience('latex', `![結果](${pdfPath})`)
    expect(tex).toContain('plot.pdf')
  })
})

describe('セルの結合と表の注 (#43)', () => {
  it('結合のない表は従来のパイプ表のまま、結合や注があると HTML 表になり読み戻せる', () => {
    let t = setCell(EMPTY_TABLE, 0, 0, '物質')
    t = setCell(t, 0, 1, '沸点')
    t = setCell(t, 0, 2, '融点')
    t = setCell(t, 1, 0, '水')
    t = setCell(t, 1, 1, '100')
    t = setCell(t, 1, 2, '0')
    expect(writeTable(t).startsWith('|')).toBe(true)

    const merged = mergeRight(t, 0, 1)
    const html = writeTable(merged)
    expect(html).toContain('colspan="2"')
    const back = readTable(html)
    expect(back).not.toBeNull()
    expect(back!.spans).toEqual({ '0,1': { col: 2 } })

    const down = mergeDown(back!, 1, 0)
    expect(writeTable(down)).toContain('rowspan="2"')

    const noted = addTableNote(down, 1, 1, '1 atm での値')
    const edited = updateTableNote(noted, 0, '標準圧力での値')
    const notedHtml = writeTable(edited)
    expect(notedHtml).toContain('<sup>a</sup>')
    expect(notedHtml).toContain('標準圧力での値')
    expect(notedHtml).toContain('class="table-notes"')
    const backNoted = readTable(notedHtml)
    expect(backNoted!.notes).toEqual([{ mark: 'a', text: '標準圧力での値' }])

    // 画面描画用 HTML に data-row / data-col / colspan / rowspan / table-note-mark が付く
    const screen = renderTableHtml(backNoted!)
    expect(screen).toContain('data-row="0" data-col="1" colspan="2"')
    expect(screen).toContain('data-row="1" data-col="0" rowspan="2"')
    expect(screen).toContain('<sup class="table-note-mark">a</sup>')
    expect(screen).toContain('<div class="table-notes">')

    // 注を削除するとセル内の印も取り除かれる
    const cleared = removeTableNote(backNoted!, 0)
    expect(cleared.notes).toBeUndefined()
    expect(writeTable(cleared)).not.toContain('<sup>a</sup>')

    const restored = unmerge(merged, 0, 1)
    expect(writeTable(restored).startsWith('|')).toBe(true)
  })
})

describe('記号の一覧と意味の衝突 (#45)', () => {
  it('記号を保存・読込でき、同じ記号の別意味を衝突として検出する', () => {
    const entries = [
      { id: '1', symbol: 'k', meaning: '波数', unit: 'm^{-1}', chapter: 'chapters/ch3.qmd' },
      { id: '2', symbol: 'k', meaning: 'ボルツマン定数', unit: 'J/K', chapter: 'chapters/ch7.qmd' },
      { id: '3', symbol: 'T', meaning: '温度', unit: 'K', chapter: 'chapters/ch7.qmd' },
    ]
    const roundtrip = readSymbols(writeSymbols(entries))
    expect(roundtrip).toEqual(entries)

    const conflicts = symbolConflicts(roundtrip)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].symbol).toBe('k')

    // 見送り（allowed: true）にすれば衝突から外れる
    const allowed = roundtrip.map((e) => (e.id === '2' ? { ...e, allowed: true } : e))
    expect(symbolConflicts(allowed)).toHaveLength(0)

    // 巻末の記号一覧 Markdown が生成できる
    const md = symbolsMarkdown(roundtrip)
    expect(md).toContain('# 記号一覧 {.unnumbered}')
    expect(md).toContain('| $k$ | 波数 | $\\mathrm{m^{-1}}$ |')
  })
})

describe('単位の表記の乱れ (#46)', () => {
  const fakeProject = (qmd: string) => {
    const doc = schema.nodeFromJSON(parse(qmd).doc)
    let id = 0
    doc.descendants((n) => {
      if (n.isBlock) (n.attrs as { bid?: string }).bid = `b${++id}`
    })
    return {
      book: ['chapters/ch1.qmd'],
      chapter: () => ({ doc, disk: qmd }),
    } as any
  }

  it('10kg と 10 kg の混在、数式内の斜体単位、m/s と m s⁻¹ の混在を検出し修正案を出す', () => {
    const qmd = '質量は 10kg であり、別の物体は 20 kg で、さらに 30 kg である。\n\n加速度は $9.8 m/s^2$ である。\n\n速さは 5 m/s と 10 m s⁻¹ の両方がある。\n'
    const problems = checkUnitProblems(fakeProject(qmd))
    expect(problems.some((p) => p.quote?.exact === '10kg' && p.suggestion === '10 kg')).toBe(true)
    expect(problems.some((p) => p.quote?.exact === '$9.8 m/s^2$' && p.suggestion === '$9.8\\,\\mathrm{m/s^2}$')).toBe(true)
    expect(problems.some((p) => p.quote?.exact === 'm/s' && p.suggestion === 'm s⁻¹')).toBe(true)
  })

  it('単位を使わない文章や、$2N$・2020s・4K・3F・W/H で誤検知しない', () => {
    const qmd = '吾輩は猫である。2020s に 4K 画面を 3F で見た。比率は W/H で、席は 1A と 2 A だ。\n\n数式は $E = mc^2$ と $2N$ と $2L$ と $2T$ である。\n'
    expect(checkUnitProblems(fakeProject(qmd))).toEqual([])
  })
})

describe('入力メニューとフィルター自動配線・統合テスト (#35, #36, #39, #43, #45)', () => {
  it('/ メニューの化学式と単位付きの数値は検索語入力時のみ表示され、ローマ字で検索できる (#39)', () => {
    const chem = INSERTS.find((i) => i.key === 'chem')
    const qty = INSERTS.find((i) => i.key === 'qty')
    expect(chem?.onlyWhenTyped).toBe(true)
    expect(qty?.onlyWhenTyped).toBe(true)
    expect(chem?.words).toContain('kagaku')
    expect(qty?.words).toContain('tani')
    expect(INLINE_INSERTS.some((i) => i.key === 'chemInline' && i.onlyWhenTyped && i.words.includes('kagaku'))).toBe(true)
    expect(INLINE_INSERTS.some((i) => i.key === 'qtyInline' && i.onlyWhenTyped && i.words.includes('tani'))).toBe(true)
  })

  it('Project.readyScience() が科学記法のある本にだけフィルターを配線する (#35, #36)', async () => {
    const plain = memory({
      '_quarto.yml': 'book:\n  chapters: [index.qmd]\n',
      'index.qmd': '# 序章\n\n普通の文章。\n',
    })
    const pPlain = await Project.open(plain.backend, plain.info)
    expect(await pPlain.readyScience()).toBe(false)
    expect(plain.files.has(SCIENCE_FILES.lua)).toBe(false)

    const sci = memory({
      '_quarto.yml': 'book:\n  chapters: [index.qmd]\n',
      'index.qmd': '# 化学\n\n水は $\\ce{H2O}$ である。\n',
    })
    const pSci = await Project.open(sci.backend, sci.info)
    expect(await pSci.readyScience()).toBe(true)
    expect(sci.files.has(SCIENCE_FILES.lua)).toBe(true)
    expect(sci.files.has(SCIENCE_FILES.yml)).toBe(true)
    expect(sci.files.get('_quarto.yml')).toContain(SCIENCE_FILES.yml)
    // 2回目は二重に追加しない
    expect(await pSci.readyScience()).toBe(false)
  })

  it('結合セルの HTML 表がフィルター経由で LaTeX (\\multicolumn) と Word (gridSpan) に変換される (#43)', () => {
    let t = setCell(EMPTY_TABLE, 0, 0, '物質')
    t = setCell(t, 0, 1, '温度')
    t = setCell(t, 1, 0, '水')
    t = setCell(t, 1, 1, '100')
    t = setCell(t, 1, 2, '0')
    const html = writeTable(mergeRight(t, 0, 1))
    expect(usesScience(html)).toBe(true)
    const tex = runScience('latex', html)
    expect(tex).toContain('\\multicolumn{2}')
    const xml = runScience('docx', html)
    expect(xml).toContain('gridSpan')
  })

  it('Project で記号一覧を保存・巻末出力し、checkRefs で衝突を検出する (#45)', async () => {
    const m = memory({
      '_quarto.yml': 'book:\n  chapters:\n    - index.qmd\n',
      'index.qmd': '# 第1章\n\n本文。\n',
    })
    const p = await Project.open(m.backend, m.info)
    await p.saveSymbols([
      { id: '1', symbol: 'k', meaning: '波数', unit: 'm^{-1}', chapter: 'index.qmd' },
      { id: '2', symbol: 'k', meaning: 'ボルツマン定数', unit: 'J/K', chapter: 'index.qmd' },
    ])
    expect(m.files.has(SYMBOLS_FILE)).toBe(true)
    await p.writeSymbolsPage()
    expect(m.files.get('symbols.qmd')).toContain('| $k$ | 波数 |')
    expect(m.files.get('_quarto.yml')).toContain('symbols.qmd')
    const problems = await checkRefs(p)
    expect(problems.some((x) => x.kind === 'symbol' && x.message.includes('複数の意味'))).toBe(true)
  })

  it('学会投稿用 TeX 書き出し (texExport) で科学記法パッケージと結合表が出力される', async () => {
    let t = setCell(EMPTY_TABLE, 0, 0, '物質')
    t = setCell(t, 0, 1, '温度')
    t = setCell(t, 1, 0, '水')
    t = setCell(t, 1, 1, '100')
    t = setCell(t, 1, 2, '0')
    const mergedHtml = writeTable(addTableNote(mergeRight(t, 0, 1), 1, 1, '常圧'))
    const m = memory({
      '_quarto.yml': 'book:\n  chapters: [index.qmd]\n',
      'index.qmd': `# 実験\n\n反応 $\\ce{H2O}$、速度 $\\qty{9.8}{\\meter\\per\\second}$、微分 $\\dv{f}{x}$、状態 $\\braket{\\phi|\\psi}$。\n\n${mergedHtml}\n`,
    })
    const p = await Project.open(m.backend, m.info)
    const bundle = buildTexBundle(p, p.here)
    expect(bundle.packages).toContain('mhchem')
    expect(bundle.packages).toContain('siunitx')
    expect(bundle.packages).toContain('braket')
    expect(bundle.body).toContain('\\frac{\\mathrm{d}f}{\\mathrm{d}x}')
    expect(bundle.body).toContain('\\multicolumn{2}{l}{温度}')
    expect(bundle.body).toContain('\\textsuperscript{a}')
    expect(bundle.body).toContain('常圧')
  })
})
