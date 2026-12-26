import { blocks } from '../src/platform/blocks'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { schema } from '../src/editor/schema'
import { memoryGit } from '../src/platform/memoryGit'
import type { Backend, ProjectInfo } from '../src/platform/backend'
import { openQmd } from '../src/qmd/open'
import { emptySource, serialize } from '../src/qmd/serialize'

/** テスト用の本。画面のテストも同じものを開く（`e2e/book/`）。 */
export const sample = (name: string) => readFileSync(new URL(`../e2e/book/${name}`, import.meta.url), 'utf8')
export const open = (text: string) => openQmd(schema, text)

/** 原文の控えを使わず、全部を書き出し直す。 */
export const rewrite = (text: string) => serialize(open(text).doc, emptySource())

/** pandoc が読んだ結果。空白の持ち方の違いだけ均す。 */
export function pandoc(text: string): unknown {
  const json = execFileSync('pandoc', ['-f', 'markdown+east_asian_line_breaks', '-t', 'json'], { input: text, encoding: 'utf8' })
  const clean = (x: any): any => {
    if (Array.isArray(x)) {
      const out: any[] = []
      for (const item of x.map(clean)) {
        const last = out.at(-1)
        if (item?.t === 'Str' && last?.t === 'Str') last.c += item.c
        else out.push(item)
      }
      return out
    }
    if (x && typeof x === 'object') {
      if (x.t === 'SoftBreak') return { t: 'Space' }
      if (x.t === 'Math' && typeof x.c[1] === 'string') return { t: 'Math', c: [x.c[0], x.c[1].trim()] }
      if (x.citationNoteNum !== undefined) x = { ...x, citationNoteNum: 0 }
      return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, clean(v)]))
    }
    return x
  }
  return clean(JSON.parse(json).blocks)
}

/** メモリの上のフォルダ。ほかの道具による変更は `files.set` でまねる。 */
export function memory(files: Record<string, string>, more: Partial<Backend> = {}) {
  const store = new Map(Object.entries(files))
  /** アプリと同じように、設定を別に持つ言語版のフォルダは分けて挙げる。 */
  const listed = () => {
    const all = [...store.keys()].filter((f) => f.endsWith('.qmd')).sort()
    const folders = [...store.keys()].flatMap((f) => /^([a-z]{2,3}(?:-\w+)*)\/_quarto\.yml$/.exec(f)?.[1] ?? []).sort()
    return { files: all.filter((f) => !folders.some((x) => f.startsWith(`${x}/`))), quarto: store.get('_quarto.yml') ?? null, editions: folders.map((folder) => ({ folder, files: all.filter((f) => f.startsWith(`${folder}/`)) })) }
  }
  const never = () => Promise.reject(new Error('テストでは使わない'))
  const backend: Backend = {
    kind: 'web',
    setLanguage: async () => {},
    currentProject: async () => ({ ...info, ...listed() }),
    pickProject: async () => info,
    createProject: never,
    openManual: never,
    recentProjects: async () => [],
    openRecent: never,
    awaited: async () => 0,
    rivals: async () => [],
    settle: async () => {},
    onMenu: () => () => {},
    readText: async (p) => store.get(p) ?? null,
    kana: async (x) => x,
    exporter: { profiles: async () => [], run: never, cancel: async () => {}, open: never, site: never },
    readBytes: never,
    async writeText(p, text, expected) {
      if ((store.get(p) ?? null) !== expected) return false
      store.set(p, text)
      return true
    },
    cover: blocks,
    listSources: async () => [],
    importSources: never,
    takeManuscript: never,
    addFile: never,
    putFigure: never,
    askAi: never,
    cancelAi: async () => {},
    aiState: async () => ({ commands: [], keys: [] }),
    aiModels: async () => [],
    keepAiKey: never,
    preview: never,
    textlint: async () => null,
    git: memoryGit(store),
    setFullscreen: async () => {},
    onClose() {},
    closeWindow() {},
    confirm: async () => true,
    ...more,
  }
  const info: ProjectInfo = { name: '本', path: '/本', files: Object.keys(files).filter((f) => f.endsWith('.qmd')).sort(), quarto: files['_quarto.yml'] ?? null }
  return { files: store, backend, info }
}
