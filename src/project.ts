import { isWired, wire } from './cover/wiring'
import { FILTER, ownGloss, RUBY_FILES, RUBY_YML, usesGloss } from './qmd/ruby'
import { ownScience, SCIENCE_FILES, SCIENCE_FILTER, SCIENCE_YML, scienceReason, type ScienceReason } from './qmd/science'
import type { Node } from '@tiptap/pm/model'
import { parse as parseYaml } from 'yaml'
import { appendChapter, canArrange, insertChapter, listedChapters as chapterFiles } from './chapters'
import { backPageIn, dropRefTitle, INDEX_FILES, INDEX_FILTER, INDEX_YML, PAGE_FILES, pageText, usesExtension, type BackPage } from './qmd/backmatter'
import { bookParts, langOf, numbers, plainHead, type Part } from './book'
import { bare, editionFrom, inFolder, isLanguage, wordsFor, type Edition } from './editions/edition'
import { readFrontmatter } from './qmd/frontmatter'
import { resolvePath } from './qmd/paths'
import { digests, markOf, markText } from './editions/marks'
import { anchorOf, keptAnchor, pair, unitFor, unitsOf, type Pairing } from './editions/pairs'
import { schema } from './editor/schema'
import { mathRuns } from './figure/label'
import { eachBlock, newId } from './editor/ids'
import { findBlock } from './editor/flatten'
import type { Backend, ProjectInfo } from './platform/backend'
import { CANVAS_FILE, isCanvasRef, LOGIC_FILE, readLogic, refKey, refuse, writeLogic, type Edge, type Logic, type Ref } from './logic/graph'
import { emptyCanvas, isCanvasEmpty, readCanvas, writeCanvas, type CanvasData } from './canvas/model'
import { CanvasStore } from './canvas/store'
import { divLabel, REF_KINDS } from './qmd/attrs'
import { parseBib, type BibEntry } from './qmd/bib'
import { citeNumbersOf, detectCiteStyle, type CiteStyle } from './qmd/citeStyle'
import { formatEntry, insertEntry, keyFor, mannerOf, readEntries, removeEntry, replaceEntry, type Found, type RawEntry } from './qmd/bibfile'
import { countDrafts, liftDrafts, lowerDrafts } from './qmd/drafts'
import { mergeMacros, readMacros, readMacroWarnings, texFiles, type MacroWarning } from './qmd/macros'
import { readNotes } from './qmd/texWords'
import { openQmd, type Opened } from './qmd/open'
import { parse, type Json } from './qmd/parse'
import { blockQmd, faithful, serialize } from './qmd/serialize'
import { sameIds } from './transplant'
import type { Trace, Wording } from './history/track'
import { labelOf, placeAt, plain, reattach } from './sidecar/match'
import { mergeCanvas, mergeLogic, mergeSidecar, reconcileLogicWithCanvas } from './sidecar/merge'
import { isEmpty, readSidecar, writeSidecar, type Anchor, type DraftKind, type Evidence, type Finding, type Note, type Place, type Proposal, type Sidecar, type Topic } from './sidecar/types'
import { inBook, setBookLang, t, withBookLang } from './i18n'
import { addTerm, dropTerm, loadTerms, TERMS_FILE, type Term } from './review/terms'
import { readSymbols, SYMBOLS_FILE, symbolsMarkdown, writeSymbols, type SymbolEntry } from './review/symbols'

export interface Chapter {
  path: string
  /** 最後に読んだか書いた中身。ほかの道具による変更を見つけるのに使う。 */
  disk: string
  sidecarDisk: string | null
  opened: Opened
  /** いまの文書。編集のたびに差し替わる。 */
  doc: Node
  /** 最後に読んだか書いたときの文書。 */
  saved: Node
  /** `saved` のときまでに、ラベルを替えた回数（`Project.renames`）。 */
  renames: number
  sidecar: Sidecar
  dirty: boolean
}

export interface Label {
  label: string
  path: string
  block: string
  kind: string
  title: string
  /** 章そのものを指すとき、「第3章」。 */
  chapter?: string
}

/** 書き換えた設定ファイルの、前と後。 */
export interface Arranged {
  path: string
  before: string
  after: string
}

export type SaveResult = 'saved' | 'clean' | 'conflict'

/** 執筆メモをメタデータに移した記録。元に戻すのに使う。 */
export interface Lifted {
  backup: string
  count: number
  files: { path: string; before: Node; after: Node; notes: string[] }[]
}

const BOOK_FILE = '_quarto.yml'
export const sidecarPath = (path: string) => `.fude/${path}.json`
const NONE: never[] = []

/** 開いているフォルダ全体。画面はこれを見て描く。 */
export class Project {
  readonly chapters = new Map<string, Chapter>()
  /** 開いているすべての原稿。元の本の章が先で、載っていない原稿、言語版の順。 */
  order: string[] = []
  /** 元の本と、言語版。 */
  editions: Edition[] = [editionFrom('', 'ja', [], null)]
  /** 左の列に出している版。アウトライン、進捗、検索などは、この版のものを出す。 */
  front = ''
  /** カーソルのある版。参照の候補や「定理」の言葉は、この版に合わせる。並べて書いているときは `front` と違うことがある。 */
  private writing = ''
  private edition = (folder: string) => this.editions.find((e) => e.folder === folder) ?? this.editions[0]
  editionOf = (path: string): Edition => this.editions.find((e) => e.folder && path.startsWith(`${e.folder}/`)) ?? this.editions[0]
  /** 本の章。`_quarto.yml` に章の並びがなければ、すべての原稿。 */
  get book() {
    return this.edition(this.front).book
  }
  /** 部ごとの章。最後に、本に載っていない原稿。 */
  get parts(): Part[] {
    return this.edition(this.front).parts
  }
  /** いまの版の、すべての原稿。 */
  get shelf() {
    return this.edition(this.front).shelf
  }
  get here() {
    return this.edition(this.front)
  }
  get labels() {
    return this.edition(this.writing).labels
  }
  /** 書いている章と、左の列の章を知らせる。 */
  attend(path: string, front = path) {
    const prevFront = this.front
    this.front = this.editionOf(front).folder
    this.writing = this.editionOf(path).folder
    setBookLang(wordsFor(this.editionOf(path).lang))
    if (this.front !== prevFront && this.chapters.size > 0) {
      void this.readCiteStyle().then(() => this.changed())
    }
  }
  /** その章の版の言葉で描く。 */
  speaking = <T>(path: string, f: () => T): T => withBookLang(wordsFor(this.editionOf(path).lang), f)
  bib: BibEntry[] = []
  /** 本が定めた数式の命令。 */
  macros: Record<string, string> = {}
  /** 読み取れなかったマクロ定義（ファイル名付き）。 */
  macroWarnings: (MacroWarning & { file: string })[] = []
  /** 命令の、引数の数と説明。 */
  notation: Record<string, { args: number; optional?: string; note: string }> = {}
  /** 本が決めた表記のルール（`prh.yml`）。元の本の言語のものなので、言語版では使わない。 */
  get terms(): Term[] {
    return this.front || this.writing ? NONE : this.rules
  }
  private rules: Term[] = []
  logic: Logic = { version: 1, edges: [] }
  private logicDisk: string | null = null
  private logicDirty = false
  canvas: CanvasData = emptyCanvas()
  private canvasDisk: string | null = null
  private canvasDirty = false
  /** リフレッシュ等でディスク側から確定した着想カードの削除 ID（dirty な logic の再整合・保存リトライまで保持する）。 */
  private confirmedDeletedIdeas = new Set<string>()
  readonly canvasStore: CanvasStore
  /** 本で使う記号の一覧（.fude/symbols.json）。 */
  symbols: SymbolEntry[] = []
  private symbolsDisk: string | null = null
  private listeners = new Set<() => void>()
  version = 0

  private constructor(
    readonly backend: Backend,
    public info: ProjectInfo,
  ) {
    this.canvasStore = new CanvasStore(this)
  }

  /** `.fude/canvas.json` の読み込みに失敗したときのエラー。原稿の開封自体は妨げない。 */
  canvasLoadError: string | null = null

  static async open(backend: Backend, info: ProjectInfo): Promise<Project> {
    const p = new Project(backend, info)
    await p.lineUp()
    p.attend('')
    const [logicDisk, canvasRead, symbolsDisk] = await Promise.all([
      backend.readText(LOGIC_FILE),
      backend.readText(CANVAS_FILE).then(
        (text) => ({ ok: true as const, text }),
        (err) => ({ ok: false as const, err }),
      ),
      backend.readText(SYMBOLS_FILE).catch(() => null),
    ])
    p.logicDisk = logicDisk
    p.logic = readLogic(p.logicDisk)
    if (!canvasRead.ok) {
      p.canvasDisk = null
      p.canvas = emptyCanvas()
      p.canvasLoadError = canvasRead.err instanceof Error ? canvasRead.err.message : String(canvasRead.err)
    } else {
      p.canvasDisk = canvasRead.text
      try {
        p.canvas = readCanvas(p.canvasDisk)
        p.canvasLoadError = null
      } catch (e) {
        p.canvas = emptyCanvas()
        p.canvasLoadError = e instanceof Error ? e.message : String(e)
      }
    }
    if (p.canvasLoadError === null) {
      const reconciled = reconcileLogicWithCanvas(p.logic, p.canvas)
      if (reconciled !== p.logic) {
        p.logic = reconciled
        p.logicDirty = true
      }
    }
    p.symbolsDisk = symbolsDisk
    p.symbols = readSymbols(p.symbolsDisk)
    await Promise.all(p.order.map((path) => p.read(path)))
    await p.readBib()
    await p.readTerms()
    p.reindex()
    return p
  }

  /** 目次の並びを、本の設定から組み立てる。言語版も同じ。 */
  private async lineUp() {
    const { files, quarto, editions = [] } = this.info
    const read = (path: string) => this.backend.readText(path).catch(() => null)
    const old = new Map(this.editions.map((e) => [e.folder, e]))
    const main = editionFrom('', (await langOf(quarto, read)) ?? 'ja', files, quarto)
    const others = await Promise.all(
      editions
        .filter((e) => isLanguage(e.folder))
        .map(async ({ folder, files }) => {
          const own = await read(`${folder}/${BOOK_FILE}`)
          return editionFrom(folder, (await langOf(own, (path) => read(`${folder}/${path}`))) ?? folder, files, own)
        }),
    )
    this.editions = [main, ...others]
    for (const e of this.editions) e.labels = old.get(e.folder)?.labels ?? e.labels
    this.order = this.editions.flatMap((e) => e.shelf)
  }

  /**
   * 目次（`_quarto.yml`）を書き換える。`fresh` があれば、先にその原稿をつくる。
   * 開いている原稿や取り消しの履歴は、そのまま残す。書き換える前の設定を返す。`folder` は、書き換える版。
   */
  arrange(edit: (quarto: string) => string, fresh?: { path: string; text: string }, folder = this.front): Promise<string> {
    return this.enqueue(async () => {
      const file = inFolder(BOOK_FILE, '', folder)
      const before = await this.backend.readText(file)
      if (before === null) throw new Error(t('本のフォルダに _quarto.yml がありません。'))
      const after = edit(before)
      if (fresh && !(await this.backend.writeText(fresh.path, fresh.text, null))) throw new Error(t('{path} は、すでにあります。別のファイル名にしてください。', { path: fresh.path }))
      if (after !== before && !(await this.backend.writeText(file, after, before))) throw new Error(t('_quarto.yml が別のアプリで変更されました。もう一度お試しください。'))
      await this.relist()
      return before
    })
  }
  /** 原稿の一覧を作り直し、増えた原稿を読む。 */
  private async relist() {
    this.info = (await this.backend.currentProject()) ?? this.info
    await this.lineUp()
    await Promise.all(this.order.filter((path) => !this.chapters.has(path)).map((path) => this.read(path)))
    await this.readCiteStyle()
    this.reindex()
    this.changed()
  }

  /**
   * 並びが同じほかの版にも、同じ変更をする。`before` は、変える前のこちらの設定。
   * 並びが違うもの、書き方が違って動かせないものには触らない。変えたものを返す。
   * まだない章は、題だけの原稿をつくる。ないまま載せると、その版が組めなくなる。
   */
  arrangeTwins(edit: (quarto: string) => string, before: string, folder = this.front): Promise<Arranged[]> {
    return this.enqueue(async () => {
      const done: Arranged[] = []
      const mine = JSON.stringify(chapterFiles(before))
      for (const twin of this.editions) {
        if (twin.folder === folder) continue
        const path = inFolder(BOOK_FILE, '', twin.folder)
        const text = await this.backend.readText(path).catch(() => null)
        if (text === null || JSON.stringify(chapterFiles(text)) !== mine) continue
        try {
          const after = edit(text)
          if (after === text) continue
          for (const x of chapterFiles(after)) {
            const own = inFolder(x, '', twin.folder)
            const model = this.chapters.get(inFolder(x, '', folder))
            if (chapterFiles(text).includes(x) || !model || (await this.backend.readText(own)) !== null) continue
            await this.backend.writeText(own, this.stub(model.path, twin.folder), null)
          }
          if (await this.backend.writeText(path, after, text)) done.push({ path, before: text, after })
        } catch {
          // 動かせない書き方。本人が直す。
        }
      }
      if (done.length) await this.relist()
      return done
    })
  }
  /** `arrangeTwins` を戻す。そのあとで書き換えられていたら、そのままにする。 */
  async restoreTwins(done: Arranged[]) {
    for (const x of done) await this.backend.writeText(x.path, x.before, x.after)
    if (done.length) await this.enqueue(() => this.relist())
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => void this.listeners.delete(f)
  }
  changed() {
    this.version++
    this.listeners.forEach((f) => f())
  }

  // ───── 読む ─────

  private async read(path: string) {
    const [text, meta] = await Promise.all([this.backend.readText(path), this.backend.readText(sidecarPath(path))])
    this.chapters.set(path, this.build(path, text ?? '', meta, readSidecar(meta)))
  }

  private build(path: string, disk: string, sidecarDisk: string | null, sidecar: Sidecar, was?: Map<string, string>, before: readonly Node[] = []): Chapter {
    const opened = openQmd(schema, disk, (parsed) => (reattach(parsed.doc, sidecar.anchors), sameIds(parsed.doc, before).forEach((id, now) => was?.set(now, id))))
    return { path, disk, sidecarDisk, opened, doc: opened.doc, saved: opened.doc, renames: this.renames.length, sidecar, dirty: false }
  }

  citeStyle: CiteStyle = 'author-year'
  /** いま開いている版での、引用の登場順番号。 */
  citeNumbers = (): Map<string, number> =>
    citeNumbersOf(
      this.here.book.map((p) => this.chapters.get(p)?.doc).filter((d): d is Node => !!d),
      new Set(this.bib.map((b) => b.key)),
    )

  private async readCiteStyle() {
    let cslPath: string | null = null
    try {
      const csl = (parseYaml(this.here?.quarto ?? this.info.quarto ?? '') as { csl?: unknown } | null)?.csl
      if (typeof csl === 'string' && csl.trim()) cslPath = csl.trim()
    } catch {
      // 書きかけの設定ファイル
    }
    if (!cslPath) {
      for (const path of this.order) {
        const fm = this.chapters.get(path)?.doc.firstChild
        if (fm?.type.name !== 'frontmatter') continue
        try {
          const csl = (parseYaml(String(fm.attrs.text ?? '')) as { csl?: unknown } | null)?.csl
          if (typeof csl === 'string' && csl.trim()) {
            cslPath = resolvePath(path, csl.trim()) ?? csl.trim()
            break
          }
        } catch {
          // 書きかけの YAML
        }
      }
    }
    const resolved = cslPath && this.front ? (resolvePath(inFolder('_quarto.yml', '', this.front), cslPath) ?? cslPath) : cslPath
    const xml = resolved ? await this.backend.readText(resolved).catch(() => null) : null
    this.citeStyle = detectCiteStyle(xml, cslPath)
  }

  /** 文献ファイル。1つ目に書き足す。 */
  private bibFiles: { path: string; text: string }[] = []
  private async readBib() {
    await this.readCiteStyle()
    const paths = new Set<string>()
    const add = (x: unknown) => [x].flat().forEach((v) => typeof v === 'string' && paths.add(v))
    try {
      add((parseYaml(this.info.quarto ?? '') as { bibliography?: unknown } | null)?.bibliography)
    } catch {
      // 書きかけの設定ファイル
    }
    // 原稿の YAML だけに bibliography を書いた論文フォルダからも読む。
    for (const path of this.order) {
      const fm = this.chapters.get(path)?.doc.firstChild
      if (fm?.type.name !== 'frontmatter') continue
      try {
        const bib = (parseYaml(String(fm.attrs.text ?? '')) as { bibliography?: unknown } | null)?.bibliography
        for (const v of [bib].flat()) {
          if (typeof v !== 'string') continue
          const resolved = resolvePath(path, v)
          if (resolved) paths.add(resolved)
        }
      } catch {
        // 書きかけの YAML
      }
    }
    const texts = await Promise.all([...paths].map(async (path) => ({ path, text: await this.backend.readText(path).catch(() => null) })))
    this.bibFiles = texts.map((f) => ({ path: f.path, text: f.text ?? '' }))
    this.bib = this.bibFiles.flatMap((f) => parseBib(f.text))
    const texPaths = texFiles(this.info.quarto)
    const macros = await Promise.all(texPaths.map((p) => this.backend.readText(p).catch(() => null)))
    this.macros = mergeMacros(macros.map((t) => (t ? readMacros(t) : {})))
    this.macroWarnings = macros.flatMap((t, i) => (t ? readMacroWarnings(t).map((w) => ({ ...w, file: texPaths[i] })) : []))
    this.notation = Object.assign({}, ...macros.map((t) => (t ? readNotes(t) : {})))
  }
  /** ほかの道具が文献ファイルを直していたら読み直す。 */
  refreshBib(): Promise<void> {
    return this.enqueue(async () => {
      const was = this.bibFiles
      const now = await Promise.all(was.map((f) => this.backend.readText(f.path).catch(() => null)))
      if (now.every((text, i) => text === null || text === was[i].text)) return
      await this.readBib()
      this.changed()
    })
  }

  /** 原稿のほかに、本をつくるのに要るもの。fude が書き換えることがあるので、原稿と一緒にコミットする。 */
  isPart = (path: string): boolean => path.startsWith('figures/') || /^sources\/(?:[^/]+\.svg|\.gitignore)$/.test(path) || /^(?:[\w-]+\/)?_filters\/fude-(?:ruby|index|science)\.(?:lua|yml)$/.test(path) || /^(?:[\w-]+\/)?_styles\/[\w-]+\.csl$/.test(path) || path === BOOK_FILE || path === TERMS_FILE || this.editions.some((e) => e.folder && (path === `${e.folder}/${BOOK_FILE}` || path.startsWith(`${e.folder}/figures/`) || path.startsWith(`.fude/${e.folder}/`))) || this.bibFiles.some((f) => f.path === path)

  /** 記号の一覧を更新して `.fude/symbols.json` に保存する。 */
  saveSymbols(next: SymbolEntry[]): Promise<void> {
    return this.enqueue(async () => {
      const text = writeSymbols(next)
      await this.backend.writeText(SYMBOLS_FILE, text, this.symbolsDisk).catch(() => this.backend.writeText(SYMBOLS_FILE, text, null))
      this.symbolsDisk = text
      this.symbols = next
      this.changed()
    })
  }
  /** 巻末の記号一覧ページ（`symbols.qmd`）を書き出し、目次に未登録なら本の終わりに追加する。 */
  async writeSymbolsPage(file = 'symbols.qmd'): Promise<string> {
    const { folder, quarto } = this.here
    const path = inFolder(file, '', folder)
    const content = symbolsMarkdown(this.symbols)
    const chapters = chapterFiles(quarto ?? '')
    const canAdd = canArrange(quarto) && !chapters.includes(file)
    if (canAdd) {
      const edit = (q: string) => {
        const list = chapterFiles(q)
        if (list.includes(file)) return q
        const before = list.includes(PAGE_FILES.references) ? PAGE_FILES.references : list.includes(PAGE_FILES.index) ? PAGE_FILES.index : null
        return before ? insertChapter(q, file, before, 'before') : appendChapter(q, file)
      }
      await this.arrangeTwins(edit, await this.arrange(edit, { path, text: content }, folder), folder)
      return path
    }
    await this.enqueue(async () => {
      const before = await this.backend.readText(path).catch(() => null)
      await this.backend.writeText(path, content, before)
    })
    return path
  }

  /**
   * ルビと圏点を使っている本に、書き出し用のフィルターを置き、本の設定に1行足す。足したときだけ true。
   * 自分でルビのフィルターを組み込んでいる本には、触らない。
   */
  readyGloss(): Promise<boolean> {
    return (async () => {
      let added = false
      for (const { folder, shelf } of this.editions) {
        if (this.glossed.has(folder) || !shelf.some((path) => usesGloss(this.chapter(path).disk))) continue
        // 書き換えられない設定なら、知らせるのは1回だけにする。
        this.glossed.add(folder)
        const quarto = await this.backend.readText(inFolder(BOOK_FILE, '', folder))
        if (quarto === null || ownGloss(quarto) || isWired(quarto, RUBY_FILES.yml)) continue
        await this.addFilter(folder, RUBY_FILES, FILTER, RUBY_YML)
        added = true
      }
      return added
    })()
  }
  private glossed = new Set<string>()

  /** 直近の `readyScience()` でフィルターを追加した理由。 */
  lastScienceReason: ScienceReason = 'chem'

  /**
   * 化学式・単位・微分・ブラケット・結合表・PDF 図を使っている本に、書き出し用のフィルターを置き、本の設定に1行足す。
   */
  readyScience(): Promise<boolean> {
    return (async () => {
      let added = false
      for (const { folder, shelf } of this.editions) {
        if (this.scienced.has(folder)) continue
        let reason: ScienceReason | null = null
        for (const path of shelf) {
          reason = scienceReason(this.chapter(path).disk)
          if (reason) break
        }
        if (!reason) continue
        this.scienced.add(folder)
        const quarto = await this.backend.readText(inFolder(BOOK_FILE, '', folder))
        if (quarto === null || ownScience(quarto) || isWired(quarto, SCIENCE_FILES.yml)) continue
        await this.addFilter(folder, SCIENCE_FILES, SCIENCE_FILTER, SCIENCE_YML)
        this.lastScienceReason = reason
        added = true
      }
      return added
    })()
  }
  private scienced = new Set<string>()

  // ───── 文献 ─────

  get references(): (RawEntry & { file: string })[] {
    return this.bibFiles.flatMap((f) => readEntries(f.text).map((e) => ({ ...e, file: f.path })))
  }
  /** ファイルに書いてあるとおりの1項目。 */
  referenceText(file: string, key: string): string {
    const text = this.bibFiles.find((f) => f.path === file)?.text ?? ''
    const e = readEntries(text).find((x) => x.key === key)
    return e ? text.slice(e.start, e.end) : ''
  }
  /** この本の書き方で、キーを決めて1項目にする。 */
  reference(found: Found & { key?: string }): { key: string; text: string } {
    const manner = this.bibManner
    const taken = new Set(this.bib.map((b) => b.key))
    const key = found.key && !taken.has(found.key) ? found.key : keyFor(found, manner, taken)
    return { key, text: formatEntry({ ...found, key }, manner) }
  }
  get bibManner() {
    return mannerOf(this.bibFiles[0]?.text ?? '')
  }
  private editBib(file: string, edit: (text: string) => string | null): Promise<void> {
    return this.enqueue(async () => {
      const before = await this.backend.readText(file)
      const after = edit(before ?? '')
      if (after === null) throw new Error(t('文献が {path} に見つかりません。', { path: file }))
      if (!(await this.backend.writeText(file, after, before))) throw new Error(t('{path} が別のアプリで変更されています', { path: file }))
      await this.readBib()
      this.changed()
    })
  }
  /** 文献ファイルに足す。まだなければつくり、本の設定に1行足す。 */
  async addReference(entry: string): Promise<void> {
    const first = !this.bibFiles.length
    const file = this.bibFiles[0]?.path ?? (await this.startBib())
    await this.editBib(file, (text) => insertEntry(text, entry, mannerOf(text)))
    // 索引だけがある本では、文献の一覧が索引のあとに続かないように、ページを分ける。
    if (first && this.backPage('index') && this.canAddBackPage('references')) await this.addBackPage('references').catch(() => {})
  }
  async changeReference(file: string, key: string, entry: string) {
    await this.editBib(file, (text) => replaceEntry(text, key, entry))
  }
  async dropReference(file: string, key: string) {
    await this.editBib(file, (text) => removeEntry(text, key))
  }
  private async startBib(): Promise<string> {
    const file = 'references.bib'
    await this.arrange((quarto) => {
      const after = `${quarto.replace(/\n*$/, '')}\n\nbibliography: ${file}\n`
      if ((parseYaml(after) as { bibliography?: string }).bibliography !== file) throw new Error(t('{path} に文献ファイルを登録できませんでした。bibliography の行を追加してください。', { path: BOOK_FILE }))
      return after
    }, undefined, '')
    // 言語版も、同じ文献を使う。自分で文献を決めている版や、足せない版には触らない。
    for (const { folder, quarto } of this.editions) if (folder && !/^bibliography:/m.test(quarto ?? '')) await this.arrange((q) => `${q.replace(/\n*$/, '')}\n\nbibliography: ../${file}\n`, undefined, folder).catch(() => {})
    return file
  }

  private termsKey = ''
  /** 表記のルールを読む。変わっていなければ、前のものをそのまま使う。 */
  async readTerms() {
    const terms = await loadTerms((path) => this.backend.readText(path))
    const key = JSON.stringify(terms.map((x) => [x.expected, String(x.pattern), x.note, x.file, x.at]))
    if (key === this.termsKey) return
    this.termsKey = key
    this.rules = terms
    this.changed()
  }
  /** 表記のルールを1つ消す。戻すための関数を返す。 */
  async dropTerm({ file, at }: Term): Promise<() => Promise<void>> {
    const put = (text: string, now: string) =>
      this.enqueue(async () => {
        if (!(await this.backend.writeText(file!, text, now))) throw new Error(t('{path} が別のアプリで変更されています', { path: file! }))
        await this.readTerms()
      })
    const before = (await this.backend.readText(file!)) ?? ''
    const after = dropTerm(before, at!)
    if (after === null) throw new Error(t('{path} の書き方が特殊なため、ここでは削除できません。', { path: file! }))
    await put(after, before)
    return () => put(before, after)
  }
  /** 表記のルールを1つ足す。textlint も同じファイルを読む。 */
  addTerm(expected: string, from: string): Promise<void> {
    return this.enqueue(async () => {
      const before = await this.backend.readText(TERMS_FILE)
      const after = addTerm(before, expected, from)
      if (!after) throw new Error(t('{path} の書き方が特殊なため、ルールを追加できません。', { path: TERMS_FILE }))
      if (!(await this.backend.writeText(TERMS_FILE, after, before))) throw new Error(t('{path} が別のアプリで変更されています', { path: TERMS_FILE }))
      await this.readTerms()
    })
  }

  /** ほかの道具が原稿やメモのファイルを書き換えたか。保存の途中を見誤らないように、保存の列に並ぶ。 */
  diskChanged(path: string): Promise<boolean> {
    return this.enqueue(async () => {
      const chapter = this.chapters.get(path)
      if (!chapter) return false
      const [text, meta] = await Promise.all([this.backend.readText(path), this.backend.readText(sidecarPath(path))])
      return (text !== null && text !== chapter.disk) || (meta !== null && meta !== chapter.sidecarDisk)
    })
  }

  /** 前回のディスク版キャンバスから消えた着想 ID を確定削除として記録し、再出現した ID は取り除く。 */
  private recordDeletedIdeas(prevCanvasText: string | null, nextCanvas: CanvasData) {
    const present = new Set(nextCanvas.cards.map((card) => card.id))
    for (const id of present) this.confirmedDeletedIdeas.delete(id)
    if (!prevCanvasText) return
    let prev: CanvasData | null = null
    try {
      prev = readCanvas(prevCanvasText)
    } catch {
      return
    }
    for (const card of prev.cards) {
      if (card.kind === 'idea' && !present.has(card.id)) this.confirmedDeletedIdeas.add(card.id)
    }
  }

  /** 対象キャンバス上で確定して不在の着想 ID 集合（リフレッシュ時の確定削除とベース版からの削除を合算）。 */
  private deletedIdeasFor(canvas: CanvasData, baseCanvas: CanvasData | null): ReadonlySet<string> | undefined {
    const present = new Set(canvas.cards.map((card) => card.id))
    const deleted = new Set<string>()
    for (const id of this.confirmedDeletedIdeas) {
      if (!present.has(id)) deleted.add(id)
    }
    if (baseCanvas) {
      for (const card of baseCanvas.cards) {
        if (card.kind === 'idea' && !present.has(card.id)) deleted.add(card.id)
      }
    }
    return deleted.size ? deleted : undefined
  }

  /** キャンバスと論理関係のファイルを同時世代で読み直し、両方を取り込んでから整合を取る。 */
  async refreshSharedMeta() {
    await this.enqueue(async () => {
      const [canvasText, logicText] = await Promise.all([
        this.backend.readText(CANVAS_FILE).catch(() => null),
        this.backend.readText(LOGIC_FILE).catch(() => null),
      ])
      let anyChanged = false
      if (canvasText !== null && canvasText !== this.canvasDisk) {
        try {
          const prevCanvasDisk = this.canvasDisk
          const disk = readCanvas(canvasText)
          if (this.canvasDirty) {
            let base: CanvasData | null = null
            try {
              base = prevCanvasDisk ? readCanvas(prevCanvasDisk) : null
            } catch {
              base = null
            }
            const applyRemote = (c: CanvasData) => mergeCanvas(c, disk, base)
            this.canvas = applyRemote(this.canvas)
            this.canvasDisk = canvasText
            this.canvasLoadError = null
            this.recordDeletedIdeas(prevCanvasDisk, this.canvas)
            this.canvasStore.rebase(applyRemote, (l, c) =>
              reconcileLogicWithCanvas(l, c, { deletedIdeas: this.deletedIdeasFor(c, base) }),
            )
          } else {
            this.canvas = disk
            this.canvasDisk = canvasText
            this.canvasLoadError = null
            this.recordDeletedIdeas(prevCanvasDisk, this.canvas)
            this.canvasStore.reset()
          }
          anyChanged = true
        } catch {
          // 壊れた canvas.json は無視し、既存状態を保つ
        }
      }
      if (logicText !== null && logicText !== this.logicDisk && !this.logicDirty) {
        try {
          this.logic = readLogic(logicText)
          this.logicDisk = logicText
          anyChanged = true
        } catch {
          // 壊れた logic.json は無視し、既存状態を保つ
        }
      }
      if (anyChanged && this.canvasLoadError === null) {
        const reconciled = reconcileLogicWithCanvas(this.logic, this.canvas, {
          deletedIdeas: this.deletedIdeasFor(this.canvas, null),
        })
        if (reconciled !== this.logic) {
          this.logic = reconciled
          this.logicDirty = true
        }
      }
      if (anyChanged) this.changed()
    })
  }

  /** つながりのファイルだけが変わっていたら読み直す。 */
  async refreshLogic() {
    await this.enqueue(async () => {
      if (this.logicDirty) return
      const text = await this.backend.readText(LOGIC_FILE)
      if (text === null || text === this.logicDisk || this.logicDirty) return
      const parsed = readLogic(text)
      const reconciled =
        this.canvasLoadError === null
          ? reconcileLogicWithCanvas(parsed, this.canvas, { deletedIdeas: this.deletedIdeasFor(this.canvas, null) })
          : parsed
      this.logic = reconciled
      this.logicDisk = text
      if (reconciled !== parsed) this.logicDirty = true
      this.changed()
    })
  }

  /** キャンバスのファイルだけが変わっていたら読み直す。手元に未保存の変更があれば自動マージする。 */
  async refreshCanvas() {
    await this.enqueue(async () => {
      const text = await this.backend.readText(CANVAS_FILE)
      if (text === null || text === this.canvasDisk) return
      let disk: CanvasData
      try {
        disk = readCanvas(text)
      } catch {
        return
      }
      const prevCanvasDisk = this.canvasDisk
      if (this.canvasDirty) {
        let base: CanvasData | null = null
        try {
          base = prevCanvasDisk ? readCanvas(prevCanvasDisk) : null
        } catch {
          base = null
        }
        const applyRemote = (c: CanvasData) => mergeCanvas(c, disk, base)
        this.canvas = applyRemote(this.canvas)
        this.canvasDisk = text
        this.canvasLoadError = null
        this.recordDeletedIdeas(prevCanvasDisk, this.canvas)
        const reconciled = reconcileLogicWithCanvas(this.logic, this.canvas, {
          deletedIdeas: this.deletedIdeasFor(this.canvas, base),
        })
        if (reconciled !== this.logic) {
          this.logic = reconciled
          this.logicDirty = true
        }
        this.canvasStore.rebase(applyRemote, (l, c) =>
          reconcileLogicWithCanvas(l, c, { deletedIdeas: this.deletedIdeasFor(c, base) }),
        )
        this.changed()
        return
      }
      this.canvas = disk
      this.canvasDisk = text
      this.canvasLoadError = null
      this.recordDeletedIdeas(prevCanvasDisk, this.canvas)
      const reconciled = reconcileLogicWithCanvas(this.logic, this.canvas, {
        deletedIdeas: this.deletedIdeasFor(this.canvas, null),
      })
      if (reconciled !== this.logic) {
        this.logic = reconciled
        this.logicDirty = true
      }
      this.canvasStore.reset()
      this.changed()
    })
  }

  /**
   * ディスクの中身を読み直す。メモなどは、いまの段落から付け直す。
   * `keep` は、読み終えてから呼ぶ。返した `came` の段落はディスクにないので、付け直す先を探さない。`into` で、ほかから見える前に章を直す。
   * `gently` なら、書いていない編集があるときは読み直さず、null を返す。
   */
  async reload(path: string, keep?: (old: Chapter) => { came: ReadonlySet<string>; into: (fresh: Chapter, was: ReadonlyMap<string, string>) => void }, gently = false): Promise<Chapter | null> {
    const old = this.chapters.get(path)!
    if (gently && old.dirty) return null
    this.settlePairs(path)
    const { doc } = old
    const [text, meta] = await Promise.all([this.backend.readText(path), this.backend.readText(sidecarPath(path))])
    // 対訳の記録を書き直すだけでも `dirty` になるので、原稿そのものが変わったかを見る。
    if (gently && this.chapters.get(path)?.doc !== doc) return null
    const kept = keep?.(old)
    const replaced = meta !== null && meta !== old.sidecarDisk
    const sidecar = replaced ? readSidecar(meta) : { ...old.sidecar, anchors: Object.fromEntries(Object.entries(this.anchorsFor(old)).filter(([bid]) => !kept?.came.has(bid))) }
    const was = new Map<string, string>()
    const fresh = this.build(path, text ?? '', replaced ? meta : old.sidecarDisk, sidecar, was, old.saved.children)
    fresh.dirty = old.dirty && !replaced // まだ書いていないメモがあれば、次の保存で書く
    kept?.into(fresh, was)
    this.chapters.set(path, fresh)
    this.reindex()
    this.changed()
    return fresh
  }

  // ───── 引く ─────

  chapter = (path: string) => this.chapters.get(path)!

  title(path: string): string {
    if (path === CANVAS_FILE) return t('キャンバス')
    const chapter = this.chapters.get(path)
    const edition = this.editions.find((e) => e.shelf.includes(path))
    const hasChapters =
      !!edition &&
      bookParts(
        edition.shelf.map((f) => bare(f, edition.folder)),
        edition.quarto,
      ).length > 0
    const fmTitle = chapter?.doc.firstChild?.type.name === 'frontmatter' ? (readFrontmatter(String(chapter.doc.firstChild.attrs.text ?? ''))?.title ?? '') : ''
    let headTitle = ''
    chapter?.doc.forEach((n) => {
      if (!headTitle && n.type.name === 'heading') headTitle = readable(n)
    })
    // 目次のない単一原稿（論文など）では YAML の title を優先し、章のある本では見出しを優先する。
    return (hasChapters ? headTitle || fmTitle : fmTitle || headTitle) || path
  }

  /** 章の番号。付録は A, B, C。どの版の章も入る。目次のない単一原稿（論文など）には付けない。 */
  numbers = () =>
    new Map(
      this.editions.flatMap((e) => {
        if (!e.numbered) return []
        const hasChapters = bookParts(
          e.shelf.map((f) => bare(f, e.folder)),
          e.quarto,
        ).length > 0
        return hasChapters ? [...numbers(e.parts, (p) => plainHead(this.chapter(p).doc))] : []
      }),
    )

  reindex() {
    const number = this.numbers()
    for (const e of this.editions) withBookLang(wordsFor(e.lang), () => this.label(e, number))
  }
  /** 参照先は、版ごとに持つ。同じラベルが、どの版にもあるため。 */
  private label({ labels, shelf }: Edition, number: Map<string, string>) {
    labels.clear()
    for (const path of shelf) {
      let first = true
      this.chapters.get(path)?.doc.descendants((node) => {
        if (node.isTextblock && !['heading', 'figure', 'codeBlock'].includes(node.type.name)) return false
        if (!node.attrs.bid) return true
        const label = labelOf(node.toJSON() as Json)
        // 章の題は、1つ目の見出し。
        const head = first && node.type.name === 'heading'
        if (head) first = false
        const chapter = head ? number.get(path) : undefined
        if (label && !labels.has(label))
          labels.set(label, {
            label,
            path,
            block: node.attrs.bid,
            kind: inBook(REF_KINDS[/^([a-z]+)-/.exec(label)?.[1] ?? ''] ?? ''),
            title: labelTitle(node),
            ...(chapter && { chapter: /^\d/.test(chapter) ? inBook('第{n}章', { n: chapter }) : inBook('付録{n}', { n: chapter }) }),
          })
        return node.type.name === 'div'
      })
    }
  }

  block(ref: Ref): Node | null {
    const chapter = this.chapters.get(ref.file)
    return chapter ? (findBlock(chapter.doc, ref.block)?.node ?? null) : null
  }

  /** 見つからない段落でも、最後に分かっていた文章を出す。着想カードならその本文。 */
  lastText(ref: Ref): string {
    if (isCanvasRef(ref)) {
      const card = this.canvas.cards.find((c) => c.id === ref.block)
      return card?.kind === 'idea' ? card.text : ''
    }
    return this.chapters.get(ref.file)?.sidecar.anchors[ref.block]?.text ?? ''
  }

  /** 着想カードから段落に変換されたときの、変換前の表現一覧。キャンバスから外した後も archivedOrigins から引ける。 */
  originWordings(ref: Ref): Wording[] {
    const card = this.canvas.cards.find(
      (c) => c.kind === 'paragraph' && c.ref.file === ref.file && c.ref.block === ref.block && c.origin,
    )
    const key = refKey(ref)
    const origin = (card && card.kind === 'paragraph' ? card.origin : undefined) ?? this.canvas.archivedOrigins?.[key]
    if (!origin) return []
    const idPrefix = card ? `origin:${card.id}` : `origin:${key}`
    const out: Wording[] = []
    const push = (id: string, text: string, date: string, message: string, auto: boolean) => {
      if (!text.trim()) return
      const v = { id, date, message, auto, text }
      out.push({ src: text, text, from: v, to: v, origin: true })
    }
    push(idPrefix, origin.text, origin.convertedAt, t('段落にする前'), false)
    const rev = [...(origin.history ?? [])].reverse()
    rev.forEach((h, i) => {
      if (out.at(-1)?.src !== h.text) push(`${idPrefix}:${i}`, h.text, h.at, t('キャンバスでの編集履歴'), true)
    })
    return out
  }

  // ───── 変える ─────

  touch(path: string) {
    this.chapter(path).dirty = true
    this.changed()
  }

  addEdge(from: Ref, to: Ref, note = ''): string | null {
    const reason = refuse(this.logic.edges, from, to)
    if (reason) return reason
    this.logic = { ...this.logic, edges: [...this.logic.edges, { id: newId(), from, to, note, ...this.sight(from) }] }
    this.logicTouched(from.file, to.file)
    return null
  }
  sightOf(from: Ref): { seen?: string } {
    return this.sight(from)
  }
  private sight(from: Ref): { seen?: string } {
    if (isCanvasRef(from)) {
      const card = this.canvas.cards.find((c) => c.id === from.block)
      if (card?.kind !== 'idea') return {}
      try {
        const blocks = (parse(card.text).doc.content ?? []).filter((n) => n.type !== 'frontmatter')
        return { seen: blocks.map((b) => plain(b)).filter(Boolean).join('\n') }
      } catch {
        return { seen: card.text }
      }
    }
    const node = this.block(from)
    return node ? { seen: plain(node.toJSON() as Json) } : {}
  }
  /** 前提の文が、結んだあとで書き換わったもの。句読点や空白だけの違いは数えない。 */
  get stale(): { edge: Edge; now: string }[] {
    const bare = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '')
    return this.logic.edges.flatMap((edge) => {
      const now = edge.seen === undefined ? undefined : this.sight(edge.from).seen
      return now !== undefined && bare(now) !== bare(edge.seen!) ? [{ edge, now }] : []
    })
  }
  /** 前提の変わったことを確かめた。いまの文を覚え直す。 */
  confirmEdge(id: string) {
    this.logic = { ...this.logic, edges: this.logic.edges.map((e) => (e.id === id ? { ...e, ...this.sight(e.from) } : e)) }
    this.logicTouched()
  }
  setEdge(id: string, note: string) {
    this.logic = { ...this.logic, edges: this.logic.edges.map((e) => (e.id === id ? { ...e, note } : e)) }
    this.logicTouched()
  }
  removeEdge(id: string) {
    const edge = this.logic.edges.find((e) => e.id === id)
    this.logic = { ...this.logic, edges: this.logic.edges.filter((e) => e.id !== id) }
    if (edge) this.logicTouched(edge.from.file, edge.to.file)
  }
  private logicTouched(...files: string[]) {
    this.logicDirty = true
    for (const f of files) if (this.chapters.has(f)) this.chapter(f).dirty = true
    this.changed()
  }
  private canvasRefsByFile(c: CanvasData): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>()
    const add = (file: string, block: string) => {
      const set = out.get(file) ?? new Set<string>()
      set.add(block)
      out.set(file, set)
    }
    for (const x of c.cards) {
      if ((x.kind === 'paragraph' || x.kind === 'figure') && x.ref) add(x.ref.file, x.ref.block)
    }
    for (const key of Object.keys(c.archivedOrigins ?? {})) {
      const sep = key.lastIndexOf('#')
      if (sep > 0) add(key.slice(0, sep), key.slice(sep + 1))
    }
    return out
  }
  private logicRefsByFile(l: Logic): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>()
    for (const e of l.edges) {
      for (const r of [e.from, e.to]) {
        const set = out.get(r.file) ?? new Set<string>()
        set.add(r.block)
        out.set(r.file, set)
      }
    }
    return out
  }
  /** 指定した章のブロックのうち、キャンバスまたは論理関係から参照されているID集合を返す。 */
  referencedBlocksIn(file: string, canvasSnap = this.canvas, logicSnap = this.logic): Set<string> {
    const out = new Set<string>()
    for (const bid of this.canvasRefsByFile(canvasSnap).get(file) ?? []) out.add(bid)
    for (const bid of this.logicRefsByFile(logicSnap).get(file) ?? []) out.add(bid)
    return out
  }
  private hasPendingRefs(canvasSnap: CanvasData, logicSnap: Logic, savingPath?: string, blocked?: ReadonlySet<string>): boolean {
    const refPending = (f: string) => !!blocked?.has(f) || (f !== savingPath && !!this.chapters.get(f)?.dirty)
    const canvasFiles = new Set<string>(this.canvasRefsByFile(canvasSnap).keys())
    for (const c of canvasSnap.cards) {
      if (c.kind === 'note') canvasFiles.add(c.file)
      else if (c.kind === 'source' && c.file && c.evidenceId) canvasFiles.add(c.file)
    }
    return [...canvasFiles].some(refPending) || [...this.logicRefsByFile(logicSnap).keys()].some(refPending)
  }
  private diffRefFiles(before: Map<string, Set<string>>, after: Map<string, Set<string>>): string[] {
    const changed: string[] = []
    for (const f of new Set([...before.keys(), ...after.keys()])) {
      const a = before.get(f)
      const b = after.get(f)
      if (!a || !b || a.size !== b.size || [...a].some((id) => !b.has(id))) changed.push(f)
    }
    return changed
  }
  /** キャンバス（および必要に応じて論理関係）のスナップショットを反映する。参照先ブロック集合が変わった章だけ dirty にする。 */
  applyCanvasSnapshot(canvas: CanvasData, logic: Logic) {
    const canvasChanged = canvas !== this.canvas
    const logicChanged = logic !== this.logic
    if (!canvasChanged && !logicChanged) return
    const files = new Set<string>()
    if (canvasChanged) {
      for (const f of this.diffRefFiles(this.canvasRefsByFile(this.canvas), this.canvasRefsByFile(canvas))) files.add(f)
      this.canvas = canvas
      this.canvasDirty = true
      for (const c of canvas.cards) this.confirmedDeletedIdeas.delete(c.id)
    }
    if (logicChanged) {
      for (const f of this.diffRefFiles(this.logicRefsByFile(this.logic), this.logicRefsByFile(logic))) files.add(f)
      this.logic = logic
      this.logicDirty = true
    }
    for (const f of files) if (this.chapters.has(f)) this.chapter(f).dirty = true
    this.changed()
  }
  setCanvas(canvas: CanvasData, ...files: string[]) {
    if (canvas === this.canvas) return
    const touched = new Set([...this.diffRefFiles(this.canvasRefsByFile(this.canvas), this.canvasRefsByFile(canvas)), ...files])
    this.canvas = canvas
    this.canvasDirty = true
    for (const c of canvas.cards) this.confirmedDeletedIdeas.delete(c.id)
    for (const f of touched) if (this.chapters.has(f)) this.chapter(f).dirty = true
    this.changed()
  }
  /** 論理関係の指す先を、まとめて付け替える。`whole` があれば、それに戻す。 */
  relink(change: (e: Edge) => Edge | null, whole?: Logic) {
    const next = whole ?? { ...this.logic, edges: this.logic.edges.flatMap((e) => change(e) ?? []) }
    if (JSON.stringify(next) === JSON.stringify(this.logic)) return
    this.logic = next
    this.logicTouched(...new Set(next.edges.flatMap((e) => [e.from.file, e.to.file])))
  }
  edgesOf(ref: Ref): { premises: Edge[]; consequences: Edge[] } {
    const at = (r: Ref) => r.file === ref.file && r.block === ref.block
    return { premises: this.logic.edges.filter((e) => at(e.to)), consequences: this.logic.edges.filter((e) => at(e.from)) }
  }

  addNote(path: string, place: Place, body = '', kind?: DraftKind): Note {
    const note: Note = { id: newId(), ...(kind && { kind }), ...place, body, created: new Date().toISOString() }
    this.chapter(path).sidecar.notes.push(note)
    this.touch(path)
    return note
  }
  addEvidence(path: string, place: Place, e: Pick<Evidence, 'source' | 'target'>): Evidence {
    const evidence: Evidence = { id: newId(), ...place, ...e, comment: '', created: new Date().toISOString() }
    this.chapter(path).sidecar.evidence.push(evidence)
    this.touch(path)
    return evidence
  }
  /** 根拠にしているのに、`sources/` に見つからない資料と、それを使っている根拠。 */
  missingSources(there: string[]): { source: string; used: { path: string; evidence: Evidence }[] }[] {
    // 日本語のファイル名は、同じ名前でも文字の組み立て方が違うことがある。
    const have = new Set(there.map((f) => f.normalize('NFC')))
    const all = this.order.flatMap((path) => this.chapter(path).sidecar.evidence.map((evidence) => ({ path, evidence })))
    return [...Map.groupBy(all.filter((x) => !have.has(x.evidence.source.normalize('NFC'))), (x) => x.evidence.source)].map(([source, used]) => ({ source, used }))
  }
  /** 資料の名前や置き場所が変わったとき、根拠のつなぎ先をまとめて替える。 */
  moveSource(from: string, to: string): () => void {
    const moved = this.order.flatMap((path) => this.chapter(path).sidecar.evidence.filter((e) => e.source === from).map((e) => ({ path, id: e.id })))
    const set = (source: string) => {
      for (const { path, id } of moved) {
        const e = this.chapter(path).sidecar.evidence.find((x) => x.id === id)
        if (e) e.source = source
        this.touch(path)
      }
    }
    set(to)
    return () => set(from)
  }
  setFindings(path: string, findings: Finding[]) {
    this.chapter(path).sidecar.findings = findings
    this.touch(path)
  }
  remove(path: string, id: string) {
    const s = this.chapter(path).sidecar
    s.notes = s.notes.filter((x) => x.id !== id)
    s.evidence = s.evidence.filter((x) => x.id !== id)
    s.findings = s.findings.filter((x) => x.id !== id)
    this.touch(path)
  }

  /** ほかの端末で同時に書かれたメモなどを、こちらの分に足す。 */
  absorb(file: string, text: string): boolean {
    try {
      if (file === LOGIC_FILE) {
        const merged = mergeLogic(this.logic, readLogic(text))
        this.logic =
          this.canvasLoadError === null
            ? reconcileLogicWithCanvas(merged, this.canvas, { deletedIdeas: this.deletedIdeasFor(this.canvas, null) })
            : merged
        this.logicTouched()
        return true
      }
      if (file === CANVAS_FILE) {
        const merged = mergeCanvas(this.canvas, readCanvas(text))
        this.setCanvas(merged)
        this.canvasLoadError = null
        this.recordDeletedIdeas(null, merged)
        const reconciled = reconcileLogicWithCanvas(this.logic, merged, {
          deletedIdeas: this.deletedIdeasFor(merged, null),
        })
        if (reconciled !== this.logic) {
          this.logic = reconciled
          this.logicTouched()
        }
        this.canvasStore.reset()
        return true
      }
      const c = this.chapters.get(file.slice('.fude/'.length, -'.json'.length))
      if (!c) return false
      c.sidecar = mergeSidecar(c.sidecar, readSidecar(text))
      this.touch(c.path)
      return true
    } catch {
      return false
    }
  }

  /** 使わなかった版を `.fude/backup/` に残し、そのフォルダを返す。 */
  async stash(path: string, text: string, now = new Date()): Promise<string> {
    const folder = `.fude/backup/${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}`
    if (!(await this.backend.writeText(`${folder}/${path}`, text, null))) throw new Error(t('バックアップを作成できません'))
    return folder
  }

  // ───── 対訳 ─────

  /** 同じ章の、別の版。まだなければ null。元の本からは言語版へ、言語版からは元の本へ。 */
  counterpart(path: string, folder: string): string | null {
    const to = inFolder(path, this.editionOf(path).folder, folder)
    return to !== path && this.chapters.has(to) ? to : null
  }
  /** 訳の側の章。原文とどちらを渡しても同じ。対応は、いつも元の本と言語版のあいだで持つ。 */
  private sides(a: string, b: string): { source: string; target: string } {
    return this.editionOf(a).folder ? { source: b, target: a } : { source: a, target: b }
  }
  private pairings = new Map<string, { source: Node; target: Node; records: unknown; skipped: unknown; pairing: Pairing }>()
  /** 2つの版の、段落の対応。どちらの順で渡してもよい。 */
  pairing(a: string, b: string): Pairing & { source: string; target: string } {
    const { source, target } = this.sides(a, b)
    const [s, u] = [this.chapter(source), this.chapter(target)]
    const kept = this.pairings.get(target)
    const { pairs: records, skipped } = u.sidecar
    if (kept && kept.source === s.doc && kept.target === u.doc && kept.records === records && kept.skipped === skipped) return { ...kept.pairing, source, target }
    const pairing = pair(s.doc, u.doc, u.sidecar, (x) => digests(blockQmd(x.node, s.opened.source)))
    this.pairings.set(target, { source: s.doc, target: u.doc, records, skipped, pairing })
    return { ...pairing, source, target }
  }
  /** この章と対になる、もうある章。 */
  peers(path: string): string[] {
    const own = this.editionOf(path).folder
    const folders = own ? [''] : this.editions.slice(1).map((e) => e.folder)
    return folders.flatMap((f) => this.counterpart(path, f) ?? [])
  }
  /**
   * 並びから組にした対応を、記録に残す。書き換える前に呼び、あとで原文が変わったことに気付けるようにする。
   * 訳しかけの所は残さない。
   */
  settlePairs(path: string) {
    for (const peer of this.peers(path)) {
      const p = this.pairing(path, peer)
      const fresh = [...p.guessed].filter((bid) => !p.copied.has(bid) && !p.stale.has(bid))
      if (fresh.length) this.record(p.target, Object.fromEntries(fresh.map((bid) => [bid, this.anchors(p, p.back.get(bid)!)])))
    }
  }
  private anchors = (p: Pairing, bids: string[]) => bids.flatMap((b) => p.sources.filter((u) => u.bid === b).map(anchorOf))
  private record(target: string, records: Record<string, Anchor[]>) {
    const { sidecar } = this.chapter(target)
    sidecar.pairs = { ...sidecar.pairs, ...records }
    this.chapter(target).dirty = true
  }
  /** 訳の段落 `bid` が、いまの原文どおりになっていると記す。`sources` を渡せば、対応も替える。 */
  confirmPair(target: string, bid: string, sources?: string[]) {
    const p = this.pairing(this.peers(target)[0], target)
    this.record(target, { [bid]: this.anchors(p, sources ?? p.back.get(bid) ?? []) })
    this.changed()
  }
  /**
   * `path` に入れた段落と、相手の章の段落を組にする。`anchor` は訳したときの相手の文、`unit` は相手の段落のID。
   * 元の本に入れたとき（言語版から訳し戻したとき）は、言語版の側の記録に、入れた段落を足す。
   */
  link(path: string, from: string, made: { bid: string; anchor?: Anchor; unit?: string }[]) {
    const p = this.pairing(path, from)
    const theirs = path === p.target ? p.sources : p.targets
    const records: Record<string, Anchor[]> = {}
    for (const { bid, anchor, unit } of made) {
      const u = anchor ? unitFor(anchor, theirs) : theirs.find((x) => x.bid === unit)
      if (!u) continue
      if (path === p.target) records[bid] = [anchor ?? anchorOf(u)]
      else records[u.bid] = [...(records[u.bid] ?? []), ...this.anchors(p, [bid])]
    }
    this.record(p.target, records)
    this.changed()
  }
  /** 設計表に書く。空にしたものは、記録ごと消す。 */
  setTopics(path: string, change: Record<string, Topic | undefined>) {
    const { sidecar } = this.chapter(path)
    const topics = { ...sidecar.topics, ...change }
    sidecar.topics = Object.fromEntries(Object.entries(topics).flatMap(([bid, x]) => (x && Object.keys(x).some((k) => k !== 'by' && k !== 'seen') ? [[bid, x]] : [])))
    this.touch(path)
  }
  /** 訳さないと決めた段落を、すべて未訳に戻す。 */
  unskip(target: string) {
    this.chapter(target).sidecar.skipped = []
    this.touch(target)
  }
  /** 原文の段落を、訳さないことにする。 */
  skip(target: string, bid: string) {
    const p = this.pairing(this.peers(target)[0], target)
    const { sidecar } = this.chapter(target)
    const [a] = this.anchors(p, [bid])
    if (!a) return
    sidecar.skipped = [...(sidecar.skipped ?? []).filter((x) => x.type !== a.type || x.text !== a.text), a]
    this.touch(target)
  }
  propose(path: string, list: Proposal[]) {
    const { sidecar } = this.chapter(path)
    const same = (a: Proposal, b: Proposal) => a.from === b.from && (a.block ? a.block === b.block : !b.block && a.source.type === b.source.type && a.source.text === b.source.text)
    sidecar.proposals = [...(sidecar.proposals ?? []).filter((x) => !list.some((y) => same(x, y))), ...list]
    this.touch(path)
  }
  dropProposals(path: string, ids: readonly string[]) {
    const { sidecar } = this.chapter(path)
    sidecar.proposals = (sidecar.proposals ?? []).filter((x) => !ids.includes(x.id))
    this.touch(path)
  }
  /** 訳の原稿に、翻訳の道具の目印（`<!-- src:… -->`）が入っているか。 */
  isMarked = (target: string) => this.chapter(target).doc.children.some((n) => n.type.name === 'rawBlock' && markOf(n.attrs.text))
  /** 原文の段落の、いまの目印。 */
  markFor(source: string, bid: string): string | null {
    const node = this.block({ file: source, block: bid })
    return node && markText(digests(blockQmd(node, this.chapter(source).opened.source)).at(-1) ?? '')
  }
  /** 段落の原文。 */
  qmdOf(path: string, bid: string): string {
    const node = this.block({ file: path, block: bid })
    return node ? blockQmd(node, this.chapter(path).opened.source) : ''
  }
  /** まだない章の、題だけの原稿。 */
  private stub(model: string, folder: string): string {
    const { doc } = this.chapter(model)
    const own = this.editionOf(model)
    const lang = this.editions.find((e) => e.folder === folder)?.lang ?? (folder || own.lang)
    const kind = backPageIn(doc)
    if (kind) return pageText(kind, lang)
    const head = doc.children.find((n) => n.type.name === 'heading')
    return `${head ? blockQmd(head, this.chapter(model).opened.source) : `# ${this.title(model)}`}\n`
  }
  // ───── 巻末のページ ─────

  /** いまの版にある、参考文献の一覧か索引のページ。 */
  backPage(kind: BackPage): string | null {
    return this.shelf.find((path) => backPageIn(this.chapter(path).doc) === kind) ?? null
  }
  /** ページを足せる本か。専用の拡張で組む本では、その拡張に任せる。 */
  canAddBackPage(kind: BackPage): boolean {
    const { quarto } = this.here
    return canArrange(quarto) && !usesExtension(quarto) && !this.backPage(kind)
  }
  /** 本の終わりにページを足す。索引は、いつもいちばん後ろ。並びが同じほかの版にも足す。 */
  async addBackPage(kind: BackPage): Promise<string> {
    const { folder, lang } = this.here
    const path = inFolder(PAGE_FILES[kind], '', folder)
    if (kind === 'index') for (const e of this.editions) if (e.folder === folder || JSON.stringify(chapterFiles(e.quarto ?? '')) === JSON.stringify(chapterFiles(this.here.quarto ?? ''))) await this.addFilter(e.folder, INDEX_FILES, INDEX_FILTER, INDEX_YML)
    const edit = (quarto: string) => {
      if (kind === 'index') return appendChapter(quarto, PAGE_FILES.index)
      return dropRefTitle(chapterFiles(quarto).includes(PAGE_FILES.index) ? insertChapter(quarto, PAGE_FILES.references, PAGE_FILES.index, 'before') : appendChapter(quarto, PAGE_FILES.references))
    }
    await this.arrangeTwins(edit, await this.arrange(edit, { path, text: pageText(kind, lang) }, folder), folder)
    return path
  }
  private async addFilter(folder: string, files: { lua: string; yml: string }, lua: string, yml: string) {
    await this.enqueue(async () => {
      for (const [path, text] of [[files.lua, lua], [files.yml, yml]] as const) {
        const own = inFolder(path, '', folder)
        const now = await this.backend.readText(own)
        // 前の版の fude が置いたものは、新しくする。本人が書き換えたものには触らない。
        if (now === null || (now !== text && now.includes('fude が作ったファイル'))) await this.backend.writeText(own, text, now)
      }
      const file = inFolder(BOOK_FILE, '', folder)
      const quarto = await this.backend.readText(file)
      if (quarto === null) return
      const after = wire(quarto, files.yml)
      if (after !== quarto && !(await this.backend.writeText(file, after, quarto))) throw new Error(t('_quarto.yml が別のアプリで変更されました。もう一度お試しください。'))
      await this.relist()
    })
  }

  /** `after` の後ろに章を足す。並びが同じほかの版にも、題だけの原稿をつくって載せる。 */
  async addChapter(path: string, after: string, text: string) {
    const { folder } = this.editionOf(after)
    const edit = (quarto: string) => insertChapter(quarto, inFolder(path, folder, ''), inFolder(after, folder, ''), 'after')
    await this.arrangeTwins(edit, await this.arrange(edit, { path, text }, folder), folder)
  }
  /** 言語版をつくる。設定ファイルは最後に書く。途中で止まっても、半端な版が開かれない。 */
  found(folder: string, files: Record<string, string>, quarto: string): Promise<void> {
    return this.enqueue(async () => {
      if ((await this.backend.readText(`${folder}/${BOOK_FILE}`)) !== null) throw new Error(t('この言語版は、すでにあります。'))
      const [main] = this.editions
      const chapters = main.book.map((path) => [`${folder}/${path}`, this.stub(path, folder)] as const)
      for (const [path, text] of [...Object.entries(files), ...chapters]) if ((await this.backend.readText(path)) === null) await this.backend.writeText(path, text, null)
      if (!(await this.backend.writeText(`${folder}/${BOOK_FILE}`, quarto, null))) throw new Error(t('この言語版は、すでにあります。'))
      await this.relist()
    })
  }
  /** 章の、別の版の原稿をつくる。並びの同じ位置に載せる。 */
  addCounterpart(path: string, folder: string): Promise<string> {
    return this.enqueue(async () => {
      const own = this.editionOf(path)
      const to = inFolder(path, own.folder, folder)
      if ((await this.backend.readText(to)) === null) await this.backend.writeText(to, this.stub(path, folder), null)
      const file = inFolder(BOOK_FILE, '', folder)
      const quarto = await this.backend.readText(file)
      const name = (x: string) => inFolder(x, own.folder, '')
      if (quarto !== null && own.book.includes(path) && !chapterFiles(quarto).includes(name(path))) {
        // すぐ前の章から順に、もう載っているものを探して、その後ろに入れる。
        const before = own.book.slice(0, own.book.indexOf(path)).map(name).findLast((x) => chapterFiles(quarto).includes(x))
        const first = chapterFiles(quarto)[0]
        try {
          if (before || first) await this.backend.writeText(file, before ? insertChapter(quarto, name(path), before, 'after') : insertChapter(quarto, name(path), first, 'before'), quarto)
        } catch {
          // 書き足せない書き方。目次には、本人が載せる。
        }
      }
      await this.relist()
      return to
    })
  }
  /** 消えた段落の対応は書かない。取り消しで戻るかもしれないので、開いているあいだは持っておく。 */
  private tidy({ path, doc, sidecar }: Chapter): Sidecar {
    const { pairs, skipped, proposals, topics } = sidecar
    if (!pairs && !skipped && !proposals && !topics) return sidecar
    const now = new Set(doc.children.map((n) => n.attrs.bid as string))
    const units = (from: string | undefined) => new Map(from && this.chapters.has(from) ? unitsOf(this.chapter(from).doc).map((u) => [u.bid, u] as const) : [])
    const own = units(this.editionOf(path).folder ? this.peers(path)[0] : undefined)
    return {
      ...sidecar,
      ...(pairs && { pairs: Object.fromEntries(Object.entries(pairs).flatMap(([bid, list]) => (now.has(bid) ? [[bid, list.map((a) => keptAnchor(a, own))]] : []))) }),
      ...(skipped && { skipped: skipped.map((a) => keptAnchor(a, own)) }),
      ...(topics && { topics: Object.fromEntries(Object.entries(topics).filter(([bid]) => now.has(bid))) }),
      ...(proposals && { proposals: proposals.map((p) => ({ ...p, source: keptAnchor(p.source, units(p.from)) })) }),
    }
  }

  // ───── 過去の版から戻す ─────

  /** 段落の、いまの原文と手がかり。過去の版の中で同じ段落を探すのに使う。 */
  trace(ref: Ref): Trace | null {
    const chapter = this.chapters.get(ref.file)
    if (!chapter) return null
    const all: Json[] = []
    eachBlock(chapter.doc.toJSON() as Json, (json) => all.push(json))
    const at = all.findIndex((json) => json.attrs!.bid === ref.block)
    const node = this.block(ref)
    if (!node || at < 0) return null
    return { src: blockQmd(node, chapter.opened.source), type: node.type.name, text: plain(all[at]), label: labelOf(all[at]), at: placeAt(at, all.length) }
  }

  /** 原文が `src` と同じ段落。 */
  blockWith(path: string, src: string, type: string): string | null {
    const { doc, opened } = this.chapter(path)
    let hit: string | null = null
    doc.descendants((n) => {
      if (!hit && n.type.name === type && n.attrs.bid && blockQmd(n, opened.source) === src) hit = n.attrs.bid
      return !hit && n.type.name === 'div'
    })
    return hit
  }

  /**
   * 過去の原文を読み、いまの段落のIDを付け直す。メモや根拠は、そのまま付いてくる。
   * 原文も覚えておくので、手を入れなければ、過去の版と1文字も違わずに書き出せる。
   */
  revive(path: string, qmd: string, now: Node[]): Node[] {
    const { source } = this.chapter(path).opened
    const anchors: Record<string, Anchor> = {}
    const old: Json[] = []
    now.forEach((n) => eachBlock(n.toJSON() as Json, (json) => old.push(json)))
    old.forEach((json, i) => (anchors[json.attrs!.bid as string] = { type: json.type, text: plain(json), label: labelOf(json), at: placeAt(i, old.length) }))
    const { doc, source: past } = openQmd(schema, qmd, (parsed) => {
      reattach(parsed.doc, anchors)
      // 1つの段落を戻すときは、文が大きく違っていても同じ段落とみなす。
      const [only] = parsed.doc.content ?? []
      if (now.length === 1 && parsed.doc.content?.length === 1) {
        eachBlock(parsed.doc, (json) => json !== only && json.attrs!.bid === now[0].attrs.bid && (json.attrs!.bid = null))
        only.attrs!.bid = now[0].attrs.bid
      }
    })
    for (const [id, known] of past.blocks) source.revived.set(id, [...(source.revived.get(id) ?? []), known])
    for (const [key, lines] of past.gaps) if (!source.gaps.has(key)) source.gaps.set(key, lines)
    return Array.from({ length: doc.childCount }, (_, i) => doc.child(i))
  }

  // ───── 書く ─────

  /** 何かが結ばれている段落の手がかり。文書にない段落は、前の手がかりを残す。 */
  private anchorsFor(chapter: Chapter): Record<string, Anchor> {
    const { notes, evidence, findings, anchors, pairs = {}, proposals = [], topics = {} } = chapter.sidecar
    const used = new Set([...notes, ...evidence, ...findings].map((x) => x.block))
    // 訳の段落は、消えたら手がかりも要らない。
    const now = new Set(chapter.doc.children.map((n) => n.attrs.bid as string))
    for (const id of [...Object.keys(pairs), ...Object.keys(topics), ...proposals.flatMap((p) => p.block ?? [])]) if (now.has(id)) used.add(id)
    for (const e of this.logic.edges) for (const r of [e.from, e.to]) if (r.file === chapter.path) used.add(r.block)
    for (const c of this.canvas.cards) if ((c.kind === 'paragraph' || c.kind === 'figure') && c.ref?.file === chapter.path) used.add(c.ref.block)
    for (const key of Object.keys(this.canvas.archivedOrigins ?? {})) {
      const sep = key.lastIndexOf('#')
      if (sep > 0 && key.slice(0, sep) === chapter.path) used.add(key.slice(sep + 1))
    }
    const out: Record<string, Anchor> = {}
    if (used.size) {
      const blocks: Json[] = []
      eachBlock(chapter.doc.toJSON() as Json, (json) => blocks.push(json))
      blocks.forEach((json, i) => {
        const id = json.attrs!.bid as string
        if (used.has(id)) out[id] = { type: json.type, text: plain(json), label: labelOf(json), at: placeAt(i, blocks.length) }
      })
    }
    for (const id of used) if (!out[id] && anchors[id]) out[id] = anchors[id]
    return out
  }

  /** 保存の直前に、編集画面が持つメモなどの場所をメタデータへ写す。 */
  beforeSave: (path: string) => void = () => {}
  private queue: Promise<unknown> = Promise.resolve()

  /** 原稿、メタデータの順に書く。`force` は、ほかの道具の変更を承知で上書きする。`deferShared` なら logic/canvas の書き込みを後回しにする。 */
  save(path: string, force = false, deferShared = false): Promise<SaveResult> {
    return this.enqueue(async () => {
      const res = await this.write(path, force, false, deferShared)
      if (res === 'saved' && this.chapters.get(path)?.doc.firstChild?.type.name === 'frontmatter') {
        const before = this.citeStyle
        await this.readCiteStyle()
        if (this.citeStyle !== before) this.changed()
      }
      return res
    })
  }

  /** 本の章に書かれている執筆メモの数。本に載っていない原稿（書き方の見本など）は数えず、移しもしない。 */
  get draftCount() {
    return this.book.reduce((n, path) => n + countDrafts(this.chapter(path).doc), 0)
  }

  /**
   * 原稿の執筆メモ（plan、memo、todo）をメタデータへ移す。
   * 元の原稿の控えを残し、メモを書いてから原稿を書く。途中で止まっても、メモはどちらかにある。
   */
  liftDrafts(now = new Date()): Promise<Lifted> {
    return this.enqueue(async () => {
      if (this.dirty) throw new Error(t('未保存の変更があります'))
      const plans = this.book.flatMap((path) => {
        const chapter = this.chapter(path)
        const { doc, drafts } = liftDrafts(chapter.doc, chapter.opened.source)
        return drafts.length ? [{ chapter, doc, drafts }] : []
      })
      const lifted: Lifted = { backup: await this.backUp(plans.map((p) => p.chapter), now), count: 0, files: [] }
      const undo: (() => Promise<unknown>)[] = []
      try {
        for (const { chapter: c, doc, drafts } of plans) {
          const before = { doc: c.doc, notes: c.sidecar.notes }
          const notes = drafts.map((d): Note => ({ id: newId(), kind: d.kind, block: d.block, quote: null, body: d.body, created: now.toISOString() }))
          undo.push(() => {
            c.doc = before.doc
            c.sidecar.notes = before.notes
            c.dirty = true
            return this.write(c.path, false)
          })
          c.doc = doc
          c.sidecar.notes = [...before.notes, ...notes]
          c.dirty = true
          if ((await this.write(c.path, false, true)) !== 'saved') throw new Error(t('{path} が別のアプリで変更されています', { path: c.path }))
          lifted.count += notes.length
          lifted.files.push({ path: c.path, before: before.doc, after: doc, notes: notes.map((n) => n.id) })
        }
      } catch (e) {
        // 一部の章だけ移った状態にしない。
        for (const back of undo.reverse()) await back().catch(() => {})
        throw e
      }
      return lifted
    })
  }

  /** 変える前の原稿を `.fude/backup/` に残し、その場所を返す。ほかの道具が書き換えていたら、何もせずに止まる。 */
  private async backUp(chapters: Chapter[], now: Date): Promise<string> {
    for (const c of chapters) if ((await this.backend.readText(c.path)) !== c.disk) throw new Error(t('{path} が別のアプリで変更されています', { path: c.path }))
    const stamp = `.fude/backup/${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}`
    let backup = stamp
    for (let i = 2; (await Promise.all(chapters.map((c) => this.backend.readText(`${backup}/${c.path}`)))).some((t) => t !== null); i++) backup = `${stamp}-${i}`
    for (const c of chapters) if (!(await this.backend.writeText(`${backup}/${c.path}`, c.disk, null))) throw new Error(t('バックアップを作成できません'))
    // 控えは手元だけのもの。本の履歴に、同じ原稿を二重に入れない。
    await this.backend.writeText('.fude/.gitignore', 'backup/\nhistory/\n', null)
    return backup
  }

  /** メモにした執筆メモのうち、原稿に戻せるものの数。 */
  get noteCount() {
    return this.order.reduce((n, path) => n + this.chapter(path).sidecar.notes.filter((x) => x.kind && !x.done).length, 0)
  }

  /** 執筆メモを `::: memo` などの形で原稿へ戻す。いつでもできる。原稿を書いてからメモを消す。 */
  lowerDrafts(now = new Date()): Promise<number> {
    return this.enqueue(async () => {
      if (this.dirty) throw new Error(t('未保存の変更があります'))
      const plans = this.order.flatMap((path) => {
        const chapter = this.chapter(path)
        const { doc, lowered } = lowerDrafts(chapter.doc, chapter.opened.source, chapter.sidecar.notes)
        return lowered.length ? [{ chapter, doc, lowered }] : []
      })
      await this.backUp(plans.map((p) => p.chapter), now)
      let count = 0
      for (const { chapter: c, doc, lowered } of plans) {
        c.doc = doc
        c.sidecar.notes = c.sidecar.notes.filter((n) => !lowered.includes(n.id))
        c.dirty = true
        if ((await this.write(c.path, false)) !== 'saved') throw new Error(t('{path} が別のアプリで変更されています', { path: c.path }))
        count += lowered.length
      }
      return count
    })
  }

  /** 移したばかりの執筆メモを原稿に戻す。そのあとで書き換えた章は、そのままにして名前を返す。 */
  async restoreDrafts(lifted: Lifted): Promise<string[]> {
    const left: string[] = []
    for (const { path, before, after, notes } of lifted.files) {
      const c = this.chapter(path)
      if (!c.doc.eq(after)) {
        left.push(path)
        continue
      }
      c.doc = before
      c.sidecar.notes = c.sidecar.notes.filter((n) => !notes.includes(n.id))
      this.touch(path)
    }
    await this.saveAll()
    return left
  }

  /** 保存が重なると、自分の書き込みをほかの道具の変更と見誤る。1つずつ行う。 */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job)
    this.queue = run.catch(() => {})
    return run
  }

  private async write(path: string, force: boolean, metaFirst = false, deferShared = false): Promise<SaveResult> {
    const c = this.chapter(path)
    const logicSnap = this.logic
    const canvasSnap = this.canvas
    const canShared = !deferShared && !this.hasPendingRefs(canvasSnap, logicSnap, path)
    if (!c.dirty && (!canShared || (!this.logicDirty && !this.canvasDirty))) return 'clean'
    // 書いている間の編集は、次の保存に回す。
    const touched = { chapter: c.dirty, logic: canShared && this.logicDirty, canvas: canShared && this.canvasDirty }
    if (touched.chapter) c.dirty = false
    if (touched.logic) this.logicDirty = false
    if (touched.canvas) this.canvasDirty = false
    let chapterDone = !touched.chapter
    const put = async (file: string, text: string, disk: string | null) => {
      if (text !== disk && !(await this.backend.writeText(file, text, disk))) throw new Error(t('{path} が別のアプリで変更されています', { path: file }))
      return text
    }
    try {
      this.beforeSave(path)
      const { doc } = c
      const renames = this.renames.length
      const landed = [...this.landing].flatMap(([id, to]) => (to === path ? [id] : []))
      const text = serialize(doc, c.opened.source)
      c.sidecar.anchors = this.anchorsFor(c)
      const meta = c.sidecarDisk !== null || !isEmpty(c.sidecar) ? writeSidecar(this.tidy(c)) : null
      if (force) {
        c.disk = (await this.backend.readText(path)) ?? c.disk
        c.sidecarDisk = await this.backend.readText(sidecarPath(path))
      }
      if (metaFirst && meta !== null) c.sidecarDisk = await put(sidecarPath(path), meta, c.sidecarDisk)
      if (text !== c.disk) {
        if (!(await this.backend.writeText(path, text, c.disk))) {
          c.dirty = touched.chapter
          this.logicDirty ||= touched.logic
          this.canvasDirty ||= touched.canvas
          return 'conflict'
        }
        c.disk = text
        // 訳の側のメタデータには、いまの原文も手がかりとして残す。
        for (const peer of this.peers(path)) if (this.editionOf(peer).folder && this.chapter(peer).sidecar.pairs) this.chapter(peer).dirty = true
      }
      // 書いているあいだにも、編集は進む。書いた中身のほうを覚えておく。
      Object.assign(c, { saved: doc, renames })
      for (const id of landed) if (this.landing.get(id) === path) this.landing.delete(id)
      if (meta !== null) c.sidecarDisk = await put(sidecarPath(path), meta, c.sidecarDisk)
      chapterDone = true
      if (touched.canvas || touched.logic) await this.writeSharedMeta(touched, canvasSnap, logicSnap, path)
    } catch (e) {
      if (!chapterDone) c.dirty = true
      this.logicDirty ||= touched.logic
      this.canvasDirty ||= touched.canvas
      throw e
    } finally {
      this.reindex()
      this.changed()
    }
    return 'saved'
  }

  /**
   * `.fude/canvas.json` と `.fude/logic.json` を参照整合の順（canvas → logic）で書き込む。
   * canvas の競合マージで logic が再整合された場合も、同じ保存呼び出し内で logic.json まで反映する。
   */
  private async writeSharedMeta(
    touched: { canvas: boolean; logic: boolean },
    canvasSnap: CanvasData,
    logicSnap: Logic,
    savingPath?: string,
    blocked?: ReadonlySet<string>,
  ) {
    let effectiveCanvasSnap = canvasSnap
    let effectiveLogicSnap = logicSnap
    let shouldWriteLogic = touched.logic

    if (touched.canvas) {
      if (this.canvasLoadError !== null) {
        throw new Error(t('{path} の読み込みに失敗したため、保存できません（{why}）', { path: CANVAS_FILE, why: this.canvasLoadError }))
      }
      const canvasText = this.canvasDisk !== null || !isCanvasEmpty(canvasSnap) ? writeCanvas(canvasSnap) : null
      if (canvasText !== null) {
        const res = await this.putCanvas(canvasSnap, canvasText, logicSnap, savingPath, blocked)
        if (res.deferred) {
          if (touched.logic) this.logicDirty = true
          return
        }
        // putCanvas 待機中に新たなインメモリ編集が入っていても、今回ディスクに確定したキャンバスと検証済み logicSnap の対で整合させる。
        effectiveCanvasSnap = res.persistedCanvas
        if (res.reconciledSnap !== logicSnap) {
          if (!this.hasPendingRefs(emptyCanvas(), res.reconciledSnap, savingPath, blocked)) {
            effectiveLogicSnap = res.reconciledSnap
            if (this.logic === res.reconciledSnap) this.logicDirty = false
            shouldWriteLogic = true
          } else {
            this.logicDirty = true
            shouldWriteLogic = false
          }
        }
      }
    }

    if (shouldWriteLogic) {
      const logicText = writeLogic(effectiveLogicSnap)
      await this.putLogic(effectiveLogicSnap, logicText, effectiveCanvasSnap, savingPath, blocked)
    }
  }

  /** `.fude/canvas.json` を書き込む。ディスク側が変わっていれば検証済みスナップショットを自動マージして再試行する。 */
  private async putCanvas(
    snap: CanvasData,
    text: string,
    logicSnap: Logic,
    savingPath?: string,
    blocked?: ReadonlySet<string>,
  ): Promise<{ deferred: boolean; persistedCanvas: CanvasData; reconciledSnap: Logic }> {
    if (this.canvasLoadError !== null) {
      throw new Error(t('{path} の読み込みに失敗したため、保存できません（{why}）', { path: CANVAS_FILE, why: this.canvasLoadError }))
    }
    if (text === this.canvasDisk) return { deferred: false, persistedCanvas: snap, reconciledSnap: logicSnap }
    if (await this.backend.writeText(CANVAS_FILE, text, this.canvasDisk)) {
      const prevCanvasDisk = this.canvasDisk
      this.canvasDisk = text
      this.recordDeletedIdeas(prevCanvasDisk, snap)
      const reconciledSnap = reconcileLogicWithCanvas(logicSnap, snap, { deletedIdeas: this.deletedIdeasFor(snap, null) })
      return { deferred: false, persistedCanvas: snap, reconciledSnap }
    }
    const latest = await this.backend.readText(CANVAS_FILE)
    if (latest !== null) {
      let base: CanvasData | null = null
      try {
        base = this.canvasDisk ? readCanvas(this.canvasDisk) : null
      } catch {
        base = null
      }
      let remote: CanvasData
      try {
        remote = readCanvas(latest)
      } catch {
        throw new Error(t('{path} が別のアプリで変更されています', { path: CANVAS_FILE }))
      }
      const applyRemote = (c: CanvasData) => mergeCanvas(c, remote, base)
      const mergedSnap = applyRemote(snap)
      const hadNewerLiveEdits = this.canvas !== snap
      const reconcile = (l: Logic, c: CanvasData) =>
        reconcileLogicWithCanvas(l, c, { deletedIdeas: this.deletedIdeasFor(c, base) })
      const reconciledSnap = reconcile(logicSnap, mergedSnap)
      if (this.hasPendingRefs(mergedSnap, { version: 1, edges: [] }, savingPath, blocked)) {
        const prevCanvasDisk = this.canvasDisk
        this.canvas = hadNewerLiveEdits ? applyRemote(this.canvas) : mergedSnap
        this.canvasDisk = latest
        this.canvasDirty = true
        this.recordDeletedIdeas(prevCanvasDisk, this.canvas)
        const reconciled = !hadNewerLiveEdits && this.logic === logicSnap ? reconciledSnap : reconcile(this.logic, this.canvas)
        if (reconciled !== this.logic) {
          this.logic = reconciled
          this.logicDirty = true
        }
        this.canvasStore.rebase(applyRemote, reconcile)
        return { deferred: true, persistedCanvas: mergedSnap, reconciledSnap }
      }
      const merged = writeCanvas(mergedSnap)
      if (await this.backend.writeText(CANVAS_FILE, merged, latest)) {
        const prevCanvasDisk = this.canvasDisk
        this.canvasDisk = merged
        // リトライの await 中に新たなキャンバス編集が入った場合も最新の live 状態を基準にマージし、Undo 履歴もリベースする。
        const liveChanged = this.canvas !== snap
        this.canvas = liveChanged ? applyRemote(this.canvas) : mergedSnap
        if (liveChanged) this.canvasDirty = true
        this.recordDeletedIdeas(prevCanvasDisk, this.canvas)
        const reconciled = !liveChanged && this.logic === logicSnap ? reconciledSnap : reconcile(this.logic, this.canvas)
        if (reconciled !== this.logic) {
          this.logic = reconciled
          this.logicDirty = true
        }
        this.canvasStore.rebase(applyRemote, reconcile)
        return { deferred: false, persistedCanvas: mergedSnap, reconciledSnap }
      }
    }
    throw new Error(t('{path} が別のアプリで変更されています', { path: CANVAS_FILE }))
  }

  /** `.fude/logic.json` を書き込む。ディスク側が変わっていれば検証済みスナップショットを自動マージして再試行する。 */
  private async putLogic(snap: Logic, text: string, canvasSnap: CanvasData, savingPath?: string, blocked?: ReadonlySet<string>) {
    if (text === this.logicDisk) return
    if (await this.backend.writeText(LOGIC_FILE, text, this.logicDisk)) {
      this.logicDisk = text
      return
    }
    const [latest, latestCanvasText] = await Promise.all([
      this.backend.readText(LOGIC_FILE),
      this.backend.readText(CANVAS_FILE).catch(() => null),
    ])
    if (latest !== null) {
      let base: Logic | null = null
      try {
        base = this.logicDisk ? readLogic(this.logicDisk) : null
      } catch {
        base = null
      }
      let remote: Logic
      try {
        remote = readLogic(latest)
      } catch {
        throw new Error(t('{path} が別のアプリで変更されています', { path: LOGIC_FILE }))
      }
      // 最新の canvas.json を先にマージしたキャンバスを基準に整合を取る。
      // これにより、別端末が編集して復活するカード A への矢印 A→B を誤って落とさず、
      // 逆に確定して削除されたカードへの孤立矢印だけを除去できる（未到着の新規カード参照は保持する）。
      let baseCanvas: CanvasData | null = null
      try {
        baseCanvas = this.canvasDisk ? readCanvas(this.canvasDisk) : null
      } catch {
        baseCanvas = null
      }
      let remoteCanvas: CanvasData | null = null
      if (latestCanvasText !== null && latestCanvasText !== this.canvasDisk) {
        try {
          remoteCanvas = readCanvas(latestCanvasText)
        } catch {
          remoteCanvas = null
        }
      }
      const effectiveCanvas = (c: CanvasData) => (remoteCanvas ? mergeCanvas(c, remoteCanvas, baseCanvas) : c)
      const reconcile = (l: Logic, c: CanvasData) => {
        if (this.canvasLoadError !== null) return l
        const mergedCanvas = effectiveCanvas(c)
        return reconcileLogicWithCanvas(l, mergedCanvas, {
          deletedIdeas: this.deletedIdeasFor(mergedCanvas, baseCanvas),
        })
      }
      const applyRemoteLogic = (l: Logic, c: CanvasData) => reconcile(mergeLogic(l, remote, base), c)
      const mergedSnap = applyRemoteLogic(snap, canvasSnap)
      if (this.hasPendingRefs(emptyCanvas(), mergedSnap, savingPath, blocked)) {
        const liveChanged = this.logic !== snap
        this.logic = liveChanged ? applyRemoteLogic(this.logic, this.canvas) : reconcile(mergedSnap, this.canvas)
        this.logicDisk = latest
        this.logicDirty = true
        this.canvasStore.rebaseLogic(applyRemoteLogic)
        return
      }
      const merged = writeLogic(mergedSnap)
      if (await this.backend.writeText(LOGIC_FILE, merged, latest)) {
        this.logicDisk = merged
        const liveChanged = this.logic !== snap
        const nextLive = liveChanged ? applyRemoteLogic(this.logic, this.canvas) : reconcile(mergedSnap, this.canvas)
        this.logic = nextLive
        if (liveChanged || nextLive !== mergedSnap) this.logicDirty = true
        this.canvasStore.rebaseLogic(applyRemoteLogic)
        return
      }
    }
    throw new Error(t('{path} が別のアプリで変更されています', { path: LOGIC_FILE }))
  }

  /** 章がすべて競合中でも `.fude/logic.json` と `.fude/canvas.json` だけは保存できるようにする。 */
  private saveSharedMeta(blocked?: ReadonlySet<string>): Promise<void> {
    return this.enqueue(async () => {
      const touched = { logic: this.logicDirty, canvas: this.canvasDirty }
      if (!touched.logic && !touched.canvas) return
      // await 前に両方をスナップショットし、未保存・競合中の章を参照していないことも先に確かめる。
      const logicSnap = this.logic
      const canvasSnap = this.canvas
      if (this.hasPendingRefs(canvasSnap, logicSnap, undefined, blocked)) return
      this.logicDirty = false
      this.canvasDirty = false
      try {
        await this.writeSharedMeta(touched, canvasSnap, logicSnap, undefined, blocked)
      } catch (e) {
        this.logicDirty ||= touched.logic
        this.canvasDirty ||= touched.canvas
        throw e
      } finally {
        this.changed()
      }
    })
  }

  /** 変わったものを全部書く。ぶつかった原稿のパスを返す。`waiting` は、前にぶつかって、書かずに待たせる原稿。 */
  async saveAll(waiting: string[] = []): Promise<string[]> {
    const conflicts = [...waiting]
    const writing = new Set<string>()
    /** 受け取った章を先に書いてから、`path` を書く。途中で止まっても、移した文がどちらかには残る。書けなければ false。 */
    const put = async (path: string): Promise<boolean> => {
      // 互いに渡し合っているときは、どちらかを先に書くしかない。
      if (writing.has(path)) return true
      writing.add(path)
      let ready = true
      for (const into of [...(this.after.get(path) ?? [])]) {
        if (!(await put(into)) || (this.chapters.get(into)?.dirty && !writing.has(into))) ready = false
        else this.after.get(path)!.delete(into)
      }
      writing.delete(path)
      if (!ready || conflicts.includes(path)) return false
      if (!this.chapters.get(path)?.dirty || (await this.save(path, false, true)) !== 'conflict') return true
      conflicts.push(path)
      return false
    }
    for (const path of [...this.chapters.keys()]) await put(path)
    // 原文を書くと、訳のメタデータにも書き足すことが出る。
    for (const [path, c] of this.chapters) if (c.dirty) await put(path)
    if (this.logicDirty || this.canvasDirty) {
      await this.saveSharedMeta(new Set(conflicts))
    }
    return conflicts
  }

  /** 文を渡した章と、受け取った章。渡した章は、相手を書いたあとに書く。 */
  private after = new Map<string, Set<string>>()
  /** 章をまたいで移したことのある段落と、最後に移した先。 */
  readonly shifted = new Map<string, string>()
  /** そのうち、移した先にまだ書いていないもの。 */
  readonly landing = new Map<string, string>()
  /** 替えたラベルと、そのときに参照を書き換えた章。古い順。 */
  readonly renames: { undone?: true; from: string; to: string; paths: ReadonlySet<string>; /** 替えたあとで `to` の付いていた段落。 */ block: string | undefined }[] = []
  gave(from: string, to: string, ids: ReadonlySet<string> = new Set()) {
    this.after.get(to)?.delete(from)
    this.after.set(from, (this.after.get(from) ?? new Set<string>()).add(to))
    for (const id of ids) (this.shifted.set(id, to), this.landing.set(id, to))
  }

  /** 本の中身にあたるファイル。原稿と、それに結んだメモなど。 */
  get kept(): string[] {
    const metas = this.order.filter((p) => this.chapter(p).sidecarDisk !== null).map(sidecarPath)
    return [...this.order, ...metas, ...(this.logicDisk === null ? [] : [LOGIC_FILE]), ...(this.canvasDisk === null ? [] : [CANVAS_FILE])]
  }

  get dirty() {
    return this.logicDirty || this.canvasDirty || [...this.chapters.values()].some((c) => c.dirty)
  }

  /** 書き出しが編集中の文書と同じ意味になるか。 */
  faithful(path: string) {
    const c = this.chapter(path)
    return c.opened.lossless && faithful(c.doc, serialize(c.doc, c.opened.source))
  }
}

/** 題の文字。中の数式は、読める文字にする。 */
const readable = (node: Node) => node.textBetween(0, node.content.size, '', (n) => (n.type.name === 'mathInline' ? plainMath(n.attrs.tex) : ''))
const plainMath = (tex: string) => mathRuns(tex).map((r) => r.text).join('')

function labelTitle(node: Node): string {
  if (node.type.name === 'heading' || node.type.name === 'figure') return readable(node)
  if (node.type.name === 'div' && node.firstChild?.type.name === 'heading') return readable(node.firstChild)
  if (node.type.name === 'rawBlock') return (/^:\s+(.*?)\s*\{#tbl-[^{}]*\}\s*$/m.exec(node.attrs.text)?.[1] ?? '').replace(/\$([^$]+)\$/g, (_, tex: string) => plainMath(tex))
  if (node.type.name === 'pseudocode') return /\\caption\{([^}]*)\}/.exec(node.attrs.text)?.[1] ?? ''
  if (node.type.name === 'codeBlock') return /^#\|\s*lst-cap:\s*["']?(.*?)["']?\s*$/m.exec(node.textContent)?.[1] ?? ''
  return ''
}

/** 言い回しをさかのぼる単位。囲みの中でも、段落ごとにする。 */
export function wordingAt(doc: Node, pos: number): Node | null {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  for (let d = 1; d <= $pos.depth; d++) if ($pos.node(d).type.name !== 'div') return $pos.node(d).attrs.bid ? $pos.node(d) : null
  const next = $pos.nodeAfter
  return next?.attrs.bid && next.type.name !== 'div' ? next : null
}

/** 論理の点になる単位。定理や証明などの囲みは全体で1つ、それ以外は段落ごと。 */
export function unitAt(doc: Node, pos: number): { node: Node; pos: number } | null {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  let fallback: { node: Node; pos: number } | null = null
  for (let d = 1; d <= $pos.depth; d++) {
    const node = $pos.node(d)
    if (!node.attrs.bid) continue
    fallback = { node, pos: $pos.before(d) }
    if (node.type.name !== 'div' || divLabel(node.attrs.attrs).kind !== 'other') return fallback
  }
  if ($pos.nodeAfter?.attrs.bid) return { node: $pos.nodeAfter, pos: $pos.pos }
  return fallback
}

