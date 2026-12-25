import type { Desk } from '../desk'

const MINUTE = 60_000
const EVERY = 10 * MINUTE
const PAUSE = MINUTE / 2
const LEAVE = MINUTE

/**
 * 書いている途中の控えを、自動で残す。過去の表現は、取っていなかった分をあとから作れない。
 * 本人の枝とは別の場所（refs/fude/auto）に置くので、git log や git status は変わらない。
 */
export class Keeper {
  /** 控えを取れなかった理由。履歴の欄に出す。 */
  error: string | null = null
  /** 取った控えの数。履歴の欄は、これが増えたら読み直す。 */
  made = 0
  private kept = 0
  private edited = 0
  private busy: Promise<boolean> | null = null
  private readonly timer
  private readonly stop

  constructor(
    private desk: Desk,
    private wanted: () => boolean,
    private now = () => Date.now(),
  ) {
    this.kept = this.now()
    let doc = desk.state.doc
    this.stop = desk.subscribe(() => {
      if (desk.state.doc !== doc) this.edited = this.now()
      doc = desk.state.doc
    })
    this.timer = setInterval(() => void this.tick(), PAUSE / 2)
  }

  /** 10分ごとに、手が止まったところで取る。止まらなくても、その倍の時間がたてば取る。 */
  tick(): Promise<boolean> {
    const since = this.now() - this.kept
    const quiet = this.now() - this.edited >= PAUSE
    return this.edited > this.kept && since >= EVERY && (quiet || since >= 2 * EVERY) ? this.keep() : Promise.resolve(false)
  }

  /** ほかのアプリに移るとき。 */
  leave(): Promise<boolean> {
    return this.edited > this.kept && this.now() - this.kept >= LEAVE ? this.keep() : Promise.resolve(false)
  }

  /** いまの原稿とメモを控える。前の控えから変わっていなければ、何もしない。 */
  keep(): Promise<boolean> {
    return (this.busy ??= this.run().finally(() => (this.busy = null)))
  }

  private async run(): Promise<boolean> {
    if (!this.wanted()) return false
    const { project } = this.desk
    try {
      if (project.dirty && !(await this.desk.save())) return false
      this.kept = this.now()
      const made = await project.backend.git.snapshot(project.kept)
      this.error = null
      if (made) this.made++
      return made
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
      return false
    } finally {
      this.desk.changed()
    }
  }

  close() {
    clearInterval(this.timer)
    this.stop()
  }
}
