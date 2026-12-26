import { schema } from '../src/editor/schema'
import { accept, confirm, goNext, join, pairNow, remove, settle, slotsOf, write } from '../src/editions/twins'
import { Project } from '../src/project'
import { openQmd } from '../src/qmd/open'
import { rowsOf, topicAt } from '../src/topics'

/**
 * でたらめな順で操作を重ね、原稿とメモが壊れないかを見る。壊れたら、その様子を返す。無事なら空の文字列。
 * `split` なら、2分割にしたり戻したりしながら、左右の章を行き来する。
 * 画面の試験（chaos.spec.ts、Chromium）と、実際の Mac アプリの通し（scripts/selftest.js、WebKit）の両方から使う。
 */
export async function chaos(seed: number, steps = 400, split = false): Promise<string> {
  const d = window.__desk!
  const { project } = d
  const { backend } = project
  let s = seed * 7919
  const rnd = (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
  const log: string[] = []
  // 言語版のある本では、両方の版の章を行き来する。
  const folder = project.editions[1]?.folder
  const chapters = folder ? project.order.slice() : project.book.slice()
  const notes = () => project.order.reduce((n, p) => n + project.chapter(p).sidecar.notes.length, 0)
  let want = notes()
  const spots = () => {
    const out: { from: number; to: number }[] = []
    d.state.doc.descendants((n, pos) => void (n.isTextblock && !n.type.spec.code && n.content.size && out.push({ from: pos + 1, to: pos + 1 + n.content.size })))
    return out
  }
  const caret = (whole = false) => {
    const all = spots()
    if (!all.length) return void d.editor.commands.setTextSelection(d.state.doc.content.size)
    const x = all[rnd(all.length)]
    const a = whole ? x.from : x.from + rnd(x.to - x.from + 1)
    const b = whole ? x.to : rnd(2) ? a : Math.min(x.to, a + rnd(12))
    d.editor.commands.setTextSelection({ from: a, to: b })
  }
  const bids = (type?: string) => {
    const out: string[] = []
    d.state.doc.forEach((n) => void (n.attrs.bid && (!type || n.type.name === type) && n.type.name !== 'frontmatter' && out.push(n.attrs.bid)))
    return out
  }
  const WORDS = ['追記。', '鐘', ' *a* ', '`x`', '$x$', '\\', '[', ']', '漢字', '<b>', '#', '|', '^', '"', '…']
  const TYPED = ['# ', '## 見出し\n', '- 項目\n', '1. 項目\n\n', '**太字**', '$x$', '> 引用\n', '```\ncode\n', '^[注]', '[@lamport1978]', '｜漢字《かんじ》', '---\n', '::: {#thm-new}\n', '$$ ', '`a`', '| a | b |\n']
  const key = (k: string, more = {}) => d.view.someProp('handleKeyDown', (f) => f(d.view, new KeyboardEvent('keydown', { key: k, ...more })))
  const back: (() => number)[] = []
  const past: [string, string][] = []
  const swaps: ReturnType<typeof d.amend>[] = []
  const ops: [string, () => unknown][] = [
    ['打つ', () => (caret(), d.view.dispatch(d.state.tr.insertText(WORDS[rnd(WORDS.length)])))],
    ['打つ', () => (caret(), d.view.dispatch(d.state.tr.insertText(WORDS[rnd(WORDS.length)])))],
    ['記法を打つ', () => {
      caret()
      if (rnd(2)) d.editor.commands.setTextSelection(d.state.selection.$from.start())
      for (const c of TYPED[rnd(TYPED.length)]) {
        const { from, to } = d.state.selection
        if (c === '\n') key('Enter')
        else if (!d.view.someProp('handleTextInput', (f) => f(d.view, from, to, c, () => d.state.tr.insertText(c, from, to)))) d.view.dispatch(d.state.tr.insertText(c, from, to))
      }
    }],
    ['字下げ', () => (caret(), key('Tab', { shiftKey: rnd(2) > 0 }))],
    ['段落を動かす', () => (caret(), key(rnd(2) ? 'ArrowUp' : 'ArrowDown', { ctrlKey: true, shiftKey: true, metaKey: false }))],
    ['赤入れ', () => {
      caret(true)
      const { from, to } = d.state.selection
      const block = d.wordingHere()?.block
      const text = d.state.doc.textBetween(from, to)
      if (!block || text.length < 6 || /[`$*\[\]\\<>]/.test(text)) return
      const exact = text.slice(2, 4)
      const f = { id: `f${s}`, by: 'word' as const, block, quote: { exact, prefix: text.slice(0, 2), suffix: text.slice(4, 8) }, category: 'x', message: '', suggestion: ['', '**直し**', '直し'][rnd(3)] }
      d.addFindings([{ path: d.path, finding: f }], () => false)
      if (rnd(3)) d.accept(d.path, f)
    }],
    ['改行', () => (caret(), key('Enter'))],
    ['消す', () => (caret(), d.state.selection.empty ? key('Backspace') : d.view.dispatch(d.state.tr.deleteSelection()))],
    ['太字', () => (caret(), d.editor.commands.toggleMark('bold'))],
    ['取り消す', () => d.undo()],
    ['取り消す', () => d.undo()],
    ['やり直す', () => d.redo()],
    ['章を替える', () => d.show(chapters[rnd(chapters.length)])],
    ['メモ', () => { caret(); const p = d.selectedPlace() ?? d.notePlace(); if (p) (d.addNote(p, `覚え${rnd(1000)}`), want++) }],
    ['外してメモへ', () => { caret(rnd(2) > 0); const n = notes(); d.setAside(); want += notes() - n }],
    ['メモを本文へ', () => { const list = project.chapter(d.path).sidecar.notes; if (list.length) d.copyIntoText(list[rnd(list.length)]) }],
    ['節を移す', () => { const h = bids('heading').slice(1); const to = chapters[rnd(chapters.length)]; if (h.length && to !== d.path) { const undo = d.moveSection(h[rnd(h.length)], d.path, to); if (undo) back.push(undo) } }],
    ['移したのを戻す', () => back.pop()?.()],
    ['保存', () => d.save()],
    ['書き込みに失敗する', async () => {
      // 空き容量がないときなど。書けなかった分は、次の保存で書かれる。
      const real = backend.writeText
      let left = 1 + rnd(3)
      backend.writeText = async (...args) => {
        if (left-- > 0) throw new Error('No space left on device')
        return real(...args)
      }
      try {
        await d.save()
      } finally {
        backend.writeText = real
      }
    }],
    ['版を覚える', async () => { await d.save(); past.push([d.path, (await backend.readText(d.path))!]) }],
    ['章を前の版へ', () => { const old = past[rnd(past.length || 1)]; if (old) (d.show(old[0]), d.rewriteChapter(old[0], old[1])) }],
    ['段落を前の表現へ', () => {
      const old = past[rnd(past.length || 1)]
      const ref = (caret(), d.wordingHere())
      const parts = old?.[1].split(/\n{2,}/).filter((x) => /^[^\s#:`$|>\-![<{\\\d]/.test(x) && !/:::|```/.test(x)) ?? []
      if (ref && parts.length) d.rewrite(ref, parts[rnd(parts.length)])
    }],
    ['本全体を置換', () => {
      const [a, b] = [['は', 'ハ'], ['時計', '時辰儀'], ['ハ', 'は']][rnd(3)]
      const done = d.amend(chapters, (state) => {
        let tr = state.tr
        const hits: number[] = []
        state.doc.descendants((n, pos) => { if (n.isText) for (let i = n.text!.indexOf(a); i >= 0; i = n.text!.indexOf(a, i + a.length)) hits.push(pos + i) })
        for (const at of hits.reverse()) tr = tr.insertText(b, at, at + a.length)
        return hits.length ? tr : null
      })
      swaps.push(done)
    }],
    ['置換を取り消す', () => { const last = swaps.pop(); if (last) d.unamend(last) }],
    ['ラベルを変える', () => {
      const labels = chapters.flatMap((p) => [...project.chapter(p).disk.matchAll(/\{#((?:sec|thm|def|fig)-[\w-]+)/g)].map((m) => m[1]))
      if (labels.length) d.rename(labels[rnd(labels.length)], `sec-new-${rnd(1000)}`)
    }],
    ['設計表', () => {
      const rows = rowsOf(d.state.doc, project.chapter(d.path).sidecar.topics).filter((r) => r.kind === 'text')
      const r = rows[rnd(rows.length || 1)]
      if (r) project.setTopics(d.path, { [r.bid]: rnd(4) ? { quote: topicAt(d.state.doc, r.bid, rnd(r.sentences.length + 1) - 1), role: '主張' } : undefined })
      if (rnd(3) === 0) d.addParagraph(bids()[0] ?? '', '設計した文。')
    }],
    ['外で書き換え', async () => {
      if (!(await d.save())) return
      const p = chapters[rnd(chapters.length)]
      const now = (await backend.readText(p))!
      const lines = now.split('\n')
      const at = lines.findIndex((l, i) => i > 6 + rnd(20) && /^[^\s#:`$|>\-![<{\\]/.test(l) && l.length > 8)
      if (at < 0) return
      lines[at] = lines[at].slice(0, 4) + '外' + lines[at].slice(4)
      await backend.writeText(p, lines.join('\n'), now)
      await d.checkDisk()
    }],
  ]
  if (split) {
    const col = () => d.columns[rnd(d.columns.length)]
    ops.push(
      ['横に出す', () => (d.putBeside(chapters[rnd(chapters.length)]), d.openBeside())],
      ['横に出す', () => (d.putBeside(chapters[rnd(chapters.length)]), d.openBeside())],
      ['列を移る', () => d.show(col().path)],
      ['列を移る', () => d.show(col().path)],
      ['左右を入れ替える', () => d.swapBeside()],
      ['畳む', () => d.foldBeside()],
      ['戻す', () => d.openBeside()],
      ['閉じる', () => rnd(3) || d.closeTwin()],
      ['新しいタブ', () => d.openTab(chapters[rnd(chapters.length)], col())],
      ['隣のタブ', () => d.turnTab(rnd(2) ? 1 : -1)],
      ['タブを閉じる', () => d.closeTab(rnd(2) ? undefined : chapters[rnd(chapters.length)])],
      ['タブを動かす', () => d.moveTab(chapters[rnd(chapters.length)], col(), chapters[rnd(chapters.length)])],
    )
  }
  if (folder) {
    const pair = () => pairNow(d)
    const slots = () => { const p = pair(); return p ? d.columns.flatMap((c) => slotsOf(d, p, c)) : [] }
    const some = <T,>(list: T[]) => list[rnd(list.length || 1)] as T | undefined
    const focus = (c: (typeof d.columns)[number] | undefined) => c && d.show(c.path)
    ops.push(
      ['対訳を開く', () => d.twin || d.openTwin(folder)],
      ['対訳を開く', () => d.twin || d.openTwin(folder)],
      ['対訳を閉じる', () => rnd(3) || d.closeTwin(rnd(2) > 0)],
      ['列を移る', () => focus(some(d.columns))],
      ['列を移る', () => focus(some(d.columns))],
      ['左右を入れ替える', () => rnd(2) || d.swapTwin()],
      ['訳を書く', () => { const s = some(slots().filter((x) => x.key.startsWith('new:'))); if (s) (write(d, s), rnd(3) && d.view.dispatch(d.state.tr.insertText('written '))) }],
      ['確かめる', () => { const s = some(slots().filter((x) => x.kind !== 'proposal')); if (s) (s.kind === 'gone' && rnd(2) ? remove(d, s) : confirm(d, s)) }],
      ['訳案をつくる', async () => {
        const p = pair()
        if (!p) return
        const real = backend.askAi
        backend.askAi = async (job) => ({ translations: [...job.prompt.matchAll(/<source n="(\d+)">\n([\s\S]*?)\n<\/source>/g)].map(([, n, text]) => ({ n: Number(n), text: rnd(6) ? text.replace(/[\u3040-\u9fff]+/g, 'word ') : 'x' })) })
        try {
          await d.translate({ path: p.target, from: p.source })
        } finally {
          backend.askAi = real
        }
      }],
      ['訳案を反映', () => { const all = slots().filter((x) => x.proposal); const s = some(all); if (s) accept(d, s.path, rnd(3) ? [s.proposal!] : all.filter((x) => x.path === s.path).map((x) => x.proposal!)) }],
      ['訳案を反映', () => { const s = some(slots().filter((x) => x.proposal)); if (s) accept(d, s.path, [s.proposal!]) }],
      ['次へ', () => goNext(d, rnd(2) ? 1 : -1)],
      ['確かめて次へ', () => settle(d)],
      ['対応付ける', () => rnd(3) || join(d)],
      ['訳さないを戻す', () => { const p = pair(); if (p && !rnd(3)) project.unskip(p.target) }],
    )
  }
  /**
   * 「要更新」や「原文なし」と出ている訳が、開き直すと何も言わずに訳し終えた扱いになっていないか。
   * 訳したときの記録が残っていて、その文が原文にあるなら、訳は合っている。記録が失われて、いまの原文と組み直されたときだけが誤り。
   */
  const same = async (): Promise<string> => {
    const fresh = await Project.open(backend, (await backend.currentProject())!)
    project.attend(d.path, d.main.path)
    for (const path of project.editions[0].book) {
      const peer = project.counterpart(path, folder!)
      if (!peer) continue
      const [now, then] = [project, fresh].map((p) => {
        const x = p.pairing(path, peer)
        const pairs = p.chapter(peer).sidecar.pairs ?? {}
        return x.targets.map((u) => ({ text: u.text.replace(/\s+/g, ' ').trim(), warned: x.stale.has(u.bid) || x.gone.has(u.bid), of: u.bid in pairs ? pairs[u.bid].map((a) => a.text).join('\n') : null }))
      })
      const lost = now.filter((a) => a.warned && !now.some((x) => x.text === a.text && !x.warned) && then.some((b) => b.text === a.text && !b.warned && b.of !== null && b.of !== a.of))
      if (lost.length) return `${peer} を開き直すと、知らせが消える\n画面: ${JSON.stringify(lost)}\n原稿: ${JSON.stringify(then.filter((b) => lost.some((a) => a.text === b.text)))}`
    }
    return ''
  }
  /** タブのおかしな所。1つの章のタブは1つだけで、出している章は必ずその列に並ぶ。 */
  const tabs = () => {
    const sides = [...d.columns.map((c) => ({ ...c.tabs, path: c.path })), d['hidden']]
    const all = sides.flatMap((x) => x.list)
    const odd = new Set(all).size !== all.length || sides.some((x) => (x.path ? !x.list.includes(x.path) : x.list.length) || (x.glance && !x.list.includes(x.glance)))
    return odd ? `タブがおかしい: ${JSON.stringify(sides)}` : ''
  }
  for (let i = 0; i < steps; i++) {
    const [name, run] = ops[rnd(ops.length)]
    log.push(`${name}@${d.path.split('/').at(-1)}`)
    try {
      await run()
      if (split && tabs()) return `${tabs()} … ${log.slice(-12).join(' ')}`
      if (i % 8 === 7) {
        if (!(await d.save())) return `保存できない: ${JSON.stringify(d.status)} … ${log.slice(-12).join(' ')}`
        if (notes() !== want) return `メモの数が ${want} ではなく ${notes()} … ${log.slice(-12).join(' ')}`
        if (split && new Set(d.columns.map((c) => c.path)).size !== d.columns.length) return `左右に同じ章が出ている … ${log.slice(-12).join(' ')}`
        if (folder || split) {
          for (const c of d.columns) if (!c.editor.state.doc.eq(project.chapter(c.path).doc)) return `${c.path} の画面と原稿が違う … ${log.slice(-12).join(' ')}`
        }
        if (folder) {
          const wrong = await same()
          if (wrong) return `${wrong}\n… ${log.slice(-14).join(' ')}`
        }
        for (const p of chapters) {
          const disk = (await backend.readText(p))!
          const again = openQmd(schema, disk).doc
          const mine = project.chapter(p).doc
          // 段落の端の空白と、空の段落は、Markdown には残らない。
          const texts = (x: typeof mine) => { const out: string[] = []; x.descendants((n) => void (n.isTextblock && n.textContent.trim() && out.push(`${n.type.name}: ${n.textBetween(0, n.content.size, '', (l) => `<${l.type.name}>`).replace(/ *<hardBreak> */g, '<br>').trim()}`))); return out }
          const [a, b] = [texts(mine), texts(again)]
          const at = a.findIndex((x, k) => x !== b[k])
          if (at >= 0 || a.length !== b.length) return `${p} を開き直すと変わる\n画面: ${a.slice(at, at + 2).join('\n      ')}\n原稿: ${b.slice(at, at + 2).join('\n      ')}\n… ${log.slice(-12).join(' ')}\n===\n${disk.split('\n').slice(...((k) => [Math.max(0, k - 14), k + 14])(disk.split('\n').findIndex((l) => l.includes((b[at] ?? '').replace(/^\w+: /, '').split('<')[0].slice(0, 10) || '\0')))).join('\n')}`
          mine.check()
        }
      }
    } catch (e) {
      return `${String(e)}\n${(e as Error).stack?.split('\n').slice(1, 5).join('\n')}\n… ${log.slice(-12).join(' ')}`
    }
  }
  return ''
}
