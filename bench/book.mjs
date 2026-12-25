// 測るための、大きな本。いつも同じものができる。12章、約60万字。数式、参照、文献、箇条書き、表、メモ、根拠、論理関係が入る。
const W = '計算機 が 時刻 を 合わせる ため に 通信 の 遅延 は 一定 で ない ので 誤差 も 残る 合意 から 順序 へ 故障 する 書き込み 読み出し 複製 过半数 比べて 新しい 値 だけ 選ぶ'.replace('过', '過').split(' ')
export function makeBook({ chapters = 12, size = 50_000, edition = false } = {}) {
  let s = 5
  const r = (n) => ((s = (s * 1103515245 + 12345) & 0x7fffffff) >> 8) % n
  const words = (n) => Array.from({ length: n }, () => W[r(W.length)]).join('')
  const sentence = (c, k) => words(8 + r(18)) + ['', '', '', '$x_{' + r(9) + '} \\leq \\rho\\tau$', '**' + words(2) + '**', '[@key' + r(200) + ']', '[@sec-' + (1 + r(c)) + '-1]'][r(7)] + words(3) + '．'
  const para = (c, k) => Array.from({ length: 2 + r(5) }, () => sentence(c, k)).join('')
  const files = {}, names = Array.from({ length: chapters }, (_, i) => `chapters/c${i + 1}.qmd`)
  const yml = (lang) => `project:\n  type: book\nlang: ${lang}\nbook:\n  title: 測定用の本\n  chapters:\n    - index.qmd\n${names.map((n) => `    - ${n}\n`).join('')}bibliography: bib/references.bib\n`
  const write = (at, lang) => {
    files[at + '_quarto.yml'] = yml(lang)
    files[at + 'index.qmd'] = '# はじめに {.unnumbered}\n\n' + para(1, 0) + '\n'
    names.forEach((name, i) => {
      const c = i + 1
      let t = `# 第${c}の章 {#sec-c${c}}\n`, k = 0, n = 0
      while (t.length < size) {
        if (k % 14 === 0) t += `\n## ${words(3)} {#sec-${c}-${++n}}\n`
        else if (k % 14 === 5) t += `\n$$\nL(e) < L(e') + \\sum_{i=1}^{${r(9)}} x_i\n$$ {#eq-${c}-${k}}\n`
        else if (k % 14 === 9) t += '\n' + Array.from({ length: 4 }, () => `- ${sentence(c, k)}`).join('\n') + '\n'
        else if (k % 42 === 12) t += `\n| 項目 | 値 |\n|:--|--:|\n| ${words(2)} | ${r(99)} |\n| ${words(2)} | ${r(99)} |\n\n: ${words(4)} {#tbl-${c}-${k}}\n`
        else if (k % 42 === 26) t += `\n::: {#thm-${c}-${k}}\n${para(c, k)}\n:::\n`
        else t += '\n' + para(c, k) + '\n'
        k++
      }
      files[at + name] = t
    })
  }
  write('', 'ja')
  files['bib/references.bib'] = Array.from({ length: 200 }, (_, i) => `@article{key${i},\n  title = {A Paper on ${i}},\n  author = {Author${i}, A.},\n  year = {${1970 + (i % 50)}}\n}\n`).join('\n')
  if (edition) write('en/', 'en')
  return { name: '測定用の本', files }
}
