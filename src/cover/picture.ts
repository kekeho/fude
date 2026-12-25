/** 表紙に置く画像。ファイルを1つで済ませるため、SVG の中に入れる。 */
import { hasExif } from '../platform/files'
import { node, type SvgNode } from './svg'

/** 長い辺の画素数。A4 の全面で 300dpi に足りる。 */
const PIXELS = 3500

export const isSvg = (f: File) => f.type === 'image/svg+xml' || /\.svg$/i.test(f.name)

/** 大きすぎる写真は縮めて、表紙のファイルが重くならないようにする。付加情報の入った写真は書き直し、撮影場所を残さず、向きも正す。 */
export async function picture(f: File): Promise<{ url: string; width: number; height: number }> {
  const image = await createImageBitmap(f)
  const { width, height } = image
  const k = Math.min(1, PIXELS / Math.max(width, height))
  if (k === 1 && /png|jpeg/.test(f.type) && f.size < 6e6 && !hasExif(new Uint8Array(await f.arrayBuffer()))) {
    const url = await new Promise<string>((done, no) => {
      const r = new FileReader()
      r.onload = () => done(r.result as string)
      r.onerror = () => no(r.error)
      r.readAsDataURL(f)
    })
    return { url, width, height }
  }
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = [Math.round(width * k), Math.round(height * k)]
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return { url: canvas.toDataURL(/jpeg|hei[cf]/.test(f.type) ? 'image/jpeg' : 'image/png', 0.92), width, height }
}

/** ページの全体を覆う置き方。縦横の比が違えば、はみ出した分を切る。 */
export const FULL = { x: 0, y: 0, preserveAspectRatio: 'xMidYMid slice', transform: undefined } as const
/** 1枚の画像を、ページの全体に敷く。 */
export const spread = (url: string, page: { width: number; height: number }): SvgNode => node('image', { ...FULL, width: page.width, height: page.height, href: url })
