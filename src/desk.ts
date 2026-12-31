import { cmdKey } from './platform/keys'
import { bidsOf, carried, labelsIn, moved, sliceAt } from './transplant'
import type { Redline } from './review/redline'
import { RUBY_FILES } from './qmd/ruby'
import { SCIENCE_FILES } from './qmd/science'
import { renderPdfToPng } from './evidence/pdf'
import type { CoverStore } from './cover/store'
import type { FigureStore } from './figure/store'
import { Editor } from '@tiptap/core'
import { closeHistory, isHistoryTransaction, redo, undo, undoDepth } from '@tiptap/pm/history'
import { Fragment, type Node } from '@tiptap/pm/model'
import { EditorState, NodeSelection, Selection, TextSelection, type Plugin, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { annotations, currentPlace, locate, type Kind } from './editor/annotations'
import { extensions, figureAt, insertFigure } from './editor/extensions'
import { glossaryPath, loadGlossary, writeGlossary, type Term } from './editions/glossary'
import { tasksOf, translate, type Progress, type Request } from './editions/translate'
import { settle, type Pair } from './editions/twins'
import { inFolder } from './editions/edition'
import { mainFigure } from './editions/figures'
import { closeField } from './editor/field'
import { leaveRoom, openAfter } from './editor/room'
import { Near } from './editor/near'
import { blockAt, findBlock, flatten, quoteIn } from './editor/flatten'
import { refs } from './editor/render'
import { schema } from './editor/schema'
import { onTap } from './editor/tap'
import { CANVAS_FILE, canvasRef, isCanvasRef, refKey, type Logic, type Ref } from './logic/graph'
import { CanvasInteractionStore } from './canvas/drag'
import {
  archivedKeyToRef,
  placeEvidenceCard,
  placeFigureCard,
  placeNoteCard,
  placeParagraphCard,
  placeSourceFileCard,
  type CanvasData,
  type PlaceCardResult,
} from './canvas/model'
import { fileName } from './evidence/name'
import type { Backend, ProjectInfo } from './platform/backend'
import { unitAt, wordingAt, Project, type Chapter, type Lifted } from './project'
import { outlineOf } from './book'
import { countDrafts, liftDrafts } from './qmd/drafts'
import { parseAttrs, retarget } from './qmd/attrs'
import { renameKey } from './qmd/markdown'
import { parse, parseInline, type Json } from './qmd/parse'
import type { Problem } from './review/refs'
import { relativePath, resolvePath } from './qmd/paths'
import { remember, settings } from './settings'
import { plain } from './sidecar/match'
import type { DraftKind, Evidence, Finding, Note, Place, Sidecar } from './sidecar/types'
import { getBookLang, t } from './i18n'
import { slipsOf, type Slip } from './review/terms'
import { punctuate } from './editor/punctuate'
import { ready } from './ai'
import { newId } from './editor/ids'
import { designJobs, readDesign, rowsOf } from './topics'
import { choose, pictures, ready as prepared } from './platform/files'
import { afterPaint, TOUCH, typing } from './platform/screen'

const AUTOSAVE = 2000
const MIME: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

/** 章の中のどこを見ていたか。`block` は画面の上端にあった、最上位のブロックの番号。 */
interface Spot {
  caret: number
  block: number
  shift: number
}
/** 列の上に並ぶタブ。`glance` は、開いて見ただけの章。次に開いた章と入れ替わり、書き換えると残る。 */
export interface Tabs {
  list: string[]
  glance: string
}
/** 片側のタブと、そのうち出している章。 */
type Side = Tabs & { path: string }
const EMPTY: Side = { list: [], glance: '', path: '' }

interface Places {
  last: string
  at: Record<string, Spot>
  /** 前に閉じたときのタブ。`rest` は、画面に出ていなかった側。 */
  tabs?: { here: Tabs; rest: Side; split: boolean; flipped: boolean }
}

/** タブを閉じたあとに出す章。右の隣、なければ左の隣。 */
export const nextTo = (list: string[], path: string) => list[list.indexOf(path) + 1] ?? list[list.indexOf(path) - 1] ?? ''
const without = (tabs: Tabs, path: string): Tabs => ({ list: tabs.list.filter((p) => p !== path), glance: tabs.glance === path ? '' : tabs.glance })

/** 画面の下に少しのあいだ出す知らせ。 */
export interface Toast {
  text: string
  action?: { name: string; run: () => void }
  second?: { name: string; run: () => void }
  /** 出しておく時間（ミリ秒）。 */
  ms: number
}

/** まとめて書き換えた章の、前と後。 */
export interface Amended {
  path: string
  before: Node
  after: Node
  /** 章ごとの ⌘Z では戻さないもの。 */
  tied?: boolean
}

/** 文書を `goal` と同じにする。違う所だけを置き換えるので、ほかの場所に付いた印は動かない。 */
function turnInto(tr: Transaction, goal: Node): Transaction {
  const start = tr.doc.content.findDiffStart(goal.content)
  if (start === null) return tr
  let { a, b } = tr.doc.content.findDiffEnd(goal.content)!
  const over = start - Math.min(a, b)
  if (over > 0) [a, b] = [a + over, b + over]
  try {
    tr.replace(start, a, goal.slice(start, b))
  } catch {
    // 下で、まるごと入れ替える
  }
  return tr.doc.eq(goal) ? tr : tr.replaceWith(0, tr.doc.content.size, goal.content)
}

/** ほかの列で使っていた状態を、この列の道具に合わせる。取り消しの履歴とメモの場所は、そのまま残る。 */
const fitted = (state: EditorState, plugins: readonly Plugin[]) => (state.plugins === plugins ? state : state.reconfigure({ plugins: plugins as Plugin[] }))

export type Status = { kind: 'saved' | 'editing' | 'conflict' | 'error'; message: string; unfaithful?: true }

/** 編集画面の1列。ふだんは1つで、対訳か別の章を並べて書くときだけ2つになる。 */
export interface Column {
  readonly editor: Editor
  readonly host: HTMLElement
  /** 出している章。対になる章がまだなければ空。 */
  path: string
  readonly plugins: readonly Plugin[]
  readonly near: Near
  /** 列の上に並ぶタブ。対訳の右の列では使わない。 */
  tabs: Tabs
}

/** 机。開いている章、編集画面、保存を受け持つ。画面の部品はこれを通して原稿に触る。 */
export class Desk {
  /** 左の列。 */
  readonly main: Column
  /** 右の列。対訳か、別の章を並べているときだけ。 */
  twin: Column | null = null
  /** 右の列に、対訳ではなく別の章を出している（2分割）。左右の章は、それぞれ自由に替えられる。 */
  split = false
  /** 2分割の右に出す章。閉じているあいだも覚えておく。 */
  aside = ''
  /** 画面に出ていない側のタブ。ふだんは、閉じている右の列のもの。 */
  private hidden: Side = EMPTY
  /** 右で書きながらほかの欄を開いたので、左の列に右のタブを出している。`hidden` が左のタブ。 */
  private flipped = false
  /** 右に、読むだけの形で出しているか。 */
  still = false
  /** 右の列に出す版。 */
  twinFolder = ''
  /** カーソルのある列。`editor`、`view`、`path` など、どの操作もこの列に対して行う。 */
  on: Column
  get editor() {
    return this.on.editor
  }
  get host() {
    return this.on.host
  }
  get path() {
    return this.on.path
  }
  get columns(): Column[] {
    return this.twin?.path ? [this.main, this.twin] : [this.main]
  }
  private columnOf = (path: string) => this.columns.find((c) => c.path === path)
  status: Status = { kind: 'saved', message: '' }
  toast: Toast | null = null
  private states = new Map<string, EditorState>()
  private spots: Record<string, Spot>
  private readonly places
  /** 通ってきた場所。`⌘[` で戻り、`⌘]` で進む。 */
  private trail: { path: string; spot: Spot }[] = []
  private ahead: { path: string; spot: Spot }[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  /** 表紙。開くまでは読まない。 */
  cover: CoverStore | null = null
  covering = false
  /** 描いている図。`bid` は、原稿にある図。新しい図なら、`after` の段落の後ろに入れる。 */
  drawing: { store: FigureStore; bid: string | null; after: string | null; name: string; /** 原稿の図ではなく、資料として描いている。 */ source?: true; /** キャンバスカードなど、原稿以外へ入れるときの受け口。 */ onDone?: (src: string, label: string) => void } | null = null
  /** 描き終えて、まだ資料の欄で開いていない資料。 */
  newSource: string | null = null
  /** 原稿の場所を見せた回数。 */
  shown = 0
  private images = new Map<string, Promise<string | null>>()
  private listeners = new Set<() => void>()
  version = 0
  /** 原稿の上でマウスを押している間。このときに周りを描き直すと、文字の選択の始まりがずれる。 */
  private pressing = false
  private readonly release = () => {
    if (!this.pressing) return
    this.pressing = false
    this.changed()
  }

  /** 範囲を選んだまま別の欄に移り、また原稿で選び始めると、最初の1文字が漏れる。先に前の選択を畳んでおく。 */
  private readonly collapse = (e: MouseEvent) => {
    const { selection } = this.state
    if ((e.target as HTMLElement).closest('.twin-slot')) return
    if (e.button !== 0 || e.shiftKey || this.view.hasFocus() || !(selection instanceof TextSelection) || selection.empty) return
    this.view.dispatch(this.state.tr.setSelection(TextSelection.create(this.state.doc, selection.to)))
  }

  /** キャンバスのドラッグ・配置・フォーカス要求状態（この Desk インスタンス固有）。 */
  readonly canvasUI = new CanvasInteractionStore()
  /** キャンバスカード内エディタの EditorView → 基準ファイルパスの対応。 */
  private cardViews = new WeakMap<EditorView, string>()
  registerCardView(view: EditorView, file: string) {
    this.cardViews.set(view, file)
  }

  /** 参照先の一覧（`refs`）は、開いている本で共有する。閉じた本が書き換えないよう、知らせを止める。 */
  private unsubscribe: () => void
  private constructor(readonly project: Project) {
    this.places = remember<Places>(`places:${project.info.path}`, { last: '', at: {} })
    this.spots = this.places.get().at
    this.main = this.on = this.column()
    for (const type of ['mouseup', 'dragend', 'drop', 'blur']) window.addEventListener(type, this.release)
    refs.write = () => this.read(false)
    project.beforeSave = (path) => {
      const col = this.columnOf(path)
      if (col) this.syncPins(col)
    }
    this.unsubscribe = project.subscribe(() => {
      if (project.dirty) this.schedule()
      refs.update({ labels: project.labels, bib: project.bib, citeStyle: project.citeStyle, citeNumbers: project.citeNumbers() })
      this.changed()
    })
    const from = (view: EditorView) => this.cardViews.get(view) ?? this.columns.find((c) => c.editor.view === view)?.path ?? this.path
    // 並べた2つの版は、参照先も「定理」などの言葉も違う。カーソルのないほうを描くあいだだけ、入れ替える。
    refs.within = (view, f) => {
      const path = from(view)
      if (path === this.path) return f()
      const was = refs.labels
      refs.labels = project.editionOf(path).labels
      try {
        return project.speaking(path, f)
      } finally {
        refs.labels = was
      }
    }
    refs.image = (href, view) => this.image(href, from(view))
    refs.stamp = (href, view) => this.stamps.get(resolvePath(from(view), href) ?? '') ?? 0
    refs.drawn = (href, view) => this.isDrawn(href, from(view))
    refs.draw = (bid, src, view) => void this.drawFigure(bid, undefined, src, view ? from(view) : undefined)
    refs.go = (label) => {
      const to = project.labels.get(label)
      if (to) this.reveal(to.path, { block: to.block, quote: null })
    }
    refs.macros = project.macros
    refs.update({ labels: project.labels, bib: project.bib, citeStyle: project.citeStyle, citeNumbers: project.citeNumbers() })
  }

  private column(): Column {
    const { project } = this
    const host = document.createElement('div')
    host.className = 'host'
    let col: Column | null = null
    const editor = new Editor({
      element: host,
      extensions: extensions(),
      // Tiptap は自分用のスキーマを作る。原稿を読むのに使うものと別だと、入れた文字が捨てられるので、同じものに揃える。
      onBeforeCreate: ({ editor }) => {
        editor.schema = schema
        editor.extensionManager.schema = schema
      },
      editorProps: {
        // 表計算などは、文字と一緒に画像も持ってくる。文字があれば、文字を使う。
        handlePaste: (_view, e) => !e.clipboardData?.getData('text/plain') && this.takeFigures(pictures(e.clipboardData, true), this.state.selection.from),
        handleDrop: (view, e, _slice, moved) => {
          const files = moved ? [] : pictures(e.dataTransfer, true)
          // 落としただけでは、カーソルは元の列に残っている。
          if (files.length && col) this.enter(col)
          return this.takeFigures(files, view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? 0)
        },
        attributes: () => ({ class: 'manuscript', spellcheck: 'false', lang: col?.path ? project.editionOf(col.path).lang : getBookLang(), 'aria-label': !col || col === this.main ? t('原稿') : this.split ? t('右の章') : t('対訳の原稿'), role: 'textbox', 'aria-multiline': 'true' }),
      },
    })
    if (editor.state.schema !== schema) throw new Error(t('エディタの内部形式が原稿と一致しません'))
    const own: Column = (col = { editor, host, path: '', plugins: editor.state.plugins, near: new Near(editor.view), tabs: { list: [], glance: '' } })
    // WebKit は、`preventScroll` を付けて呼んでも、前にカーソルのあった所まで送る。目次などから原稿を押すと、押した所が指の下から動いてしまうので、元の高さに戻す。
    const { dom } = editor.view
    dom.focus = (options) => {
      const sheet = options && host.closest('.sheet')
      const level = sheet?.scrollTop
      HTMLElement.prototype.focus.call(dom, options)
      if (sheet && sheet.scrollTop !== level) sheet.scrollTop = level!
    }
    editor.on('transaction', ({ transaction, appendedTransactions }) => {
      if (transaction.docChanged || appendedTransactions.some((t) => t.docChanged)) {
        const history = [transaction, ...appendedTransactions].some(isHistoryTransaction)
        // 目印の付け直しは、訳を入れた続き。
        if (!transaction.getMeta('appendedTransaction')) this.dropped = this.project.chapter(own.path).doc
        this.written(own.path, editor.state)
        if (history) this.replay(own.path, editor.state.doc)
        this.schedule()
        if (this.accepted.length && own === this.on) this.follow(history)
      }
      this.changed()
    })
    const marks = punctuate(editor.view, () => (settings.get().punctuation ? project.terms : []))
    editor.view.setProps({
      handleTextInput: (_view, from, to, text) => marks.typed(from, to, text),
      handleDOMEvents: { beforeinput: (_view, e) => e.inputType === 'historyUndo' && !!this.crossing?.intact() && (e.preventDefault(), this.undo(), true) },
      handleKeyDown: (_view, e) => (e.key === 'Enter' && cmdKey(e) && !e.isComposing && !!this.twin && !this.split && settle(this)) || e.key.toLowerCase() === 'z' && cmdKey(e) && !e.shiftKey && !e.altKey && !!this.crossing?.intact() && (this.undo(), true),
    })
    // 訳の枠のボタンを押しただけでは、書いている所を動かさない。動かすと、押したボタンが消える。
    const enter = (e: Event) => void ((e.target as HTMLElement).closest('.twin-slot') || this.enter(own))
    // 押した瞬間に列が替わって枠が消えると行がずれるので、enter より先に pressing を立てる。
    host.addEventListener('mousedown', (e) => (this.pressing = !TOUCH && e.button === 0 && !(e.target as HTMLElement).closest('.twin-slot')), true)
    host.addEventListener('mousedown', enter, true)
    host.addEventListener('focusin', enter)
    host.addEventListener('mousedown', (e) => (e.target as HTMLElement).closest('.twin-slot button') && e.preventDefault(), true)
    if (TOUCH) {
      host.addEventListener('touchstart', enter, { capture: true, passive: true })
      onTap(host, this.touchHere)
    }
    host.addEventListener('mousedown', this.collapse, true)
    return own
  }

  /** 原稿が変わった。書き換える前の対応を覚えておき、もう片方の版に古くなった段落があると分かるようにする。 */
  private written(path: string, state: EditorState) {
    const chapter = this.project.chapter(path)
    const { $from } = state.selection
    const key = `${path}#${$from.depth ? $from.node(1).attrs.bid : $from.pos}`
    if (key !== this.lately) this.project.settlePairs(path)
    this.lately = key
    chapter.doc = state.doc
    chapter.dirty = true
    this.keepTab(path)
  }
  /** 最後に書き換えた段落。同じ段落を書いているあいだは、対応を覚え直さない。 */
  private lately = ''

  static async open(backend: Backend, info: ProjectInfo): Promise<Desk> {
    const desk = new Desk(await Project.open(backend, info))
    const { last, tabs } = desk.places.get()
    const { chapters, order } = desk.project
    const first = chapters.has(last) ? last : order[0]
    if (tabs) {
      // なくなった章のタブは出さない。
      const alive = (t: Tabs): Tabs => ({ list: t.list.filter((p) => chapters.has(p)), glance: chapters.has(t.glance) ? t.glance : '' })
      desk.main.tabs = alive(tabs.here)
      const rest = alive(tabs.rest)
      desk.hidden = { ...rest, path: rest.list.includes(tabs.rest.path) ? tabs.rest.path : (rest.list[0] ?? '') }
      desk.flipped = tabs.flipped && !!desk.hidden.path
      desk.aside = desk.flipped ? first : desk.hidden.path
      desk.splitting = tabs.split && !!desk.hidden.path
    }
    if (first) desk.show(first)
    return desk
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => void this.listeners.delete(f)
  }
  changed() {
    if (this.pressing) return
    this.version++
    this.listeners.forEach((f) => f())
  }

  get state() {
    return this.editor.state
  }
  get view() {
    return this.editor.view
  }

  /** 読む状態。iPhone では、触っただけでキーボードが出ないように、この状態で開く。 */
  reading = false
  read(on: boolean) {
    if (on === this.reading) return
    this.reading = on
    for (const c of this.twin ? [this.main, this.twin] : [this.main]) c.editor.setEditable(!on, false)
    this.changed()
  }
  /** 読んでいるとき、押した段落を「いまの段落」にする。メモや過去の表現は、ここを見る。 */
  private readonly touchHere = (e: { clientX: number; clientY: number }) => {
    const at = this.reading && this.view.posAtCoords({ left: e.clientX, top: e.clientY })
    if (at) this.view.dispatch(this.state.tr.setSelection(Selection.near(this.state.doc.resolve(at.pos))))
    return false
  }

  /** 打鍵を原稿に戻す。指で使う端末では、もう打っているときだけ。 */
  focus() {
    if (typing() && !this.reading) this.view.focus()
  }

  say(text: string, action?: Toast['action'], ms = 6000, second?: Toast['action']) {
    this.toast = { text, action, ms, second }
    this.changed()
  }
  /** 原稿を大きく変えたことを知らせる。指の端末には ⌘Z がないので、ボタンを付ける。 */
  sayUndoable(text: string) {
    if (TOUCH) this.say(text, { name: t('取り消す'), run: () => this.undo() }, 10_000)
    else this.say(t('{text}。⌘Z で取り消せます', { text }))
  }
  undo = () => {
    if (this.crossing?.intact()) this.crossing.undo()
    else undo(this.state, this.view.dispatch)
  }
  redo = () => void redo(this.state, this.view.dispatch)
  hush() {
    this.toast = null
    this.changed()
  }

  // ───── 章 ─────

  private items(path: string) {
    const s = this.project.chapter(path).sidecar
    const as = (kind: Kind) => (x: Place & { id: string }) => ({ id: x.id, kind, block: x.block, quote: x.quote })
    return [...s.notes.filter((n) => !n.done).map(as('note')), ...s.evidence.map(as('evidence')), ...s.findings.map(as('finding'))]
  }

  private fresh(path: string, plugins = this.main.plugins) {
    const { doc } = this.project.chapter(path)
    const start = doc.firstChild!.type.name === 'frontmatter' ? doc.firstChild!.nodeSize : 0
    const at = Math.min(this.spots[path]?.caret ?? start, doc.content.size)
    return EditorState.create({ doc, plugins: plugins as Plugin[], selection: Selection.near(doc.resolve(Math.max(at, start)), 1) })
  }

  show(path: string) {
    if (path === CANVAS_FILE) {
      this.openCanvas()
      return
    }
    if (!this.project.chapters.has(path) || path === this.path) return
    this.landed()
    // もう片方の列にタブがあれば、そちらで出す。
    const there = this.columnOf(path) ?? (this.split ? this.tabbed(path) : undefined)
    if (there && there !== this.on) this.turnTo(there)
    if (path === this.path) return
    const { twin, main, project } = this
    if (!twin || this.split) return this.load(this.on, path)
    // 並べているときは、その版の列に出し、もう片方の列も、対になる章に替える。
    const own = project.editionOf(path).folder
    const right = own === this.twinFolder && !!project.counterpart(path, project.editionOf(main.path).folder)
    if (!right && own === this.twinFolder) this.twinFolder = own ? '' : (project.editions[1]?.folder ?? '')
    const [col, other] = right ? [twin, main] : [main, twin]
    if (this.on !== col) this.leaveColumn()
    this.on = col
    this.load(col, path)
    const peer = project.counterpart(path, right ? project.editionOf(main.path).folder : this.twinFolder)
    if (other !== twin || !peer) return this.load(other, peer)
    // 2つの章を続けて組むと待たせるので、右の列は、左が画面に出てから組む。それまでは、章のない列として扱う。
    this.load(twin, null)
    this.arriving = afterPaint(() => {
      this.arriving = null
      if (this.twin === twin && !twin.path && main.path === path) this.load(twin, peer)
    })
  }
  /** 並べている章。右の章がまだ画面に出ていなくても、数に入れる。 */
  private get facing(): string[] {
    const coming = this.arriving && this.project.counterpart(this.main.path, this.twinFolder)
    return [...this.columns.map((c) => c.path), ...(coming ? [coming] : [])]
  }
  /** 右の列に、これから章が来るところか。 */
  arriving: (() => void) | null = null
  /** 待っている章があれば、いま出す。列そのものを替える前に呼ぶ。 */
  private landed() {
    if (!this.arriving) return
    this.arriving()
    this.arriving = null
    const { twin, main, project } = this
    if (twin && !twin.path) this.load(twin, project.counterpart(main.path, this.twinFolder))
  }
  /** 列に章を出す。null なら空にする。 */
  private load(col: Column, path: string | null) {
    if (col.path === (path ?? '')) return
    this.putAway(col)
    if (path && (this.split || col === this.main)) this.addTab(col, path)
    col.path = path ?? ''
    if (this.split && col === this.twin && path) this.aside = path
    if (col === this.on) this.attune()
    const { view } = col.editor
    if (path) {
      const chapter = this.project.chapter(path)
      const kept = this.states.get(path)
      col.near.begin(chapter.doc)
      view.updateState(kept && kept.doc.eq(chapter.doc) ? fitted(kept, col.plugins) : this.fresh(path, col.plugins))
      col.near.ready()
      this.resetPins(col)
      this.settle(col)
    }
    this.remember()
    this.changed()
  }
  /** 列から離れる章の、履歴と場所を覚えておく。 */
  private putAway(col: Column) {
    if (!col.path) return
    this.syncPins(col)
    this.states.set(col.path, col.editor.state)
    this.spots[col.path] = this.spot(col)
  }
  /** 参照の候補や、原稿の言葉を、カーソルのある版に合わせる。 */
  private attune() {
    this.project.attend(this.path, this.split ? this.path : this.main.path || this.path)
    refs.labels = this.project.labels
  }

  // ───── タブ ─────

  /** その章のタブがある列。 */
  private tabbed = (path: string) => this.columns.find((c) => c.tabs.list.includes(path))
  /** その章のタブがあるか。畳んで隠れている列も見る。 */
  hasTab = (path: string) => !!this.tabbed(path) || this.hidden.list.includes(path)
  /** 章を列のタブに並べる。1つの章のタブは、左右を合わせて1つだけ。2つの列で同じ章を書くと、片方の文が消える。 */
  private addTab(col: Column, path: string) {
    const kept = [...this.columns.map((c) => c.tabs), this.hidden].some((t) => t.list.includes(path) && t.glance !== path)
    for (const c of this.columns) if (c !== col) c.tabs = without(c.tabs, path)
    this.takeFromRest(path)
    const { list, glance } = col.tabs
    if (list.includes(path)) return
    const at = kept ? -1 : list.indexOf(glance)
    const after = list.includes(col.path) ? list.indexOf(col.path) + 1 : list.length
    col.tabs = { list: at < 0 ? list.toSpliced(after, 0, path) : list.with(at, path), glance: kept ? glance : path }
  }
  /** 画面に出ていない側のタブを1つ外す。出すはずの章だったら、隣の章に替える。 */
  private takeFromRest(path: string) {
    const { hidden: rest } = this
    if (!rest.list.includes(path)) return
    const here = rest.path === path
    this.hidden = { ...without(rest, path), path: here ? nextTo(rest.list, path) : rest.path }
    if (here && this.aside === path && !this.still) this.aside = this.hidden.path
    if (this.flipped && !this.hidden.path) {
      this.flipped = false
      this.aside = ''
    }
  }
  /** 見ただけの章のタブを、残すようにする。 */
  keepTab(path: string) {
    for (const c of this.columns) if (path && c.tabs.glance === path) c.tabs = { ...c.tabs, glance: '' }
  }
  /** いまの章のタブを残したまま、章を新しいタブで開く。もうタブがあれば、そこへ移る。 */
  openTab(path: string, col = this.split ? this.on : this.main) {
    if (path === CANVAS_FILE) {
      this.open(path)
      return
    }
    if (!this.project.chapters.has(path)) return
    if (this.split && !this.tabbed(path)) this.enter(col)
    this.keepTab(col.tabs.glance)
    this.open(path)
    this.keepTab(path)
    this.changed()
  }
  /** カーソルのある列で、隣のタブに移る。 */
  turnTab(by: 1 | -1) {
    const { list } = (this.split ? this.on : this.main).tabs
    if (list.length < 2) return
    this.open(list.at((list.indexOf(this.split ? this.path : this.main.path) + by) % list.length)!)
    this.focus()
  }
  /** 閉じられるタブがあるか。最後の1つは、閉じると何も出すものがなくなる。 */
  get closable() {
    return this.split || this.main.tabs.list.length > 1
  }
  /** タブを閉じる。書いたものも、取り消しの履歴も残る。列の最後のタブなら、列もなくす。 */
  closeTab(path = this.split ? this.path : this.main.path) {
    this.landed()
    const col = this.tabbed(path)
    if (!col || !this.closable) return
    const next = nextTo(col.tabs.list, path)
    if (!next) return this.dropColumn(col)
    if (path === col.path) {
      if (col === this.on) this.mark()
      if (this.split || !this.twin) this.load(col, next)
      else {
        // 対訳の右に出ている章へ替えるときは、左右の版を入れ替える。そのままだと、右へ移るだけで左が替わらない。
        if (this.twin.path === next) {
          this.twinFolder = this.project.editionOf(path).folder
          this.load(this.twin, null)
        }
        this.show(next)
      }
    }
    col.tabs = without(col.tabs, path)
    this.remember()
    this.changed()
  }
  /** タブを `to` の列の、`before` の前（なければ終わり）に動かす。別の列へ動かした章は、その列に出す。 */
  moveTab(path: string, to: Column, before = '') {
    const from = this.tabbed(path)
    if (!from || path === before) return
    const list = to.tabs.list.filter((p) => p !== path)
    const at = list.indexOf(before)
    const tabs = { list: list.toSpliced(at < 0 ? list.length : at, 0, path), glance: '' }
    if (to !== from) {
      const next = nextTo(from.tabs.list, path)
      if (!next) {
        to.tabs = tabs
        from.tabs = { list: [], glance: '' }
        this.dropColumn(from)
      } else {
        if (from.path === path) this.load(from, next)
        this.load(to, path)
        this.enter(to)
      }
    }
    // いま動かした章のタブは残す。見ただけの章がほかにあれば、それはそのまま。
    const col = this.columnOf(to.path || path) ?? this.main
    col.tabs = { list: tabs.list, glance: col.tabs.glance === path ? '' : col.tabs.glance }
    if (this.path !== path && to !== from) this.show(path)
    this.remember()
    this.changed()
  }
  /** タブのなくなった列を外す。残った列が、1つだけの列になる。 */
  private dropColumn(col: Column) {
    const typing = this.view.hasFocus()
    this.enter(col === this.main ? this.twin! : this.main)
    this.closeTwin(true)
    this.hidden = EMPTY
    this.flipped = false
    this.aside = ''
    if (typing) this.focus()
    this.remember()
    this.changed()
  }

  // ───── 列 ─────

  private leaveColumn() {
    closeField(this.view, false)
    leaveRoom(this.view)
    this.syncPins()
  }
  /** カーソルのある列を替える。 */
  private enter(col: Column) {
    if (col === this.on || !col.path) return
    this.leaveColumn()
    this.on = col
    this.attune()
    this.keepPlaces()
    this.changed()
  }
  /** もう出している章に移る。打っている途中なら、続きもその列に入るようにする。 */
  private turnTo(col: Column) {
    const typing = this.view.hasFocus()
    this.enter(col)
    if (typing) this.view.focus()
  }
  /** 画面のその場所がある列に、カーソルのある列を替える。どの列でもなければ false。 */
  enterAt(dom: globalThis.Node): boolean {
    const col = this.columns.find((c) => c.host.contains(dom))
    if (col) this.enter(col)
    return !!col
  }

  // ───── 2分割 ─────

  /** 2分割にしておくか。ほかの欄や Zen で隠れているあいだも true。開き直したときに、元に戻すために覚える。 */
  splitting = false
  setSplitting(on: boolean) {
    if (this.splitting === on) return
    this.splitting = on
    this.keepPlaces()
  }
  /** 右に出す章が、いま左で書いている章と同じ。同じ章は2つの列に出せないので、右には読むだけの形で映す。 */
  get mirrored() {
    return !this.split && this.aside === this.path && !this.flipped
  }
  /** 右の列に `aside` の章を出す。打鍵を右へ移すことになれば true。 */
  openBeside(): boolean {
    this.landed()
    const { main, project, hidden: rest, flipped } = this
    this.flipped = false
    if (this.split || (!flipped && (!project.chapters.has(this.aside) || this.aside === main.path))) return false
    const typing = this.view.hasFocus()
    const right = flipped ? main.path : this.aside
    const twin = this.column()
    if (this.reading) twin.editor.setEditable(false, false)
    twin.tabs = flipped ? main.tabs : rest
    if (flipped) main.tabs = rest
    this.hidden = EMPTY
    this.twin = twin
    this.split = true
    this.asBraced(() => {
      if (flipped) this.load(main, rest.path)
      this.load(twin, right)
    })
    if (!flipped) return false
    this.enter(twin)
    return typing
  }
  /** ほかの欄や Zen のために、右の列をいったん畳む。書いていたほうの章を残す。 */
  foldBeside() {
    if (!this.twin || !this.split) return
    const typing = this.view.hasFocus()
    this.asBraced(() => this.closeTwin(true))
    if (typing) this.focus()
  }
  /** 右に出す章を替える。左と同じ章なら、列を1つに戻す。 */
  putBeside(path: string) {
    const { twin, main } = this
    if (this.split && twin && path !== main.path) {
      if (this.on === twin) this.mark()
      this.load(twin, path)
    } else if (this.split) this.closeTwin()
    this.flipped = false
    this.aside = path
    this.changed()
  }
  /** 左右の章を入れ替える。カーソルのある章は、そのまま。 */
  swapBeside() {
    const { twin, main } = this
    if (!twin || !this.split) return
    const [left, right] = [main.path, twin.path]
    const stay = this.path === left
    this.leaveColumn()
    this.on = main
    ;[main.tabs, twin.tabs] = [twin.tabs, main.tabs]
    this.load(twin, null)
    this.load(main, right)
    this.load(twin, left)
    if (stay) this.enter(twin)
    this.focus()
  }

  // ───── 対訳 ─────

  /** 右の列に、対になる章を出す。左の列は、いつも元の本（`folder` が空なら、右が元の本）。 */
  openTwin(folder: string) {
    this.landed()
    const { project, main } = this
    this.twinFolder = folder
    void this.readGlossary().catch(() => {})
    this.twin ??= this.column()
    if (this.reading) this.twin.editor.setEditable(false, false)
    const { path } = main
    if (project.editionOf(path).folder !== folder) return this.load(this.twin, project.counterpart(path, folder))
    // いま出している章が、右の列に出す版のもの。左は、その相手にする。
    const peer = project.counterpart(path, folder ? '' : (project.editions[1]?.folder ?? ''))
    if (!peer) {
      this.twinFolder = folder ? '' : (project.editions[1]?.folder ?? '')
      return this.changed()
    }
    const { twin } = this
    this.load(main, peer)
    this.load(twin, path)
    this.enter(twin)
  }
  /** 左右の版を入れ替える。カーソルのある章は、そのまま。 */
  swapTwin() {
    this.landed()
    const { main, twin, project } = this
    if (!twin?.path) return
    const [left, right, here] = [main.path, twin.path, this.path]
    this.closeTwin()
    this.show(right)
    this.openTwin(project.editionOf(left).folder)
    this.show(here)
    this.focus()
  }
  /** まだない、対になる章をつくる。題は原文のまま入れ、そこから訳せるようにする。 */
  async makeCounterpart() {
    await this.save()
    const { path } = this.main
    const made = await this.project.addCounterpart(path, this.twinFolder)
    // 待つあいだに、章を移ったり、対訳から2分割に替えたりしていることがある。
    if (this.twin && !this.split && this.main.path === path) this.load(this.twin, made)
  }
  /** 対応の記録と訳案の、いまの控え。返す関数で、そこへ戻す。 */
  recordOf(path: string, from: string): () => void {
    const { project } = this
    const kept = [path, from].map((p) => ({ p, ...project.chapter(p).sidecar }))
    return () => {
      for (const { p, pairs, skipped, proposals } of kept) {
        Object.assign(project.chapter(p).sidecar, { pairs, skipped, proposals })
        project.touch(p)
      }
    }
  }
  /** 訳案を反映した前後。⌘Z で文が戻ったら、記録も戻す。やり直したら、記録もやり直す。 */
  private rewinds: { path: string; before: { doc: Node; put: () => void }; after: { doc: Node; put: () => void } }[] = []
  rewind(path: string, from: string, put: () => void) {
    const col = this.columnOf(path)
    const last = this.dropped
    if (!col || !last) return
    this.rewinds.push({ path, before: { doc: last, put }, after: { doc: col.editor.state.doc, put: this.recordOf(path, from) } })
    if (this.rewinds.length > 50) this.rewinds.shift()
  }
  /** 直前の書き換えの、前の文書。 */
  private dropped: Node | null = null
  private replay(path: string, doc: Node) {
    for (const r of this.rewinds) if (r.path === path) (doc.eq(r.before.doc) ? r.before : doc.eq(r.after.doc) ? r.after : null)?.put()
  }

  /** 訳語集。 */
  glossary: Term[] = []
  private glossaryDisk: string | null = null
  private get folder() {
    return this.project.editionOf(this.twin?.path || this.main.path).folder || this.project.editionOf(this.main.path).folder || this.twinFolder
  }
  private async readGlossary() {
    const { terms, disk } = await loadGlossary(this.project, this.folder)
    if (JSON.stringify(terms) === JSON.stringify(this.glossary)) return void (this.glossaryDisk = disk)
    this.glossary = terms
    this.glossaryDisk = disk
    this.changed()
  }
  async saveGlossary(terms: Term[]) {
    const text = writeGlossary(terms)
    if (!(await this.project.backend.writeText(glossaryPath(this.folder), text, this.glossaryDisk))) throw new Error(t('{path} が別のアプリで変更されています', { path: glossaryPath(this.folder) }))
    this.glossary = terms
    this.glossaryDisk = text
    this.changed()
  }

  /** AI の翻訳の進み具合。欄を閉じても続く。 */
  translating: Progress | null = null
  translateError = ''
  untranslated = (p: Pair) => tasksOf(this.project, p).tasks.length
  /** 言語版の、すべての章。まだない章は入らない。 */
  private everyPair(): Pair[] {
    const { project, folder } = this
    return project.editions[0].book.flatMap((path) => {
      const peer = project.counterpart(path, folder)
      return peer ? [project.pairing(path, peer)] : []
    })
  }
  restOfBook = () => this.everyPair().reduce((n, p) => n + this.untranslated(p), 0)
  translate = ({ path, from, only }: { path: string; from: string; only?: string[] }) => this.runTranslation([tasksOf(this.project, this.project.pairing(path, from), path, only && new Set(only))])
  async translateBook() {
    const list = this.everyPair().map((p) => tasksOf(this.project, p)).filter((r) => r.tasks.length)
    const n = list.reduce((sum, r) => sum + r.tasks.length, 0)
    const size = list.reduce((sum, r) => sum + r.tasks.reduce((k, x) => k + x.source.length, 0), 0)
    if (await this.project.backend.confirm(t('{n}段落（約{size}字）を AI で翻訳しますか？ 分量に応じて時間と利用枠を使います。途中でキャンセルしても、できた訳案は残ります。', { n, size: size.toLocaleString() }), t('翻訳する'))) await this.runTranslation(list)
  }
  private async runTranslation(list: Request[]) {
    if (this.translating || !list.some((r) => r.tasks.length) || !(await this.aiReady())) return
    this.translateError = ''
    let stopped = false
    this.stopTranslating = () => ((stopped = true), void this.project.backend.cancelAi())
    const tell = (p: Progress) => ((this.translating = p), this.changed())
    tell({ done: 0, all: list.reduce((n, r) => n + r.tasks.length, 0) })
    try {
      const { failed } = await translate(this.project, list, this.glossary, (path, made) => !stopped && this.project.propose(path, made), (p) => !stopped && tell(p))
      if (failed) this.translateError = t('{n}段落は、訳案を作成できませんでした。もう一度お試しください。', { n: failed })
    } catch (e) {
      if (!stopped) this.translateError = e instanceof Error ? e.message : String(e)
    }
    this.translating = null
    this.changed()
  }
  stopTranslating = () => {}

  // ───── パラグラフ設計表 ─────

  /** AI がトピックセンテンスを選んでいる章。 */
  designing: { path: string; done: number; all: number } | null = null
  designError = ''
  stopDesigning = () => {}
  /** 章の段落ごとに、トピックセンテンスと役割を AI に選んでもらう。原稿は変わらない。 */
  async design(path = this.path) {
    const { project } = this
    if (this.designing || !(await this.aiReady())) return
    const { doc } = project.chapter(path)
    const rows = rowsOf(doc, project.chapter(path).sidecar.topics)
    const jobs = designJobs(rows, project.title(path))
    if (!jobs.length) return
    this.designError = ''
    let stopped = false
    this.stopDesigning = () => ((stopped = true), void project.backend.cancelAi())
    const tell = (done: number) => ((this.designing = { path, done, all: jobs.length }), this.changed())
    tell(0)
    const before = project.chapter(path).sidecar.topics ?? {}
    let made = 0
    try {
      for (const [i, job] of jobs.entries()) {
        const found = readDesign(rows, project.chapter(path).sidecar.topics ?? {}, await project.backend.askAi(job))
        if (stopped) break
        project.setTopics(path, found)
        made += Object.keys(found).length
        tell(i + 1)
      }
      if (!stopped && !made) this.designError = t('AI の回答を読み取れませんでした。もう一度お試しください。')
    } catch (e) {
      if (!stopped) this.designError = e instanceof Error ? e.message : String(e)
    }
    this.designing = null
    this.changed()
    if (made) this.say(t('{n}段落のトピックセンテンスを抽出しました', { n: made }), { name: t('元に戻す'), run: () => project.setTopics(path, { ...Object.fromEntries(rows.map((r) => [r.bid, undefined])), ...before }) }, 10_000)
  }
  /** 設計表から、段落の後ろに新しい段落を足す。足した段落のIDを返す。 */
  addParagraph(after: string, text: string): string | null {
    const { state } = this
    const found = findBlock(state.doc, after)
    if (!found || !text.trim()) return null
    const bid = newId()
    const at = found.pos + found.node.nodeSize
    const { paragraph } = state.schema.nodes
    this.view.dispatch(closeHistory(state.tr.insert(at, paragraph.create({ ...paragraph.create().attrs, bid }, state.schema.text(text.trim())))).scrollIntoView())
    return bid
  }

  /** 右の列を閉じる。`stay` なら、書いていたほうの章を左に残す。 */
  closeTwin(stay = false) {
    this.landed()
    const { twin, main } = this
    if (!twin) return
    const path = stay && this.on === twin ? twin.path : ''
    if (this.on === twin) this.leaveColumn()
    if (this.split) {
      // 閉じた側のタブは、また開くときのために覚えておく。
      this.flipped = !!path
      this.hidden = path ? { ...main.tabs, path: main.path } : { ...twin.tabs, path: twin.path }
      if (path) main.tabs = twin.tabs
    }
    this.putAway(twin)
    this.on = main
    this.twin = null
    this.split = false
    twin.near.destroy()
    twin.editor.destroy()
    twin.host.remove()
    this.attune()
    if (path) this.load(main, path)
    this.changed()
  }

  // ───── 見ている場所 ─────

  get sheet(): HTMLElement | null {
    return this.host.closest<HTMLElement>('.sheet')
  }

  /** 列の幅が変わる前に、左右の見ている場所を控える。 */
  brace = () => {
    for (const col of this.columns) if (col.host.closest('.sheet')) this.spots[col.path] = this.spot(col)
  }
  /** `f` のあいだは、控えた場所を使う。列が組み替わる途中では、画面から測ると違う場所になる。 */
  private braced = false
  private asBraced(f: () => void) {
    this.braced = true
    try {
      f()
    } finally {
      this.braced = false
    }
  }

  private spot({ editor, host, path } = this.on): Spot {
    const { selection, doc } = editor.state
    const spot = { caret: selection instanceof NodeSelection ? selection.from : selection.head, block: 0, shift: 0 }
    if (this.braced && this.spots[path]) return { ...this.spots[path], caret: spot.caret }
    const top = host.closest('.sheet')?.getBoundingClientRect().top
    if (top === undefined) return this.spots[path] ?? spot
    doc.forEach((_, pos, i) => {
      const dom = editor.view.nodeDOM(pos)
      if (!(dom instanceof HTMLElement)) return
      const y = dom.getBoundingClientRect().top - top
      if (i === 0 || y <= 0) Object.assign(spot, { block: i, shift: Math.round(y) })
    })
    return spot
  }

  /** 前に見ていた高さまで送る。初めての章は頭から。 */
  settle(col = this.on) {
    this.place(col)
    // 近くの段落を組むと高さが変わるので、もう一度合わせる。
    col.near.update()
    this.place(col)
    col.near.update()
  }
  private place({ editor, host, path }: Column) {
    const sheet = host.closest<HTMLElement>('.sheet')
    if (!sheet) return
    const { block, shift } = this.spots[path] ?? { block: 0, shift: 0 }
    sheet.scrollTop = 0
    if (!block && shift >= 0) return
    let at = -1
    editor.state.doc.forEach((_, pos, i) => void (i === block && (at = pos)))
    const dom = at < 0 ? null : editor.view.nodeDOM(at)
    if (dom instanceof HTMLElement) sheet.scrollTop = dom.getBoundingClientRect().top - sheet.getBoundingClientRect().top - shift
  }

  /** 次に開いたとき、同じ所から続けられるように覚えておく。 */
  remember() {
    this.brace()
    this.keepPlaces()
  }
  private keepPlaces() {
    const { main, twin, hidden: rest, split, splitting } = this
    // 右で書いているときは、右の章から始め、左を戻す。
    const right = split && this.on === twin
    const side = (c: Column): Side => ({ ...c.tabs, path: c.path })
    const tabs = right ? { here: twin!.tabs, rest: side(main), split: splitting, flipped: true } : { here: main.tabs, rest: split ? side(twin!) : rest, split: splitting, flipped: this.flipped }
    this.places.set({ last: right ? twin!.path : main.path, at: this.spots, tabs })
  }

  /** いまの場所を、戻れるように控える。離れた所へ移る前に呼ぶ。 */
  private mark() {
    const spot = this.spot()
    const last = this.trail.at(-1)
    if (last?.path !== this.path || last.spot.caret !== spot.caret) this.trail.push({ path: this.path, spot })
    if (this.trail.length > 100) this.trail.shift()
    this.ahead = []
  }

  /** 原稿の画面に表紙を重ねる。原稿に移ると閉じる。 */
  async openCover() {
    const { backend } = this.project
    if (this.cover) await this.cover.checkDisk()
    else this.cover = await (await import('./cover/store')).CoverStore.open(backend)
    this.covering = true
    this.changed()
  }
  closeCover() {
    if (this.drawing) this.leaveFigure()
    if (!this.covering) return
    this.covering = false
    this.cover?.choose([])
    void this.cover?.save()
    this.changed()
  }

  // ───── 図 ─────

  /** 図の画面を開く。`bid` の図が fude で描いたものならその続きを、場所がまだなければ新しい図を描く。 */
  async drawFigure(bid: string | null = null, onDone?: (src: string, label: string) => void, explicitSrc?: string, fromPath = this.path) {
    const { backend, macros, info } = this.project
    const { FigureStore } = await import('./figure/store')
    const src = explicitSrc || (bid ? String(findBlock(this.state.doc, bid)?.node.attrs.src ?? '') : '')
    const path = src ? resolvePath(fromPath, src) : null
    // 言語版で初めて手を入れる図は、元の本の図を写してから開く。元の図は変わらない。
    const main = path && mainFigure(this.project, path)
    if (main && (await backend.readText(path).catch(() => null)) === null) {
      const text = await backend.readText(main).catch(() => null)
      if (text !== null) await backend.writeText(path, text, null)
    }
    const known = path ? await FigureStore.open(backend, path, macros, info.path) : null
    if (path && !known) return this.say(t('この画像は、ほかのアプリで作成されたため、fude では編集できません'))
    const { $from } = this.state.selection
    const here = $from.depth ? ($from.node(1).attrs.bid as string | null) : null
    this.drawing = { store: known ?? FigureStore.fresh(backend, macros, info.path), bid, after: here, name: this.figureName(), ...(onDone ? { onDone } : {}) }
    this.changed()
  }
  /** 資料にする図を描く。`path` があれば、その続き。 */
  async drawSource(path: string | null = null) {
    const { backend, macros, info } = this.project
    const { FigureStore } = await import('./figure/store')
    // 原稿の図の描きかけとは、別に覚えておく。
    const book = `${info.path}#sources`
    const known = path ? await FigureStore.open(backend, path, macros, book) : null
    if (path && !known) return this.say(t('この画像は、ほかのアプリで作成されたため、fude では編集できません'))
    this.drawing = { store: known ?? FigureStore.fresh(backend, macros, book), bid: null, after: null, name: t('図|資料'), source: true }
    this.changed()
  }
  /** 自分で描いた資料は、git にも入れる。論文の PDF などを入れない設定（`sources/.gitignore`）に、例外として1行足す。 */
  private async trackSource(path: string) {
    const { backend } = this.project
    const file = 'sources/.gitignore'
    const now = await backend.readText(file)
    const own = `!/${path.slice('sources/'.length)}`
    if (now === null) {
      const others = (await backend.listSources()).some((f) => f !== path)
      if (!others) await backend.writeText(file, `# ${t('根拠の資料。公開しないように、git には入れない。fude で描いた図は入れる。')}\n*\n!.gitignore\n${own}\n`, null)
    } else if (/^\*\s*$/m.test(now) && !now.split('\n').includes(own)) await backend.writeText(file, `${now}${now.endsWith('\n') ? '' : '\n'}${own}\n`, now)
  }
  /** 資料の図を、fude で編集できるか。 */
  isOwnDrawing = async (path: string) => /\.svg$/i.test(path) && this.isDrawn(relativePath(this.path, path))
  /** 画像を書き換えた回数。 */
  stampOf = (path: string) => this.stamps.get(path) ?? 0
  /** 図の置き場所。言語版の図は、その版のフォルダに置く。 */
  private figuresFor = (path: string) => inFolder('figures', '', this.project.editionOf(path).folder)
  private get figures() {
    return this.figuresFor(this.path)
  }
  /** 章の名前と番号から、まだ使っていない名前をつくる。 */
  private figureName(): string {
    const stem = this.path.split('/').at(-1)!.replace(/\.qmd$/, '').replace(/[^\w-]/g, '') || 'figure'
    for (let n = 1; ; n++) if (!this.project.labels.has(`fig-${stem}-${n}`)) return `${stem}-${n}`
  }
  /** 描き終えた。新しい図なら、ファイルをつくって原稿に入れる。 */
  async finishFigure(name: string) {
    const { drawing } = this
    if (!drawing) return
    const { store, bid, after, source } = drawing
    if (source && !store.path) {
      const made = await store.create(name, 'sources')
      await this.trackSource(made).catch(() => {})
      this.drawing = null
      this.freshImage(made)
      this.newSource = made
      return this.changed()
    }
    if (store.path) {
      // 書けないまま閉じ込めない。捨てるかどうかは、本人が決める。
      if (!(await store.save()) && !(await this.project.backend.confirm(t('図に未保存の変更があります。保存せずに閉じますか？'), t('保存せずに閉じる')))) return
      this.drawing = null
      this.freshImage(store.path)
      this.changed()
      return source ? undefined : this.uncover()
    }
    const path = await store.create(name, this.figures)
    this.drawing = null
    this.freshImage(path)
    const src = relativePath(this.path, path)
    const label = `fig-${path.split('/').at(-1)!.replace(/\.svg$/, '')}`
    if (drawing.onDone) {
      this.changed()
      drawing.onDone(src, label)
      return
    }
    const hit = bid && findBlock(this.state.doc, bid)
    if (hit) {
      const attrs = /^\{?#?(fig-)?\}?$/.test(hit.node.attrs.attrs.trim()) ? `{#${label}}` : hit.node.attrs.attrs
      const tr = this.state.tr.setNodeMarkup(hit.pos, undefined, { ...hit.node.attrs, src, attrs })
      this.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(hit.pos + 1))).scrollIntoView())
    } else {
      const at = after ? findBlock(this.state.doc, after) : null
      insertFigure(this.view, src, label, at ? at.pos + (at.node.isAtom ? at.node.nodeSize : 1) : this.state.selection.from)
    }
    this.changed()
    this.uncover()
  }
  /** 重ねた画面を閉じてから、原稿に戻る。重なっているあいだの原稿には、フォーカスを移せない。 */
  private uncover() {
    this.focusSoon(() => (TOUCH ? this.focus() : this.view.focus()))
  }
  /** 画面が変わったあとで、原稿に戻る。その間に開いた欄（メモなど）からは、入力先を奪わない。奪うと、欄に打った文が原稿に入る。 */
  focusSoon(focus = () => this.focus()) {
    const from = document.activeElement
    requestAnimationFrame(() => {
      const now = document.activeElement
      const typing = now !== from && now instanceof HTMLElement && now.matches('input, textarea, [contenteditable="true"]') && !this.view.dom.contains(now)
      if (!typing) focus()
    })
  }
  /** 途中でほかへ移った。描きかけの新しい図は、次に描くときまで残る。 */
  private leaveFigure() {
    const { store } = this.drawing!
    this.drawing = null
    if (store.path) void store.save().then(() => this.freshImage(store.path!))
    else if (store.figure.items.length) this.say(t('描きかけの図は、次に「図を描く」を選ぶと再開できます'))
    this.changed()
  }
  cancelFigure() {
    const stay = !!this.drawing?.onDone
    this.drawing?.store.discard()
    this.drawing = null
    this.changed()
    if (!stay) this.uncover()
  }
  /** 書き換えた画像を、原稿に出し直す。 */
  private stamps = new Map<string, number>()
  /** 外部アプリで開いた図のパスと、開いた時点のバイト長・先頭末尾の簡易指紋。 */
  private watchedFigures = new Map<string, string>()
  private freshImage(path: string) {
    this.images.delete(path)
    this.drawn.delete(path)
    this.stamps.set(path, (this.stamps.get(path) ?? 0) + 1)
    refs.update({ labels: this.project.labels, bib: this.project.bib, citeStyle: this.project.citeStyle, citeNumbers: this.project.citeNumbers() })
  }
  private fingerprint(bytes: Uint8Array): string {
    let h = bytes.length
    for (let i = 0; i < bytes.length; i += Math.max(1, Math.floor(bytes.length / 256))) h = (h * 31 + bytes[i]) | 0
    return `${bytes.length}:${h}`
  }
  /** 図のファイルを既定のアプリで開く。戻ってきたときに変更があれば原稿の図を更新する。 */
  async openFigureExternal(bid: string) {
    const hit = findBlock(this.state.doc, bid)
    const src = hit?.node.attrs.src as string | undefined
    const path = src ? resolvePath(this.path, src) : null
    if (!path) return
    const bytes = await this.project.backend.readBytes(path).catch(() => null)
    if (bytes) this.watchedFigures.set(path, this.fingerprint(bytes))
    try {
      await this.project.backend.exporter.open(path, false)
    } catch (e) {
      this.say(e instanceof Error ? e.message : String(e))
    }
  }
  /** 図の画像をディスクから読み直す。 */
  reloadFigure(bid: string) {
    const hit = findBlock(this.state.doc, bid)
    const src = hit?.node.attrs.src as string | undefined
    const path = src ? resolvePath(this.path, src) : null
    if (path) this.freshImage(path)
  }
  /** fude で描いた図か。 */
  private drawn = new Map<string, Promise<boolean>>()
  private isDrawn(href: string, from = this.path): Promise<boolean> {
    const path = resolvePath(from, href)
    if (!path || !/\.svg$/i.test(path)) return Promise.resolve(false)
    const main = mainFigure(this.project, path)
    const read = this.project.backend.readText
    if (!this.drawn.has(path)) this.drawn.set(path, read(path).then(async (text) => /<svg\b[^>]*?\sdata-fude="/.test(text ?? (main ? await read(main) : null) ?? ''), () => false))
    return this.drawn.get(path)!
  }

  /** 本人が選んで、ほかの章を開く。 */
  open(path: string) {
    this.closeCover()
    if (path === CANVAS_FILE) {
      this.openCanvas()
      return
    }
    if (!this.project.chapters.has(path) || path === this.path) return
    this.mark()
    this.show(path)
  }

  private step(from: { path: string; spot: Spot }[], to: { path: string; spot: Spot }[]) {
    if (this.covering || this.drawing) return this.closeCover()
    let next = from.pop()
    while (next && !this.project.chapters.has(next.path)) next = from.pop()
    if (!next) return
    to.push({ path: this.path, spot: this.spot() })
    this.show(next.path)
    this.spots[next.path] = next.spot
    const caret = Math.min(next.spot.caret, this.state.doc.content.size)
    this.view.dispatch(this.state.tr.setSelection(Selection.near(this.state.doc.resolve(caret))))
    this.settle()
    this.focus()
  }
  back = () => this.step(this.trail, this.ahead)
  forward = () => this.step(this.ahead, this.trail)
  get canGo() {
    return { back: this.trail.length > 0, forward: this.ahead.length > 0 }
  }

  private resetPins({ editor, path } = this.on) {
    editor.view.dispatch(editor.state.tr.setMeta(annotations, { type: 'reset', items: this.items(path) }).setMeta('addToHistory', false))
  }

  /** メモなどの、いまの場所をメタデータへ写す。 */
  private syncPins({ editor, path } = this.on) {
    const s = this.project.chapter(path).sidecar
    for (const x of [...s.notes, ...s.evidence, ...s.findings]) Object.assign(x, currentPlace(editor.state, x.id) ?? {})
  }

  /** 本全体のメモや指摘を変えるときは、カーソルのない列の印も合わせる。 */
  private syncAll() {
    for (const c of this.columns) this.syncPins(c)
  }
  private resetAll() {
    for (const c of this.columns) this.resetPins(c)
  }

  /** 新しい章の、題の次の行から書き始める。 */
  startWriting() {
    this.read(false)
    const first = this.state.doc.firstChild
    if (first?.type.name === 'heading') openAfter(this.view, 0)
    this.view.focus()
  }

  /** ペーストやドロップで受け取った画像を `figures/` に置き、その場所に図を入れる。画像を待つあいだに章を移っても、受け取った章に入れる。 */
  private takeFigures(files: File[], pos: number, into = this.path): boolean {
    if (!files.length) return false
    void (async () => {
      try {
        let at = pos
        for (const file of files) {
          const path = await this.keepFigure(file, into)
          const col = this.columnOf(into)
          const state = col ? col.editor.state : this.resting(into)
          const { tr, start } = figureAt(state, relativePath(into, path), this.figureLabel(path, state.doc), at)
          if (col) col.editor.view.dispatch(tr)
          else {
            this.rest(into, state.apply(tr))
            this.project.changed()
          }
          at = start + 1
        }
        if (this.path === into) this.view.focus()
        this.say(t('画像を figures に保存し、図として挿入しました'))
      } catch (e) {
        this.say(t('画像を追加できません: {why}', { why: e instanceof Error ? e.message : String(e) }))
      }
    })()
    return true
  }

  /** 画像を `figures/` に置き、その場所を返す。同じものがもうあれば、それを使う。PDF の図は、EPUB・Web・Word 用の PNG も並べて作る。 */
  async keepFigure(file: File, into = this.path): Promise<string> {
    const { backend } = this.project
    const folder = this.figuresFor(into)
    const { name, data } = await prepared(file, 'figure')
    const there = await backend.readBytes(`${folder}/${name}`).catch(() => null)
    const saved = there?.length === data.length && there.every((b, i) => b === data[i]) ? `${folder}/${name}` : await backend.addFile(folder, name, data)
    if (/\.pdf$/i.test(saved)) {
      const pngName = saved.split('/').at(-1)!.replace(/\.pdf$/i, '.png')
      const png = await renderPdfToPng(data)
      if (png) await backend.addFile(folder, pngName, png).catch(() => {})
    }
    return saved
  }
  /** ファイルの名前から付ける、まだ使っていないラベル。日本語の名前なら、本人が決める。 */
  figureLabel(path: string, doc = this.state.doc): string {
    const stem = path.split('/').at(-1)!.replace(/\.[^.]*$/, '')
    if (!/^[\w-]+$/.test(stem)) return 'fig-'
    // 入れたばかりの図は、まだ本のラベルの一覧にない。
    const here = new Set<string | null>()
    doc.descendants((n) => void (n.type.name === 'figure' && here.add(parseAttrs(n.attrs.attrs).id)))
    let label = `fig-${stem}`
    for (let n = 2; this.project.labels.has(label) || here.has(label); n++) label = `fig-${stem}-${n}`
    return label
  }
  /** ファイルを選ばせて、カーソルの所に図として入れる。 */
  pickFigure = () => {
    const at = this.state.selection.from
    const { path } = this
    void choose(undefined, true).then((files) => this.takeFigures(files, at, path))
  }
  /** いまある図の画像を、選んだファイルに替える。 */
  replaceFigure(bid: string) {
    const into = this.path
    void choose().then(async ([file]) => {
      if (!file) return
      const path = await this.keepFigure(file, into)
      // 待っているあいだに、ほかの章へ移っていることがある。
      this.show(into)
      const hit = findBlock(this.state.doc, bid)
      if (!hit) return
      const attrs = /^\{?#?(fig-)?\}?$/.test(hit.node.attrs.attrs.trim()) ? `{#${this.figureLabel(path)}}` : hit.node.attrs.attrs
      this.view.dispatch(closeHistory(this.state.tr.setNodeMarkup(hit.pos, undefined, { ...hit.node.attrs, src: relativePath(this.path, path), attrs })))
    }).catch((e) => this.say(t('画像を追加できません: {why}', { why: e instanceof Error ? e.message : String(e) })))
  }

  /** `from` の原稿から見た場所の画像。見つからなければ本のルート基準でも探す（キャンバスカード向け）。PDF の図は1ページ目を PNG に描いて見せる。 */
  image(href: string, from = this.path): Promise<string | null> {
    const primary = resolvePath(from, href)
    const rootFallback = resolvePath('index.qmd', href.replace(/^(\.\.\/)+/, ''))
    const path = primary ?? rootFallback
    const ext = path?.split('.').at(-1)!.toLowerCase()
    const isPdf = ext === 'pdf'
    const mime = path && (isPdf ? 'image/png' : MIME[ext!])
    if (!mime) return Promise.resolve(null)
    if (!this.images.has(path)) {
      const { readBytes } = this.project.backend
      // 言語版に自分の図がなければ、元の本の図を見せる。
      const main = mainFigure(this.project, path)
      const load = readBytes(path)
        .catch((e) => (main ? readBytes(main) : Promise.reject(e)))
        .catch((e) => (rootFallback && rootFallback !== path ? readBytes(rootFallback) : Promise.reject(e)))
        .then(async (bytes) => {
          if (isPdf) {
            const png = await renderPdfToPng(bytes)
            if (!png) return null
            return URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }))
          }
          return URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }))
        })
      this.images.set(path, load.catch(() => (this.images.delete(path), null)))
    }
    return this.images.get(path)!
  }

  // ───── 移動 ─────

  /** 段落（と引用）を画面の中ほどに出し、少しの間だけ光らせる。`focus` でなければ、打鍵はいまの欄に残す。 */
  reveal(path: string, place: Place, focus = true) {
    this.closeCover()
    if (path === CANVAS_FILE) {
      this.canvasUI.requestFocusCard(place.block)
      this.openCanvas()
      return true
    }
    if (!this.project.chapters.has(path)) return false
    this.shown++
    this.mark()
    const moved = path !== this.path
    this.show(path)
    const range = locate(this.state.doc, place) ?? locate(this.state.doc, { block: place.block, quote: null })
    if (!range) return false
    {
      const node = this.state.doc.nodeAt(range.from)
      const selection = node?.isAtom && node.isBlock ? NodeSelection.create(this.state.doc, range.from) : TextSelection.near(this.state.doc.resolve(Math.min(range.from + (place.quote ? 0 : 1), this.state.doc.content.size)))
      this.view.dispatch(this.state.tr.setSelection(selection))
      if (focus) this.focus()
    }
    const { node } = this.view.domAtPos(range.from + (place.quote ? 0 : 1))
    const el = this.blockElement(place.block) ?? (node instanceof HTMLElement ? node : node.parentElement)
    const far = this.blockElement(place.block)
    const leap = !!far && this.on.near.approach(far)
    el?.scrollIntoView({ block: 'center', behavior: moved || leap || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    el?.animate([{ backgroundColor: 'var(--flash)' }, { backgroundColor: 'transparent' }], 1200)
    return true
  }

  /** 段落を見せ、その中の `pos` にカーソルを置く。 */
  reach(path: string, block: string, pos: number) {
    if (!this.reveal(path, { block, quote: null })) return
    this.view.dispatch(this.state.tr.setSelection(Selection.near(this.state.doc.resolve(Math.min(pos, this.state.doc.content.size)), -1)))
  }

  /** 画面での、文字の高さ。まだ組んでいない遠い段落では、段落の上端で代える。 */
  topOf(pos: number): number {
    const { doc } = this.state
    const $pos = doc.resolve(pos)
    const dom = $pos.depth ? this.view.nodeDOM($pos.before(1)) : null
    return dom instanceof HTMLElement && this.on.near.isFar(dom) ? dom.getBoundingClientRect().top : this.view.coordsAtPos(pos).top
  }
  blockElement(bid: string): HTMLElement | null {
    const hit = findBlock(this.state.doc, bid)
    const dom = hit && this.view.nodeDOM(hit.pos)
    return dom instanceof HTMLElement ? dom : null
  }

  // ───── 選択 ─────

  /** 選んでいる文字の場所。段落をまたぐときは、始まりの段落の分だけ。 */
  selectedPlace(): Place | null {
    const { selection, doc } = this.state
    if (selection.empty) return null
    const block = blockAt(doc, selection.from)
    if (!block) return null
    if (selection instanceof NodeSelection && selection.node.isBlock) return { block: block.node.attrs.bid, quote: null }
    const quote = quoteIn(flatten(block.node, block.pos), selection.from, selection.to)
    return quote && { block: block.node.attrs.bid, quote }
  }

  unitHere(pos = this.state.selection.from): Ref | null {
    const unit = unitAt(this.state.doc, pos)
    return unit && unit.node.type.name !== 'frontmatter' ? { file: this.path, block: unit.node.attrs.bid } : null
  }

  /** 選ばずに、その場所を見えるようにする。もう見えていれば動かさない。 */
  lookAt(pos: number) {
    const { sheet } = this
    if (!sheet) return
    const $pos = this.state.doc.resolve(pos)
    const dom = this.view.nodeDOM($pos.depth ? $pos.before(1) : pos)
    if (dom instanceof HTMLElement) this.on.near.approach(dom)
    const { top, bottom } = this.view.coordsAtPos(pos)
    const box = sheet.getBoundingClientRect()
    if (top < box.top + 90 || bottom > box.bottom - 60) sheet.scrollTop += top - (box.top + box.height * 0.4)
  }

  /** 段落の頭にカーソルを移す。 */
  caretIn(block: string) {
    const hit = findBlock(this.state.doc, block)
    if (!hit) return
    const selection = hit.node.isAtom ? NodeSelection.create(this.state.doc, hit.pos) : Selection.near(this.state.doc.resolve(hit.pos + 1))
    this.view.dispatch(this.state.tr.setSelection(selection))
    this.focus()
  }
  /** 段落をまるごと選ぶ。 */
  selectBlock(block: string) {
    const hit = findBlock(this.state.doc, block)
    if (!hit) return
    const { doc } = this.state
    this.view.dispatch(this.state.tr.setSelection(hit.node.isAtom ? NodeSelection.create(doc, hit.pos) : TextSelection.between(doc.resolve(hit.pos + 1), doc.resolve(hit.pos + hit.node.nodeSize - 1))))
  }

  /** 言い回しをさかのぼる段落。 */
  wordingHere(pos = this.state.selection.from): Ref | null {
    const node = wordingAt(this.state.doc, pos)
    return node && node.type.name !== 'frontmatter' ? { file: this.path, block: node.attrs.bid } : null
  }

  /** メモを結ぶ所。何も選んでいなければ段落か見出し。まだ何も書いていない段落なら、その節の見出し。 */
  notePlace(): Place | null {
    const picked = this.selectedPlace()
    if (picked) return picked
    const { doc, selection } = this.state
    const unit = unitAt(doc, selection.from)
    if (!unit) return null
    if (unit.node.type.name !== 'frontmatter' && (unit.node.type.name !== 'paragraph' || unit.node.content.size)) return { block: unit.node.attrs.bid, quote: null }
    const head = outlineOf(doc).findLast((i) => i.kind === 'heading' && i.pos < unit.pos)
    return head ? { block: head.bid, quote: null } : null
  }

  // ───── 過去の版から戻す ─────

  /** `from` から `to` までを、過去の原文に置き換える。ふつうの編集なので、⌘Z で戻る。 */
  private put(from: number, to: number, nodes: Node[]) {
    this.syncPins()
    // 直前に打った文と、ひとまとめに取り消されないようにする。
    const { tr, selection } = this.state
    const caret = selection.from > from && selection.from < to ? selection.from : to
    tr.replaceWith(from, to, nodes.filter((n) => from === 0 || n.type.name !== 'frontmatter'))
    // カーソルを戻した文の中に置く。何もしないと、次の段落へ移ってしまう。
    const end = tr.mapping.map(to)
    const atom = tr.doc.resolve(from).nodeAfter?.isAtom && from > 0
    tr.setSelection(atom ? NodeSelection.create(tr.doc, from) : Selection.near(tr.doc.resolve(Math.max(from, Math.min(caret, end - 1))), -1))
    this.view.dispatch(closeHistory(tr))
    this.focus()
    this.resetPins()
  }
  /** 1つの段落を、過去の表現に戻す。 */
  rewrite(ref: Ref, src: string): boolean {
    if (isCanvasRef(ref) || !this.project.chapters.has(ref.file)) return false
    this.show(ref.file)
    const hit = findBlock(this.state.doc, ref.block)
    if (!hit) return false
    this.put(hit.pos, hit.pos + hit.node.nodeSize, this.project.revive(ref.file, src, [hit.node]))
    return true
  }
  /**
   * 章をまるごと、過去の版に戻す。
   * 執筆メモをもう移してある章では、過去の版の執筆メモを原稿に戻さない。余白にないものだけをメモにする。その数を返す。
   */
  rewriteChapter(path: string, qmd: string): number {
    if (!this.project.chapters.has(path)) return 0
    this.open(path)
    const { doc } = this.state
    const chapter = this.project.chapter(path)
    const nodes = this.project.revive(path, qmd, Array.from({ length: doc.childCount }, (_, i) => doc.child(i)))
    const past = countDrafts(doc) ? null : liftDrafts(doc.type.create(null, nodes), chapter.opened.source)
    this.put(0, doc.content.size, past ? Array.from({ length: past.doc.childCount }, (_, i) => past.doc.child(i)) : nodes)
    if (!past) return 0
    const known = new Set(chapter.sidecar.notes.map((n) => n.body.trim()))
    for (const d of past.drafts) if (!known.has(d.body.trim())) this.addNote({ block: d.block, quote: null }, d.body, d.kind)
    return past.drafts.length
  }

  // ───── 本全体を書き換える操作 ─────

  /**
   * 開いていない章も含めて、原稿を書き換える。取り消しの履歴は章ごとに残す。
   * `make` は、その章の状態から変更をつくる。変えた章と、前後の文書を返す。
   */
  amend(paths: string[], make: (state: EditorState, path: string) => Transaction | null): Amended[] {
    const out: Amended[] = []
    for (const path of paths) {
      const col = this.columnOf(path)
      const state = col ? col.editor.state : this.resting(path)
      const tr = make(state, path)
      if (!tr?.docChanged) continue
      if (col) col.editor.view.dispatch(closeHistory(tr))
      else this.rest(path, state.apply(closeHistory(tr)))
      out.push({ path, before: state.doc, after: this.project.chapter(path).doc, ...(tr.getMeta('addToHistory') === false && { tied: true }) })
    }
    if (out.length) this.project.changed()
    return out
  }
  /** ラベルを替えた書き換えの、`Project.renames` での番号。 */
  private readonly renamed = new WeakMap<Amended[], number>()
  /** まとめて書き換えたものを、まとめて戻す。そのあとで手を入れた章は残し、その数を返す。 */
  unamend(done: Amended[]): number {
    const at = this.renamed.get(done)
    if (at !== undefined) this.project.renames[at].undone = true
    let left = 0
    for (const { path, before, after, tied } of done) {
      const col = this.columnOf(path)
      if (!this.project.chapters.get(path)?.doc.eq(after)) left++
      else if (tied) {
        const state = col ? col.editor.state : this.resting(path)
        const tr = turnInto(state.tr, before).setMeta('addToHistory', false)
        if (col) col.editor.view.dispatch(tr)
        else this.rest(path, state.apply(tr))
      } else if (col) undo(col.editor.state, col.editor.view.dispatch)
      else {
        let state = this.resting(path)
        undo(state, (tr) => void (state = state.apply(tr)))
        this.rest(path, state)
      }
    }
    this.project.changed()
    return left
  }
  /**
   * 節を別の章の終わりへ移す。`rest` なら、そこから章の終わりまで。`top` なら、相手の中身と置き換えて章の題にする。
   * メモ、根拠、指摘、論理関係も一緒に移す。戻すための関数を返し、移せなければ null。
   */
  moveSection(bid: string, from: string, to: string, { rest = false, top = false } = {}): (() => number) | null {
    const { project } = this
    if (from === to) return null
    this.syncPins()
    const doc = project.chapter(from).doc
    const range = sliceAt(doc, bid, rest)
    if (!range) return null
    const cut = doc.slice(range.from, range.to).content
    const ids = bidsOf(cut)
    const [a, b] = [project.chapter(from), project.chapter(to)]
    // 消すと、いまの場所の覚え書きも動く。先に写しを取っておく。
    const kept = { a: structuredClone(a.sidecar), b: structuredClone(b.sidecar), logic: project.logic }
    project.gave(from, to, ids)
    // ⌘Z で片方の章だけが戻ると、節がどちらからも消える。章ごとの取り消しには入れない。
    const done = this.amend([from], (state) => state.tr.delete(range.from, range.to).setMeta('addToHistory', false))
    // 結び付きは、文を入れる前に渡す。入れたときに、新しい場所を覚え直せる。
    const mine = <T extends { block: string }>(list: T[]) => list.filter((x) => ids.has(x.block))
    const others = <T extends { block: string }>(list: T[]) => list.filter((x) => !ids.has(x.block))
    b.sidecar = { ...b.sidecar, notes: [...b.sidecar.notes, ...mine(kept.a.notes)], evidence: [...b.sidecar.evidence, ...mine(kept.a.evidence)], findings: [...b.sidecar.findings, ...mine(kept.a.findings)] }
    a.sidecar = { ...a.sidecar, notes: others(kept.a.notes), evidence: others(kept.a.evidence), findings: others(kept.a.findings) }
    const picked = (topics: Sidecar['topics'], here: boolean) => Object.fromEntries(Object.entries(topics ?? {}).filter(([bid]) => ids.has(bid) === here))
    if (kept.a.topics) (Object.assign(b.sidecar, { topics: { ...b.sidecar.topics, ...picked(kept.a.topics, true) } }), Object.assign(a.sidecar, { topics: picked(kept.a.topics, false) }))
    const ref = (r: Ref): Ref => (r.file === from && ids.has(r.block) ? { ...r, file: to } : r)
    project.relink((e) => ({ ...e, from: ref(e.from), to: ref(e.to) }))
    const movedNotes = new Set(mine(kept.a.notes).map((n) => n.id))
    const movedEvidence = new Set(mine(kept.a.evidence).map((e) => e.id))
    const shiftArchived = (archived: CanvasData['archivedOrigins'], src: string, dst: string) => {
      if (!archived) return archived
      let changed = false
      const out: NonNullable<CanvasData['archivedOrigins']> = {}
      for (const [k, v] of Object.entries(archived)) {
        const parsed = archivedKeyToRef(k)
        if (parsed && parsed.file === src && ids.has(parsed.block)) {
          out[refKey({ file: dst, block: parsed.block })] = v
          changed = true
        } else {
          out[k] = v
        }
      }
      return changed ? out : archived
    }
    const shiftCanvas = (canvas: CanvasData, src: string, dst: string, noteIds: ReadonlySet<string>, evIds: ReadonlySet<string>): CanvasData => {
      const nextArchived = shiftArchived(canvas.archivedOrigins, src, dst)
      const nextCards = canvas.cards.map((c) => {
        if ((c.kind === 'paragraph' || c.kind === 'figure') && c.ref?.file === src && ids.has(c.ref.block)) return { ...c, ref: { ...c.ref, file: dst } }
        if (c.kind === 'note' && c.file === src && noteIds.has(c.noteId)) return { ...c, file: dst }
        if (c.kind === 'source' && c.file === src && c.evidenceId && evIds.has(c.evidenceId)) return { ...c, file: dst }
        return c
      })
      const next = { ...canvas, cards: nextCards, ...(nextArchived ? { archivedOrigins: nextArchived } : {}) }
      return JSON.stringify(next) === JSON.stringify(canvas) ? canvas : next
    }
    const shiftLogic = (logic: Logic, src: string, dst: string): Logic => {
      const mapRef = (r: Ref): Ref => (r.file === src && ids.has(r.block) ? { ...r, file: dst } : r)
      let changed = false
      const edges = logic.edges.map((e) => {
        const nf = mapRef(e.from)
        const nt = mapRef(e.to)
        if (nf === e.from && nt === e.to) return e
        changed = true
        return { ...e, from: nf, to: nt }
      })
      return changed ? { ...logic, edges } : logic
    }
    const nextCanvas = shiftCanvas(project.canvas, from, to, movedNotes, movedEvidence)
    if (nextCanvas !== project.canvas) project.setCanvas(nextCanvas, from, to)
    project.canvasStore.rebase(
      (c) => shiftCanvas(c, from, to, movedNotes, movedEvidence),
      (l) => shiftLogic(l, from, to),
    )
    const content = moved(cut, from, to, top)
    done.push(...this.amend([to], (state) => (top ? state.tr.replaceWith(0, state.doc.content.size, content) : state.tr.insert(state.doc.content.size, content)).setMeta('addToHistory', false)))
    for (const c of this.columns) if (c.path === from || c.path === to) this.resetPins(c)
    project.reindex()
    project.changed()
    // 読み直した章は、メモなどの持ち主も替わっている。古いほうに書き戻すと、失われる。
    const touched = () => (project.chapter(from) !== a || project.chapter(to) !== b ? done.length : 0) || done.filter(({ path, after }) => !project.chapters.get(path)?.doc.eq(after)).length
    const undoMove = () => {
      // 片方だけを戻すと、節が二重になるか、どちらからも消える。どちらかに手が入っていたら、何もしない。
      if (touched()) return touched()
      this.crossing = null
      this.syncPins()
      const now = { a: a.sidecar, b: b.sidecar }
      this.unamend(done)
      project.gave(to, from, ids)
      // 移してから書いたメモなどは残し、前からあるものは、元の章の元の場所に戻す。
      const back = <K extends 'notes' | 'evidence' | 'findings'>(key: K, side: 'a' | 'b') => {
        type Item = { id: string; block: string; quote: Place['quote'] }
        const [mine, theirs] = [now[side][key], now[side === 'a' ? 'b' : 'a'][key]] as Item[][]
        const old = new Set([...kept.a[key], ...kept.b[key]].map((x) => x.id))
        const came = (x: Item) => !old.has(x.id) && ids.has(x.block)
        const before = (kept[side][key] as Item[]).flatMap((x) => [...mine, ...theirs].filter((y) => y.id === x.id).map((y) => ({ ...y, block: x.block, quote: x.quote })))
        return [...before, ...mine.filter((x) => !old.has(x.id) && !(side === 'b' && came(x))), ...(side === 'a' ? theirs.filter(came) : [])] as unknown as Sidecar[K]
      }
      const topics = { a: { ...picked(now.a.topics, false), ...picked(now.b.topics, true) }, b: picked(now.b.topics, false) }
      a.sidecar = { ...kept.a, topics: topics.a, notes: back('notes', 'a'), evidence: back('evidence', 'a'), findings: back('findings', 'a') }
      b.sidecar = { ...kept.b, topics: topics.b, notes: back('notes', 'b'), evidence: back('evidence', 'b'), findings: back('findings', 'b') }
      a.dirty = b.dirty = true
      const home = (r: Ref): Ref => (r.file === to && ids.has(r.block) ? { ...r, file: from } : r)
      project.relink((e) => ({ ...e, from: home(e.from), to: home(e.to) }))
      // 移動後に作られたメモ・根拠カードも、元の章へ戻す対象に含める。
      const returningNotes = new Set([...movedNotes, ...now.b.notes.filter((n) => ids.has(n.block)).map((n) => n.id)])
      const returningEvidence = new Set([...movedEvidence, ...now.b.evidence.filter((e) => ids.has(e.block)).map((e) => e.id)])
      const backCanvas = shiftCanvas(project.canvas, to, from, returningNotes, returningEvidence)
      if (backCanvas !== project.canvas) project.setCanvas(backCanvas, from, to)
      project.canvasStore.rebase(
        (c) => shiftCanvas(c, to, from, returningNotes, returningEvidence),
        (l) => shiftLogic(l, to, from),
      )
      for (const c of this.columns) if (c.path === from || c.path === to) this.resetPins(c)
      project.reindex()
      project.changed()
      return 0
    }
    this.crossing = { intact: () => !touched() && (this.path === from || this.path === to), undo: undoMove }
    return undoMove
  }
  /**
   * 節を別の章へ移し、すぐに書く。移す前に、両方の章のファイルを確かめる。
   * ほかのアプリの変更とぶつかっている章との間では、移さない。ぶつかったまま移すと、読み直したときに、節を合わせ直すことになる。
   * 移せなければ null。
   */
  async relocate(bid: string, from: string, to: string, options: { rest?: boolean; top?: boolean } = {}): Promise<(() => number) | null> {
    await this.checkDisk()
    if (this.status.kind === 'conflict') throw new Error(t('ほかのアプリの変更とぶつかっている章があります。解決してから移動してください'))
    const back = this.moveSection(bid, from, to, options)
    if (back) await this.save()
    return back
  }
  /** 直前の、章をまたぐ移動。手を入れる前の ⌘Z は、両方の章を戻す。 */
  crossing: { intact: () => boolean; undo: () => unknown } | null = null

  /** 開いていない章の状態。メモなどの場所も付けておき、書き換えに付いてこさせる。 */
  private resting(path: string): EditorState {
    const kept = this.states.get(path)
    const state = kept?.doc.eq(this.project.chapter(path).doc) ? kept : this.fresh(path)
    return state.apply(state.tr.setMeta(annotations, { type: 'reset', items: this.items(path) }).setMeta('addToHistory', false))
  }
  private rest(path: string, state: EditorState) {
    this.states.set(path, state)
    this.written(path, state)
    const s = this.project.chapter(path).sidecar
    for (const x of [...s.notes, ...s.evidence, ...s.findings]) Object.assign(x, currentPlace(state, x.id) ?? {})
  }

  /** 編集画面の外で原稿を書き換える。終わったら、画面を新しい原稿に合わせる。 */
  private async outside<T>(job: () => Promise<T>): Promise<T> {
    this.remember()
    try {
      return await job()
    } finally {
      this.states.clear()
      for (const c of this.columns) {
        c.editor.view.updateState(this.fresh(c.path, c.plugins))
        this.resetPins(c)
        this.settle(c)
      }
      this.changed()
    }
  }
  /**
   * キャンバス上の着想カードを原稿の段落へ変換する。
   * 指定位置に段落を挿入し、カードは座標とIDを保ったまま段落カードへ差し替え、論理関係も付け替える。
   */
  convertIdeaToParagraph(cardId: string, insertPos: number, targetFile = this.path): Ref | null {
    const { project } = this
    const card = project.canvas.cards.find((c) => c.id === cardId)
    if (!card || card.kind !== 'idea' || !project.chapters.has(targetFile)) return null
    const rebaseFigures = (node: Node): Node => {
      if (node.type.name === 'figure' && typeof node.attrs.src === 'string' && node.attrs.src && !/^(https?:|data:)/.test(node.attrs.src)) {
        const resolved = resolvePath(this.path, node.attrs.src)
        const rebased = resolved ? relativePath(targetFile, resolved) : node.attrs.src
        if (rebased !== node.attrs.src) return node.type.create({ ...node.attrs, src: rebased }, node.content, node.marks)
      }
      if (!node.childCount) return node
      let changed = false
      const children: Node[] = []
      node.forEach((child) => {
        const next = rebaseFigures(child)
        if (next !== child) changed = true
        children.push(next)
      })
      return changed ? node.type.create(node.attrs, Fragment.fromArray(children), node.marks) : node
    }
    const parsed = (parse(card.text).doc.content ?? []).filter((n) => n.type !== 'frontmatter').map((n) => rebaseFigures(schema.nodeFromJSON(n)))
    const { paragraph } = schema.nodes
    const rawNodes = parsed.length
      ? parsed
      : [paragraph.create(null, card.text.trim() ? schema.text(card.text.trim()) : undefined)]
    const bid = newId()
    const nodes = rawNodes.map((n, i) => n.type.create({ ...n.attrs, bid: i === 0 ? bid : newId() }, n.content, n.marks))

    const oldRef = canvasRef(card.id)
    const oldSight = project.sightOf(oldRef).seen
    const done = this.amend([targetFile], (state) => {
      const pos = Math.max(0, Math.min(insertPos, state.doc.content.size))
      const tr = state.tr.insert(pos, nodes)
      return tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos + 1, tr.doc.content.size)))).scrollIntoView()
    })
    if (!done.length) return null

    const newRef: Ref = { file: targetFile, block: bid }
    const { canvas: nextCanvas, logic: nextLogic } = project.convertIdeaToBlock(card.id, newRef, oldSight)

    const manuscriptIntact = () => done.every(({ path, after }) => project.chapters.get(path)?.doc.eq(after))
    const undoConvert = () => {
      if (!manuscriptIntact()) return
      this.crossing = null
      const left = this.unamend(done)
      // 原稿側の差し戻しが成功し、かつ変換後にキャンバスへ別の編集が入っていなければ、キャンバスも同時に元へ戻す。
      if (left === 0 && project.canvas === nextCanvas && project.logic === nextLogic) project.canvasStore.undo()
    }
    this.crossing = {
      intact: () => manuscriptIntact() && project.canvas === nextCanvas && project.logic === nextLogic && this.path === targetFile,
      undo: undoConvert,
    }

    this.say(
      t('原稿に入れました'),
      {
        name: t('元に戻す'),
        run: undoConvert,
      },
      10_000,
    )
    return newRef
  }

  private finishCanvasPlacement(res: PlaceCardResult, options?: { focus?: boolean; open?: boolean }): PlaceCardResult {
    if (res.added) this.project.canvasStore.commit(res.canvas)
    if (options?.focus ?? !res.added) this.canvasUI.requestFocusCard(res.cardId)
    if (options?.open) this.openCanvas()
    return res
  }

  /** 原稿ブロック（段落または図）をキャンバスに置く（既存カードがあれば重複追加せずそのカードを返す）。 */
  placeBlockOnCanvas(ref: Ref, options?: { at?: { x: number; y: number }; focus?: boolean; open?: boolean }): PlaceCardResult {
    const node = this.project.block(ref)
    const res =
      node?.type.name === 'figure'
        ? placeFigureCard(this.project.canvas, ref, String(node.attrs.src ?? ''), node.textContent.trim(), newId(), options?.at)
        : placeParagraphCard(
            this.project.canvas,
            ref,
            node ? plain(node.toJSON() as Json) : this.project.lastText(ref),
            newId(),
            options?.at,
          )
    return this.finishCanvasPlacement(res, options)
  }

  /** メモをキャンバスに置く（既存カードがあれば重複追加せずそのカードを返す）。 */
  placeNoteOnCanvas(
    file: string,
    note: Pick<Note, 'id' | 'body'>,
    options?: { at?: { x: number; y: number }; focus?: boolean; open?: boolean },
  ): PlaceCardResult {
    const res = placeNoteCard(this.project.canvas, file, note.id, note.body, newId(), options?.at)
    return this.finishCanvasPlacement(res, options)
  }

  /** 根拠リンク（evidence）をキャンバスに置く（既存カードがあれば重複追加せずそのカードを返す）。 */
  placeEvidenceOnCanvas(
    file: string,
    ev: Evidence,
    options?: { at?: { x: number; y: number }; focus?: boolean; open?: boolean },
  ): PlaceCardResult {
    const snapshot = ev.comment || (ev.target.kind === 'text' ? ev.target.quote.exact : '') || fileName(ev.source)
    const res = placeEvidenceCard(this.project.canvas, file, ev.id, ev.source, snapshot, newId(), options?.at)
    return this.finishCanvasPlacement(res, options)
  }

  /** 資料ファイル全体をキャンバスに置く（既存カードがあれば重複追加せずそのカードを返す）。 */
  placeSourceOnCanvas(source: string, options?: { at?: { x: number; y: number }; focus?: boolean; open?: boolean }): PlaceCardResult {
    const res = placeSourceFileCard(this.project.canvas, source, newId(), options?.at)
    return this.finishCanvasPlacement(res, options)
  }

  /** `unamend` で戻した 1 章分の編集を ProseMirror 履歴でやり直す。 */
  private reamend(item: Amended): boolean {
    if (!this.project.chapters.get(item.path)?.doc.eq(item.before)) return false
    const col = this.columnOf(item.path)
    if (col) {
      redo(col.editor.state, col.editor.view.dispatch)
    } else {
      let state = this.resting(item.path)
      redo(state, (tr) => void (state = state.apply(tr)))
      this.rest(item.path, state)
    }
    this.project.changed()
    return true
  }

  /** キャンバスの段落カードから原稿の段落本文を直接編集する（ライブミラー編集）。見出し・コードブロック・複数ブロックにも対応する。 */
  editParagraphText(ref: Ref, markdown: string): boolean {
    if (!this.project.chapters.has(ref.file)) return false
    let oldLabel = ''
    let newLabel = ''
    const done = this.amend([ref.file], (state) => {
      const hit = findBlock(state.doc, ref.block)
      if (!hit) return null
      oldLabel = parseAttrs(String(hit.node.attrs.attrs ?? '')).id ?? ''
      const blocks = (parse(markdown).doc.content ?? []).filter((n) => n.type !== 'frontmatter')
      const rawNodes = blocks.length
        ? blocks.map((b) => schema.nodeFromJSON(b))
        : [schema.nodes.paragraph.create()]
      // 先頭ブロックに元の bid を引き継ぎ、アンカー・メモ・論理関係を保つ。2ブロック目以降には一意な bid を割り当てる。
      const nodes = rawNodes.map((n, i) => n.type.create({ ...n.attrs, bid: i === 0 ? ref.block : newId() }, n.content, n.marks))
      newLabel = parseAttrs(String(nodes[0].attrs.attrs ?? '')).id ?? ''
      return state.tr.replaceWith(hit.pos, hit.pos + hit.node.nodeSize, Fragment.fromArray(nodes))
    })
    if (done.length) {
      let renamed: Amended[] = []
      if (oldLabel && newLabel && oldLabel !== newLabel) {
        renamed = this.rename(oldLabel, newLabel, this.project.editionOf(ref.file).shelf)
      }
      const all = [...done, ...renamed]
      this.project.canvasStore.recordExternal(
        () => this.unamend([...all].reverse()) === 0,
        () => all.every((item) => this.reamend(item)),
      )
    }
    return done.length > 0
  }

  /** ほかの端末で同時に書かれたメモなどを足す。 */
  absorb(file: string, text: string): boolean {
    this.syncAll()
    const done = this.project.absorb(file, text)
    if (done) this.resetAll()
    return done
  }
  liftDrafts = () => this.outside(() => this.project.liftDrafts())
  restoreDrafts = (lifted: Lifted) => this.outside(() => this.project.restoreDrafts(lifted))
  lowerDrafts = () => this.outside(() => this.project.lowerDrafts())

  // ───── メモと指摘 ─────

  addNote(place: Place, body: string, kind?: DraftKind) {
    this.pin('note', this.project.addNote(this.path, place, body, kind))
  }
  /** 片付ける。消さずに時刻を付けて、余白から下げる。 */
  finishNote(path: string, id: string) {
    const note = this.project.chapter(path).sidecar.notes.find((n) => n.id === id)
    if (!note) return
    const col = this.columnOf(path)
    if (col) this.syncPins(col)
    note.done = new Date().toISOString()
    if (col) this.resetPins(col)
    this.project.touch(path)
    this.say(t('メモを解決済みにしました'), { name: t('取り消す'), run: () => this.reopenNote(path, id) })
  }
  reopenNote(path: string, id: string) {
    const note = this.project.chapter(path).sidecar.notes.find((n) => n.id === id)
    if (!note) return
    const col = this.columnOf(path)
    if (col) this.syncPins(col)
    delete note.done
    if (col) this.resetPins(col)
    this.project.touch(path)
  }
  dropEvidence(id: string) {
    const { path } = this
    this.syncPins()
    const item = this.project.chapter(path).sidecar.evidence.find((e) => e.id === id)
    if (!item) return
    this.unpin(id)
    this.say(t('根拠を解除しました'), {
      name: t('取り消す'),
      run: () => {
        this.project.chapter(path).sidecar.evidence.push(item)
        const col = this.columnOf(path)
        if (col) this.pin('evidence', item, col)
        this.project.touch(path)
      },
    })
  }

  /** メモの中身を、結んだ所のすぐ下に段落として入れ、選んだ状態にする。 */
  copyIntoText(note: Note) {
    const { state, path } = this
    const pin = annotations.getState(state)?.pins.get(note.id)
    if (!pin || pin.lost) return
    const top = state.doc.resolve(Math.min(pin.from + 1, state.doc.content.size))
    const after = top.depth ? top.after(1) : pin.to
    const nodes = (parse(note.body).doc.content ?? []).filter((n) => n.type !== 'frontmatter').map((n) => schema.nodeFromJSON(n))
    if (!nodes.length) return
    const next = state.doc.resolve(after).nodeAfter
    const blank = next?.type.name === 'paragraph' && !next.content.size ? next.nodeSize : 0
    const tr = state.tr.replaceWith(after, after + blank, nodes)
    const end = after + nodes.reduce((n, x) => n + x.nodeSize, 0)
    tr.setSelection(TextSelection.between(tr.doc.resolve(after + 1), tr.doc.resolve(end - 1)))
    this.view.dispatch(tr.scrollIntoView())
    this.focus()
    this.say(t('本文に挿入しました'), { name: t('メモを解決済みにする'), run: () => this.finishNote(path, note.id) })
  }

  /** 選んだ文を原稿から外し、メモに残す。`copyIntoText` の逆。 */
  setAside() {
    const { state, path } = this
    const { selection } = state
    if (selection.empty) return
    const text = this.view.someProp('clipboardTextSerializer', (f) => f(selection.content(), this.view))?.trim()
    if (!text) return
    // トリプルクリックでは、次の段落の頭まで選ばれることがある。
    const $to = state.doc.resolve(selection.to)
    const to = $to.parent.isTextblock && !$to.parentOffset ? TextSelection.near(state.doc.resolve($to.before()), -1).to : selection.to
    const $from = state.doc.resolve(selection.from)
    const $end = state.doc.resolve(Math.max(to, selection.from))
    // 段落をまるごと選んでいれば、空の段落を残さない。
    const whole = $from.depth === 1 && $end.depth === 1 && !$from.parentOffset && $end.parentOffset === $end.parent.content.size
    const tr = closeHistory(whole ? state.tr.delete($from.before(), $end.after()) : state.tr.deleteRange(selection.from, $end.pos))
    const at = tr.mapping.map(selection.from, -1)
    const near = (doc: Node) => (whole ? blockAt(doc, Math.max(0, at - 1)) : null) ?? blockAt(doc, at)
    const home = near(tr.doc)
    if (!home || home.node.type.name === 'frontmatter') return this.say(t('章のすべてを外すことはできません'))
    this.view.dispatch(tr.scrollIntoView())
    const after = this.state.doc
    let block = near(after)?.node.attrs.bid as string | undefined
    after.forEach((n) => void (block ??= n.type.name === 'frontmatter' ? undefined : n.attrs.bid))
    if (!block) {
      // 付ける先がなければ、文だけを消したままにしない。
      this.undo()
      return this.say(t('章のすべてを外すことはできません'))
    }
    const note = this.project.addNote(path, { block, quote: null }, text)
    this.pin('note', note)
    this.focus()
    this.say(t('原稿から外して、メモに残しました'), {
      name: t('元に戻す'),
      run: () => {
        this.show(path)
        // 続きを書いていたら、いま書いたものを消さないよう、メモの中身を入れ直す。
        if (this.state.doc.eq(after)) this.undo()
        else this.copyIntoText(note)
        this.unpin(note.id)
      },
    })
  }

  pin(kind: Kind, item: Place & { id: string }, { editor } = this.on) {
    editor.view.dispatch(editor.state.tr.setMeta(annotations, { type: 'add', item: { id: item.id, kind, block: item.block, quote: item.quote } }))
  }
  unpin(id: string) {
    this.view.dispatch(this.state.tr.setMeta(annotations, { type: 'remove', id }))
    this.project.remove(this.path, id)
  }
  /** 校正のパネルを開く。画面の側が決める。 */
  showReview = () => {}
  openCanvas = () => {}
  openSettings = () => {}
  /** AI に頼めるか。頼めなければ、設定へ案内する。 */
  async aiReady(): Promise<boolean> {
    if (await ready(this.project.backend)) return true
    this.say(t('使用する AI を、設定で選択してください'), { name: t('設定を開く'), run: () => this.openSettings() }, 15_000)
    return false
  }
  /** 言語版を加える窓を開く。画面の側が決める。 */
  addLanguage = () => {}
  activate(id: string | null) {
    if (annotations.getState(this.state)?.active !== id) this.view.dispatch(this.state.tr.setMeta(annotations, { type: 'active', id }))
  }

  addFindings(found: { path: string; finding: Finding }[], replace: (f: Finding, path: string) => boolean) {
    this.syncAll()
    for (const path of this.project.order) {
      const kept = this.project.chapter(path).sidecar.findings.filter((f) => !replace(f, path))
      const fresh = found.filter((x) => x.path === path).map((x) => x.finding)
      if (fresh.length || kept.length !== this.project.chapter(path).sidecar.findings.length) this.project.setFindings(path, [...kept, ...fresh])
    }
    this.resetAll()
  }

  /** Word で受け取った赤入れを、提案とメモに加える。同じものがもうあれば、二重にしない。 */
  takeRedline({ findings, notes }: Redline) {
    const key = (path: string, f: Finding) => JSON.stringify([path, f.by, f.block, f.quote?.exact, f.quote?.prefix, f.suggestion])
    const fresh = new Set(findings.map((x) => key(x.path, x.finding)))
    this.addFindings(findings, (f, path) => fresh.has(key(path, f)))
    for (const { path, place, body } of notes)
      if (!this.project.chapter(path).sidecar.notes.some((n) => n.block === place.block && n.body === body)) this.project.addNote(path, place, body)
    this.resetAll()
    const [f, n] = [findings[0], notes[0]]
    if (f) this.reveal(f.path, f.finding)
    else if (n) this.reveal(n.path, n.place)
    if (findings.length) this.showReview()
  }

  private replace(from: number, to: number, markdown: string) {
    const nodes = parseInline(markdown).map((n) => this.editor.schema.nodeFromJSON(n))
    const marks = this.state.doc.resolve(from + 1).marks()
    const styled = nodes.map((n) => (n.isText && !n.marks.length ? n.mark(marks) : n))
    this.view.dispatch(closeHistory(this.state.tr.replaceWith(from, to, Fragment.fromArray(styled))))
  }
  /** 参照の打ち間違いを直す。 */
  mend(problem: Problem): boolean {
    if (!this.project.chapters.has(problem.path)) return false
    this.show(problem.path)
    const range = problem.quote && locate(this.state.doc, problem)
    if (!range || problem.suggestion === null) return false
    this.replace(range.from, range.to, problem.suggestion)
    return true
  }

  /** カーソルの所に、参照か引用を入れる。`where` は、`p. 3` などの場所。 */
  cite(key: string, where = '') {
    const { state } = this
    const { $from, from, to } = state.selection
    if (!$from.parent.isTextblock || $from.parent.type.spec.code) return this.say(t('先に、引用を挿入する位置にカーソルを置いてください'))
    this.view.dispatch(state.tr.replaceWith(from, to, state.schema.node('cite', { raw: `[@${key}${where && `, ${where}`}]` })).scrollIntoView())
    this.focus()
  }

  /** ラベル `label` の付いた段落。 */
  private labelled(label: string, paths: string[]): string | undefined {
    for (const p of paths) for (const [bid, l] of labelsIn(this.project.chapter(p).doc)) if (l === label) return bid
  }
  /** いくつものラベルを、いちどに替える。入れ替えていても、替えたばかりのものをもう一度替えないように、仮の名前を挟む。 */
  private renameAll(pairs: [from: string, to: string][], paths: string[], among?: (bid: string) => boolean): boolean {
    const quiet = (state: EditorState) => state.tr.setMeta('addToHistory', false)
    const steps = pairs.some(([, to]) => pairs.some(([from]) => from === to)) ? [...pairs.map(([from], i) => [from, `fude-moving-${i}`]), ...pairs.map(([, to], i) => [`fude-moving-${i}`, to])] : pairs
    return steps.map(([from, to]) => this.rename(from, to, paths, quiet, among).length).some((n) => n > 0)
  }
  /** ラベルや文献のキーを替えたとき、本の中の参照と引用をすべて合わせる。 */
  rename(from: string, to: string, paths = this.project.order, start = (state: EditorState, _path: string) => state.tr, among: (bid: string) => boolean = () => true): Amended[] {
    const done = this.amend(paths, (state, path) => {
      const tr = start(state, path)
      const set = (pos: number, node: Node, name: string, value: string) => value !== node.attrs[name] && tr.setNodeMarkup(pos, undefined, { ...node.attrs, [name]: value }, node.marks)
      // `start` が替えた属性を残すため、替えたあとのノードから読む。属性だけを替えるので、場所は動かない。
      state.doc.descendants((old, pos, parent) => {
        if (parent === state.doc && !among(old.attrs.bid)) return false
        const node = tr.doc.nodeAt(pos) ?? old
        if (node.type.name === 'cite') set(pos, node, 'raw', renameKey(node.attrs.raw, from, to))
        else if (node.type.name === 'rawBlock') set(pos, node, 'text', (node.attrs.text as string).replace(/\[[^\][]*@[^\][]*\]/g, (raw) => renameKey(raw, from, to)))
        else if (node.type.name === 'div' && parseAttrs(node.attrs.attrs).values.to === from) set(pos, node, 'attrs', retarget(node.attrs.attrs, from, to))
      })
      return tr
    })
    if (done.length) this.renamed.set(done, this.project.renames.push({ from, to, paths: new Set(done.map((d) => d.path)), block: this.labelled(to, this.project.editionOf(done[0].path).shelf) }) - 1)
    return done
  }

  /** 表記をルールに合わせる。`which` に当てはまるものだけを、章をまたいで直す。 */
  correct(paths: string[], which: (slip: Slip) => boolean): Amended[] {
    const { terms } = this.project
    return this.amend(paths, (state) => {
      const { tr } = state
      for (const s of slipsOf(state.doc, terms).filter(which).toReversed()) tr.insertText(s.fixed, s.from, s.to)
      return tr
    })
  }

  /** 修正案を原稿に入れる。取り消し（⌘Z）で戻せる。 */
  accept(path: string, finding: Finding): boolean {
    if (!this.project.chapters.has(path)) return false
    this.show(path)
    const pin = annotations.getState(this.state)?.pins.get(finding.id)
    if (!pin || pin.lost || !pin.quote || finding.suggestion === null) return false
    this.replace(pin.from, pin.to, finding.suggestion)
    this.unpin(finding.id)
    this.accepted.push({ path, finding, depth: undoDepth(this.state), out: true })
    return true
  }
  /** 反映した指摘。⌘Z で本文が戻ったら、指摘も一緒に戻す。 */
  private accepted: { path: string; finding: Finding; depth: number; out: boolean }[] = []
  private follow(history: boolean) {
    const depth = undoDepth(this.state)
    for (const a of this.accepted.filter((x) => x.path === this.path)) {
      if (!history) {
        // 取り消したあとに書き足すと、もうやり直せない。
        if (!a.out) this.accepted = this.accepted.filter((x) => x !== a)
      } else if (a.out && depth < a.depth) {
        const range = locate(this.state.doc, a.finding)
        if (!range || this.state.doc.textBetween(range.from, range.to) !== a.finding.quote?.exact) continue
        a.out = false
        this.project.setFindings(a.path, [...this.project.chapter(a.path).sidecar.findings, a.finding])
        this.pin('finding', a.finding)
      } else if (!a.out && depth >= a.depth) {
        a.out = true
        this.unpin(a.finding.id)
      }
    }
  }

  // ───── 保存 ─────

  /** ほかの本を開くあいだは書かない。書き込み先のフォルダが、もう替わっているため。 */
  private held = false
  hold(on: boolean) {
    this.held = on
    clearTimeout(this.timer)
    if (!on && this.project.dirty) this.schedule()
  }

  private schedule() {
    if (this.held) return
    if (this.status.kind !== 'conflict') this.status = { kind: 'editing', message: '' }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.autosave(), AUTOSAVE)
  }
  /** ほかの変更とぶつかった章。知らせるのは、初めの1つだけ。 */
  private clashed: string[] = []
  /** ぶつかった章は、本人が決めるまで待たせる。ほかの章は、そのあいだも書く。 */
  autosave = () => this.save(false, this.status.kind === 'conflict' ? this.clashed : [])

  /** `waiting` の章は書かない。 */
  async save(force = false, waiting: string[] = []): Promise<boolean> {
    clearTimeout(this.timer)
    if (this.held) return false
    // 原稿のない本には、書くものがない。
    if (!this.path) return true
    try {
      if (force) await this.project.save(this.path, true)
      // 書いているあいだに本人が決めていれば、待たせていた章はもうぶつかっていない。
      const conflicts = (await this.project.saveAll(waiting)).filter((p) => !waiting.includes(p) || this.status.kind === 'conflict')
      this.clashed = conflicts
      if (conflicts.length) this.status = { kind: 'conflict', message: conflicts[0] }
      else if (this.project.dirty) this.schedule()
      else if (!this.facing.every((path) => this.project.faithful(path))) this.status = { kind: 'error', unfaithful: true, message: t('保存すると記法が変わる段落があります。原稿の差分を確認してください') }
      else this.status = { kind: 'saved', message: '' }
      if (!conflicts.length) {
        void this.readyGloss()
        void this.readyScience()
      }
    } catch (e) {
      // ぶつかった章の知らせは、本人が決めるまで消さない。書けなかった章は、また書きに行く。
      if (!waiting.length || this.status.kind !== 'conflict') this.status = { kind: 'error', message: t('保存できません: {why}', { why: e instanceof Error ? e.message : String(e) }) }
    }
    this.changed()
    return this.status.kind === 'saved' || this.status.unfaithful === true
  }

  private async readyGloss() {
    try {
      if (await this.project.readyGloss()) this.say(t('ルビと圏点を書き出せるように、本の設定（_quarto.yml）に1行追加しました'), undefined, 10_000)
    } catch {
      this.say(t('_quarto.yml の形式を解析できません。metadata-files に {file} を手動で追加してください。', { file: RUBY_FILES.yml }), undefined, 20_000)
    }
  }

  private async readyScience() {
    try {
      if (await this.project.readyScience()) {
        const msg =
          this.project.lastScienceReason === 'table'
            ? t('結合した表を書き出せるように、本の設定（_quarto.yml）に1行追加しました')
            : this.project.lastScienceReason === 'pdf'
              ? t('PDF の図を書き出せるように、本の設定（_quarto.yml）に1行追加しました')
              : t('化学式や単位を書き出せるように、本の設定（_quarto.yml）に1行追加しました')
        this.say(msg, undefined, 10_000)
      }
    } catch {
      this.say(t('_quarto.yml の形式を解析できません。metadata-files に {file} を手動で追加してください。', { file: SCIENCE_FILES.yml }), undefined, 20_000)
    }
  }

  /** ほかの道具が原稿を直していたら読み直す。こちらにも編集があれば、知らせて待つ。 */
  async checkDisk() {
    if (this.status.kind === 'conflict') return
    await this.project.refreshSharedMeta().catch(() => {})
    await this.project.readTerms().catch(() => {})
    await this.project.refreshBib().catch(() => {})
    for (const [path, was] of this.watchedFigures) {
      const bytes = await this.project.backend.readBytes(path).catch(() => null)
      if (!bytes) continue
      const now = this.fingerprint(bytes)
      if (now !== was) {
        this.watchedFigures.set(path, now)
        this.freshImage(path)
      }
    }
    for (const path of this.project.order) {
      if (!(await this.project.diskChanged(path).catch(() => false))) continue
      if (await this.reload(path, true)) continue
      // 書いている章は替えない。打っている文が、別の章に入る。
      this.clashed = [path]
      this.status = { kind: 'conflict', message: path }
      this.changed()
      return
    }
  }

  /**
   * 読み直した章と、ほかの章とで、替えたラベルが食い違わないようにする。`old` は、読み直す前の章。合わせたら true。
   * まだ書いていなかった変更だけを見る。ほかの道具が自分で替えたラベルには、手を出さない。
   */
  private rejoin(old: Chapter, came: ReadonlySet<string>): boolean {
    const { project } = this
    const { path } = old
    const known = (key: string, p = path) => project.editionOf(p).labels.has(key) || project.bib.some((b) => b.key === key)
    // この章の参照。続けて替えていたら、最後のラベルまでたどる。
    const now = new Map<string, { to: string; block: string | undefined }>()
    for (const { from, to, paths, block, undone } of project.renames.slice(old.renames)) {
      if (undone || !paths.has(path)) continue
      for (const [first, last] of now) if (last.to === from) now.set(first, { to, block })
      // 取り消してから、別の名前に替え直していることもある。
      if (!known(now.get(from)?.to ?? '')) now.set(from, { to, block })
    }
    const shelf = project.editionOf(path).shelf
    // 替える前の名前が、別の段落に付いていることもある。替えたときと同じ段落に、いまのラベルが付いているなら合わせる。
    const ours = [...now].filter(([from, { to, block }]) => from !== to && known(to) && (this.labelled(to, shelf) === block ? !!block || !known(from) : !known(from) && !(block && shelf.some((p) => labelsIn(project.chapter(p).doc).has(block)))))
    let joined = this.renameAll(ours.map(([from, { to }]) => [from, to]), [path], (bid) => !came.has(bid))
    // この章のラベル。読み直して元に戻ったら、ほかの章の参照も戻す。
    const saved = labelsIn(old.saved)
    const is = new Set(labelsIn(project.chapter(path).doc).values())
    const back = [...labelsIn(old.doc)].flatMap(([bid, label]): [string, string][] => {
      const was = saved.get(bid)
      // いまのラベルが、ほかの章の段落にも付いているなら、どちらへの参照か分からない。
      return was && was !== label && is.has(was) && (!known(label) || is.has(label)) ? [[label, was]] : []
    })
    joined = this.renameAll(back, project.order.filter((p) => p !== path && !back.some(([label]) => known(label, p) && project.editionOf(p) !== project.editionOf(path)))) || joined
    // 移してきて残した段落の参照は、替えたあとのまま。ほかの章と同じに戻す。
    joined = this.renameAll(back, [path], (bid) => came.has(bid)) || joined
    return joined
  }
  /** 原稿をファイルから読み直す。`gently` なら、書いていない編集があるとき（待つあいだに書き始めたときも）読み直さず、false を返す。 */
  async reload(path: string, gently = false): Promise<boolean> {
    const { project } = this
    const old = project.chapter(path)
    let [mended, unsure] = [false, false]
    let told: string[] = []
    let came: ReadonlySet<string> = new Set()
    // メモなどを、ほかの章に渡すことがある。
    this.syncAll()
    const keep = (old: Chapter) => {
      const kept = carried(old, [...project.chapters.values()].filter((c) => c !== old), project)
      came = kept.came
      return { came, into: (fresh: Chapter, was: ReadonlyMap<string, string>) => void ({ mended, unsure, told } = kept.into(fresh, was)) }
    }
    if (!(await project.reload(path, keep, gently))) return false
    this.states.delete(path)
    // 待つあいだに、章を替えたり、列を閉じたりしていることがある。
    const col = this.columnOf(path)
    if (col) {
      col.editor.view.updateState(this.fresh(path, col.plugins))
      this.resetPins(col)
    }
    for (const c of this.columns) if (told.includes(c.path)) this.resetPins(c)
    if (this.status.kind === 'conflict') this.status = { kind: 'saved', message: '' }
    mended = this.rejoin(old, came) || mended
    if (unsure) this.say(t('移した節を失わないように残しました。同じ文が2か所にないか確認してください'), undefined, 20_000)
    else if (mended) this.say(t('ほかの章と食い違わないように、章をまたぐ変更（節の移動やラベルの変更）は残しました'), undefined, 10_000)
    if (this.project.dirty) this.schedule()
    this.changed()
    return true
  }

  destroy() {
    this.canvasUI.reset()
    this.arriving?.()
    this.unsubscribe()
    this.remember()
    this.cover?.destroy()
    clearTimeout(this.timer)
    for (const type of ['mouseup', 'dragend', 'drop', 'blur']) window.removeEventListener(type, this.release)
    for (const col of this.twin ? [this.twin, this.main] : [this.main]) (col.near.destroy(), col.editor.destroy())
    // 別の本を開くと、右の列の後片づけが、このあとに届く。
    this.twin = null
    this.on = this.main
    this.split = false
  }
}
