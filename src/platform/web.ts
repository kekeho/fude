import type { Backend, CoverTools, Git, ProjectInfo } from './backend'
import { blocks } from './blocks'
import { memoryGit, type MemoryCommit } from './memoryGit'
import { t } from '../i18n'

declare global {
  interface Window {
    /** 見本のかわりに開く本（ファイル名と中身）。試すときに、先に入れておく。 */
    __fudeBook?: { name: string; files: Record<string, string>; commits?: MemoryCommit[] | null; /** 資料の場所と、その URL。 */ sources?: Record<string, string> }
    /** 書体を使う仕事の代わり。 */
    __fudeCover?: Partial<CoverTools>
    /** 送り先やほかの端末との、やりとりの代わり。 */
    __fudeShared?: { git?: Partial<Git>; backend?: Partial<Backend> }
  }
}

/** ブラウザで動かすときの代わり。`sample/` をメモリに載せ、書き込みもメモリだけ。 */
export async function webBackend(): Promise<Backend> {
  const texts = import.meta.glob<string>(['../../sample/**/*.{qmd,yml,bib,svg}', '../../sample/**/.fude/**/*.json'], {
    query: '?raw',
    import: 'default',
    eager: true,
  })
  const binaries = import.meta.glob<string>('../../sample/sources/*.{pdf,png,jpg}', { query: '?url', import: 'default', eager: true })
  const strip = (p: string) => p.replace('../../sample/', '')
  const book = window.__fudeBook
  const files = new Map(Object.entries(book?.files ?? Object.fromEntries(Object.entries(texts).map(([p, t]) => [strip(p), t]))))
  const urls = new Map(book?.sources ? Object.entries(book.sources) : Object.entries(binaries).map(([p, u]) => [strip(p), u]))
  // 画面の言語を替えても、同じ本とみなす。
  let path = t('（サンプル）')
  let name = book?.name ?? t('サンプルの本')
  const info = (): ProjectInfo => {
    const all = [...files.keys()].filter((p) => p.endsWith('.qmd')).sort()
    const folders = [...files.keys()].flatMap((p) => /^([a-z]{2,3}(?:-[A-Za-z0-9]+)*)\/_quarto\.yml$/.exec(p)?.[1] ?? []).sort()
    const inside = (folder: string) => all.filter((p) => p.startsWith(`${folder}/`))
    return {
      name,
      path,
      files: all.filter((p) => !folders.some((f) => p.startsWith(`${f}/`))),
      quarto: files.get('_quarto.yml') ?? null,
      editions: folders.map((folder) => ({ folder, files: inside(folder) })),
    }
  }
  const git = memoryGit(files, book?.commits)
  const appOnly = () => Promise.reject(new Error(t('この機能はアプリ版で利用できます')))
  return {
    kind: 'web',
    setLanguage: async () => {},
    currentProject: async () => info(),
    pickProject: async () => info(),
    async createProject(title, made) {
      files.clear()
      urls.clear()
      git.forget()
      Object.entries(made).forEach(([p, text]) => files.set(p, text))
      name = path = title
      return info()
    },
    openManual: appOnly,
    recentProjects: async () => [{ name: info().name, path: info().path }],
    openRecent: async () => info(),
    awaited: async () => 0,
    rivals: async () => [],
    settle: async () => {},
    onMenu: () => () => {},
    readText: async (path) => files.get(path) ?? null,
    async readBytes(path) {
      const url = urls.get(path)
      if (url) return new Uint8Array(await (await fetch(url)).arrayBuffer())
      const text = files.get(path)
      if (text === undefined) throw new Error(t('ファイルが見つかりません: {path}', { path }))
      return new TextEncoder().encode(text)
    },
    async writeText(path, text, expected) {
      if ((files.get(path) ?? null) !== expected) return false
      files.set(path, text)
      return true
    },
    listSources: async () => [...[...urls.keys()].filter((p) => p.startsWith('sources/')), ...[...files.keys()].filter((p) => p.startsWith('sources/'))].sort(),
    importSources: appOnly,
    takeManuscript: appOnly,
    async addFile(folder, name, data) {
      const [, stem, ext] = /^(.*?)(\.[^.]*)?$/.exec(name)!
      let path = `${folder}/${name}`
      for (let n = 2; urls.has(path) || files.has(path); n++) path = `${folder}/${stem}-${n}${ext ?? ''}`
      urls.set(path, URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>])))
      return path
    },
    async putFigure(path, data) {
      urls.set(path, URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>])))
    },
    // 漢字の読みは、アプリ版でだけ引ける。
    kana: async (text) => (/[\u3400-\u9fff]/.test(text) ? '' : text.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))),
    askAi: appOnly,
    cancelAi: async () => {},
    aiState: async () => ({ commands: [], keys: [] }),
    aiModels: async () => [],
    keepAiKey: appOnly,
    preview: appOnly,
    textlint: async () => null,
    git: { ...git, ...window.__fudeShared?.git },
    cover: {
      ...blocks,
      async export() {
        files.set('cover/cover.pdf', '%PDF')
        files.set('cover/cover.png', 'PNG')
      },
      ...window.__fudeCover,
    },
    exporter: { profiles: async () => [], run: appOnly, cancel: async () => {}, open: appOnly, site: appOnly },
    setFullscreen: async () => {},
    onClose() {},
    closeWindow() {},
    confirm: async (message) => window.confirm(message),
    ...window.__fudeShared?.backend,
  }
}
