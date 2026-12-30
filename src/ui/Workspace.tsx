import { cmdKey } from '../platform/keys'
import { redo as pmRedo, undo as pmUndo } from '@tiptap/pm/history'
import { TextSelection } from '@tiptap/pm/state'
import { createPortal } from 'react-dom'
import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { cancelPlacingIdea, getCanvasInteraction, requestFocusCard, resetCanvasInteraction, setActiveSurface } from '../canvas/drag'
import { addCard, DEFAULT_CARD_W, placeFigureCard, placeParagraphCard, type NoteCard, type SourceCard } from '../canvas/model'
import { newId } from '../editor/ids'
import { locate } from '../editor/annotations'
import { findBlock } from '../editor/flatten'
import { shiftItem } from '../editor/outline'
import { openAfter } from '../editor/room'
import { Keeper } from '../history/keeper'
import { isCanvasRef, refuse, type Ref } from '../logic/graph'
import { plain } from '../sidecar/match'
import type { Json } from '../qmd/parse'
import { settings as preferences, useSettings } from '../settings'
import type { Evidence, Place } from '../sidecar/types'
import { Bubble } from './Bubble'
import type { CardEditorHost } from './CanvasCardEditor'
import { CanvasDropOverlay, CanvasPlaceBanner } from './CanvasDropOverlay'
import { CanvasPane } from './CanvasPane'
import { ChapterPane, twinOf } from './ChapterPane'
import { useCommands, type Commands } from './commands'
import { useExport } from './Export'
import { FieldPopover } from './FieldPopover'
import { Guard } from './Guard'
import { FindBar, type Finding } from './FindBar'
import { HistoryPane, type HistoryTab } from './HistoryPane'
import { useDesk, useKey, useStored, useWidth } from './hooks'
import { ofBook, useGit } from './useGit'
import { useProblems } from './useProblems'
import { Icon, type IconName } from './icons'
import { Reasons } from './Reasons'
import { SplitPane, SplitTools } from './SplitPane'
import { Gutter, type Picking, type Opened as LinkOpened } from './Links'
import { LogicPane, type LogicView } from './LogicPane'
import { Lost, Margin, SectionNotes, type Card as MarginCard } from './Margin'
import { NotesLine } from './NotesSheet'
import { Migrate } from './Migrate'
import { NoteField, type Noting } from './NoteField'
import { Progress, useDays } from './Progress'
import { Player, useSpeaker } from './Player'
import { IndexDialog, type Indexing } from './IndexPane'
import { ReferenceDialog, type Citing } from './References'
import { ReviewPane, type Range as ReviewRange } from './ReviewPane'
import { chapterInfo, Sidebar } from './Sidebar'
import { SourcesPane, type Opened } from './SourcesPane'
import { DropSeat, Tabs } from './Tabs'
import { SuggestMenu } from './SuggestMenu'
import { RivalBanner, useShared, useSync } from './Sync'
import { TermDialog, TermMarks, useVariants } from './Terms'
import { TouchBar } from './TouchBar'
import { TwinPane } from './Twin'
import { GlossaryDialog, NewEdition, Survey } from './Editions'
import { TouchMenu } from './TouchMenu'
import { nextUnwritten } from './tree'
import { partTitle } from '../book'
import { afterPaint, covered, SLIM, TOUCH } from '../platform/screen'
import { getBookLang, t, keys } from '../i18n'
import { languageName } from '../editions/edition'
import { lendFigures } from '../editions/figures'
import { goNext } from '../editions/twins'
import { nextTo, type Column, type Desk } from '../desk'

const FigureEditor = lazy(() => import('./figure/FigureEditor').then((m) => ({ default: m.FigureEditor })))
const CoverEditor = lazy(() => import('./cover/CoverEditor').then((m) => ({ default: m.CoverEditor })))

type Pane = 'canvas' | 'sources' | 'logic' | 'review' | 'history' | 'chapter' | 'twin'
const PANES: { id: Exclude<Pane, 'chapter' | 'twin'>; name: string; icon: IconName; key: string }[] = [
  { id: 'canvas', name: 'キャンバス', icon: 'canvas', key: keys('⌥⌘C') },
  { id: 'sources', name: '資料', icon: 'doc', key: keys('⌘1') },
  { id: 'logic', name: '論理関係', icon: 'graph', key: keys('⌘2') },
  { id: 'review', name: '校正', icon: 'review', key: keys('⌘3') },
  { id: 'history', name: '履歴', icon: 'clock', key: keys('⌘4') },
]
/** サイドバーの幅。指で使う端末では、字を大きくする分だけ広い。 */
const SIDE = TOUCH ? 320 : 272
/** 本文の左右の余白と、右のメモの列に要る幅。 */
const EDGES = 92
const NOTES = 356
/** 対訳や2分割で横に並べるときの、1列の最小の幅。 */
const COLUMN = 430

export function Workspace({ book, settings, leaving }: { book: ReactNode; settings: () => void; leaving: RefObject<() => Promise<unknown>> }) {
  const desk = useDesk()
  const { project, path, state } = desk
  const { backend } = project
  const [side, setSide] = useStored('side', true)
  const [sideWidth, setSideWidth] = useStored('side-width', SIDE)
  const [notes, setNotes] = useStored('margin', true)
  const [finished, setFinished] = useState(false)
  const [peek, setPeek] = useState(false)
  const [finding, setFinding] = useState(0)
  const [panel, setPane] = useState<Exclude<Pane, 'chapter'> | null>(null)
  /** 別の章を横に出しているか。ほかの欄を開いているあいだは隠れ、閉じると戻る。 */
  const [split, setSplit] = useState(desk.splitting)
  /** 章を選ぶ一覧を、どちらの列のタブの横に出しているか。 */
  const [choosing, setChoosing] = useState<Column | null>(null)
  /** ドラッグしているタブの章。 */
  const [held, setHeld] = useState('')
  const [tate, setTate] = useStored('beside:tate', false)
  const pane: Pane | null = panel ?? (split && project.chapters.has(desk.aside) ? 'chapter' : null)
  const [zen, setZen] = useState(false)
  const [linking, setLinking] = useState<Place | null>(null)
  const [opened, setOpened] = useState<Opened | null>(null)
  const [picking, setPicking] = useState<Picking | null>(null)
  const [center, setCenter] = useState<Ref | null>(null)
  /** 論理関係の欄の表示モード。 */
  const [logicView, setLogicView] = useStored<LogicView>('logic-view', 'graph')
  const [canvasExpanded, setCanvasExpanded] = useState(false)
  const [canvasWidth, setCanvasWidth] = useStored('canvas-width', 640)
  const [range, setRange] = useState<ReviewRange>('chapter')
  const [tab, setTab] = useState<HistoryTab>('changes')
  const [pinned, setPinned] = useState<Ref | null>(null)
  const [writing, setWriting] = useState(0)
  const git = useGit()
  const [linked, setLinked] = useState<LinkOpened | null>(null)
  const [search, setSearch] = useState<Finding | null>(null)
  /** ⌘F を押したとき、選んでいる短い文字があれば、それを探す。 */
  const picked = () => {
    const { selection, doc } = desk.state
    const text = selection instanceof TextSelection && selection.$from.sameParent(selection.$to) ? doc.textBetween(selection.from, selection.to) : ''
    return text.length <= 60 ? text : ''
  }
  const find = (replace: boolean, whole?: boolean, query = desk.view.hasFocus() ? picked() : '') => setSearch((s) => ({ asked: (s?.asked ?? 0) + 1, step: s?.step ?? 0, by: 1, replace, whole, query }))
  const findStep = (by: 1 | -1) => (search ? setSearch({ ...search, step: search.step + 1, by }) : find(false))
  const [noting, setNoting] = useState<Noting | null>(null)
  const [kept, setKept] = useStored(`drafts-kept:${project.info.path}`, false)
  const [migrating, setMigrating] = useState(() => !kept && project.draftCount > 0)
  const sheet = useRef<HTMLElement>(null)
  const page = useRef<HTMLDivElement>(null)

  useEffect(() => {
    page.current!.append(desk.main.host)
    desk.settle()
    if (!migrating) desk.focus()
  }, [desk])

  // ───── 広さ ─────
  const { size, chars } = useSettings()
  const width = useWidth()
  const measure = size * chars
  /** iPhone など。右の欄は、並べずに画面いっぱいに出す。 */
  const slim = TOUCH && width < SLIM
  /** 横の章を、読むだけの形で出すか。縦書きと、書いている章そのものと、iPhone のときだけ。 */
  const mirror = slim || desk.mirrored || (tate && !desk.split && getBookLang() === 'ja')
  /** 右も編集画面。 */
  const double = pane === 'twin' || (pane === 'chapter' && !mirror)
  // 少し細めればメモの列も残せるときは、そうする。
  const beside = width - measure - NOTES
  /** 縦に持った iPad など。欄を横に並べると本文が半分に組み直されるので、下に出す。 */
  const low = !slim && width < (double ? 2 * COLUMN - 100 : measure * (TOUCH ? 1 : 0.75) + 380 + EDGES)
  /** 対訳と2分割は、左右を同じ幅で並べる。サイドバーを出しても狭くならないときだけ、出したままにする。 */
  const half = double && !zen && !slim && !low
  const isCanvasSplit = pane === 'canvas' && !zen && !slim && !low
  const wide = pane === 'logic' && logicView === 'table'
  /** 章のタブを出すか。iPhone は幅が足りず、Zen では本文だけにする。 */
  const tabbed = !slim && !zen
  const paneWidth = half
    ? Math.floor((width - (side && width >= sideWidth + 2 * COLUMN ? sideWidth : 0)) / 2)
    : isCanvasSplit && canvasExpanded
      ? Math.max(420, width - (side && width >= sideWidth + 680 ? sideWidth : 0))
      : isCanvasSplit
        ? Math.max(380, Math.min(canvasWidth, width - measure - EDGES))
        : pane && !zen && !slim && !low
          ? wide
            ? Math.max(440, Math.min(720, width - measure - EDGES))
            : Math.max(380, Math.min(480, beside >= 400 ? beside : width - measure - EDGES))
          : 0
  // 右の欄を開いて狭くなるあいだは、サイドバーを畳む。本文の幅はいつも変えない。
  const docked = side && !zen && (isCanvasSplit && canvasExpanded ? width >= sideWidth + 680 : width >= sideWidth + (half ? 2 * COLUMN : paneWidth + measure + EDGES))
  const over = peek && !docked && !zen
  const roomy = !half && width - (docked ? sideWidth : 0) - paneWidth >= measure + NOTES
  const zenNotes = width >= measure + 2 * 256

  // 2分割にしたり戻したりすると、行の折り返しが変わる。左の列の上端にある段落は動かさない。
  const splitting = pane === 'chapter' && !mirror && !zen
  const wasSplitting = useRef(splitting)
  useLayoutEffect(() => void (desk.still = pane === 'chapter' && mirror), [desk, pane, mirror])
  useEffect(() => desk.setSplitting(split), [desk, split])
  useLayoutEffect(() => {
    if (wasSplitting.current !== splitting) desk.settle(desk.main)
    wasSplitting.current = splitting
  }, [splitting, desk])

  // ───── ほかの道具との折り合いと、自動の控え ─────
  const keeper = useMemo(() => new Keeper(desk, () => preferences.get().snapshots), [desk])
  useEffect(() => {
    leaving.current = () => keeper.keep()
    const check = () => document.visibilityState === 'visible' && (void desk.checkDisk(), void desk.cover?.checkDisk().catch(() => {}))
    // ほかの道具に移るときは、待たずに書いておく。
    const leave = async () => {
      desk.remember()
      if (desk.cover?.dirty) await desk.cover.save()
      if (desk.drawing?.store.path) await desk.drawing.store.save()
      if (desk.status.kind === 'conflict') return void (await desk.autosave())
      if (project.dirty) await desk.save()
      await keeper.leave()
    }
    // iPhone と iPad では、電池のために間を空ける。戻ってきたときは、すぐ調べる。
    const timer = setInterval(check, TOUCH ? 20_000 : 5000)
    const away = () => void leave()
    window.addEventListener('focus', check)
    window.addEventListener('blur', away)
    // iPhone と iPad では、ほかのアプリに移ると、まもなく止められる。
    const hidden = () => (document.visibilityState === 'hidden' ? away() : check())
    document.addEventListener('visibilitychange', hidden)
    backend.onClose(async () => {
      desk.remember()
      if (desk.cover?.dirty && !(await desk.cover.save()) && !(await backend.confirm(t('表紙に未保存の変更があります。保存せずに閉じますか？'), t('保存せずに閉じる')))) return false
      if (desk.drawing?.store.path && !(await desk.drawing.store.save()) && !(await backend.confirm(t('図に未保存の変更があります。保存せずに閉じますか？'), t('保存せずに閉じる')))) return false
      while (project.dirty) if (!(await desk.save())) return backend.confirm(t('未保存の変更があります。保存せずに閉じますか？'), t('保存せずに閉じる'))
      // 控えに手間取っても、閉じるのを長くは待たせない。
      await Promise.race([keeper.leave(), new Promise((done) => setTimeout(done, 3000))])
      return true
    })
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', check)
      window.removeEventListener('blur', away)
      document.removeEventListener('visibilitychange', hidden)
      keeper.close()
    }
  }, [desk, backend, keeper])

  // ───── Zen ─────
  const lineTop = () => desk.view.coordsAtPos(desk.state.selection.head).top
  /** Zen を出入りしても、書いている行は画面の同じ高さに残す。その行が見えていなければ、見えているいちばん上の段落を残す。 */
  const level = useRef<{ block: string | null; top: number } | null>(null)
  const toggleZen = useCallback(
    (on: boolean) => {
      const box = desk.sheet?.getBoundingClientRect()
      const line = lineTop()
      level.current = { block: null, top: line }
      if (box && (line < box.top || line >= box.bottom)) {
        const seen = [...desk.view.dom.children].find((el) => el.getBoundingClientRect().bottom > box.top)
        // 左右に分けていると、右の列は Zen で片づけられる。部品ではなく、段落の ID で覚える。
        desk.state.doc.forEach((n, pos) => void (seen && n.attrs.bid && desk.view.nodeDOM(pos) === seen && (level.current = { block: n.attrs.bid, top: seen.getBoundingClientRect().top })))
      }
      setZen(on)
      void backend.setFullscreen(on)
      desk.focusSoon()
    },
    [backend, desk],
  )
  useLayoutEffect(() => {
    if (!level.current) return
    const { block, top } = level.current
    level.current = null
    const { sheet } = desk
    if (!sheet) return
    const still = block ? desk.blockElement(block) : null
    if (still) return void sheet.scrollBy({ top: still.getBoundingClientRect().top - top, behavior: 'instant' })
    // Zen を出ると、上に見出しの帯が戻る。書いている行が、その下に隠れないようにする。
    const box = sheet.getBoundingClientRect()
    const { top: from, bottom } = desk.view.coordsAtPos(desk.state.selection.head)
    sheet.scrollBy({ top: from - Math.max(box.top, Math.min(top, box.bottom - (bottom - from))), behavior: 'instant' })
  }, [zen])
  const [moved, setMoved] = useState(false)
  useEffect(() => {
    if (!zen) return
    let timer: ReturnType<typeof setTimeout>
    const move = () => {
      setMoved(true)
      clearTimeout(timer)
      timer = setTimeout(() => setMoved(false), 1600)
    }
    const kind = TOUCH ? 'pointerdown' : 'mousemove'
    window.addEventListener(kind, move)
    return () => (clearTimeout(timer), window.removeEventListener(kind, move))
  }, [zen])

  const slimNow = useRef(slim)
  slimNow.current = slim
  // キーボードが出て狭くなったら、書いている行を見える所へ送る。
  useEffect(() => {
    const screen = TOUCH && window.visualViewport
    if (!screen) return
    let was = covered()
    const fit = () => {
      const now = covered()
      if (now && !was) setTimeout(() => desk.view.hasFocus() && desk.lookAt(desk.state.selection.head), 60)
      // キーボードをしまったら、読む状態に戻す。
      if (!now && was) setTimeout(() => slimNow.current && !covered() && !desk.view.hasFocus() && desk.read(true), 200)
      was = now
    }
    screen.addEventListener('resize', fit)
    return () => screen.removeEventListener('resize', fit)
  }, [desk])

  const { speaker, read, phrase } = useSpeaker(desk)
  const { rivals, clear } = useShared(git)
  const sync = useSync(git)
  const [reviewing, setReviewing] = useState(false)
  // 欄が下に出て原稿が半分になっても、いまの段落が見えているようにする。
  useEffect(() => void (low && pane && requestAnimationFrame(() => desk.lookAt(desk.state.selection.head))), [low, !!pane])
  // iPhone は読む状態で開き、「書く」を押したときだけ書けるようにする。
  useEffect(() => desk.read(slim), [desk, slim])
  // 欄が原稿を隠しているときは、原稿の場所を見せる前に閉じる。
  useEffect(() => void (slim && (setPane(null), setSplit(false))), [desk.shown])
  useEffect(() => void (slim && panel && setSplit(false)), [slim, panel])

  // ───── 結ぶ ─────
  const note = () => {
    const place = desk.notePlace()
    const range = place && locate(state.doc, place)
    if (!place || !range) return
    const block = findBlock(state.doc, place.block)
    const whole = place.quote ? range : { from: range.from + 1, to: Math.max(range.from + 1, range.to - 1) }
    setNoting({ place, section: !place.quote && block?.node.type.name === 'heading', ...whole })
  }
  const evidence = () => {
    const place = desk.selectedPlace()
    if (!place) return desk.say(t('先に、根拠を付けるテキストを選択してください'))
    setLinking(place)
    setPane('sources')
  }
  // 資料の側で文を選ぶと、原稿の選択の色が消える。結ぶ文に別の色を付けておく。
  useEffect(() => {
    const at = linking?.quote && locate(desk.state.doc, linking)
    if (!at || !CSS.highlights) return
    const [a, b] = [desk.view.domAtPos(at.from), desk.view.domAtPos(at.to)]
    const range = new Range()
    range.setStart(a.node, a.offset)
    range.setEnd(b.node, b.offset)
    CSS.highlights.set('noting', new Highlight(range))
    return () => void CSS.highlights.delete('noting')
  }, [linking, desk, path])
  const openEvidence = (e: Evidence) => {
    setOpened({ source: e.source, show: e.id })
    setPane('sources')
  }
  const startPicking = (p: Picking) => {
    if (!isCanvasRef(p.of)) desk.open(p.of.file)
    if (slim) (setPane(null), setSplit(false))
    setPicking(p)
  }
  const choose = (pos: number) => {
    const other = desk.unitHere(pos)
    if (!picking || !other) return
    const [from, to] = picking.as === 'premise' ? [other, picking.of] : [picking.of, other]
    const reason = refuse(project.logic.edges, from, to)
    setPicking(null)
    if (reason) return desk.say(reason)
    const id = newId()
    project.canvasStore.commit(project.canvas, {
      ...project.logic,
      edges: [...project.logic.edges, { id, from, to, note: '', ...project.sightOf(from) }],
    })
    // 元の段落に戻り、続けて理由を書けるようにする（着想カードなら原稿は切り替えない）。
    if (!isCanvasRef(picking.of)) {
      desk.open(picking.of.file)
      setLinked({ ref: picking.of, fresh: id })
    }
  }

  // ───── プレビュー ─────
  const [previewing, setPreviewing] = useState(false)
  const preview = async () => {
    if (previewing) return
    setPreviewing(true)
    const wait = (more = '') => desk.say(`${t('プレビューを準備しています…')}${more}`, undefined, 200_000)
    wait()
    try {
      if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      const edition = project.editionOf(path)
      await lendFigures(project, edition)
      await backend.preview(path, edition.folder, (done, all) => wait(` ${done}/${all}`))
      desk.hush()
    } catch (e) {
      if (exporting.explain(why(e))) desk.hush()
      else desk.say(why(e), undefined, 15_000)
    }
    setPreviewing(false)
  }

  const exporting = useExport()
  useDays()
  const [counting, setCounting] = useState(false)
  const [reasoning, setReasoning] = useState<Ref | null>(null)

  /** 選んだ言葉を、本の決まりごとに登録する。 */
  const words = {
    term: () => setNaming(picked()),
    index: () => setIndexing({ word: picked().trim(), at: desk.state.selection.to }),
  }

  // ───── 執筆メモを移す ─────
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e))
  const lift = async (): Promise<string | null> => {
    try {
      if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      await keeper.keep()
      const lifted = await desk.liftDrafts()
      void git.refresh()
      setMigrating(false)
      const left = project.draftCount
      const undoLift = async () => {
        const stayed = await desk.restoreDrafts(lifted)
        void git.refresh()
        desk.say(stayed.length ? t('執筆メモを原稿に戻しました（その後に編集した{n}章は変更していません）', { n: stayed.length }) : t('執筆メモを原稿に戻しました'))
      }
      desk.say(left ? t('{n}件をメモに移動しました（リンク先のない{left}件は原稿に残しました）', { n: lifted.count, left }) : t('{n}件をメモに移動しました', { n: lifted.count }), { name: t('元に戻す'), run: () => void undoLift().catch((e) => desk.say(t('元に戻せませんでした。{why}', { why: why(e) }))) }, 30_000)
      desk.focus()
      return null
    } catch (e) {
      return why(e)
    }
  }
  const lower = async () => {
    const count = project.noteCount
    if (!count) return desk.say(t('原稿に戻す執筆メモはありません'))
    if (!(await backend.confirm(t('執筆メモ{n}件を、::: の記法で原稿に戻しますか？', { n: count }), t('原稿に戻す')))) return
    try {
      if (!(await desk.save())) throw new Error(t('未保存の変更があります。'))
      setKept(true)
      desk.say(t('{n}件を原稿に戻しました', { n: await desk.lowerDrafts() }))
      void git.refresh()
    } catch (e) {
      desk.say(t('元に戻せませんでした。{why}', { why: why(e) }))
    }
  }

  // ───── 移る ─────
  const seek = () => {
    if (zen) toggleZen(false)
    if (!docked) setPeek(true)
    setFinding((n) => n + 1)
  }
  const nextBlank = () => {
    // 対訳を並べているときは、次の未訳か要更新へ。
    if (desk.twin && !desk.split) return void (goNext(desk) || desk.say(t('翻訳は最新です')))
    const next = nextUnwritten(project.book.map(chapterInfo(desk)), path, state.selection.from)
    if (!next) return desk.say(t('未執筆の節はありません'))
    desk.reveal(next.path, { block: next.block, quote: null })
    const at = findBlock(desk.state.doc, next.block)
    if (at) openAfter(desk.view, at.pos)
  }
  const toggle = (p: Exclude<Pane, 'chapter'>) => setPane(panel === p ? null : p)
  /** 別の章を横に出す。閉じるときは、左の章を残す。 */
  const showBeside = (path: string) => {
    desk.putBeside(path)
    setPane(null)
    setSplit(true)
  }
  /** 章のタブを横の列に移し、そのまま書けるようにする。まだ横の列がなければ、作って移す。1つしかないタブは移せないので、同じ章を横に映す。 */
  const across = (path: string) => {
    desk.keepTab(path)
    const other = desk.split ? desk.columns.find((c) => !c.tabs.list.includes(path)) : undefined
    if (other) desk.moveTab(path, other)
    else {
      const next = nextTo(left.tabs.list, path)
      if (path === left.path && next) desk.open(next)
      if (next) setTate(false)
      showBeside(path)
    }
    // 列は、画面が替わってから組まれる。待つあいだにタブを閉じていたら、開き直さない。
    if (!TOUCH) afterPaint(() => void (desk.hasTab(path) && (desk.show(path), desk.focus())))
  }
  const closeBeside = () => {
    if (desk.split) desk.closeTwin()
    setSplit(false)
    desk.focus()
  }
  /** 右の欄を閉じる。 */
  const shut = () => (pane === 'chapter' ? closeBeside() : setPane(null))
  const { editions } = project
  const [language, setLanguage] = useStored(`twin:${project.info.path}`, '')
  /** 対訳を並べる。閉じるときは、左の章に戻る。 */
  const parallel = () => {
    if (editions.length < 2) return setAdding(true)
    if (pane !== 'twin') return setPane('twin')
    desk.closeTwin()
    setPane(null)
  }
  const [adding, setAdding] = useState(false)
  const [glossary, setGlossary] = useState(false)
  const [survey, setSurvey] = useState(false)
  /** カーソルのある段落の、過去の表現。 */
  const past = () => {
    const ref = desk.wordingHere()
    if (!ref) return desk.say(t('段落にカーソルを置いてください'))
    if (zen) toggleZen(false)
    setPinned(ref)
    setTab('past')
    setPane('history')
  }
  /** カーソルのある段落に残した理由。 */
  const reasons = () => {
    const ref = desk.unitHere()
    if (!ref) return desk.say(t('段落にカーソルを置いてください'))
    setReasoning(ref)
  }
  const shift = (by: 1 | -1) => {
    const block = desk.wordingHere()?.block
    const tr = block && shiftItem(desk.state, block, by)
    if (tr) desk.view.dispatch(tr.scrollIntoView())
  }
  const review = () => {
    const block = desk.wordingHere()?.block
    if (block) desk.selectBlock(block)
    setRange('selection')
    setPane('review')
  }
  useEffect(
    () =>
      void (
        desk.showReview = () => setPane('review'),
        desk.openCanvas = () => setPane('canvas'),
        desk.addLanguage = () => setAdding(true),
        desk.openSettings = settings
      ),
    [desk, settings],
  )
  useEffect(() => () => resetCanvasInteraction(), [project])
  useEffect(() => {
    if (pane === 'canvas' || (pane === 'logic' && logicView !== 'table')) setActiveSurface('canvas')
    else setActiveSurface('manuscript')
  }, [pane, logicView])
  const toggleSide = () => (docked ? setSide(false) : side || paneWidth ? setPeek(!over) : setSide(true))

  // 標準の「取り消す」は WebKit の履歴を戻す。原稿・カード内エディタ・キャンバスの履歴はそれぞれが持つので、フォーカス先に応じて動かす。
  const step = (which: 'undo' | 'redo') => () => {
    const active = document.activeElement
    const cardHost = active?.closest<CardEditorHost>('.canvas-card-prosemirror')
    if (cardHost?.__pmView) {
      const fn = which === 'undo' ? pmUndo : pmRedo
      fn(cardHost.__pmView.state, cardHost.__pmView.dispatch)
      return
    }
    if (active?.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="range"])')) document.execCommand(which)
    else if ((pane === 'canvas' || (pane === 'logic' && logicView !== 'table')) && (active?.closest('.side-pane') || getCanvasInteraction().activeSurface === 'canvas')) project.canvasStore[which]()
    else desk[which]()
  }
  const placeOnCanvas = (ref: Ref) => {
    const node = project.block(ref)
    const res =
      node?.type.name === 'figure'
        ? placeFigureCard(project.canvas, ref, String(node.attrs.src ?? ''), node.textContent.trim(), newId())
        : placeParagraphCard(project.canvas, ref, node ? plain(node.toJSON() as Json) : project.lastText(ref), newId())
    if (res.added) project.canvasStore.commit(res.canvas)
    requestFocusCard(res.cardId)
    setPane('canvas')
  }
  const placeSourceOnCanvas = (source: string) => {
    const existing = project.canvas.cards.find((c) => c.kind === 'source' && !c.evidenceId && c.source === source)
    if (existing) {
      requestFocusCard(existing.id)
    } else {
      const offset = (project.canvas.cards.length % 5) * 24
      const id = newId()
      const card: SourceCard = { id, kind: 'source', x: 80 + offset, y: 80 + offset, w: DEFAULT_CARD_W, source }
      project.canvasStore.commit(addCard(project.canvas, card))
      requestFocusCard(id)
    }
    setPane('canvas')
  }
  const placeMarginOnCanvas = (c: MarginCard) => {
    const marginFile = left.path || path
    if (c.evidence) {
      const ev = c.evidence
      const existing = project.canvas.cards.find((x) => x.kind === 'source' && x.evidenceId === ev.id)
      if (existing) {
        requestFocusCard(existing.id)
      } else {
        const offset = (project.canvas.cards.length % 5) * 24
        const id = newId()
        const card: SourceCard = {
          id,
          kind: 'source',
          x: 80 + offset,
          y: 80 + offset,
          w: DEFAULT_CARD_W,
          source: ev.source,
          file: marginFile,
          evidenceId: ev.id,
          snapshot: ev.comment || (ev.target.kind === 'text' ? ev.target.quote.exact : '') || ev.source,
        }
        project.canvasStore.commit(addCard(project.canvas, card))
        requestFocusCard(id)
      }
      setPane('canvas')
      return
    }
    const existing = project.canvas.cards.find((x) => x.kind === 'note' && x.file === marginFile && x.noteId === c.note.id)
    if (existing) {
      requestFocusCard(existing.id)
    } else {
      const offset = (project.canvas.cards.length % 5) * 24
      const id = newId()
      const card: NoteCard = {
        id,
        kind: 'note',
        x: 80 + offset,
        y: 80 + offset,
        w: DEFAULT_CARD_W,
        file: marginFile,
        noteId: c.note.id,
        snapshot: c.note.body,
      }
      project.canvasStore.commit(addCard(project.canvas, card))
      requestFocusCard(id)
    }
    setPane('canvas')
  }
  const { cover, drawing } = desk
  /** 原稿の上に、表紙か図の画面を重ねている。 */
  const covering = desk.covering || !!drawing
  /** 表紙を閉じて、原稿の側の操作をする。 */
  const out = (run: () => void) => () => {
    desk.closeCover()
    run()
  }
  const openCover = () => {
    if (zen) toggleZen(false)
    void desk.openCover().catch((e) => desk.say(t('表紙を開けません。{why}', { why: why(e) })))
  }
  const coverStep = (which: 'undo' | 'redo') => () => {
    const { activeElement } = document
    if (drawing && activeElement?.matches('textarea, input[type="text"]')) return void document.execCommand(which)
    if (!drawing) (activeElement as HTMLElement | null)?.blur()
    ;(drawing?.store ?? cover)?.[which]()
  }
  /** タブを閉じる。最後の1つなら、窓を閉じる。押し続けたときに、窓まで閉じてしまわないようにする。 */
  const shutAt = useRef(0)
  const closeTab = () => {
    if (document.querySelector('.dialog')) return
    const now = performance.now()
    if (!slim && desk.closable) desk.closeTab()
    else if (now - shutAt.current > 600) backend.closeWindow()
    shutAt.current = now
    desk.focusSoon()
  }
  const commands: Commands = {
    undo: step('undo'),
    redo: step('redo'),
    save: () => void desk.save(),
    side: toggleSide,
    'find-book': seek,
    zen: () => toggleZen(!zen),
    sources: () => toggle('sources'),
    logic: () => toggle('logic'),
    canvas: () => toggle('canvas'),
    design: () => {
      if (pane === 'logic' && logicView === 'table') return toggle('logic')
      setLogicView('table')
      if (pane !== 'logic') toggle('logic')
    },
    review: () => toggle('review'),
    history: () => (setTab('changes'), toggle('history')),
    record: () => {
      if (zen) toggleZen(false)
      // 欄が出るまでに打った文字が、原稿に入らないようにする。
      ;(document.activeElement as HTMLElement | null)?.blur()
      setTab('changes')
      setPane('history')
      setWriting((n) => n + 1)
    },
    past,
    reasons,
    find: () => find(false, false),
    'find-all': () => find(false, true),
    replace: () => find(true),
    'find-next': () => findStep(1),
    'find-back': () => findStep(-1),
    up: () => shift(-1),
    down: () => shift(1),
    back: desk.back,
    forward: desk.forward,
    'new-tab': slim ? undefined : () => {
      const choose = () => setChoosing(desk.split ? desk.on : desk.main)
      if (!zen) return choose()
      toggleZen(false)
      // 2分割は、Zen の画面が片づいてから組み直される。書いていた列は、それまで決まらない。
      afterPaint(choose)
    },
    'close-tab': closeTab,
    'tab-back': slim ? undefined : () => desk.turnTab(-1),
    'tab-next': slim ? undefined : () => desk.turnTab(1),
    'next-blank': nextBlank,
    note,
    evidence,
    link: () => {
      const of = desk.unitHere()
      if (of) startPicking({ of, as: 'premise' })
    },
    read: () => (speaker.playing ? speaker.stop() : void read()),
    margin: () => setNotes(!notes),
    finished: () => (setNotes(true), TOUCH && !roomy ? setReviewing(true) : setFinished(!finished)),
    'lift-drafts': () => (project.draftCount ? setMigrating(true) : desk.say(t('原稿に執筆メモはありません'))),
    'lower-drafts': () => void lower(),
    cover: openCover,
    progress: () => setCounting(true),
    draw: () => void desk.drawFigure(),
    picture: desk.pickFigure,
    beside: () => {
      if (pane === 'chapter') return closeBeside()
      // ほかの欄に隠れているだけなら、そのまま戻す。
      if (split && project.chapters.has(desk.aside)) return setPane(null)
      const at = project.shelf.indexOf(path)
      const kept = project.chapters.has(desk.aside) && (desk.aside !== path || tate)
      showBeside(kept ? desk.aside : (twinOf(desk, path) ?? project.shelf[at + 1] ?? project.shelf[at - 1] ?? path))
    },
    // 書いている章を、横に縦書きで映す。
    tate: getBookLang() !== 'ja' ? undefined : () => {
      if (desk.split) desk.closeTwin(true)
      setTate(true)
      showBeside(desk.path)
    },
    twin: parallel,
    language: () => setAdding(true),
    preview: TOUCH ? undefined : () => void preview(),
    export: TOUCH ? undefined : exporting.open,
  }
  useCommands(
    backend,
    covering
      ? {
          undo: coverStep('undo'),
          redo: coverStep('redo'),
          save: () => (void desk.save(), void cover?.save(), void drawing?.store.save()),
          side: toggleSide,
          cover: () => (drawing ? openCover() : undefined),
          back: desk.closeCover.bind(desk),
          'close-tab': desk.closeCover.bind(desk),
          ...Object.fromEntries(['find-book', 'find-all', 'beside', 'export', 'zen', 'sources', 'logic', 'canvas', 'design', 'review', 'history', 'record', 'next-blank', 'twin', 'language', 'lift-drafts', 'lower-drafts'].filter((id) => commands[id]).map((id) => [id, out(commands[id]!)])),
        }
      : commands,
  )
  useKey((e) => {
    if (e.key !== 'Escape' || migrating || covering) return
    else if (getCanvasInteraction().placing) cancelPlacingIdea()
    else if (picking) setPicking(null)
    else if (linking) setLinking(null)
    else if (speaker.playing) speaker.stop()
    else if (over) setPeek(false)
    else if (search) setSearch(null)
    // 対訳と2分割は、書いているあいだに閉じてしまわないように、ボタンかメニューで閉じる。
    else if (pane && !double && !zen) (shut(), desk.focus())
    else if (zen) toggleZen(false)
    else return
    e.preventDefault()
  })

  // ───── 描く ─────
  const { status } = desk
  const part = project.parts.find((p) => p.chapters.includes(path))
  const number = useMemo(() => project.numbers(), [project, project.version])
  const problems = useProblems()
  const variants = useVariants()
  const [naming, setNaming] = useState<string | null>(null)
  const [citing, setCiting] = useState<Citing | null>(null)
  const [refFocus, setRefFocus] = useState<{ key?: string; at: number } | null>(null)
  const [indexing, setIndexing] = useState<Indexing | null>(null)
  const addReference = useCallback((query: string) => setCiting({ query, insert: true }), [])
  const openReferences = useCallback(
    (key?: string) => {
      if (zen) toggleZen(false)
      setOpened(null)
      setPane('sources')
      setRefFocus({ key, at: Date.now() })
    },
    [zen, toggleZen],
  )
  const findings = project.shelf.reduce((n, p) => n + project.chapter(p).sidecar.findings.length, 0) + problems.filter((p) => !p.minor).length + variants.length
  const statusText = { saved: t('保存済み'), editing: t('編集中'), conflict: t('自動保存を一時停止中'), error: status.message }[status.kind]
  const unrecorded = git.state ? ofBook(git.state.changes, project.isPart) : 0
  const historyNote = [unrecorded && t('未コミット {n}件', { n: unrecorded }), git.state?.ahead && t('未プッシュ {n}件', { n: git.state.ahead })].filter(Boolean).join(t('、'))
  const sideButton = (
    <button type="button" className="icon" aria-label={docked || over ? t('サイドバーを非表示') : t('サイドバーを表示')} title={`${docked || over ? t('サイドバーを非表示') : t('サイドバーを表示')} ${keys('⌘\\')}`} onClick={toggleSide}>
      <Icon name="sidebar" />
    </button>
  )
  const withMargin = zen ? zenNotes : roomy
  const [left, right] = [desk.main, desk.split ? desk.twin : null]
  /** 2分割で、右の列にカーソルがあるか。メモなど、いまの章のものはカーソルのある列に出す。 */
  const onRight = !!right && desk.on === right
  const clash = status.kind === 'conflict' && (
    <div className="banner is-warning" role="alert">
      <p>{t('「{title}」が別のアプリで変更されました。ここでの編集内容はまだ保存されていません。', { title: project.title(status.message) })}</p>
      <button type="button" className="btn is-fill" onClick={() => void desk.reload(status.message)}>
        {t('編集を破棄して再読み込み')}
      </button>
      <button type="button" className="btn is-fill" onClick={() => (desk.show(status.message), void desk.save(true))}>
        {t('この内容で上書き')}
      </button>
    </div>
  )
  const clashRight = !!right && right.path === status.message
  const onPage: React.HTMLAttributes<HTMLDivElement> = {
    onClick: (e) => {
      const id = (kind: string) => (e.target as HTMLElement).closest<HTMLElement>(`.pin-${kind}[data-pin]`)?.dataset.pin
      const finding = id('finding')
      if (finding && state.selection.empty) {
        desk.activate(finding)
        if (!pane && !zen) setPane('review')
      }
      const source = cmdKey(e) && project.chapter(path).sidecar.evidence.find((x) => x.id === id('evidence'))
      if (source) openEvidence(source)
    },
    onMouseDownCapture: (e) => {
      const on = e.target as globalThis.Node
      if (!picking || !(desk.split ? desk.enterAt(on) : desk.host.contains(on))) return
      e.preventDefault()
      e.stopPropagation()
      const at = desk.view.posAtCoords({ left: e.clientX, top: e.clientY })
      if (at) choose(at.inside >= 0 ? at.inside : at.pos)
    },
  }
  const tabs = (col: Column, end: ReactNode) => <Tabs col={col} picking={choosing === col} setPicking={(on) => setChoosing(on ? col : null)} across={across} hold={setHeld} end={end} />
  // 検索の欄は、カーソルのある列の上に出す。列を移っても、入れた文字と打鍵を残す。
  const [finder] = useState(() => Object.assign(document.createElement('div'), { className: 'finder-seat' }))
  useLayoutEffect(() => {
    const at = desk.sheet
    if (!search || !at || finder.parentElement === at) return
    const { activeElement } = document
    at.prepend(finder)
    if (activeElement instanceof HTMLElement && finder.contains(activeElement)) activeElement.focus({ preventScroll: true })
  })

  // 使う要素に、それぞれ直接渡す。親から `inherit` で受け取らせると、Mac の WebKit では、開いたあとも前の幅のままになる。
  const widths = { '--side': `${docked ? sideWidth : 0}px`, '--pane': `${paneWidth}px`, '--side-open': `${sideWidth}px` } as React.CSSProperties
  return (
    <div
      className={`app is-${backend.kind}${zen ? ' is-zen' : ''}${picking ? ' is-picking' : ''}${paneWidth ? ' has-pane' : ''}${low && pane && !zen ? ' has-low-pane' : ''}${tabbed ? ' has-tabs' : ''}${withMargin ? ' has-margin' : ''}${docked ? ' has-side' : ''}${slim ? ' is-slim' : ''}${desk.reading ? ' is-reading' : ''}`}
      style={widths}
    >
      <Before change={splitting} run={desk.brace} />
      {(docked || over) && (
        <Sidebar
          style={widths}
          over={over}
          finding={finding}
          openCover={openCover}
          note={note}
          beside={showBeside}
          tabs={!slim}
          search={(query) => (desk.closeCover(), find(false, true, query))}
          done={() => setPeek(false)}
          head={
            <>
              <div className="side-top" data-tauri-drag-region>
                {sideButton}
              </div>
              {book}
            </>
          }
          foot={
            <>
            <button type="button" className="count-up" aria-label={t('進捗')} title={t('字数と進み具合')} onClick={() => setCounting(true)}>
              <Icon name="bars" />
            </button>
            <button type="button" className="gear" aria-label={t('設定')} title={t('設定 ⌘,')} onClick={settings}>
              <Icon name="gear" />
            </button>
            </>
          }
        />
      )}
      {over && TOUCH && <div className="veil" onClick={() => setPeek(false)} />}
      {docked && <Resizer style={widths} width={sideWidth} set={(w) => setSideWidth(Math.round(Math.max(220, Math.min(TOUCH ? 460 : 420, w))))} />}

      <section className="main">
        {!zen && (
          <header className="bar" data-tauri-drag-region inert={covering}>
            {!docked && sideButton}
            {(!slim || desk.canGo.back) && (
              <>
                <button type="button" className="icon" aria-label={t('戻る')} title={t('戻る ⌘[')} disabled={!desk.canGo.back} onClick={desk.back}>
                  <Icon name="back" />
                </button>
                {!slim && (
                  <button type="button" className="icon" aria-label={t('進む')} title={t('進む ⌘]')} disabled={!desk.canGo.forward} onClick={desk.forward}>
                    <Icon name="fwd" />
                  </button>
                )}
              </>
            )}
            <span className="crumb" data-tauri-drag-region title={path}>
              {part?.title && (
                <>
                  <span className="part-name">{partTitle(part.title).split(/[：:]/)[0]}</span>
                  <span aria-hidden="true">›</span>
                </>
              )}
              {number.has(path) && <span className="num">{number.get(path)}</span>}
              <b>{project.title(path)}</b>
              <span className={`status is-${status.kind}`} role="status" title={status.kind === 'editing' ? t('入力が止まってから2秒後に自動保存します') : undefined}>
                {statusText}
              </span>
            </span>
            <button type="button" className={`icon${speaker.playing ? ' is-on' : ''}`} aria-label={t('読み上げ')} title={t('カーソル位置の段落から読み上げ ⇧⌘R')} onClick={() => (speaker.playing ? speaker.stop() : void read())}>
              <Icon name="speaker" />
            </button>
            {!TOUCH && (
              <button type="button" className="icon" aria-label={t('プレビュー')} title={t('Quarto で組んだ仕上がりを見る ⇧⌘P')} disabled={previewing} onClick={() => void preview()}>
                <Icon name="eye" />
              </button>
            )}
            {!TOUCH && (
              <button type="button" className="icon" aria-label={t('本を書き出す')} title={t('本を書き出す ⌥⌘E')} onClick={exporting.open}>
                <Icon name="share" />
              </button>
            )}
            {!slim && (
              <button type="button" className="icon" aria-label="Zen" title={keys('Zen ⌘.')} onClick={() => toggleZen(true)}>
                <Icon name="zen" />
              </button>
            )}
            {!slim && <span className="sep" />}
            {!slim && PANES.map((p) => (
              <button key={p.id} type="button" className={`tab${pane === p.id ? ' is-on' : ''}`} aria-label={t(p.name)} aria-pressed={pane === p.id} title={`${t(p.name)} ${p.key}`} onClick={() => toggle(p.id)}>
                <Icon name={p.icon} />
                <span className="word">{t(p.name)}</span>
                {p.id === 'review' && findings > 0 && <span className="badge num">{findings}</span>}
                {p.id === 'history' && !!git.state && ofBook(git.state.changes, project.isPart) > 0 && <i className="news" title={t('コミットしていない変更があります')} />}
              </button>
            ))}
            {!slim && editions.length > 1 && (
              <button type="button" className={`tab${pane === 'twin' ? ' is-on' : ''}`} aria-label={t('対訳')} aria-pressed={pane === 'twin'} title={`${t('対訳を並べて編集')} ${keys('⌥⌘T')}`} onClick={parallel}>
                <Icon name="twin" />
                <span className="word">{t('対訳')}</span>
              </button>
            )}
            {TOUCH && <TouchMenu editions={editions.length} slim={slim} commands={commands} news={slim && (unrecorded > 0 || !!git.state?.behind)} panes={PANES.map((p) => ({ ...p, note: p.id === 'review' ? (findings ? String(findings) : '') : p.id === 'history' ? historyNote : '' }))} marks={{ margin: notes, finished }} />}
          </header>
        )}

        <div className="work" style={widths} inert={covering}>
          <div className="col">
          {tabbed && tabs(left, pane === 'twin' && <span className="lang">{languageName(project.editionOf(left.path).lang)}</span>)}
          <main className="sheet" ref={sheet} onMouseDownCapture={() => setActiveSurface('manuscript')} onFocusCapture={() => setActiveSurface('manuscript')}>
            {search && createPortal(<FindBar finding={search} close={() => setSearch(null)} />, finder)}
            <CanvasPlaceBanner />
            {!clashRight && clash}
            {TOUCH && !!git.state?.remote && !!git.state.behind && (
              <div className="banner" role="status">
                <p>{t('ほかのデバイスのコミットが{n}件あります。', { n: git.state.behind })}</p>
                <button type="button" className="btn is-fill" disabled={sync.busy} onClick={sync.run}>
                  {sync.busy ? t('同期中…') : t('同期')}
                </button>
              </div>
            )}
            <RivalBanner rivals={rivals} clear={clear} keep={() => keeper.keep()} />
            {picking && (
              <div className="banner" role="status">
                <p>{picking.as === 'premise' ? t('この段落の前提となる段落をクリックしてください。ほかの章の段落も選択できます。') : t('この段落から導かれる段落をクリックしてください。ほかの章の段落も選択できます。')}</p>
                <button type="button" className="btn is-fill" onClick={() => setPicking(null)}>
                  {t('キャンセル')}
                </button>
              </div>
            )}
            {linking && (
              <div className="banner" role="status">
                <p>{linking.quote ? t('「{x}」の根拠を、右の資料から選択してください。', { x: linking.quote.exact.slice(0, 40) }) : t('この段落の根拠を、右の資料から選択してください。')}</p>
                <button type="button" className="btn is-fill" onClick={() => setLinking(null)}>
                  {t('キャンセル')}
                </button>
              </div>
            )}
            <div ref={page} className="page" {...onPage}>
              {inPage(desk, <Gutter open={linked} setOpen={setLinked} barred={pane === 'history' && tab === 'past' ? pinned : null} pick={startPicking} lay={(r) => (setCenter(r), setLogicView('side'), setPane('logic'))} canvas={placeOnCanvas} past={past} reasons={reasons} note={note} read={() => void read()} review={review} shift={shift} />)}
              <CanvasDropOverlay />
              {withMargin && notes && <Margin openEvidence={openEvidence} placeOnCanvas={placeMarginOnCanvas} nowOnly={zen} done={finished && !zen} />}
            </div>
            {TOUCH && !zen && <NextChapter col={left} />}
            {!zen && (!desk.twin || desk.split) && !onRight && <Lost />}
            {!TOUCH && !zen && (!pane || desk.split) && !roomy && !onRight && notes && <SectionNotes openEvidence={openEvidence} />}
          </main>
          </div>
          {!zen && pane && (
            <aside className={`side-pane${slim ? ' is-cover' : low ? ' is-bottom' : ''}${isCanvasSplit && canvasExpanded ? ' is-expanded' : ''}`}>
              {isCanvasSplit && !canvasExpanded && <PaneResizer width={canvasWidth} set={(w) => setCanvasWidth(Math.round(Math.max(380, Math.min(width - 340, w))))} />}
              {(slim || low) && !double && (
                <header className="cover-head">
                  <h2>{pane === 'chapter' ? t('横に表示した章') : t(PANES.find((p) => p.id === pane)!.name)}</h2>
                  <button type="button" className="icon" aria-label={t('閉じる')} onClick={shut}>
                    <Icon name="x" />
                  </button>
                </header>
              )}
              {!TOUCH && notes && !roomy && !double && pane !== 'canvas' && <SectionNotes openEvidence={openEvidence} />}
              <Guard key={pane} close={shut}>
              {pane === 'canvas' && (
                <section className="pane canvas-pane" aria-label={t('キャンバス')}>
                  <header>
                    <h2>{t('キャンバス')}</h2>
                    <span className="grow" />
                    {!slim && !low && (
                      <button type="button" className="btn is-small" title={canvasExpanded ? t('原稿と並べる') : t('広く表示')} onClick={() => setCanvasExpanded(!canvasExpanded)}>
                        <Icon name={canvasExpanded ? 'collapse' : 'expand'} />
                        {canvasExpanded ? t('原稿と並べる') : t('広く表示')}
                      </button>
                    )}
                  </header>
                  <CanvasPane
                    openSource={(source, show) => {
                      setOpened({ source, show: show ?? null })
                      setPane('sources')
                    }}
                    addReference={addReference}
                    openReferences={openReferences}
                  />
                </section>
              )}
              {pane === 'sources' && <SourcesPane linking={linking} linked={() => (setLinking(null), slim && setPane(null))} opened={opened} setOpened={setOpened} cite={setCiting} index={setIndexing} refFocus={refFocus} placeOnCanvas={placeSourceOnCanvas} />}
              {pane === 'chapter' && mirror && <ChapterPane path={desk.aside} set={(path) => desk.putBeside(path)} tate={tate} setTate={setTate} />}
              {pane === 'chapter' && !mirror && (
                <SplitPane
                  tabs={right && tabs(right, <SplitTools close={closeBeside} setTate={setTate} />)}
                  onPage={onPage}
                  top={clashRight && clash}
                  foot={
                    <>
                      {TOUCH && right && <NextChapter col={right} />}
                      {onRight && <Lost />}
                      {!TOUCH && onRight && notes && <SectionNotes openEvidence={openEvidence} />}
                    </>
                  }
                />
              )}
              {pane === 'twin' && <TwinPane folder={editions.some((e) => e.folder && e.folder === language) ? language : editions[1]?.folder ?? ''} close={parallel} glossary={() => setGlossary(true)} survey={() => setSurvey(true)} />}
              {pane === 'logic' && <LogicPane key={center?.block ?? ''} focus={center} setFocus={setCenter} pick={startPicking} view={logicView} setView={setLogicView} openCanvas={() => setPane('canvas')} />}
              {pane === 'review' && <ReviewPane range={range} setRange={setRange} problems={problems} variants={variants} addTerm={() => setNaming('')} />}
              {pane === 'history' && <HistoryPane git={git} sync={sync} keeper={keeper} tab={tab} setTab={setTab} pinned={pinned} pin={setPinned} writing={writing} wrote={() => setWriting(0)} />}
              </Guard>
            </aside>
          )}
          {held && <DropSeat path={held} stacked={width < 2 * COLUMN - 100} across={across} done={() => setHeld('')} />}
        </div>
        {TOUCH && notes && !zen && !roomy && !noting && !covering && !((slim || low) && pane) && !(desk.reading && state.selection instanceof TextSelection && !state.selection.empty) && <NotesLine open={reviewing} setOpen={setReviewing} openEvidence={openEvidence} />}
        {TOUCH && !picking && !noting && !covering && (
          <TouchBar
            undo={commands.undo!}
            redo={commands.redo!}
            note={note}
            evidence={evidence}
            premise={() => commands.link!()}
            reasons={reasons} past={past}
            read={() => void read()}
            shift={shift}
            {...words}
          />
        )}
        {drawing && (
          <Guard close={() => desk.closeCover()}>
          <Suspense>
            <FigureEditor key={drawing.store.path ?? 'new'} store={drawing.store} name={drawing.name} side={!docked && sideButton} done={(name) => desk.finishFigure(name)} cancel={() => desk.cancelFigure()} />
          </Suspense>
          </Guard>
        )}
        {desk.covering && cover && (
          <Guard close={() => desk.closeCover()}>
          <Suspense>
            <CoverEditor store={cover} side={!docked && sideButton} leave={() => (desk.closeCover(), desk.focusSoon())} />
          </Suspense>
          </Guard>
        )}
      </section>

      <SuggestMenu note={note} addReference={addReference} openReferences={openReferences} />
      <FieldPopover openReferences={openReferences} addReference={addReference} />
      {!covering && !picking && !noting && <TermMarks variants={variants} />}
      {citing && <ReferenceDialog citing={citing} close={() => (setCiting(null), desk.focus())} />}
      {indexing && <IndexDialog indexing={indexing} close={() => setIndexing(null)} />}
      {naming !== null && <TermDialog word={naming} close={() => (setNaming(null), desk.focus())} />}
      {!TOUCH && !zen && !picking && !noting && !covering && (
        <Bubble
          note={note}
          evidence={evidence}
          premise={() => {
            const of = desk.unitHere()
            if (of) startPicking({ of, as: 'premise' })
          }}
          past={past}
          read={() => void read()}
          review={() => (setRange('selection'), setPane('review'))}
          {...words}
        />
      )}
      {desk.reading && !covering && !noting && !reviewing && !pane && !over && (
        <button
          type="button"
          className="write-fab"
          aria-label={t('編集')}
          onClick={() => {
            desk.read(false)
            desk.view.focus()
          }}
        >
          <Icon name="pencil" />
        </button>
      )}
      {sync.dialogs}
      {exporting.dialog}
      {reasoning && <Reasons block={reasoning} close={() => setReasoning(null)} actions={{ note, evidence, past, premise: () => commands.link?.(), openEvidence }} />}
      {adding && <NewEdition close={() => setAdding(false)} made={(folder) => (setAdding(false), setLanguage(folder), setPane('twin'))} />}
      {glossary && <GlossaryDialog close={() => setGlossary(false)} />}
      {survey && <Survey close={() => setSurvey(false)} go={(path) => (setSurvey(false), desk.open(path))} />}
      {counting && <Progress close={() => setCounting(false)} go={(p) => desk.open(p)} />}
      {noting && <NoteField noting={noting} close={() => setNoting(null)} />}
      <Player speaker={speaker} text={phrase ? phrase.text : ''} />
      {speaker.error && (
        <div className="float toast" style={widths} role="alert">
          {speaker.error}
          <button type="button" className="btn" onClick={() => ((speaker.error = null), desk.changed())}>
            {t('閉じる')}
          </button>
        </div>
      )}
      <Toaster style={widths} />
      {migrating && (
        <Migrate
          lift={lift}
          close={() => (setMigrating(false), desk.focus())}
          keep={() => (setKept(true), setMigrating(false), desk.focus())}
        />
      )}
      {zen && (
        <button type="button" className={`btn zen-exit${moved ? ' is-shown' : ''}`} onClick={() => toggleZen(false)}>
          {TOUCH ? t('Zen モードを終了') : t('Zen モードを終了（Esc）')}
        </button>
      )}
    </div>
  )
}

/** `change` が変わって画面が組み替わる直前に、`run` を呼ぶ。 */
class Before extends Component<{ change: unknown; run: () => void }> {
  shouldComponentUpdate(next: { change: unknown }) {
    return next.change !== this.props.change
  }
  getSnapshotBeforeUpdate() {
    this.props.run()
    return null
  }
  componentDidUpdate() {}
  render() {
    return null
  }
}

/** 段落の操作の印は、カーソルのある列の余白に出す。 */
const inPage = (desk: Desk, gutter: ReactNode) => {
  const page = desk.host.parentElement
  return desk.twin && desk.host !== desk.main.host && page ? createPortal(gutter, page) : gutter
}

/** 章の終わりから、次の章へ続けて読めるようにする。 */
function NextChapter({ col }: { col: Column }) {
  const desk = useDesk()
  const { project } = desk
  const { path } = col
  // 左右で版が違うこともあるので、この列の版の並びで探す。
  const { book } = project.editionOf(path)
  const at = book.indexOf(path)
  const next = at < 0 ? undefined : book[at + 1]
  if (!next) return <div className="next-chapter" />
  return (
    <div className="next-chapter">
      <button type="button" onClick={() => (desk.enterAt(col.host), desk.open(next))}>
        <small>{t('次の章')}</small>
        <span>
          {project.numbers().get(next)} {project.title(next)}
        </span>
        <Icon name="right" />
      </button>
    </div>
  )
}

function Toaster({ style }: { style: React.CSSProperties }) {
  const desk = useDesk()
  const { toast } = desk
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => desk.toast === toast && desk.hush(), toast.ms)
    return () => clearTimeout(timer)
  }, [desk, toast])
  if (!toast) return null
  return (
    <div className="float toast" style={style} role="status">
      <span>{toast.text}</span>
      {[toast.action, toast.second].map(
        (action) =>
          action && (
            <button
              key={action.name}
              type="button"
              className="btn"
              onClick={() => {
                desk.hush()
                action.run()
              }}
            >
              {action.name}
            </button>
          ),
      )}
      <button type="button" className="icon is-small" aria-label={t('閉じる')} onClick={() => desk.hush()}>
        <Icon name="x" />
      </button>
    </div>
  )
}

function Resizer({ style, width, set }: { style: React.CSSProperties; width: number; set: (w: number) => void }) {
  return (
    <div
      className="resizer"
      style={style}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('サイドバーの幅')}
      aria-valuenow={width}
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && set(e.clientX)}
      onDoubleClick={() => set(SIDE)}
    />
  )
}

function PaneResizer({ width, set }: { width: number; set: (w: number) => void }) {
  return (
    <div
      className="pane-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t('キャンバスの幅')}
      aria-valuenow={width}
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && set(window.innerWidth - e.clientX)}
      onDoubleClick={() => set(520)}
    />
  )
}
