// すべての操作の、押してから画面に出るまでの時間。画面の中で動かす。目標は 50ms、上限は 100ms。
;(async () => {
  const d = window.__desk, p = d.project, out = {}, wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const painted = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0) }))
  const until = async (ok) => { const t = performance.now(); do await painted(); while (!ok() && performance.now() - t < 4000) }
  const key = (k, o = {}) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: o.code ?? '', metaKey: true, bubbles: true, cancelable: true, ...o }))
  const $ = (s) => document.querySelector(s), chap = p.book.filter((x) => x.includes('chapters/'))
  const op = async (name, f, ok = () => true, back, n = 3) => { const a = []; for (let i = 0; i < n; i++) { await wait(500); const t = performance.now(); f(i); await until(() => ok(i)); a.push(performance.now() - t); if (back) { await wait(250); back(i) } } out[name] = Math.round(a.sort((x, y) => x - y)[a.length >> 1]) }
  const mid = () => { let at = 0; const size = d.state.doc.content.size; d.state.doc.forEach((n, pos) => { if (!at && pos > size / 2 && n.type.name === 'paragraph') at = pos + 20 }); d.view.focus(); d.view.dispatch(d.state.tr.setSelection(d.state.selection.constructor.near(d.state.doc.resolve(at))).scrollIntoView()) }
  await op('章の切り替え（初めて）', (i) => d.show(chap[i + 1]))
  await op('章の切り替え（2度目）', (i) => d.show(chap[1 + (i % 2)]))
  d.show(chap[4]); await wait(800); mid()
  await op('章の終わりへ移動', () => d.reveal(d.path, { block: d.state.doc.lastChild.attrs.bid, quote: null }), () => true, () => mid())
  await op('別の章の節へ移動', (i) => { const path = chap[5 + i], heads = p.chapter(path).doc.children.filter((n) => n.type.name === 'heading'); d.reveal(path, { block: heads.at(-1).attrs.bid, quote: null }) })
  d.show(chap[4]); await wait(800); mid()
  for (const [name, k, o] of [['資料', '1'], ['論理関係', '2'], ['校正', '3'], ['履歴', '4'], ['別の章', '5'], ['縦書き', '5', { altKey: true, code: 'Digit5' }], ['設計表', 'p', { altKey: true, code: 'KeyP' }]]) await op(`開く: ${name}`, () => key(k, o), () => $('.side-pane .pane')?.offsetWidth > 200, () => key(k, o))
  if (p.editions.length > 1) {
    await op('開く: 対訳', () => key('t', { altKey: true, code: 'KeyT' }), () => $('.twin-pane .manuscript > p'), () => key('t', { altKey: true, code: 'KeyT' }))
    key('t', { altKey: true, code: 'KeyT' }); await wait(1200)
    await op('対訳のまま章を切り替え', (i) => d.show(chap[6 + i]))
    await op('　右の列と、対応の印が付くまで', (i) => d.show(chap[3 + i]), () => d.twin.path && $('.twin-pane .twin-slot > *, .work .twin-slot > *'))
    key('t', { altKey: true, code: 'KeyT' }); await wait(600)
  }
  await op('サイドバーを隠す', () => key('\\'), () => true, () => key('\\'))
  await op('Zen', () => key('.'), () => $('.is-zen'), () => key('.'))
  await op('設定を開く', () => key(','), () => $('.settings'), () => key(','))
  await op('見出しやメモを探す欄', () => key('p'), () => true)
  { const box = $('.side .find input'); if (box) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set, put = (v) => (set.call(box, v), box.dispatchEvent(new Event('input', { bubbles: true }))); await op('見出しやメモを探す', (i) => put(['時刻', '合意', '順序'][i])); put('') } }
  d.focus()
  await op('章の中を検索（欄を開く）', () => key('f'), () => true); { const box = document.activeElement; if (box?.tagName === 'INPUT') { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set, put = (v) => (set.call(box, v), box.dispatchEvent(new Event('input', { bubbles: true }))); await op('章の中を検索', (i) => put(['時刻', '合意', '順序'][i])); key('f', { shiftKey: true }); await wait(500); await op('本全体を検索', (i) => put(['合', '時', '順'][i])); box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) } }
  await wait(300); mid()
  await op('Enter で段落を分ける', () => d.editor.commands.splitBlock(), () => true, () => d.undo())
  await op('太字にする', () => { const { from } = d.state.selection; d.editor.chain().setTextSelection({ from, to: from + 8 }).toggleMark('bold').run() }, () => true, () => d.undo())
  await op('段落を下へ移動', () => key('ArrowDown', { ctrlKey: true }), () => true, () => d.undo())
  await op('メモを付ける', () => key('m', { shiftKey: true }), () => $('.margin textarea, .note-field, textarea'), () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await op('段落の過去の表現', () => key('h', { shiftKey: true }), () => $('.side-pane .pane'), () => key('4'))
  await op('文字の大きさを変える', async (i) => { document.documentElement.style.setProperty('--size', `${18 + i}px`) })
  document.documentElement.style.removeProperty('--size')
  await op('保存', () => (d.view.dispatch(d.state.tr.insertText('あ')), void d.save()), () => !p.dirty)
  return out
})()
