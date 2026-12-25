import { cmdKey } from '../../platform/keys'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { toSvg } from '../../figure/draw'
import type { Shape } from '../../figure/model'
import type { SymbolId } from '../../figure/symbols'
import { STARTS } from '../../figure/start'
import type { FigureStore } from '../../figure/store'
import { getBookLang, inBook, t, keys } from '../../i18n'
import { TOUCH } from '../../platform/screen'
import { useDesk, useKey, useOutside } from '../hooks'
import { Icon, type IconName } from '../icons'
import { Board, type Tool } from './Board'
import { Props } from './Props'
import { Symbols } from './Symbols'
import '../cover/cover.css'
import './figure.css'

const TOOLS: { id: Tool; name: string; icon: IconName; key: string }[] = [
  { id: 'pick', name: '選択', icon: 'cursor', key: 'v' },
  { id: 'box', name: '図形', icon: 'square', key: 'r' },
  { id: 'link', name: '矢印', icon: 'arrow', key: 'a' },
  { id: 'text', name: 'テキスト', icon: 'letter', key: 't' },
]
/** 図を描く画面。原稿の上に重ねる。 */
export function FigureEditor({ store, side, name, done, cancel }: { store: FigureStore; side: ReactNode; /** 新しい図のファイル名の案。 */ name: string; done: (name: string) => Promise<void>; cancel: () => void }) {
  useSyncExternalStore(store.subscribe, () => store.version)
  const desk = useDesk()
  const [tool, setTool] = useState<Tool>('pick')
  const [shape, setShape] = useState<Shape>('rect')
  const [drawer, setDrawer] = useState(false)
  const symbols = useOutside<HTMLDivElement>(drawer, () => setDrawer(false))
  const choose = (id: SymbolId) => {
    setDrawer(false)
    if (id === 'process' || id === 'event' || id === 'interval') return setTool(id as Tool)
    setShape(id)
    setTool('box')
  }
  const [title, setTitle] = useState(name)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLElement>(null)
  const fresh = !store.path
  const empty = !store.figure.items.length
  const [begun, setBegun] = useState(!fresh || !empty)
  const edit = () => box.current!.querySelector('.board')!.dispatchEvent(new CustomEvent('edit-label'))

  useEffect(() => void (store.resumed && desk.say(t('前回の続きから再開しました'), { name: t('新しく描く'), run: () => (store.set({ v: 1, items: [] }), setBegun(false)) })), [store])

  const finish = async () => {
    if (busy) return
    setBusy(true)
    try {
      await done(title.trim() || name)
    } catch (e) {
      store.fail(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }
  const leave = async () => {
    if (!fresh) return finish()
    if (!empty && !(await desk.project.backend.confirm(t('描いた図を破棄しますか？'), t('破棄')))) return
    cancel()
  }

  useKey((e) => {
    if (e.defaultPrevented || document.querySelector('.dialog, .symbols')) return
    if ((e.target as HTMLElement).closest?.('input, textarea, select, .side')) return
    const mod = cmdKey(e)
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!begun) {
      if (e.key !== 'Escape') return
      void leave()
    } else if (mod && e.key.toLowerCase() === 'd') store.duplicate()
    else if (mod && e.key.toLowerCase() === 'c') {
      if (!store.take()) return
    } else if (mod && e.key.toLowerCase() === 'v') {
      if (!store.paste()) return
    } else if (mod && e.key.toLowerCase() === 'a') store.choose(store.figure.items.map((i) => i.id))
    else if (mod && e.key === 'Enter') void finish()
    else if (e.metaKey || e.ctrlKey) return
    else if (arrow && store.chosen.size) store.nudge(arrow[0] * (e.altKey ? 1 : 8), arrow[1] * (e.altKey ? 1 : 8))
    else if (e.altKey) return
    else if (e.key === 'Backspace' || e.key === 'Delete') store.drop()
    else if (e.key === 'Enter' && store.chosen.size === 1) edit()
    else if (e.key === 'Escape') {
      if (tool !== 'pick') setTool('pick')
      else if (store.chosen.size) store.choose([])
      else return void (e.preventDefault(), e.stopPropagation(), leave())
    } else if (e.key.toLowerCase() === 's' && !e.shiftKey) setDrawer(true)
    else {
      const next = TOOLS.find((x) => x.key === e.key.toLowerCase())
      if (!next || e.shiftKey) return
      if (next.id === 'box') choose('rect')
      else setTool(next.id)
    }
    e.preventDefault()
    e.stopPropagation()
  }, true)

  return (
    <section className="cover drawing" aria-label={t('図の編集')} ref={box}>
      <header className="bar" data-tauri-drag-region>
        {side}
        {!fresh && (
          <button type="button" className="icon" aria-label={t('原稿に戻る')} title={t('原稿に戻る')} onClick={() => void leave()}>
            <Icon name="back" />
          </button>
        )}
        <span className="crumb" data-tauri-drag-region>
          {fresh ? (
            begun && (
              <label className="file-name">
                <span>figures/</span>
                <input type="text" aria-label={t('ファイル名')} spellCheck={false} autoCapitalize="none" value={title} onChange={(e) => setTitle(e.target.value.normalize('NFKC').replace(/[^\p{L}\p{N}_-]/gu, ''))} />
                <span>.svg</span>
              </label>
            )
          ) : (
            <>
              <b>{store.path}</b>
              <span className={`status is-${store.error ? 'error' : store.dirty ? 'editing' : 'saved'}`} role="status">
                {store.dirty ? t('編集中') : t('保存済み')}
              </span>
            </>
          )}
        </span>
        {begun && (
          <>
            <button type="button" className="icon" aria-label={t('取り消す')} title={`${t('取り消す')} ${keys('⌘Z')}`} disabled={!store.canUndo} onClick={store.undo}>
              <Icon name="undo" />
            </button>
            <button type="button" className="icon" aria-label={t('やり直す')} title={`${t('やり直す')} ${keys('⇧⌘Z')}`} disabled={!store.canRedo} onClick={store.redo}>
              <Icon name="redo" />
            </button>
          </>
        )}
        {fresh && (
          <button type="button" className="btn" onClick={() => void leave()}>
            {t('キャンセル')}
          </button>
        )}
        {begun && (
          <button type="button" className="btn is-main" disabled={busy || (fresh && empty)} title={keys('⌘↩')} onClick={() => void finish()}>
            {fresh ? (desk.drawing?.source ? t('資料に追加') : t('原稿に挿入')) : t('完了')}
          </button>
        )}
      </header>
      {store.error && (
        <div className="banner is-warning" role="alert">
          <p>{store.error}</p>
        </div>
      )}
      {begun ? (
        <div className="studio">
          <div className="with-symbols" ref={symbols}>
            <div className="tools" role="toolbar" aria-label={t('ツール')} aria-orientation="vertical">
              {TOOLS.map((x) => {
                const on = tool === x.id && (x.id !== 'box' || shape === 'rect')
                return (
                  <button key={x.id} type="button" className={on ? 'is-on' : ''} aria-pressed={on} title={TOUCH ? undefined : `${t(x.name)} ${x.key.toUpperCase()}`} onClick={() => (x.id === 'box' ? choose('rect') : (setDrawer(false), setTool(x.id)))}>
                    <Icon name={x.icon} />
                    {t(x.name)}
                  </button>
                )
              })}
              <button type="button" className={drawer || /^(process|event|interval)$/.test(tool) || (tool === 'box' && shape !== 'rect') ? 'is-on' : ''} aria-haspopup="dialog" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>
                <Icon name="shapes" />
                {t('記号')}
              </button>
            </div>
            {drawer && <Symbols choose={choose} />}
          </div>
          <Board store={store} tool={tool} setTool={setTool} shape={shape} />
          <div className="inspector">
            <Props store={store} edit={edit} />
          </div>
        </div>
      ) : (
        <div className="begin">
          <h1>{t('図を作成')}</h1>
          <p className="quiet">{t('テンプレートを選んでください。あとから自由に編集できます。')}</p>
          <div className="figure-starts">
            {STARTS.map((s) => {
              const figure = s.make((w) => (getBookLang() === 'ja' ? w : inBook(w)))
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    if (figure.items.length) store.set(figure)
                    store.choose([])
                    setBegun(true)
                    if (!figure.items.length) choose('rect')
                  }}
                >
                  <span className="thumb">{figure.items.length ? <img alt="" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(toSvg(figure))}`} /> : <Icon name="plus" />}</span>
                  {t(s.name)}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
