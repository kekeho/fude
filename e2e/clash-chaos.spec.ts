import { expect, test } from '@playwright/test'
import './app'

/**
 * 節の移動、取り消し、保存、ほかのアプリの変更、読み直しを、でたらめな順で重ねる。
 * 最後に全部を書き終えたとき、どの段落も、ファイルのどこかにちょうど1つある。`CLASH=種,種` で種を変える。
 * 「直しながら」では、移した段落を分けたり、つなげたり、書き足したりもする。どの文も失わず、二重になるのは、知らせたときだけ。
 */
const seeds = process.env.CLASH?.split(',').map(Number) ?? [1, 2, 3, 4, 5, 6, 7, 8]
const NAMES = ['a', 'b', 'c']
const chapter = (c: string) => `# 章${c} {#sec-${c}}\n\n${c}の前書き．\n\n${[1, 2, 3].map((i) => `## 節${c}${i} {#sec-${c}${i}}\n\n目印${c}${i}甲．\n\n目印${c}${i}乙．`).join('\n\n')}\n`
const FILES = { '_quarto.yml': `project:\n  type: book\nbook:\n  title: 本\n  chapters:\n${NAMES.map((c) => `    - ${c}.qmd\n`).join('')}`, ...Object.fromEntries(NAMES.map((c) => [`${c}.qmd`, chapter(c)])) }

for (const [name, editing] of [['', false], ['直しながら', true]] as const)
  for (const seed of seeds)
  test(`${name}ぶつかりながら節を移す ${seed}`, async ({ page }) => {
    await page.addInitScript((files) => (window.__fudeBook = { name: '本', files }), FILES)
    await page.goto('/')
    await page.waitForFunction(() => window.__desk)
    const wrong = await page.evaluate(async ([seed, editing]) => {
      const d = window.__desk!
      const { project } = d
      const { backend } = project
      let s = seed * 7919
      const rnd = (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) >> 8) % n
      const paths = project.book.slice()
      const log: string[] = []
      const backs: (() => number)[] = []
      let outside = 0
      /** 二重かもしれないと知らせたか。 */
      let warned = false
      const say = d.say.bind(d)
      d.say = (text, ...rest) => {
        if (text.includes('同じ文が2か所にないか')) warned = true
        say(text, ...rest)
      }
      /** 目印のある段落を選んで、直す。 */
      const edit = () => {
        d.show(paths[rnd(3)])
        const spots: number[] = []
        d.state.doc.forEach((n, pos) => void (n.type.name === 'paragraph' && n.textContent.includes('目印') && spots.push(pos)))
        if (!spots.length) return
        const pos = spots[rnd(spots.length)]
        const node = d.state.doc.nodeAt(pos)!
        const how = rnd(3)
        log.push(`直す${how}@${d.path}`)
        if (how === 0) d.view.dispatch(d.state.tr.insertText('追記．', pos + 1 + node.content.size))
        else if (how === 1) d.view.dispatch(d.state.tr.split(pos + 1 + node.content.size).insertText('分けた文．', pos + 3 + node.content.size))
        else if (d.state.doc.resolve(pos).nodeBefore?.type.name === 'paragraph') d.view.dispatch(d.state.tr.join(pos))
      }
      const settle = async () => {
        for (let i = 0; i < 30 && (project.dirty || d.status.kind === 'conflict'); i++) {
          await d.save()
          if (d.status.kind === 'conflict') await d.reload(d.status.message)
        }
      }
      const check = async () => {
        await settle()
        const all = (await Promise.all(paths.map((p) => backend.readText(p)))).join('\n')
        const bad: string[] = []
        for (const c of ['a', 'b', 'c']) for (const i of [1, 2, 3]) for (const said of [`節${c}${i} `, `目印${c}${i}甲`, `目印${c}${i}乙`]) if (editing && warned ? all.split(said).length < 2 : all.split(said).length !== 2) bad.push(`${said}が${all.split(said).length - 1}個`)
        for (let i = 0; i < outside; i++) if (!all.includes(`よそ${i}番．`)) bad.push(`よそ${i}がない`)
        if (project.dirty) bad.push('書き終わらない')
        return bad
      }
      for (let step = 0; step < 60; step++) {
        const path = paths[rnd(3)]
        const to = paths[rnd(3)]
        const op = rnd(8)
        if (editing && rnd(4) === 0) edit()
        if (op < 3) {
          const heads = project.chapter(path).doc.children.filter((n) => n.type.name === 'heading').slice(1)
          if (!heads.length || path === to) continue
          const back = d.moveSection(heads[rnd(heads.length)].attrs.bid, path, to)
          if (back) (backs.push(back), log.push(`${path}→${to}`))
        } else if (op === 3) (log.push('取り消す'), backs.pop()?.())
        else if (op === 4) (log.push('保存'), await d.save())
        else if (op === 5) {
          const text = (await backend.readText(path))!
          await backend.writeText(path, `${text.trimEnd()}\n\nよそ${outside++}番．\n`, text)
          log.push(`よそが${path}`)
        } else if (op === 6) (log.push(`開く${path}`), d.show(path))
        else if (d.status.kind === 'conflict') (log.push(`読み直す${d.status.message}`), await d.reload(d.status.message))
        if (step % 20 === 19) {
          const bad = await check()
          if (bad.length) return `${bad.join('、')} … ${log.join(' ')}`
          log.push('｜')
        }
      }
      return ''
    }, [seed, editing] as const)
    expect(wrong).toBe('')
  })
