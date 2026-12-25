import { remember } from '../settings'
import { fromSvg, toSvg } from './draw'
import { EMPTY, copy, cut, graft, move, patch, raise, remove, type Figure, type Item } from './model'
import type { Backend } from '../platform/backend'
import { t } from '../i18n'

const WAIT = 1500
const JOIN = 900
export const FOLDER = 'figures'

/** 描きかけの図。1つの変更ごとに全体を持ち替え、前のものを履歴に残す。 */
/** コピーしたもの。Mac のクリップボードには入れない（ほかのアプリで意味のない文字になるため）。 */
let held: { items: Item[]; times: number } | null = null

export class FigureStore {
  chosen: ReadonlySet<string> = new Set()
  version = 0
  error = ''
  private past: Figure[] = []
  private future: Figure[] = []
  private last = { key: '', at: 0 }
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private written: Figure
  private saving: Promise<boolean> = Promise.resolve(true)

  private constructor(
    private readonly backend: Backend,
    public figure: Figure,
    /** 本のフォルダからの場所。まだ書いていない新しい図では null。 */
    public path: string | null,
    private disk: string | null,
    readonly macros: Record<string, string>,
    private readonly draft: ReturnType<typeof remember<Figure | null>>,
  ) {
    this.written = figure
  }

  /** fude で描いた図を開く。ほかの道具で作った SVG なら null。 */
  static async open(backend: Backend, path: string, macros: Record<string, string>, book: string): Promise<FigureStore | null> {
    const text = await backend.readText(path)
    const figure = text === null ? null : fromSvg(text)
    return figure && new FigureStore(backend, figure, path, text, macros, remember<Figure | null>(`figure:${book}`, null))
  }
  /** 新しい図。前に描きかけのまま終わったものがあれば、その続きから。 */
  static fresh(backend: Backend, macros: Record<string, string>, book: string): FigureStore {
    const draft = remember<Figure | null>(`figure:${book}`, null)
    const kept = draft.get()
    const store = new FigureStore(backend, EMPTY, null, null, macros, draft)
    if (kept?.v === 1 && kept.items?.length) {
      store.figure = kept
      store.resumed = true
    }
    return store
  }
  resumed = false

  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => void this.listeners.delete(f)
  }
  /** 欄の外に出す断り。 */
  fail(why: string) {
    this.error = why
    this.changed()
  }
  private changed() {
    this.version++
    this.listeners.forEach((f) => f())
  }

  // ───── 変える ─────

  /** `key` が同じ変更が続くあいだは、1回の変更とみなす。`drag` は、離すまでいつまでも1回。 */
  set(next: Figure, key = '') {
    if (next === this.figure) return
    const now = performance.now()
    const joined = key && key === this.last.key && (key.startsWith('drag') || now - this.last.at < JOIN)
    if (!joined) this.past.push(this.figure)
    if (this.past.length > 300) this.past.shift()
    this.last = { key, at: now }
    this.future = []
    this.put(next)
  }
  pause() {
    this.last = { key: '', at: 0 }
  }
  private put(next: Figure) {
    this.error = ''
    this.figure = next
    this.chosen = new Set([...this.chosen].filter((id) => next.items.some((i) => i.id === id)))
    if (!this.path) this.draft.set(next.items.length ? next : null)
    else {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => void this.save(), WAIT)
    }
    this.changed()
  }
  /** 引いている途中で取りやめる。 */
  revert() {
    const back = this.past.pop()
    if (back) this.put(back)
    this.pause()
  }

  add(items: Item[], key = '') {
    this.set({ ...this.figure, items: [...this.figure.items, ...items] }, key)
    this.choose(items.map((i) => i.id))
  }
  patch(id: string, change: Partial<Item>, key = '') {
    this.set(patch(this.figure, id, change), key)
  }
  /** 選んだもののうち、`which` に当てはまるものをまとめて変える。 */
  each(which: (i: Item) => boolean, change: Partial<Item>, key = '') {
    this.set({ ...this.figure, items: this.figure.items.map((i) => (this.chosen.has(i.id) && which(i) ? ({ ...i, ...change } as Item) : i)) }, key)
  }
  nudge(dx: number, dy: number) {
    if (this.chosen.size) this.set(move(this.figure, this.chosen, dx, dy), `nudge:${[...this.chosen].join()}`)
  }
  drop() {
    if (this.chosen.size) this.set(remove(this.figure, this.chosen))
  }
  /** 選んだものを覚える。ほかの図にも貼り付けられる。 */
  take() {
    if (!this.chosen.size) return false
    held = { items: cut(this.figure, this.chosen), times: 0 }
    return true
  }
  /** 覚えたものを加える。同じ図に続けて貼ると、少しずつずらす。 */
  paste() {
    if (!held?.items.length) return false
    held.times++
    const { figure, ids } = graft(this.figure, held.items, 16 * held.times, 16 * held.times)
    this.set(figure)
    this.choose(ids)
    return true
  }
  duplicate() {
    if (!this.chosen.size) return
    const { figure, ids } = copy(this.figure, this.chosen)
    this.set(figure)
    this.choose(ids)
  }
  raise(front: boolean) {
    this.set(raise(this.figure, this.chosen, front))
  }

  choose(ids: Iterable<string>) {
    this.chosen = new Set(ids)
    this.changed()
  }
  get picked(): Item[] {
    return this.figure.items.filter((i) => this.chosen.has(i.id))
  }

  get canUndo() {
    return this.past.length > 0
  }
  get canRedo() {
    return this.future.length > 0
  }
  undo = () => {
    const back = this.past.pop()
    if (!back) return
    this.future.push(this.figure)
    this.pause()
    this.put(back)
  }
  redo = () => {
    const next = this.future.pop()
    if (!next) return
    this.past.push(this.figure)
    this.pause()
    this.put(next)
  }

  // ───── 書く ─────

  get dirty() {
    return this.figure !== this.written
  }
  /** 新しい図に場所を決めて、初めて書く。 */
  async create(name: string, folder = FOLDER): Promise<string> {
    let path = `${folder}/${name}.svg`
    for (let n = 2; (await this.backend.readText(path).catch(() => null)) !== null; n++) path = `${folder}/${name}-${n}.svg`
    const figure = this.figure
    const text = toSvg(figure, this.macros)
    if (!(await this.backend.writeText(path, text, null))) throw new Error(t('{path} が別のアプリで変更されています', { path }))
    this.path = path
    this.disk = text
    this.written = figure
    this.draft.set(null)
    return path
  }
  /** 開いている図のファイルに書く。書けたら true。 */
  save(): Promise<boolean> {
    clearTimeout(this.timer)
    this.saving = this.saving.then(async () => {
      if (!this.path || !this.dirty) return true
      const figure = this.figure
      try {
        const text = toSvg(figure, this.macros)
        if (text !== this.disk && !(await this.backend.writeText(this.path, text, this.disk))) throw new Error(t('{path} が別のアプリで変更されています', { path: this.path }))
        this.disk = text
        this.written = figure
        this.error = ''
      } catch (e) {
        this.error = e instanceof Error ? e.message : String(e)
      }
      this.changed()
      return !this.error
    })
    return this.saving
  }
  /** 書かずに終える。 */
  discard() {
    clearTimeout(this.timer)
    if (!this.path) this.draft.set(null)
  }
}
