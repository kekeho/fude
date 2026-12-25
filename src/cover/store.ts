import type { Backend } from '../platform/backend'
import { parseCover, serializeCover, type Cover, type SvgNode } from './svg'
import { COVER_TEX, coverCss, coverYml, FILES, isOurs, isWired, unwire, wire } from './wiring'

const WAIT = 2000
/** 続けて打った分は、1回で取り消せるようにまとめる。引いているあいだ（`drag`）は、いつまでも1回。 */
const JOIN = 900

export type CoverStatus = { kind: 'saved' | 'editing' | 'conflict' | 'error'; message: string }

/** 開いている本の表紙。1つの変更ごとに全体を持ち替え、前のものを履歴に残す。 */
export class CoverStore {
  cover: Cover | null = null
  chosen: readonly string[] = []
  status: CoverStatus = { kind: 'saved', message: '' }
  wired = false
  version = 0
  /** ファイルにある、最後に読み書きした中身。 */
  private disk: string | null = null
  private past: Cover[] = []
  private future: Cover[] = []
  private last = { key: '', at: 0 }
  private timer: ReturnType<typeof setTimeout> | undefined
  private saving: Promise<boolean> | null = null
  private listeners = new Set<() => void>()
  private written: Cover | null = null

  private constructor(readonly backend: Backend) {}

  static async open(backend: Backend): Promise<CoverStore> {
    const store = new CoverStore(backend)
    await store.read()
    return store
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => void this.listeners.delete(f)
  }
  private changed() {
    this.version++
    this.listeners.forEach((f) => f())
  }

  private async read() {
    const text = await this.backend.readText(FILES.svg)
    this.cover = this.written = text === null ? null : parseCover(text)
    this.disk = text
    this.wired = isWired(await this.backend.readText('_quarto.yml'))
  }

  get dirty() {
    return this.cover !== this.written
  }

  // ───── 変える ─────
  /** `key` が同じ変更が続くあいだは、1回の変更とみなす。 */
  set(next: Cover, key = '') {
    if (!this.cover || next === this.cover) return
    const now = performance.now()
    const joined = key && key === this.last.key && (key === 'drag' || now - this.last.at < JOIN)
    if (!joined) this.past.push(this.cover)
    this.last = { key, at: now }
    if (this.past.length > 300) this.past.shift()
    this.future = []
    this.cover = next
    this.edited()
  }
  /** 引き終わりなど、次の変更を新しい1回として数える。 */
  pause() {
    this.last = { key: '', at: 0 }
  }
  start(cover: Cover) {
    if (this.cover) this.past.push(this.cover)
    this.future = []
    this.cover = cover
    this.chosen = []
    this.edited()
  }
  private edited() {
    if (this.status.kind !== 'conflict') this.status = { kind: 'editing', message: '' }
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.save(), WAIT)
    this.changed()
  }

  item(id: string): SvgNode | undefined {
    return this.cover?.items.find((n) => n.id === id)
  }
  get picked(): SvgNode[] {
    return this.cover?.items.filter((n) => this.chosen.includes(n.id)) ?? []
  }
  update(ids: readonly string[], change: (n: SvgNode) => SvgNode, key = '') {
    this.set({ ...this.cover!, items: this.cover!.items.map((n) => (ids.includes(n.id) ? { ...change(n), id: n.id } : n)) }, key)
  }
  add(nodes: SvgNode[], key = '') {
    this.set({ ...this.cover!, items: [...this.cover!.items, ...nodes] }, key)
    this.choose(nodes.map((n) => n.id))
  }
  remove(ids: readonly string[]) {
    if (!ids.length) return
    this.set({ ...this.cover!, items: this.cover!.items.filter((n) => !ids.includes(n.id)) })
    this.choose([])
  }
  choose(ids: readonly string[]) {
    if (ids.length === this.chosen.length && ids.every((id, i) => id === this.chosen[i])) return
    this.chosen = ids
    this.changed()
  }
  /** 重なりの順を変える。`to` は、後ろから数えた置き場所。 */
  order(id: string, to: number) {
    const from = this.cover!.items.findIndex((n) => n.id === id)
    const items = [...this.cover!.items]
    const [n] = items.splice(from, 1)
    items.splice(Math.max(0, Math.min(items.length, to)), 0, n)
    if (from !== to) this.set({ ...this.cover!, items })
  }

  get canUndo() {
    return this.past.length > 0
  }
  get canRedo() {
    return this.future.length > 0
  }
  undo = () => this.step(this.past, this.future)
  redo = () => this.step(this.future, this.past)
  private step(from: Cover[], to: Cover[]) {
    const next = from.pop()
    if (!next || !this.cover) return
    to.push(this.cover)
    this.cover = next
    this.pause()
    this.chosen = this.chosen.filter((id) => next.items.some((n) => n.id === id))
    this.edited()
  }

  // ───── 保存 ─────
  save(over = false): Promise<boolean> {
    return (this.saving = (this.saving ?? Promise.resolve(true)).then(() => this.write(over)))
  }
  private async write(over: boolean): Promise<boolean> {
    clearTimeout(this.timer)
    const { cover } = this
    if (!cover || (!this.dirty && !over)) return this.status.kind !== 'conflict'
    if (this.status.kind === 'conflict' && !over) return false
    const text = serializeCover(cover)
    try {
      const expected = over ? await this.backend.readText(FILES.svg) : this.disk
      if (!(await this.backend.writeText(FILES.svg, text, expected))) {
        this.status = { kind: 'conflict', message: '' }
        this.changed()
        return false
      }
      this.disk = text
      this.written = cover
      if (this.wired) await this.publish(cover)
      this.status = this.dirty ? { kind: 'editing', message: '' } : { kind: 'saved', message: '' }
    } catch (e) {
      this.status = { kind: 'error', message: e instanceof Error ? e.message : String(e) }
    }
    this.changed()
    return this.status.kind !== 'error'
  }
  /** ほかの道具で書き換えられていたら読み直す。こちらにも変更があれば、止めて尋ねる。 */
  async checkDisk() {
    if (this.saving) await this.saving
    const text = await this.backend.readText(FILES.svg)
    const wired = isWired(await this.backend.readText('_quarto.yml'))
    if (text === this.disk) {
      if (wired !== this.wired) ((this.wired = wired), this.changed())
      return
    }
    if (this.dirty) this.status = { kind: 'conflict', message: '' }
    else await this.reload()
    this.changed()
  }
  async reload() {
    clearTimeout(this.timer)
    const before = this.cover
    try {
      await this.read()
      if (before) this.past.push(before)
      this.future = []
      this.chosen = []
      this.status = { kind: 'saved', message: '' }
    } catch (e) {
      this.status = { kind: 'error', message: e instanceof Error ? e.message : String(e) }
    }
    this.changed()
  }

  // ───── 本に組み込む ─────
  /** PDF と PNG は、いつも作り直す。置き方のファイルは、人が手を入れていなければ、いまの紙に合わせる。 */
  private async publish(cover: Cover) {
    await this.backend.cover.export(serializeCover(cover))
    await this.put(FILES.css, coverCss(cover))
  }
  private async put(path: string, text: string) {
    const now = await this.backend.readText(path)
    if (now === text || (now !== null && !isOurs(path, now))) return
    if (!(await this.backend.writeText(path, text, now))) throw new Error('changed')
  }
  /** 書き込む前に見せる、`_quarto.yml` の変わり方。 */
  async plan(): Promise<{ before: string; after: string; quarto: string }> {
    const quarto = await this.backend.readText('_quarto.yml')
    if (quarto === null) throw new Error('no _quarto.yml')
    return { before: quarto, after: this.wired ? unwire(quarto) : wire(quarto), quarto }
  }
  async wire(on: boolean): Promise<void> {
    const { before, after } = await this.plan()
    if (on) {
      if (!(await this.save())) throw new Error('unsaved')
      await this.publish(this.cover!)
      await this.put(FILES.tex, COVER_TEX)
      await this.put(FILES.yml, coverYml(before))
    }
    if (after !== before && !(await this.backend.writeText('_quarto.yml', after, before))) throw new Error('changed')
    this.wired = on
    this.changed()
  }

  destroy() {
    clearTimeout(this.timer)
    this.listeners.clear()
  }
}
