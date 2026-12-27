import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type Pdf = pdfjs.PDFDocumentProxy
export type PdfPage = pdfjs.PDFPageProxy

export const openPdf = (data: Uint8Array): Promise<Pdf> =>
  pdfjs.getDocument({ data, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/' }).promise

/** ページを描き、文字を選べる透明な層を重ねる。やめるための関数を返す。 */
export function drawPage(page: PdfPage, canvas: HTMLCanvasElement, layer: HTMLElement, width: number): { done: Promise<void>; cancel: () => void } {
  const scale = width / page.getViewport({ scale: 1 }).width
  const viewport = page.getViewport({ scale })
  const ratio = Math.min(devicePixelRatio || 1, 3)
  canvas.width = Math.floor(viewport.width * ratio)
  canvas.height = Math.floor(viewport.height * ratio)
  const render = page.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] })
  layer.replaceChildren()
  layer.style.setProperty('--total-scale-factor', String(scale))
  layer.style.setProperty('--scale-factor', String(scale))
  const text = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport })
  const done = Promise.all([render.promise, text.render()]).then(() => {
    const end = document.createElement('div')
    end.className = 'endOfContent'
    layer.append(end)
  })
  return {
    done,
    cancel: () => {
      render.cancel()
      text.cancel()
      done.catch(() => {})
    },
  }
}

/** ページごとの文字。透明な文字の層と同じ順、同じ文字にする。 */
export async function pageTexts(pdf: Pdf, from = 1, to = pdf.numPages): Promise<string[]> {
  const out: string[] = []
  for (let i = from; i <= to; i++) {
    const { items } = await (await pdf.getPage(i)).getTextContent()
    out.push(items.map((x) => ('str' in x ? x.str : '')).join(''))
  }
  return out
}

/** PDF の1ページ目を PNG 画像にする（図の画面表示や EPUB・Web・Word 書き出し用）。 */
export async function renderPdfToPng(data: Uint8Array, scale = 2): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null
  try {
    const pdf = await openPdf(data.slice())
    try {
      const page = await pdf.getPage(1)
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))
      await page.render({ canvas, viewport }).promise
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null
    } finally {
      await pdf.cleanup()
    }
  } catch {
    return null
  }
}
