import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { between, mergeLines, toRect, type Box } from '../evidence/geometry'
import type { Pdf } from '../evidence/pdf'
import { doiIn, entryFor, fold, printedPage, searchPages, type Folded, type PdfHit } from '../evidence/search'
import { shortCite } from '../qmd/bib'
import { plainTex, summary } from '../qmd/bibfile'
import type { Evidence, Place, Rect, Target } from '../sidecar/types'
import { composing, useDesk, useKey, useStored } from './hooks'
import { Icon } from './icons'
import { fileName } from '../evidence/name'
import { IndexList, type Indexing } from './IndexPane'
import { BackPage } from './BackPage'
import { References, type Citing } from './References'
import { pictures, ready } from '../platform/files'
import { TOUCH } from '../platform/screen'
import { t } from '../i18n'

export interface Opened {
  source: string
  /** 開いたら見せる根拠。 */
  show: string | null
  /** 開いたら探す言葉と、見せるページ。 */
  find?: { query: string; page: number }
}

/** 資料。原稿の文を選んでから、ここで根拠になる文や領域を選ぶ。 */
export function SourcesPane({
  linking,
  linked,
  opened,
  setOpened,
  cite,
  index,
  refFocus,
  placeOnCanvas,
}: {
  linking: Place | null
  linked: () => void
  opened: Opened | null
  setOpened: (o: Opened | null) => void
  cite: (c: Citing) => void
  index: (e: Indexing) => void
  refFocus?: { key?: string; at: number } | null
  placeOnCanvas?: (source: string) => void
}) {
  const desk = useDesk()
  const { project } = desk
  const [files, setFiles] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  const [area, setArea] = useState(false)
  const [target, setTarget] = useState<Target | null>(null)
  const [over, setOver] = useState(false)
  const [tab, setTab] = useStored<'files' | 'refs' | 'index'>('sources-tab', 'files')
  useEffect(() => {
    if (!refFocus) return
    setTab('refs')
    setOpened(null)
  }, [refFocus])

  const all = project.order.flatMap((path) => project.chapter(path).sidecar.evidence.map((e) => ({ path, e })))
  const load = useCallback(() => project.backend.listSources().then(setFiles, (e) => setError(String(e))), [project])
  useEffect(() => void load(), [load])
  // 描き終えた図は、続けて根拠を選べるように開く。
  useEffect(() => {
    const source = desk.newSource
    if (!source) return
    desk.newSource = null
    void load()
    setTab('files')
    setOpened({ source, show: null })
  }, [desk.newSource])
  const [own, setOwn] = useState(false)
  useEffect(() => {
    let live = true
    setOwn(false)
    if (opened) void desk.isOwnDrawing(opened.source).then((yes) => live && setOwn(yes))
    return () => void (live = false)
  }, [desk, opened?.source])
  useEffect(() => setTarget(null), [opened?.source, area])

  const add = async () => {
    setError('')
    try {
      const added = await project.backend.importSources()
      await load()
      if (added.length === 1) setOpened({ source: added[0], show: null })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  /** 撮った写真、ドロップやペーストした画像。1つだけなら、続けて根拠を選べるように開く。 */
  const take = async (files: File[]) => {
    if (!files.length) return
    setError('')
    try {
      const added: string[] = []
      for (const file of files) {
        const { name, data } = await ready(file, t('メモ|ファイル名'))
        added.push(await project.backend.addFile('sources', name, data))
      }
      await load()
      if (added.length === 1) setOpened({ source: added[0], show: null })
    } catch (e) {
      setError(t('画像を追加できません: {why}', { why: e instanceof Error ? e.message : String(e) }))
    }
  }
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || (e.target as HTMLElement).closest?.('.manuscript, input, textarea')) return
      const files = pictures(e.clipboardData, true)
      if (files.length) (e.preventDefault(), void take(files))
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })
  const drop = {
    onDragOver: (e: React.DragEvent) => e.dataTransfer.types.includes('Files') && (e.preventDefault(), setOver(true)),
    onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
    onDrop: (e: React.DragEvent) => {
      setOver(false)
      const files = pictures(e.dataTransfer, true)
      if (files.length) (e.preventDefault(), void take(files))
    },
  }
  const link = (to = target) => {
    if (!linking || !to || !opened) return
    const e = project.addEvidence(desk.path, linking, { source: opened.source, target: to })
    desk.pin('evidence', e)
    getSelection()?.removeAllRanges()
    setTarget(null)
    setOpened({ source: opened.source, show: e.id })
    linked()
  }

  useKey((e) => {
    if (e.key !== 'Enter' || !linking || !target || !opened || (e.target as HTMLElement).closest?.('input, textarea, button')) return
    e.preventDefault()
    link()
  }, true)

  const tabs = (
    <span className="seg" role="tablist" aria-label={t('資料の種類')}>
      {(['files', 'refs', 'index'] as const).map((id) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-on' : ''} onClick={() => setTab(id)}>
          {{ files: t('ファイル'), refs: t('文献|一覧'), index: t('索引') }[id]}
        </button>
      ))}
    </span>
  )
  if (!opened && tab === 'index' && !linking) {
    return (
      <section className="pane" aria-label={t('資料')}>
        <header>{tabs}</header>
        <div className="body">
          <IndexList edit={index} />
        </div>
      </section>
    )
  }
  if (!opened && tab === 'refs' && !linking) {
    return (
      <section className="pane" aria-label={t('資料')}>
        <header>
          {tabs}
          <button type="button" className="btn is-small" style={{ marginLeft: 'auto' }} onClick={() => cite({ query: '', insert: false })}>
            {t('文献を追加…')}
          </button>
        </header>
        <div className="body">
          {project.references.length > 0 && <BackPage kind="references" />}
          <References add={cite} focusKey={refFocus} />
        </div>
      </section>
    )
  }
  if (!opened) {
    return (
      <section className={`pane${over ? ' is-over' : ''}`} aria-label={t('資料')} {...drop}>
        <header>
          {linking ? <h2>{t('資料')}</h2> : tabs}
          <button type="button" className="btn is-small" style={{ marginLeft: 'auto' }} title={t('fude で図を描いて、資料に加える')} onClick={() => void desk.drawSource()}>
            {t('図を描く')}
          </button>
          {TOUCH || project.backend.kind === 'web' ? (
            // iPhone と iPad では、写真を撮る、写真から選ぶ、ファイルから選ぶ、の3つが出る。
            <label className="btn is-small">
              {TOUCH && <Icon name="camera" />}
              {TOUCH ? t('写真やファイルを追加') : t('ファイルを追加')}
              <input
                type="file"
                hidden
                accept="image/*,application/pdf"
                multiple
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])]
                  e.target.value = ''
                  void take(files)
                }}
              />
            </label>
          ) : (
            <button type="button" className="btn is-small" onClick={() => void add()}>
              {t('ファイルを追加')}
            </button>
          )}
        </header>
        <div className="body">
          {error && <p className="alert" role="alert">{error}</p>}
          {files?.length === 0 && <p className="empty">{TOUCH ? t('紙のメモは、写真に撮って追加できます。追加した PDF や画像は、本のフォルダの sources に保存されます。') : t('PDF や画像は、ここにドロップするか、ペーストしても追加できます。本のフォルダの sources に保存されます。')}</p>}
          {files?.some((f) => /\.pdf$/i.test(f)) && <SearchAll files={files.filter((f) => /\.pdf$/i.test(f))} open={(source, query, page) => setOpened({ source, show: null, find: { query, page } })} />}
          <ul className="sources">
            {files?.map((f) => {
              const count = all.filter((x) => x.e.source === f).length
              return (
                <li key={f}>
                  <button type="button" onClick={() => setOpened({ source: f, show: null })}>
                    <Icon name={/\.pdf$/i.test(f) ? 'doc' : 'image'} />
                    <span>{f.replace(/^sources\//, '')}</span>
                    {count > 0 && <span className="count">{t('根拠 {n}件', { n: count })}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </section>
    )
  }

  const here = all.filter((x) => x.e.source === opened.source)
  return (
    <section className="pane" aria-label={t('資料')}>
      <header>
        <button type="button" className="btn" onClick={() => setOpened(null)}>
          {t('← 一覧')}
        </button>
        <h2 style={{ marginRight: 'auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fileName(opened.source)}</h2>
        {own && (
          <button type="button" className="btn is-small" onClick={() => void desk.drawSource(opened.source)}>
            {t('図を編集')}
          </button>
        )}
        {linking && !/\.pdf$/i.test(opened.source) && (
          <button type="button" className="btn is-small" onClick={() => link({ kind: 'area', page: 1, rect: [0, 0, 1, 1] })}>
            {t('画像全体を根拠にする')}
          </button>
        )}
        {/\.pdf$/i.test(opened.source) && (
          <button type="button" className={`btn is-small${area ? ' is-on' : ''}`} aria-pressed={area} title={t('図や表をドラッグで囲む')} onClick={() => setArea(!area)}>
            {t('範囲を選択')}
          </button>
        )}
        {placeOnCanvas && (
          <button type="button" className="btn is-small" title={t('キャンバスに置く')} onClick={() => placeOnCanvas(opened.source)}>
            <Icon name="canvas" />
            {t('キャンバスに置く')}
          </button>
        )}
      </header>
      <Viewer
        key={`${opened.source}#${desk.stampOf(opened.source)}`}
        source={opened.source}
        show={opened.show}
        find={opened.find}
        cite={cite}
        area={area || !/\.pdf$/i.test(opened.source)}
        marks={here}
        target={target}
        setTarget={setTarget}
        link={linking && target ? () => link() : null}
        openMark={(x) => {
          setOpened({ ...opened, show: x.e.id })
          desk.reveal(x.path, x.e)
        }}
      />
    </section>
  )
}

interface ViewerProps {
  source: string
  show: string | null
  find?: Opened['find']
  cite: (c: Citing) => void
  area: boolean
  marks: { path: string; e: Evidence }[]
  target: Target | null
  setTarget: (t: Target | null) => void
  /** 選んだ所を根拠にする。結ぶ文がなければ null。 */
  link: (() => void) | null
  openMark: (m: { path: string; e: Evidence }) => void
}

function Viewer(props: ViewerProps) {
  const { source, show, area, marks, setTarget } = props
  const desk = useDesk()
  const box = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<Pdf | null>(null)
  const [pages, setPages] = useState<{ width: number; height: number }[]>([])
  const [image, setImage] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [base, setWidth] = useState(0)
  const [zoom, setZoom] = useStored('pdf-zoom', 1)
  const width = Math.round(base * zoom)
  const [now, setNow] = useState(1)
  const [first, setFirst] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [asking, setAsking] = useState(!!props.find)
  const isPdf = /\.pdf$/i.test(source)

  useEffect(() => {
    let live = true
    let opened: Pdf | null = null
    let url: string | null = null
    void (async () => {
      const bytes = await desk.project.backend.readBytes(source)
      if (!isPdf) {
        const type = /\.svg$/i.test(source) ? 'image/svg+xml' : /\.png$/i.test(source) ? 'image/png' : 'image/jpeg'
        url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
        const img = new Image()
        img.src = url
        await img.decode()
        if (live) {
          setImage(url)
          setPages([{ width: img.naturalWidth || 800, height: img.naturalHeight || 600 }])
        }
        return
      }
      const { openPdf } = await import('../evidence/pdf')
      opened = await openPdf(bytes)
      const sizes = []
      for (let i = 1; i <= opened.numPages; i++) {
        const v = (await opened.getPage(i)).getViewport({ scale: 1 })
        sizes.push({ width: v.width, height: v.height })
      }
      if (!live) return
      setPdf(opened)
      setPages(sizes)
      const { pageTexts } = await import('../evidence/pdf')
      const text = (await pageTexts(opened, 1, Math.min(2, opened.numPages))).join('\n')
      const info = (await opened.getMetadata().catch(() => null))?.info as { Title?: string } | undefined
      if (!live) return
      setFirst(text)
      setTitle(info?.Title?.trim() ?? '')
    })().catch((e) => live && setError(t('開けません: {why}', { why: e instanceof Error ? e.message : String(e) })))
    return () => {
      live = false
      void opened?.loadingTask.destroy()
      if (url) URL.revokeObjectURL(url)
    }
  }, [desk, source, isPdf])

  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)))
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  // ───── 拡大とページ ─────
  /** 大きさを変えても、画面の真ん中に見えている所を動かさない。 */
  const middle = useRef<{ x: number; y: number } | null>(null)
  const scale = (next: number) => {
    const el = box.current!
    middle.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight }
    setZoom(Math.round(Math.max(0.5, Math.min(4, next)) * 100) / 100)
  }
  const scaleRef = useRef(scale)
  scaleRef.current = scale
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  useLayoutEffect(() => {
    const el = box.current!
    if (!middle.current) return
    el.scrollLeft = middle.current.x * el.scrollWidth - el.clientWidth / 2
    el.scrollTop = middle.current.y * el.scrollHeight - el.clientHeight / 2
    middle.current = null
  }, [width])
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      scaleRef.current(zoomRef.current * Math.exp(-e.deltaY * 0.01))
    }
    const scroll = () => {
      const at = el.getBoundingClientRect().top + el.clientHeight * 0.4
      const page = [...el.querySelectorAll<HTMLElement>('[data-page]')].findLast((p) => p.getBoundingClientRect().top <= at)
      if (page) setNow(Number(page.dataset.page))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('scroll', scroll, { passive: true })
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('scroll', scroll)
    }
  }, [])
  const goPage = (n: number) => box.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ block: 'start' })

  // ───── 探す ─────
  const [query, setQuery] = useState(props.find?.query ?? '')
  const [texts, setTexts] = useState<{ raw: string[]; pages: Folded[] } | null>(null)
  const [at, setAt] = useState(0)
  useEffect(() => {
    if (!props.find) return
    setQuery(props.find.query)
    setAsking(true)
  }, [props.find])
  useEffect(() => {
    if (!asking || !pdf || texts) return
    let live = true
    void import('../evidence/pdf').then(({ pageTexts }) => pageTexts(pdf)).then((raw) => live && setTexts({ raw, pages: raw.map(fold) }), () => {})
    return () => void (live = false)
  }, [asking, pdf, texts])
  const hits = useMemo(() => (asking && texts && query.trim() ? searchPages(texts.pages, texts.raw, query) : []), [asking, texts, query])
  useEffect(() => {
    if (!hits.length) return
    const from = props.find?.query === query ? props.find.page : now
    setAt(Math.max(0, hits.findIndex((h) => h.page >= from)))
  }, [hits])
  const hit = hits[at] as PdfHit | undefined
  // 見つけたページまで送り、描けたら、その言葉を見える所に出す。
  useEffect(() => {
    if (!hit) return
    const page = box.current?.querySelector<HTMLElement>(`[data-page="${hit.page}"]`)
    if (!page) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout>
    const see = () => {
      const range = page.dataset.drawn && rangeOf(page.querySelector('.textLayer')!, hit)
      if (range) {
        const r = range.getBoundingClientRect()
        const b = box.current!.getBoundingClientRect()
        if (r.top < b.top + 60 || r.bottom > b.bottom - 40) box.current!.scrollTop += r.top - b.top - b.height * 0.35
        if (r.left < b.left || r.right > b.right) box.current!.scrollLeft += r.left - b.left - 40
      } else if (tries++ === 0) page.scrollIntoView({ block: 'start' })
      if (!range && tries < 40) timer = setTimeout(see, 80)
    }
    see()
    return () => clearTimeout(timer)
  }, [hit, pages.length > 0])
  const [drawn, setDrawn] = useState(0)
  useEffect(() => {
    if (!CSS.highlights) return
    const mark = (list: PdfHit[]) =>
      new Highlight(
        ...list.flatMap((h) => {
          const layer = box.current?.querySelector(`[data-page="${h.page}"][data-drawn] .textLayer`)
          const range = layer && rangeOf(layer, h)
          return range ? [range] : []
        }),
      )
    CSS.highlights.set('pdf-found', mark(hits.slice(0, 300)))
    const current = mark(hit ? [hit] : [])
    current.priority = 1
    CSS.highlights.set('pdf-now', current)
    return () => ['pdf-found', 'pdf-now'].forEach((n) => CSS.highlights.delete(n))
  }, [hits, hit, drawn])
  const step = (by: 1 | -1) => hits.length && setAt((at + by + hits.length) % hits.length)

  // ───── 引用 ─────
  const { references } = desk.project
  const entry = useMemo(() => (first === null ? null : entryFor(source, first, references)), [first, source, desk.project.bib])
  const quote = () => {
    if (!entry) return props.cite({ query: doiIn(first ?? '') ?? (/^(untitled|microsoft word|.*\.(docx?|tex|dvi|ps))/i.test(title) ? '' : title), insert: true })
    const page = printedPage(entry, now, pages.length)
    desk.cite(entry.key, page === null ? '' : `p. ${page}`)
  }

  // 見せる根拠のところまで送る。
  const ready = pages.length > 0 && width > 0
  useEffect(() => {
    if (!ready || !show) return
    requestAnimationFrame(() => box.current?.querySelector(`[data-mark="${show}"]`)?.scrollIntoView({ block: 'center' }))
  }, [ready, show])

  // PDF の文字を選んだら、その文と場所を候補にする。
  useEffect(() => {
    if (area) return
    const onUp = () => {
      const selection = getSelection()
      if (!selection || selection.isCollapsed || !box.current?.contains(selection.anchorNode)) return
      const range = selection.getRangeAt(0)
      const start = range.startContainer.parentElement?.closest<HTMLElement>('[data-page]')
      if (!start) return
      const page = start.getBoundingClientRect()
      const layer = start.querySelector('.textLayer')!
      const inPage = range.cloneRange()
      if (!start.contains(range.endContainer)) inPage.setEnd(layer, layer.childNodes.length)
      const exact = inPage.toString().replace(/\s+/g, ' ').trim()
      const rects = mergeLines([...inPage.getClientRects()].map((r) => toRect(r, page)))
      if (!exact || !rects.length) return
      const before = document.createRange()
      before.selectNodeContents(layer)
      before.setEnd(inPage.startContainer, inPage.startOffset)
      const after = document.createRange()
      after.selectNodeContents(layer)
      after.setStart(inPage.endContainer, inPage.endOffset)
      const quote = { exact, prefix: before.toString().slice(-24), suffix: after.toString().slice(0, 24) }
      setTarget({ kind: 'text', page: Number(start.dataset.page), quote, rects })
    }
    document.addEventListener('mouseup', onUp)
    // 指で選ぶときは、つまみを動かし終えたところで決める。
    let timer: ReturnType<typeof setTimeout>
    const settle = () => (clearTimeout(timer), (timer = setTimeout(onUp, 350)))
    if (TOUCH) document.addEventListener('selectionchange', settle)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('selectionchange', settle)
    }
  }, [area, setTarget])

  return (
    <>
      {isPdf && pages.length > 0 && (
        <div className="viewer-tools" role="toolbar" aria-label={t('PDF の表示')}>
          <label className="page-no num">
            <input
              type="text"
              inputMode="numeric"
              aria-label={t('ページ番号')}
              key={now}
              defaultValue={now}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.stopPropagation()
                goPage(Math.max(1, Math.min(pages.length, Number(e.currentTarget.value.normalize('NFKC')) || 1)))
              }}
            />
            / {pages.length}
          </label>
          <button type="button" className="icon is-small" aria-label={t('縮小')} onClick={() => scale(zoom / 1.25)}>
            −
          </button>
          <button type="button" className="btn is-small num" title={t('幅に合わせる')} onClick={() => scale(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" className="icon is-small" aria-label={t('拡大')} onClick={() => scale(zoom * 1.25)}>
            <Icon name="plus" />
          </button>
          <button type="button" className={`icon is-small${asking ? ' is-on' : ''}`} aria-label={t('PDF 内を検索')} title={t('PDF 内を検索')} aria-pressed={asking} onClick={() => setAsking(!asking)}>
            <Icon name="search" />
          </button>
          {first !== null && (
            <button type="button" className="btn is-small cite-this" title={entry ? plainTex(summary(entry).title) : t('この PDF の文献を検索して登録します')} onClick={quote}>
              <Icon name="at" />
              {entry ? t('{name} を引用', { name: shortCite({ ...summary(entry), author: plainTex(summary(entry).author) }) }) : t('文献を追加…')}
            </button>
          )}
        </div>
      )}
      {asking && isPdf && (
        <div className="viewer-find">
          <input
            type="text"
            aria-label={t('PDF 内を検索')}
            placeholder={t('PDF 内を検索')}
            autoFocus
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (composing(e)) return
              if (e.key === 'Enter') step(e.shiftKey ? -1 : 1)
              else if (e.key === 'Escape') setAsking(false)
              else return
              e.preventDefault()
              e.stopPropagation()
            }}
          />
          <span className="count num" role="status">
            {query.trim() && (!texts ? t('検索中…') : hits.length ? `${at + 1}/${hits.length}` : t('見つかりません'))}
          </span>
          <button type="button" className="icon is-small" aria-label={t('前へ')} onClick={() => step(-1)}>
            <Icon name="up" />
          </button>
          <button type="button" className="icon is-small" aria-label={t('次へ')} onClick={() => step(1)}>
            <Icon name="dn" />
          </button>
          <button type="button" className="icon is-small" aria-label={t('検索を閉じる')} onClick={() => setAsking(false)}>
            <Icon name="x" />
          </button>
        </div>
      )}
    <div className="body viewer" ref={box}>
      {error && <p className="alert" role="alert">{error}</p>}
      {!error && !pages.length && <p className="empty">{t('読み込み中…')}</p>}
      {width > 0 &&
        pages.map((size, i) => (
          <Page key={i} {...props} number={i + 1} width={width} height={(width * size.height) / size.width} pdf={pdf} image={image} marks={marks.filter((m) => m.e.target.page === i + 1)} drawn={() => setDrawn((n) => n + 1)} />
        ))}
    </div>
    </>
  )
}

/** 文字の層の中の、`from` 文字目から `to` 文字目まで。 */
function rangeOf(layer: Element, { from, to }: { from: number; to: number }): Range | null {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let seen = 0
  let begun = false
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (!begun && seen + node.length > from) {
      range.setStart(node, from - seen)
      begun = true
    }
    if (begun && seen + node.length >= to) {
      range.setEnd(node, to - seen)
      return range
    }
    seen += node.length
  }
  return null
}

/** すべての PDF の中を探す。読んだ文字は、fude を閉じるまで覚えておく。 */
const library = new Map<string, { raw: string[]; pages: Folded[] }>()
function SearchAll({ files, open }: { files: string[]; open: (source: string, query: string, page: number) => void }) {
  const { project } = useDesk()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; list: { source: string; hits: PdfHit[] }[]; left: number } | null>(null)
  const run = useRef(0)
  const search = async () => {
    const id = ++run.current
    const q = query.trim()
    if (!q) return setFound(null)
    const list: { source: string; hits: PdfHit[] }[] = []
    setFound({ query: q, list, left: files.length })
    const { openPdf, pageTexts } = await import('../evidence/pdf')
    for (const [i, source] of files.entries()) {
      const key = `${project.info.path}/${source}`
      try {
        if (!library.has(key)) {
          const pdf = await openPdf(await project.backend.readBytes(source))
          const raw = await pageTexts(pdf)
          void pdf.loadingTask.destroy()
          library.set(key, { raw, pages: raw.map(fold) })
        }
        const { raw, pages } = library.get(key)!
        const hits = searchPages(pages, raw, q, 60)
        if (hits.length) list.push({ source, hits })
      } catch {
        // 読めない PDF は飛ばす。
      }
      if (id !== run.current) return
      setFound({ query: q, list: [...list], left: files.length - i - 1 })
    }
  }
  return (
    <div className="search-all">
      <form
        className="ref-find"
        role="search"
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <Icon name="search" />
        <input type="text" aria-label={t('すべての PDF を検索')} placeholder={t('すべての PDF を検索')} spellCheck={false} enterKeyHint="search" value={query} onChange={(e) => (setQuery(e.target.value), e.target.value.trim() || (run.current++, setFound(null)))} />
        {found && found.left > 0 && <span className="count num">{t('残り {n}', { n: found.left })}</span>}
      </form>
      {found && (
        <div role="list" aria-label={t('検索結果')} className="pdf-hits">
          {!found.left && !found.list.length && <p className="empty">{t('見つかりません。')}</p>}
          {found.list.map(({ source, hits }) => (
            <div key={source}>
              <div className="group">
                <span className="name">{fileName(source)}</span>
                <span className="num">{hits.length}</span>
              </div>
              {hits.slice(0, 20).map((h, i) => (
                <button key={i} type="button" role="listitem" onClick={() => open(source, found.query, h.page)}>
                  <small className="num">{t('{page}ページ', { page: h.page })}</small> {h.before}
                  <mark>{h.match}</mark>
                  {h.after}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Page({ number, width, height, pdf, image, area, marks, show, target, setTarget, link, openMark, drawn }: ViewerProps & { number: number; width: number; height: number; pdf: Pdf | null; image: string | null; drawn: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [drag, setDrag] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null)

  useEffect(() => {
    const observer = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '900px' })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!pdf || !near) return
    let live = true
    let stop = () => {}
    box.current?.removeAttribute('data-drawn')
    void (async () => {
      const [{ drawPage }, page] = await Promise.all([import('../evidence/pdf'), pdf.getPage(number)])
      if (!live || !canvas.current || !layer.current) return
      const drawing = drawPage(page, canvas.current, layer.current, width)
      stop = drawing.cancel
      await drawing.done
      box.current?.setAttribute('data-drawn', 'true')
      drawn()
    })().catch((e: { name?: string }) => e?.name !== 'RenderingCancelledException' && e?.name !== 'AbortException' && live && console.error(e))
    return () => {
      live = false
      stop()
    }
  }, [pdf, near, number, width])

  const pageBox = (): Box => box.current!.getBoundingClientRect()
  const style = ([x, y, w, h]: Rect) => ({ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` })
  const rects = (t: Target) => (t.kind === 'area' ? [t.rect] : t.rects)
  const draft = drag ? toRect(between(drag.a, drag.b), pageBox()) : target?.kind === 'area' && target.page === number ? target.rect : null
  const last = target?.page === number ? rects(target).at(-1) : undefined

  return (
    <div
      ref={box}
      data-page={number}
      className={`sheet-page${area ? ' is-area' : ''}`}
      style={{ width, height }}
      onPointerDown={(e) => {
        if (!area || (e.target as HTMLElement).closest('.mark')) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        const p = { x: e.clientX, y: e.clientY }
        setDrag({ a: p, b: p })
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, b: { x: e.clientX, y: e.clientY } })}
      onPointerUp={() => {
        if (!drag) return
        const rect = toRect(between(drag.a, drag.b), pageBox())
        setDrag(null)
        setTarget(rect[2] > 0.01 && rect[3] > 0.005 ? { kind: 'area', page: number, rect } : null)
      }}
    >
      {image ? <img src={image} alt="" draggable={false} /> : <canvas ref={canvas} />}
      <div ref={layer} className="textLayer" />
      {marks.flatMap((m) =>
        rects(m.e.target).map((r, i) => (
          <button
            key={`${m.e.id}${i}`}
            type="button"
            aria-label={t('原稿の該当箇所を表示')}
            data-mark={m.e.id}
            className={`mark${m.e.target.kind === 'area' ? ' is-area' : ''}${m.e.id === show ? ' is-on' : ''}`}
            style={style(r)}
            onClick={() => openMark(m)}
          />
        )),
      )}
      {draft && <div className="mark is-draft" style={style(draft)} />}
      {link && !drag && last && (
        <button type="button" className="btn is-main here" style={{ left: `${Math.min(last[0] * 100, 62)}%`, top: `calc(${(last[1] + last[3]) * 100}% + 6px)` }} onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()} onClick={link}>
          {t('根拠として設定')}
          <span className="key">↩</span>
        </button>
      )}
    </div>
  )
}
