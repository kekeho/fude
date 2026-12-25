import { cmdKey } from '../../platform/keys'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { makeMotif, MOTIFS, type MotifKind } from '../../cover/motif'
import { kindOf, moved } from '../../cover/shapes'
import type { CoverStore } from '../../cover/store'
import { isSvg, picture } from '../../cover/picture'
import { importSvg, node, parseCover, serialize, type SvgNode } from '../../cover/svg'
import { makeText, PT } from '../../cover/text'
import { bookInfo, trimSize } from '../../cover/wiring'
import { t, keys } from '../../i18n'
import type { Font } from '../../platform/backend'
import { choose, pictures } from '../../platform/files'
import { useDesk, useKey, useOutside } from '../hooks'
import type { IconName } from '../icons'
import { Canvas, groundOf, isDrawn, type Tool, type View } from './Canvas'
import { Insert } from './Insert'
import { duplicate, group, Inspector, ungroup } from './Inspector'
import { Dialog, Icon } from './parts'
import { Starts, type Page } from './Start'
import './cover.css'

const TOOLS: { id: Tool; name: string; icon: IconName; key: string }[] = [
  { id: 'pick', name: '選択', icon: 'cursor', key: 'v' },
  { id: 'text', name: '文字', icon: 'letter', key: 't' },
  { id: 'rect', name: '長方形', icon: 'square', key: 'r' },
  { id: 'ellipse', name: '楕円', icon: 'circle', key: 'o' },
  { id: 'line', name: '線', icon: 'line', key: 'l' },
]

/** 表紙のデザイン。原稿の画面に重ねて出す。 */
export function CoverEditor({ store, side, leave }: { store: CoverStore; side: ReactNode; leave: () => void }) {
  useSyncExternalStore(store.subscribe, () => store.version)
  const desk = useDesk()
  const { cover } = store
  const book = useMemo(() => bookInfo(desk.project.info.quarto), [desk])
  const [fonts, setFonts] = useState<Font[]>([])
  const [page, setPage] = useState<Page>(() => trimSize(desk.project.info.quarto) ?? { width: 176, height: 250 })
  const [printed, setPrinted] = useState<Page | null>(null)
  const [tool, setTool] = useState<Tool>('pick')
  const [colour, setColour] = useState('#1f4e79')
  const [motifs, setMotifs] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [inserting, setInserting] = useState(false)
  const view = useRef<View | null>(null)
  const menu = useOutside<HTMLDivElement>(motifs, () => setMotifs(false))
  const fail = (e: unknown) => desk.say(e instanceof Error ? e.message : String(e))

  useEffect(() => void store.backend.cover.fonts().then(setFonts, fail), [store])
  // 書き出した PDF があれば、その紙の大きさに合わせる。
  useEffect(() => {
    void (async () => {
      const bytes = await store.backend.readBytes(book.pdf)
      const pdf = await (await import('../../evidence/pdf')).openPdf(bytes)
      const [x, y, r, b] = (await pdf.getPage(1)).view
      const size = { width: Math.round((r - x) * PT * 10) / 10, height: Math.round((b - y) * PT * 10) / 10 }
      void pdf.loadingTask.destroy()
      setPrinted(size)
      if (!store.cover) setPage(size)
    })().catch(() => {})
  }, [store])

  // ───── 置く ─────
  const { shape } = store.backend.cover
  const write = (at: { x: number; y: number }) => {
    void makeText(at, cover!.width * 0.06, colour, { text: t('文字'), weight: 600 }, shape).then((n) => {
      store.add([n])
      // 欄が出てから、すぐ打ち始められるようにする。
      requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.cover .words')?.select())
    }, fail)
  }
  const pattern = (kind: MotifKind) => {
    const [w, h] = [cover!.width * 0.7, kind === 'ring' ? cover!.width * 0.7 : cover!.height * 0.45]
    const count = { spacetime: 6, ring: 12, log: 7, net: 24 }[kind]
    store.add([makeMotif({ x: (cover!.width - w) / 2, y: (cover!.height - h) / 2 }, colour, 0.35, { kind, count, density: 4, seed: 3, w, h })])
    setMotifs(false)
  }
  const place = async (f: File) => {
    if (isSvg(f)) return store.add([importSvg(await store.backend.cover.outlined(await f.text()), cover!)])
    const { url, width, height } = await picture(f)
    const k = Math.min((cover!.width * 0.7) / width, (cover!.height * 0.7) / height)
    const [w, h] = [width * k, height * k]
    store.add([node('image', { x: (cover!.width - w) / 2, y: (cover!.height - h) / 2, width: w, height: h, preserveAspectRatio: 'none', href: url })])
  }

  // ───── 写す、貼る ─────
  useEffect(() => {
    if (!cover) return
    const typing = () => !!document.activeElement?.closest('input, textarea, select')
    const copy = (e: ClipboardEvent) => {
      if (typing() || !store.picked.length) return
      e.preventDefault()
      e.clipboardData!.setData('text/plain', `<svg xmlns="http://www.w3.org/2000/svg" data-fude="1" viewBox="0 0 ${cover.width} ${cover.height}" width="${cover.width}mm" height="${cover.height}mm">${store.picked.map((n) => serialize(n)).join('')}</svg>`)
      if (e.type === 'cut') store.remove(store.chosen)
    }
    const paste = (e: ClipboardEvent) => {
      if (typing()) return
      const [f] = Array.from(e.clipboardData!.files)
      const text = e.clipboardData!.getData('text/plain')
      if (!f && !text.trim()) return
      e.preventDefault()
      void (async () => {
        if (f) return place(f)
        if (!/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/.test(text)) {
          const at = view.current!.middle()
          return store.add([await makeText(at, cover.width * 0.045, colour, { text: text.trim().slice(0, 400), align: 'middle' }, shape)])
        }
        if (!text.includes('data-fude="1"')) return store.add([importSvg(await store.backend.cover.outlined(text), cover)])
        const items = parseCover(text).items.filter(isDrawn)
        store.add(items)
        // もとの上にぴったり重なると見えないので、少しずらす。
        requestAnimationFrame(() => store.update(items.map((n) => n.id), (n) => {
          const local = view.current!.measure(n)
          return local ? moved(n, local, 4, 4) : n
        }))
      })().catch(fail)
    }
    const ready = (e: Event) => !typing() && store.picked.length && e.preventDefault()
    document.addEventListener('copy', copy)
    document.addEventListener('cut', copy)
    document.addEventListener('paste', paste)
    for (const type of ['beforecopy', 'beforecut']) document.addEventListener(type, ready)
    return () => {
      document.removeEventListener('copy', copy)
      document.removeEventListener('cut', copy)
      document.removeEventListener('paste', paste)
      for (const type of ['beforecopy', 'beforecut']) document.removeEventListener(type, ready)
    }
  }, [store, cover, colour])

  // ───── キー ─────
  useKey((e) => {
    if (e.defaultPrevented || document.querySelector('.dialog')) return
    if ((e.target as HTMLElement).closest?.('input, textarea, select, .side')) return
    const mod = cmdKey(e)
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!cover) return
    if (mod && e.key === 'd') duplicate(store, view)
    else if (mod && e.key.toLowerCase() === 'g') e.shiftKey ? ungroup(store) : group(store)
    else if (mod && e.key === 'a') store.choose(cover.items.filter((n) => isDrawn(n) && n !== groundOf(cover)).map((n) => n.id))
    else if (e.metaKey || e.ctrlKey || e.altKey) return
    else if (arrow && store.chosen.length) {
      const by = e.shiftKey ? 5 : 0.5
      store.update(store.chosen, (n) => {
        const local = view.current!.measure(n)
        return local ? moved(n, local, arrow[0] * by, arrow[1] * by) : n
      }, `nudge:${store.chosen.join()}`)
    } else if (e.key === 'Backspace' || e.key === 'Delete') store.remove(store.chosen)
    else if (e.key === 'Escape') store.chosen.length || tool !== 'pick' ? (store.choose([]), setTool('pick')) : leave()
    else if (e.key === 'Enter' && store.picked.length === 1 && kindOf(store.picked[0]) === 'text') document.querySelector<HTMLTextAreaElement>('.cover .words')?.select()
    else {
      const next = TOOLS.find((x) => x.key === e.key.toLowerCase())
      if (!next || e.shiftKey) return
      setTool(next.id)
    }
    e.preventDefault()
    e.stopPropagation()
  }, true)
  // 最後に選んだものの色を、次に描くものへ。
  const last = store.picked.at(-1)?.attrs
  const ink = last && [last.fill, last.stroke].find((c) => c && c !== 'none')
  useEffect(() => void (ink && setColour(ink)), [ink])

  const { status } = store
  const words = { saved: t('保存済み'), editing: t('編集中'), conflict: t('自動保存を一時停止中'), error: t('保存できません: {why}', { why: status.message }) }[status.kind]
  return (
    <section
      className="cover"
      aria-label={t('表紙のデザイン')}
      onDragOver={(e) => cover && e.dataTransfer.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const [f] = pictures(e.dataTransfer)
        if (!cover || !f) return
        e.preventDefault()
        void place(f).catch(fail)
      }}
    >
      <header className="bar" data-tauri-drag-region>
        {side}
        <button type="button" className="icon" aria-label={t('原稿に戻る')} title={t('原稿に戻る')} onClick={leave}>
          <Icon name="back" />
        </button>
        <span className="crumb" data-tauri-drag-region>
          <b>{t('表紙')}</b>
          {cover && (
            <span className={`status is-${status.kind}`} role="status">
              {words}
            </span>
          )}
        </span>
        {cover && (
          <>
            <button type="button" className="icon" aria-label={t('取り消す')} title={`${t('取り消す')} ${keys('⌘Z')}`} disabled={!store.canUndo} onClick={store.undo}>
              <Icon name="undo" />
            </button>
            <button type="button" className="icon" aria-label={t('やり直す')} title={`${t('やり直す')} ${keys('⇧⌘Z')}`} disabled={!store.canRedo} onClick={store.redo}>
              <Icon name="redo" />
            </button>
            {store.wired ? (
              <button type="button" className="btn wired" title={t('本の表紙に設定されています。クリックすると解除できます')} onClick={() => setInserting(true)}>
                <Icon name="check" />
                {t('本の表紙に設定済み')}
              </button>
            ) : (
              <button type="button" className="btn is-main" onClick={() => setInserting(true)}>
                {t('本の表紙に設定…')}
              </button>
            )}
          </>
        )}
      </header>
      {status.kind === 'conflict' && (
        <div className="banner is-warning" role="alert">
          <p>{t('cover.svg が別のアプリで変更されました。ここでの変更はまだ保存されていません。')}</p>
          <button type="button" className="btn is-fill" onClick={() => void store.reload()}>
            {t('変更を破棄して再読み込み')}
          </button>
          <button type="button" className="btn is-fill" onClick={() => ((store.status = { kind: 'editing', message: '' }), void store.save(true))}>
            {t('この内容で上書き')}
          </button>
        </div>
      )}
      {!cover && (
        <div className="begin">
          <h1>{t('表紙をデザイン')}</h1>
          {status.kind === 'error' && <p className="alert">{t('cover.svg を読み込めません: {why}', { why: status.message })}</p>}
          <Starts store={store} page={page} setPage={setPage} printed={printed} book={book} fonts={fonts} done={() => {}} fail={fail} />
        </div>
      )}
      {cover && (
        <div className="studio">
          <div className="tools" role="toolbar" aria-label={t('ツール')} aria-orientation="vertical">
            {TOOLS.map((x) => (
              <button key={x.id} type="button" className={tool === x.id ? 'is-on' : ''} aria-pressed={tool === x.id} title={`${t(x.name)} ${x.key.toUpperCase()}`} onClick={() => setTool(x.id)}>
                <Icon name={x.icon} />
                {t(x.name)}
              </button>
            ))}
            <hr />
            <div ref={menu}>
              <button type="button" className={motifs ? 'is-on' : ''} aria-haspopup="menu" aria-expanded={motifs} onClick={() => setMotifs(!motifs)}>
                <Icon name="motif" />
                {t('パターン')}
              </button>
              {motifs && (
                <div className="float patterns" role="menu" aria-label={t('パターン')}>
                  {MOTIFS.map((m) => (
                    <button key={m.id} type="button" role="menuitem" onClick={() => pattern(m.id)}>
                      <span dangerouslySetInnerHTML={{ __html: SAMPLES[m.id] }} />
                      {t(m.name)}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" title={t('SVG、PNG、JPEG を配置')} onClick={() => void choose().then(([f]) => f && place(f)).catch(fail)}>
              <Icon name="image" />
              {t('画像')}
            </button>
          </div>
          <Canvas store={store} tool={tool} setTool={setTool} colour={colour} write={write} view={view} />
          <Inspector store={store} view={view} fonts={fonts} restart={() => (setPage({ width: cover.width, height: cover.height }), setRestarting(true))} fail={fail} />
        </div>
      )}
      {restarting && (
        <Dialog name={t('別のテンプレートを使用')} className="restart" close={() => setRestarting(false)}>
          <h2>{t('別のテンプレートを使用')}</h2>
          <p className="quiet">{t('現在の表紙は置き換えられます。この操作は取り消せます。')}</p>
          <Starts store={store} page={page} setPage={setPage} printed={printed} book={book} fonts={fonts} done={() => setRestarting(false)} fail={fail} />
        </Dialog>
      )}
      {inserting && <Insert store={store} printed={printed} close={() => setInserting(false)} done={(text) => (setInserting(false), desk.say(text))} />}
    </section>
  )
}

const sample = (kind: MotifKind, count: number): string => {
  const n: SvgNode = makeMotif({ x: 2, y: 2 }, 'currentColor', 0.9, { kind, count, density: kind === 'net' ? 5 : 3, seed: 2, w: 44, h: 30 })
  return `<svg viewBox="0 0 48 34" aria-hidden="true">${serialize(n)}</svg>`
}
const SAMPLES: Record<MotifKind, string> = { spacetime: sample('spacetime', 4), ring: sample('ring', 7), log: sample('log', 4), net: sample('net', 9) }
