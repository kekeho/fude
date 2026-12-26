import type { Taken } from '../intake'
import type { FontStyle, Glyph } from '../cover/text'
import type { Lang } from '../i18n'

/** ファイルや外のコマンドとのやりとり。アプリでは Tauri、ブラウザでは見本をメモリに載せたもの。 */

export interface ProjectInfo {
  name: string
  path: string
  files: string[]
  quarto: string | null
  /** 本の中にある言語版（`en` など）と、その原稿。 */
  editions?: { folder: string; files: string[] }[]
  /** まだこの端末に来ていないファイルの数。0 になるまで、中身は読まない。 */
  away?: number
}

export interface AiState {
  commands: string[]
  keys: string[]
}

export interface AiJob {
  system: string
  prompt: string
  /** 出力の JSON Schema */
  schema: object
}

/** `new` は増えた、`changed` は変わった、`deleted` は消えた、`conflict` は合流でぶつかったファイル。 */
export interface FileChange {
  path: string
  kind: 'new' | 'changed' | 'deleted' | 'conflict'
}

export interface GitState {
  repo: boolean
  branch: string | null
  /** まだ1つも記録がなければ null。 */
  head: string | null
  ahead: number | null
  behind: number | null
  changes: FileChange[]
  /** 合流や rebase の途中なら、その名前。 */
  busy: string | null
  /** 記録に付ける名前とメールが決まっているか。 */
  identity: boolean
  /** 記録の送り先（GitHub など）。 */
  remote: string | null
  /** iCloud Drive の中に、`.git` がそのまま置かれている。 */
  exposed: boolean
}

/** 自動で合わせられなかったファイル。消したほうは null。 */
export interface Clash {
  path: string
  ours: string | null
  theirs: string | null
  base: string | null
}

/** ぶつかったファイルで、残すもの。 */
export type Choice = 'ours' | 'theirs' | { text: string }

export interface Synced {
  pulled: number
  sent: number
  /** 空でなければ、まだ何も変えていない。選んだ中身を添えて、もう一度呼ぶ。 */
  clashes: Clash[]
}

/** 2つの端末で同時に書き換えられたファイルの、iCloud が選ばなかったほうの版。 */
export interface Rival {
  path: string
  device: string | null
  /** 1970年からの秒。 */
  at: number | null
  text: string
}

/** 送り先が、トークンを求めている（iPhone と iPad）。 */
export const NEEDS_TOKEN = 'NEEDS_TOKEN'

export interface Commit {
  id: string
  date: string
  author: string
  message: string
  auto: boolean
  files: FileChange[]
}

/** 1つの原稿の、過去のある時点の中身。`auto` は、書いている途中の自動の控え。 */
export interface Version {
  id: string
  date: string
  message: string
  auto: boolean
  text: string
}

export interface Git {
  state(): Promise<GitState>
  init(): Promise<void>
  /** 名前とメールを、この本だけに決める。 */
  identify(name: string, email: string): Promise<void>
  /** 新しいものから。`auto` なら、自動の控えの一覧。 */
  log(limit: number, skip: number, auto?: boolean): Promise<Commit[]>
  /** 新しいものから。 */
  versions(path: string, limit: number): Promise<Version[]>
  /** `parent` なら、その1つ前の中身。 */
  show(id: string, path: string, parent: boolean): Promise<string | null>
  commit(message: string, paths: string[]): Promise<void>
  /** 途中の控えを、本人の枝とは別の場所に残す。変わっていなければ false。 */
  snapshot(paths: string[]): Promise<boolean>
  /** 送り先と合わせる。取り込んでから送る。`secret` は、いま入れたばかりのトークン。 */
  sync(secret: string | null, choices: Record<string, Choice>): Promise<Synced>
  setRemote(url: string): Promise<void>
  /** 送り先に新しい記録があるかを見る。取り込まない（iPhone と iPad）。 */
  peek(): Promise<void>
  /** iCloud Drive の本で、ほかの端末と記録を受け渡す。取り込んだ数を返す。 */
  exchange(): Promise<number>
  /** iCloud Drive に置かれた `.git` を、この端末だけの場所へ移す。 */
  moveOut(): Promise<void>
  /** 送り先から本を取り込んで開く（iPhone と iPad）。 */
  clone(url: string, secret: string | null): Promise<ProjectInfo>
  /** 取り込みの進み具合。受け取った数と、全部の数。 */
  progress(): Promise<[number, number]>
}

export interface Font {
  family: string
  /** 画面に出す名前。 */
  name: string
  weights: number[]
  italic: boolean
  japanese: boolean
}

/** 表紙のための、書体と書き出し。 */
export interface CoverTools {
  /** 日本語の字がある書体から順に。 */
  fonts(): Promise<Font[]>
  shape(lines: string[], style: FontStyle): Promise<Glyph[][]>
  /** よその SVG の文字を図形にする。 */
  outlined(svg: string): Promise<string>
  /** `cover/cover.pdf` と `cover/cover.png` を作り直す。 */
  export(svg: string): Promise<void>
}

/** 書き出しの進み具合。章を読み終えたあとは、`stage` にいまの仕事が入る。 */
export interface ExportStep {
  done: number
  all: number
  stage: string | null
}

/** 本の書き出し（Mac のみ）。 */
export interface Exporter {
  /** `_quarto-名前.yml` の名前。 */
  profiles(folder: string): Promise<string[]>
  /** Quarto で書き出す。`folder` は言語版のフォルダで、元の本では空。できたファイルの、本のフォルダからの場所を返す。 */
  run(folder: string, format: string, profile: string | null, tell: (step: ExportStep) => void): Promise<string>
  cancel(): Promise<void>
  /** できたものを開く。`reveal` なら Finder で見せる。 */
  open(path: string, reveal: boolean): Promise<void>
  /** Quarto のダウンロードページを、ブラウザで開く。 */
  site(): Promise<void>
}

export interface Backend {
  kind: 'app' | 'web'
  /** メニューバーや断りの言葉も、画面の言語に合わせる。 */
  setLanguage(lang: Lang): Promise<void>
  currentProject(): Promise<ProjectInfo | null>
  pickProject(): Promise<ProjectInfo | null>
  /** 置く場所を選ばせ、その中にフォルダ `name` を作って開く。やめたら null。 */
  createProject(name: string, files: Record<string, string>): Promise<ProjectInfo | null>
  /** 付属のマニュアルを、選んだ場所に写して開く。やめたら null。 */
  openManual(): Promise<ProjectInfo | null>
  /** 最近開いたフォルダ。新しいものから。いま開いているものも入る。 */
  recentProjects(): Promise<{ name: string; path: string }[]>
  openRecent(path: string): Promise<ProjectInfo>
  /** 本のファイルのうち、まだこの端末に来ていないものの数。 */
  awaited(): Promise<number>
  /** 2つの端末で同時に書き換えられたファイル。 */
  rivals(): Promise<Rival[]>
  /** 選び終えた。残りの版を片付ける。 */
  settle(path: string): Promise<void>
  /** メニューバーの項目が選ばれたとき。やめるための関数を返す。 */
  onMenu(handler: (id: string) => void): () => void
  readText(path: string): Promise<string | null>
  readBytes(path: string): Promise<Uint8Array>
  /** いまの中身が `expected` と違えば、書かずに false を返す。 */
  writeText(path: string, text: string, expected: string | null): Promise<boolean>
  /** `sources/` の中の PDF と画像。 */
  listSources(): Promise<string[]>
  /** ファイルを選ばせて `sources/` にコピーする。 */
  importSources(): Promise<string[]>
  /** よそで書いた原稿を選ばせて読む。やめたら null。 */
  takeManuscript(): Promise<Taken | null>
  /** 画像や PDF を、本の `sources/` か `figures/`（言語版では `en/figures/` など）に置く。置いた場所を返す。 */
  addFile(folder: string, name: string, data: Uint8Array): Promise<string>
  /** 言語版の `figures/` や `_tex/figures/` に図を写す。もうあれば上書きする。 */
  putFigure(path: string, data: Uint8Array): Promise<void>
  /** SVG 文字列を PDF バイト列に変換する（デスクトップ版）。 */
  svgToPdf?(svg: string): Promise<Uint8Array>
  /** 言葉の読みを、ひらがなで返す。 */
  kana(text: string): Promise<string>
  /** 設定で選んだ AI に頼む。構造化された答えを返す。 */
  askAi(job: AiJob): Promise<unknown>
  cancelAi(): Promise<void>
  /** 入っているコマンドと、鍵を登録してある API。 */
  aiState(): Promise<AiState>
  /** その API で使えるモデルの名前。 */
  aiModels(api: string): Promise<string[]>
  /** API の鍵を、端末のキーチェーンにしまう。null なら消す。 */
  keepAiKey(api: string, key: string | null): Promise<void>
  /** 章の仕上がりを、Quarto で組んで別の窓に出す。`tell` に進み具合を知らせる。 */
  preview(path: string, folder: string, tell: (done: number, all: number) => void): Promise<void>
  /** textlint の結果（JSON）。設定ファイルがなければ null。 */
  textlint(path: string, text: string): Promise<string | null>
  git: Git
  cover: CoverTools
  exporter: Exporter
  setFullscreen(on: boolean): Promise<void>
  /** アプリの更新。`fetch` は、新しい版があれば取り込んで番号を返す。パソコン版だけ。 */
  updates?: { fetch(): Promise<string | null>; restart(): Promise<void> }
  /** 閉じる前に呼ぶ。false を返したら閉じない。 */
  onClose(handler: () => Promise<boolean>): void
  /** 窓を閉じる。`onClose` を通る。 */
  closeWindow(): void
  confirm(message: string, ok: string): Promise<boolean>
}

declare global {
  interface Window {
    __fudeBackend?: Backend
    __TAURI_INTERNALS__?: unknown
  }
}

export async function getBackend(): Promise<Backend> {
  if (window.__TAURI_INTERNALS__) return (await import('./tauri')).tauriBackend
  return window.__fudeBackend ?? (await import('./web')).webBackend()
}
