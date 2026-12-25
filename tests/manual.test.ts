import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Project } from '../src/project'
import { memory } from './helpers'
import { checkRefs } from '../src/review/refs'

const load = (root: string) => {
  const files: Record<string, string> = {}
  const walk = (d: string) =>
  readdirSync(d).forEach((n) => {
    const p = join(d, n)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(qmd|yml|bib|svg|json|lua)$/.test(n)) files[relative(root, p).replace(/^dot-fude/, '.fude')] = readFileSync(p, 'utf8')
  })
  walk(root)
  return files
}

describe.each(['manual', 'manual-en'])('付属のマニュアル（%s）', (root) => {
  const files = load(root)
  it('開いて保存しても変わらず、メモと根拠と論理関係がつながっている', async () => {
    const { backend } = memory(files)
    const project = await Project.open(backend, (await backend.currentProject())!)
    expect(project.book).toHaveLength(11)
    for (const path of project.order) expect(project.faithful(path), path).toBe(true)
    let notes = 0
    for (const path of project.order) {
      const { sidecar, doc } = project.chapter(path)
      const ids = new Set<string>()
      doc.descendants((n) => void (n.attrs.bid && ids.add(n.attrs.bid)))
      for (const x of [...sidecar.notes, ...sidecar.evidence]) expect(ids.has(x.block!), `${path} ${x.id}`).toBe(true)
      notes += sidecar.notes.length + sidecar.evidence.length
    }
    expect(notes).toBe(5)
    expect(project.logic.edges).toHaveLength(7)
    for (const e of project.logic.edges) expect(project.block(e.from) && project.block(e.to), e.id).toBeTruthy()
  })
  it('存在しない参照や図がない', async () => {
    const { backend } = memory(files)
    const project = await Project.open(backend, (await backend.currentProject())!)
    const there = async (file: string) => statSync(join(root, file), { throwIfNoEntry: false })?.isFile() ?? false
    expect((await checkRefs(project, project.book, there)).filter((x) => !x.minor).map((x) => `${x.path}: ${x.message}`)).toEqual([])
  })
  it('PDF の書体にない記号を使っていない', () => {
    for (const [path, text] of Object.entries(files)) if (path.endsWith('.qmd')) expect(text, path).not.toMatch(/[\u2303\u2325\u238b\u21a9]/)
  })
  it('日本語の組版のファイルは、新しい本に入れるものと同じ', () => {
    for (const f of ['ja-pdf.lua', 'ja-refs.lua']) expect(readFileSync(`manual/_filters/${f}`, 'utf8'), f).toBe(readFileSync(`src/${f}`, 'utf8'))
    expect(readFileSync('manual/_filters/fude-ruby.lua', 'utf8')).toBe(readFileSync('src/qmd/fude-ruby.lua', 'utf8'))
  })
  it('書いてあるキーは、どれも本当にある', () => {
    // メニューバーの項目に付いているキー。`Alt+CmdOrCtrl+R` を「⌥⌘R」の形に揃える。
    const lib = readFileSync('src-tauri/src/lib.rs', 'utf8')
    const NAMES: Record<string, string> = { CmdOrCtrl: '⌘', Cmd: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃', Up: '↑', Down: '↓', '\\\\': '\\' }
    const tidy = (marks: string[]) => ['⌃', '⌥', '⇧', '⌘'].filter((m) => marks.includes(m)).join('') + marks.filter((m) => !/[⌃⌥⇧⌘]/.test(m)).join('')
    const real = new Set([...lib.matchAll(/item\("[a-z-]+", say\("[^"]+", "[^"]+"\), "([^"]+)"\)/g)].map((m) => tidy(m[1].split('+').map((k) => NAMES[k] ?? k))))
    expect(real.size).toBeGreaterThan(25)
    for (const k of ['⌘B', '⌘I', '⌘E', '⌘.', '⌘C', '⌘V', '⌘Return']) real.add(k) // エディタと、画面だけが受け取るもの
    for (const book of ['manual', 'manual-en'])
      for (const file of readdirSync(`${book}/chapters`)) {
        const text = readFileSync(`${book}/chapters/${file}`, 'utf8')
        const said = [...text.matchAll(/((?:(?:Option|Control)[＋+])*)([⇧⌥⌃]*⌘[⇧]*)(Return|\\\\|[A-Z0-9,.\[\]↑↓])/g)]
        for (const [whole, words, marks, key] of said) {
          const all = [...(words.includes('Option') ? ['⌥'] : []), ...(words.includes('Control') ? ['⌃'] : []), ...marks, key === '\\\\' ? '\\' : key]
          expect(real.has(tidy(all)), `${book}/${file}: ${whole}`).toBe(true)
        }
      }
  })
  it('かぎ括弧で書いた画面の言葉は、どれも本当にある', () => {
    const app = readFileSync('src/en.ts', 'utf8') + readFileSync('src-tauri/src/lib.rs', 'utf8')
    // 画面の言葉ではなく、例文や引用。
    const quoted = new Set(['なぜこうなっているのだろう', '半分', '、。', 'わかる', '分かる', '，．', '[麒麟]{ruby="きりん"}がくる', 'がくる', '約6ミリ秒', 'プロローグ', '第一章', 'あの頃の構成に戻したい', 'この数字の出典は？', 'なぜこう書いたのだろう'])
    for (const file of ['index.qmd', ...readdirSync('manual/chapters').map((f) => `chapters/${f}`)])
      for (const [, word] of readFileSync(`manual/${file}`, 'utf8').matchAll(/「([^「」]{2,24})」/g)) expect(quoted.has(word) || app.includes(word), `${file}: 「${word}」`).toBe(true)
  })
})
