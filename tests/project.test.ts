import { describe, expect, it } from 'vitest'
import { insertChapter, moveChapter } from '../src/chapters'
import { bookFormats } from '../src/book'
import { Project, unitAt } from '../src/project'
import { Fragment, Slice } from '@tiptap/pm/model'
import { parse } from '../src/qmd/parse'
import { memory, sample } from './helpers'

const quarto = `book:
  chapters:
    - index.qmd
    - part: 部
      chapters: [b.qmd]
    - href: a.qmd
bibliography: refs.bib
`
const setup = () => {
  const m = memory({
    '_quarto.yml': quarto,
    'refs.bib': '@article{k, author={A B}, title={T}, year=2000}',
    'index.qmd': '# はじめに\n\nまえがき．\n',
    'a.qmd': '# 甲 {#sec-a}\n\n一つ目の段落．\n\n二つ目の段落．\n',
    'b.qmd': '---\ntitle: 乙\n---\n\n::: {#thm-x}\n## 定理名\n\n中身．\n:::\n\n外の段落．\n',
  })
  return Project.open(m.backend, m.info).then((p) => ({ ...m, p }))
}
const bid = (p: Project, path: string, i: number) => p.chapter(path).doc.child(i).attrs.bid as string
const type = (p: Project, path: string, i: number, text: string) => {
  const c = p.chapter(path)
  const children = Array.from({ length: c.doc.childCount }, (_, k) => c.doc.child(k))
  children[i] = children[i].type.create(children[i].attrs, c.doc.type.schema.text(text))
  c.doc = c.doc.type.create(c.doc.attrs, children)
  c.dirty = true
}

describe('章の順', () => {
  it('目次にない原稿は後ろに置き、本の章には数えない。ラベルは本の章のものを使う', async () => {
    const m = memory({ '_quarto.yml': quarto, 'a.qmd': '# 甲 {#sec-a}\n', 'aa.qmd': '# 下書き {#sec-a}\n', 'index.qmd': '# はじめに\n' })
    const p = await Project.open(m.backend, m.info)
    expect(p.order).toEqual(['index.qmd', 'a.qmd', 'aa.qmd'])
    expect(p.book).toEqual(['index.qmd', 'a.qmd'])
    expect(p.parts.at(-1)).toEqual({ title: '目次に含まれていない原稿', chapters: ['aa.qmd'] })
    expect(p.labels.get('sec-a')!.path).toBe('a.qmd')
  })
  it('目次がなければ、すべての原稿が本の章', async () => {
    const m = memory({ 'b.qmd': '乙\n', 'c.qmd': '丙\n' })
    const p = await Project.open(m.backend, m.info)
    expect(p.book).toEqual(['b.qmd', 'c.qmd'])
    expect(p.parts).toEqual([{ title: '', chapters: ['b.qmd', 'c.qmd'] }])
  })
})

describe('プロジェクト', () => {
  it('題、ラベル、文献を集める', async () => {
    const { p } = await setup()
    expect(p.order.map((x) => p.title(x))).toEqual(['はじめに', '乙', '甲'])
    expect(p.labels.get('thm-x')).toMatchObject({ path: 'b.qmd', kind: '定理', title: '定理名' })
    expect(p.labels.get('sec-a')).toMatchObject({ title: '甲' })
    expect(p.bib.map((b) => b.key)).toEqual(['k'])
  })
  it('開いただけでは何も書かない', async () => {
    const { p, files } = await setup()
    const before = new Map(files)
    expect(await p.saveAll()).toEqual([])
    expect(files).toEqual(before)
  })
  it('直した段落だけが変わる', async () => {
    const { p, files } = await setup()
    type(p, 'a.qmd', 1, '直した段落．')
    await p.saveAll()
    expect(files.get('a.qmd')).toBe('# 甲 {#sec-a}\n\n直した段落．\n\n二つ目の段落．\n')
    expect(files.has('.fude/a.qmd.json')).toBe(false)
    expect(p.dirty).toBe(false)
  })
  it('メモは別のファイルに入り、開き直しても同じ段落に付く', async () => {
    const { p, files, backend, info } = await setup()
    const text = files.get('a.qmd')
    p.addNote('a.qmd', { block: bid(p, 'a.qmd', 2), quote: { exact: '二つ目', prefix: '', suffix: 'の段落' } }, '覚え')
    await p.saveAll()
    expect(files.get('a.qmd')).toBe(text)
    files.set('a.qmd', '# 甲 {#sec-a}\n\n足した段落．\n\n一つ目の段落．\n\n二つ目の段落．\n')
    const again = await Project.open(backend, info)
    const [note] = again.chapter('a.qmd').sidecar.notes
    expect(note.body).toBe('覚え')
    expect(again.block({ file: 'a.qmd', block: note.block })?.textContent).toBe('二つ目の段落．')
  })
  it('つながりは章をまたいで残り、循環は断る', async () => {
    const { p, backend, info } = await setup()
    const a = { file: 'a.qmd', block: bid(p, 'a.qmd', 1) }
    const b = { file: 'b.qmd', block: bid(p, 'b.qmd', 1) }
    expect(p.addEdge(a, b, '理由')).toBeNull()
    expect(p.addEdge(b, a)).toContain('循環')
    await p.saveAll()
    const again = await Project.open(backend, info)
    const [edge] = again.logic.edges
    expect(edge.note).toBe('理由')
    expect(again.block(edge.from)?.textContent).toBe('一つ目の段落．')
    expect(again.block(edge.to)?.type.name).toBe('div')
    again.removeEdge(edge.id)
    await again.saveAll()
    expect((await Project.open(backend, info)).logic.edges).toEqual([])
  })
  it('ほかで書き換えられた原稿は上書きしない。承知の上なら書く', async () => {
    const { p, files } = await setup()
    type(p, 'a.qmd', 1, 'こちらの編集．')
    files.set('a.qmd', 'よその編集．\n')
    expect(await p.diskChanged('a.qmd')).toBe(true)
    expect(await p.saveAll()).toEqual(['a.qmd'])
    expect(files.get('a.qmd')).toBe('よその編集．\n')
    expect(p.dirty).toBe(true)
    expect(await p.save('a.qmd', true)).toBe('saved')
    expect(files.get('a.qmd')).toContain('こちらの編集．')
  })
  it('読み直しても、書く前のメモは残る', async () => {
    const { p, files } = await setup()
    p.addNote('a.qmd', { block: bid(p, 'a.qmd', 2), quote: null }, '残るメモ')
    files.set('a.qmd', '# 甲 {#sec-a}\n\n二つ目の段落．\n')
    await p.reload('a.qmd')
    const [note] = p.chapter('a.qmd').sidecar.notes
    expect(p.block({ file: 'a.qmd', block: note.block })?.textContent).toBe('二つ目の段落．')
    await p.saveAll()
    expect(files.get('.fude/a.qmd.json')).toContain('残るメモ')
  })
  it('メモのファイルだけが変わっても読み直す', async () => {
    const { p, files, backend, info } = await setup()
    const other = await Project.open(backend, info)
    other.addNote('a.qmd', { block: bid(other, 'a.qmd', 1), quote: null }, 'よそのメモ')
    await other.saveAll()
    expect(files.has('.fude/a.qmd.json')).toBe(true)
    expect(await p.diskChanged('a.qmd')).toBe(true)
    await p.reload('a.qmd')
    expect(p.chapter('a.qmd').sidecar.notes[0].body).toBe('よそのメモ')
    expect(await p.diskChanged('a.qmd')).toBe(false)
  })
  it('書けなかったら、書いていない印を残す', async () => {
    const m = memory({ 'a.qmd': '本文．\n' }, { writeText: () => Promise.reject(new Error('いっぱいです')) })
    const p = await Project.open(m.backend, m.info)
    type(p, 'a.qmd', 0, '直した．')
    await expect(p.saveAll()).rejects.toThrow('いっぱいです')
    expect(p.dirty).toBe(true)
  })
  it('書いている間の編集も、次の保存で残らず書く', async () => {
    const { p, files } = await setup()
    type(p, 'a.qmd', 1, '一回目．')
    const first = p.saveAll()
    await Promise.resolve()
    type(p, 'a.qmd', 1, '二回目．')
    await first
    await p.saveAll()
    expect(files.get('a.qmd')).toContain('二回目．')
    expect(p.dirty).toBe(false)
  })
})

describe('つなぐ単位', () => {
  it('定理は全体で1つ、地の文は段落ごと', async () => {
    const { p } = await setup()
    const { doc } = p.chapter('b.qmd')
    const inside = doc.child(0).nodeSize + 3
    expect(unitAt(doc, inside)?.node.type.name).toBe('div')
    expect(unitAt(doc, doc.content.size - 2)?.node.textContent).toBe('外の段落．')
  })
  it('見本はどの位置でも単位が決まる', async () => {
    const m = memory({ 'time.qmd': sample('chapters/time.qmd') })
    const p = await Project.open(m.backend, m.info)
    const { doc } = p.chapter('time.qmd')
    for (let pos = 0; pos < doc.content.size; pos++) expect(unitAt(doc, pos), String(pos)).not.toBeNull()
  })
})

describe('書き出しの形式', () => {
  it('本の設定と、そこから読むファイルから集める', async () => {
    const files: Record<string, string> = { 'common.yml': 'format:\n  textbook-epub: default\n  textbook-pdf: default\n' }
    const read = async (p: string) => files[p] ?? null
    expect(await bookFormats('metadata-files: [common.yml, none.yml]\nformat:\n  textbook-pdf: default\n', read)).toEqual([
      { id: 'textbook-pdf', name: 'PDF' },
      { id: 'textbook-epub', name: 'EPUB' },
    ])
    expect((await bookFormats('format: html\n', read)).map((f) => f.id)).toEqual(['html'])
    expect((await bookFormats('project: {type: book}\n', read)).map((f) => f.id)).toEqual(['html', 'pdf', 'epub'])
    expect((await bookFormats('format: [', read)).map((f) => f.id)).toEqual(['html', 'pdf', 'epub'])
  })
})

describe('対訳の本の並び', () => {
  const yml = (lang: string, list = ['index.qmd', 'a.qmd', 'b.qmd']) => `# 注\nbook:\n  title: ${lang}\n  chapters:\n${list.map((x) => `    - ${x}\n`).join('')}`
  it('並びが同じなら、同じように動かし、戻せる', async () => {
    const { backend, files } = memory({ '_quarto.yml': yml('ja'), 'en/_quarto.yml': yml('en'), 'index.qmd': '# 甲\n', 'a.qmd': '# 乙\n', 'b.qmd': '# 丙\n' })
    const p = await Project.open(backend, (await backend.currentProject())!)
    const edit = (q: string) => moveChapter(q, 'b.qmd', 'a.qmd', 'before')
    const before = await p.arrange(edit)
    const twins = await p.arrangeTwins(edit, before)
    expect(files.get('en/_quarto.yml')).toBe(yml('en', ['index.qmd', 'b.qmd', 'a.qmd']))
    await p.restoreTwins(twins)
    expect(files.get('en/_quarto.yml')).toBe(yml('en'))
  })
  it('章を足すと、ほかの版にも題だけの原稿をつくって載せる。並びの違う版には触らない', async () => {
    const { backend, files } = memory({ '_quarto.yml': yml('ja', ['index.qmd', 'a.qmd']), 'en/_quarto.yml': yml('en', ['index.qmd', 'a.qmd']), 'fr/_quarto.yml': yml('fr', ['a.qmd', 'index.qmd']), 'index.qmd': '# 甲\n', 'a.qmd': '# 乙\n', 'b.qmd': '# 丙 {#sec-c}\n\n本文．\n' })
    const p = await Project.open(backend, (await backend.currentProject())!)
    const add = (q: string) => insertChapter(q, 'b.qmd', 'a.qmd', 'after')
    const done = await p.arrangeTwins(add, await p.arrange(add))
    expect(done.map((x) => x.path)).toEqual(['en/_quarto.yml'])
    expect(files.get('en/_quarto.yml')).toBe(yml('en', ['index.qmd', 'a.qmd', 'b.qmd']))
    expect(files.get('en/b.qmd')).toBe('# 丙 {#sec-c}\n')
    expect(files.get('fr/_quarto.yml')).toBe(yml('fr', ['a.qmd', 'index.qmd']))
    expect(p.order).toContain('en/b.qmd')
    // もうある原稿は、上書きしない。
    await p.restoreTwins(done)
    files.set('en/b.qmd', '# Third\n')
    await p.arrangeTwins(add, yml('ja', ['index.qmd', 'a.qmd']))
    expect(files.get('en/b.qmd')).toBe('# Third\n')
  })
})

describe('節を渡した章は、受け取った章のあとに書く', () => {
  const change = (p: Project, path: string, qmd: string) => {
    const c = p.chapter(path)
    c.doc = c.doc.type.schema.nodeFromJSON(parse(qmd).doc)
    c.dirty = true
  }
  it('書く順が決まっている', async () => {
    const { p, backend } = await setup()
    const wrote: string[] = []
    const { writeText } = backend
    backend.writeText = (path, text, expected) => (wrote.push(path), writeText(path, text, expected))
    change(p, 'index.qmd', '# はじめに\n')
    change(p, 'a.qmd', '# 甲\n\nまえがき．\n')
    p.gave('index.qmd', 'a.qmd')
    expect(await p.saveAll()).toEqual([])
    expect(wrote.filter((x) => x.endsWith('.qmd'))).toEqual(['a.qmd', 'index.qmd'])
  })
  it('受け取った章を書けなければ、渡した章も書かずに待つ', async () => {
    const { p, files } = await setup()
    change(p, 'index.qmd', '# はじめに\n')
    change(p, 'a.qmd', '# 甲\n\nまえがき．\n')
    p.gave('index.qmd', 'a.qmd')
    files.set('a.qmd', 'ほかの道具が書いた\n')
    expect(await p.saveAll()).toContain('a.qmd')
    expect(files.get('index.qmd')).toContain('まえがき．')
    expect(files.get('a.qmd')).toBe('ほかの道具が書いた\n')
  })
})

describe('前提の書き換え', () => {
  it('結んだあとで前提の文が変わると分かり、確かめると消える', async () => {
    const { p, files } = await setup()
    const edit = (qmd: (s: string) => string) => {
      const c = p.chapter('a.qmd')
      const { schema } = c.doc.type
      const node = c.doc.child(1)
      const text = qmd(node.textContent)
      c.doc = c.doc.replace(c.doc.child(0).nodeSize + 1, c.doc.child(0).nodeSize + 1 + node.content.size, new Slice(Fragment.from(schema.text(text)), 0, 0))
      c.dirty = true
    }
    expect(p.addEdge({ file: 'a.qmd', block: bid(p, 'a.qmd', 1) }, { file: 'index.qmd', block: bid(p, 'index.qmd', 1) })).toBeNull()
    expect(p.stale).toEqual([])
    // 句読点だけの違いは数えない
    edit((s) => s.replace('．', '。'))
    expect(p.stale).toEqual([])
    edit(() => '別の内容になった。')
    expect(p.stale).toHaveLength(1)
    await p.saveAll()
    // 保存して開き直しても覚えている
    const again = await Project.open(memory(Object.fromEntries(files)).backend, p.info)
    expect(again.stale).toHaveLength(1)
    p.confirmEdge(p.logic.edges[0].id)
    expect(p.stale).toEqual([])
  })
  it('古い本の論理関係では、何も言わない', async () => {
    const { p } = await setup()
    p.addEdge({ file: 'a.qmd', block: bid(p, 'a.qmd', 1) }, { file: 'index.qmd', block: bid(p, 'index.qmd', 1) })
    delete p.logic.edges[0].seen
    expect(p.stale).toEqual([])
  })
  it('論理関係の追加・解除・説明の変更を取り消してやり直せる', async () => {
    const { p } = await setup()
    const a = { file: 'a.qmd', block: bid(p, 'a.qmd', 1) }
    const b = { file: 'b.qmd', block: bid(p, 'b.qmd', 1) }
    const c = { file: 'index.qmd', block: bid(p, 'index.qmd', 1) }
    expect(p.addEdge(a, b, '最初の理由')).toBeNull()
    const id = p.logic.edges[0].id
    // 追加の取り消しとやり直し
    expect(p.undoLogic()).toBe(true)
    expect(p.logic.edges).toEqual([])
    expect(p.undoLogic()).toBe(false)
    expect(p.redoLogic()).toBe(true)
    expect(p.logic.edges).toHaveLength(1)
    expect(p.logic.edges[0].note).toBe('最初の理由')
    // 説明の変更（連続入力をまとめ、元に戻したら履歴に残さない）
    p.setEdge(id, '最初の理由あ')
    p.setEdge(id, '最初の理由あい')
    expect(p.undoLogic()).toBe(true)
    expect(p.logic.edges[0].note).toBe('最初の理由')
    expect(p.redoLogic()).toBe(true)
    expect(p.logic.edges[0].note).toBe('最初の理由あい')
    // やり直した直後の説明変更は、前の履歴とまとめない
    p.setEdge(id, '最初の理由あいう')
    expect(p.undoLogic()).toBe(true)
    expect(p.logic.edges[0].note).toBe('最初の理由あい')
    expect(p.undoLogic()).toBe(true)
    expect(p.logic.edges[0].note).toBe('最初の理由')
    expect(p.redoLogic()).toBe(true)
    expect(p.logic.edges[0].note).toBe('最初の理由あい')
    // 元の値に戻した場合は、余分な履歴を残さず redo を消す
    p.setEdge(id, '更新後')
    p.setEdge(id, '最初の理由あい')
    expect(p.redoLogic()).toBe(false)
    expect(p.undoLogic()).toBe(true)
    expect(p.logic.edges[0].note).toBe('最初の理由')
    expect(p.redoLogic()).toBe(true)
    expect(p.logic.edges[0].note).toBe('最初の理由あい')
    // 解除の取り消し（説明と並び順も戻る）とやり直し
    expect(p.addEdge(b, c, '2つ目')).toBeNull()
    const removed = p.removeEdge(id)
    expect(removed?.note).toBe('最初の理由あい')
    expect(p.logic.edges).toHaveLength(1)
    expect(p.restoreRemovedEdge(removed!)).toBe(true)
    expect(p.logic.edges.map((e) => e.id)).toEqual([id, p.logic.edges[1].id])
    expect(p.logic.edges[0].note).toBe('最初の理由あい')
    expect(p.redoLogic()).toBe(true)
    expect(p.logic.edges).toHaveLength(1)
    expect(p.undoLogic()).toBe(true)
    expect(p.logic.edges).toHaveLength(2)
    // もういちど同じ解除の復元を呼んでも二重にならない
    expect(p.restoreRemovedEdge(removed!)).toBe(false)
    expect(p.logic.edges).toHaveLength(2)
    // 解除後に別の操作をしていても、復元は新しい追加として戻せ、Undo 対象を論理関係へ戻す
    const edited: string[] = []
    p.onLogicEdit = () => edited.push('logic')
    const removed2 = p.removeEdge(id)
    expect(p.addEdge(a, c, '割り込み')).toBeNull()
    edited.length = 0
    expect(p.restoreRemovedEdge(removed2!)).toBe(true)
    expect(edited).toEqual(['logic'])
    expect(p.logic.edges.some((e) => e.id === id)).toBe(true)
    expect(p.undoLogic()).toBe(true)
    expect(p.logic.edges.some((e) => e.id === id)).toBe(false)
    // 直後の解除に対する restoreRemovedEdge でも onLogicEdit が呼ばれる
    const removed3 = p.removeEdge(p.logic.edges[0].id)
    edited.length = 0
    expect(p.restoreRemovedEdge(removed3!)).toBe(true)
    expect(edited).toEqual(['logic'])
  })
  it('relink と refreshLogic と absorb で論理関係の履歴を消す', async () => {
    const { p, files } = await setup()
    const a = { file: 'a.qmd', block: bid(p, 'a.qmd', 1) }
    const b = { file: 'b.qmd', block: bid(p, 'b.qmd', 1) }
    const c = { file: 'index.qmd', block: bid(p, 'index.qmd', 1) }
    expect(p.addEdge(a, b)).toBeNull()
    p.relink((e) => ({ ...e, note: '付け替え' }))
    expect(p.undoLogic()).toBe(false)
    expect(p.redoLogic()).toBe(false)

    expect(p.addEdge(b, c)).toBeNull()
    expect(p.absorb('.fude/logic.json', JSON.stringify({ version: 1, edges: [] }))).toBe(true)
    expect(p.undoLogic()).toBe(false)
    expect(p.redoLogic()).toBe(false)

    expect(p.addEdge(a, c, '更新前')).toBeNull()
    await p.saveAll()
    files.set('.fude/logic.json', JSON.stringify({ version: 1, edges: [{ id: 'ext', from: a, to: b, note: '外部' }] }))
    await p.refreshLogic()
    expect(p.undoLogic()).toBe(false)
    expect(p.redoLogic()).toBe(false)
  })
})
