// 画面の中で動かす測定。ブラウザでも、実際のアプリの窓でも同じものを使う。
;(async () => {
  const d = window.__desk, p = d.project, wait = (ms) => new Promise((r) => setTimeout(r, ms)), out = {}
  const mid = (a) => a.sort((x, y) => x - y)[a.length >> 1], round = (n) => Math.round(n * 10) / 10
  const time = async (name, f, n = 5) => { const a = []; for (let i = 0; i < n; i++) { const t = performance.now(); await f(i); a.push(performance.now() - t); await wait(30) } out[name] = round(mid(a)) }
  const ch = p.book.filter((x) => x.includes('chapters/')), paint = () => d.view.dom.getBoundingClientRect()
  // メモと根拠と論理関係を、本らしい量だけ付ける。
  const bids = (path) => p.chapter(path).doc.children.filter((n) => n.type.name === 'paragraph').map((n) => n.attrs.bid)
  if (!p.logic.edges.length) for (const path of ch) { const b = bids(path); for (let i = 0; i < 15; i++) p.addNote(path, { block: b[i * 7], quote: null }, 'あとで確かめる。' + i); for (let i = 0; i < 5; i++) p.addEdge({ file: path, block: b[i * 6] }, { file: path, block: b[i * 6 + 3] }) }
  await d.save(); await wait(500)
  await time('章の切り替え（初めて）', (i) => (d.show(ch[i + 1]), paint()))
  await time('章の切り替え（2度目）', (i) => (d.show(ch[1 + (i % 2)]), paint()), 6)
  d.show(ch[4]); await wait(600)
  const caret = () => { let at = 0; const size = d.state.doc.content.size; d.state.doc.forEach((n, pos) => { if (!at && pos > size / 2 && n.type.name === 'paragraph') at = pos + 20 }); d.view.focus(); d.view.dispatch(d.state.tr.setSelection(d.state.selection.constructor.near(d.state.doc.resolve(at))).scrollIntoView()) }
  caret(); await wait(300)
  await time('1文字の入力', () => (document.execCommand('insertText', false, 'あ'), paint()), 60)
  await time('保存', async () => { document.execCommand('insertText', false, 'い'); await d.save() })
  await time('ほかの変更の確認（5秒ごと）', () => d.checkDisk())
  await time('参照先の作り直し', () => p.reindex())
  await time('改行（段落を分ける）', () => (d.editor.commands.splitBlock(), paint()), 10)
  await time('取り消す', () => (d.undo(), paint()), 10)
  await d.save()
  window.__bench = out
  return out
})()
