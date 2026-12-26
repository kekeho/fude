/** 画面で受け取ったファイル（撮った写真、ドロップやペーストの画像）を、本に入れられる形にする。 */

/** 長いほうの辺の画素数。手書きの字が読めて、同期や git の負担にならない大きさ。 */
const EDGE = 2600
const KEEP = /\.(pdf|svg|png|jpe?g|gif|webp)$/i
/** PDF に組めない形式。図にするときは PNG に直す。 */
const UNPRINTABLE = /\.(gif|webp|avif|bmp)$/

/** 選べる画像。HEIC などは、入れるときに直す。PDF も図として受け付ける。 */
export const PICTURES = 'image/svg+xml,image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif,application/pdf,.svg,.pdf'
/** ファイルを選ばせる。やめたら空。ボタンやキーを押した、その場で呼ぶこと。 */
export function choose(accept = PICTURES, multiple = false): Promise<File[]> {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept, multiple, hidden: true })
  document.body.append(input)
  return new Promise<File[]>((done) => {
    input.addEventListener('change', () => done([...(input.files ?? [])]))
    input.addEventListener('cancel', () => done([]))
    input.click()
  }).finally(() => input.remove())
}

export interface Ready {
  name: string
  data: Uint8Array
}

/** 日付の名前を付ける。ペーストした画像やカメラの写真は、どれも `image.png` のような名前で届く。 */
export const stamp = (now = new Date()) => {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`
}

/** 撮影場所や日時などの付加情報（Exif）が入った JPEG か。 */
export const hasExif = (data: Uint8Array) => {
  // 目印（FF xx）と長さが並ぶ。画像の中身（FF DA）の手前までを見る。
  for (let at = 2; at + 10 < data.length && data[at] === 0xff && data[at + 1] !== 0xda; at += 2 + data[at + 2] * 256 + data[at + 3])
    if (data[at + 1] === 0xe1 && String.fromCharCode(...data.subarray(at + 4, at + 8)) === 'Exif') return true
  return false
}

/**
 * HEIC と大きすぎる写真は JPEG に直す。付加情報の入った写真も書き直し、撮影場所を本に残さない。
 * ほかは、そのまま使う。
 */
export async function ready(file: File, prefix: string): Promise<Ready> {
  const named = /^(image|photo|img_?\d*)?\.\w+$/i.test(file.name) || !file.name
  const stem = named ? `${prefix}-${stamp()}` : file.name.replace(/\.[^.]*$/, '')
  const ext = /\.[^.]*$/.exec(file.name)?.[0].toLowerCase() ?? `.${file.type.split('/')[1]?.replace('svg+xml', 'svg') ?? 'png'}`
  const raw = async () => ({ name: stem + ext, data: new Uint8Array(await file.arrayBuffer()) })
  const print = prefix === 'figure' && UNPRINTABLE.test(ext)
  if (/\.(pdf|svg|gif)$/.test(ext) && !print) return raw()
  const picture = await createImageBitmap(file)
  const scale = Math.min(1, EDGE / Math.max(picture.width, picture.height))
  if (scale === 1 && KEEP.test(ext) && !print) {
    const same = await raw()
    if (!hasExif(same.data)) return same
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(picture.width * scale)
  canvas.height = Math.round(picture.height * scale)
  const paint = canvas.getContext('2d')!
  if (!print) {
    paint.fillStyle = '#fff'
    paint.fillRect(0, 0, canvas.width, canvas.height)
  }
  paint.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  const blob = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error(file.name))), print ? 'image/png' : 'image/jpeg', 0.86))
  return { name: `${stem}.${print ? 'png' : 'jpg'}`, data: new Uint8Array(await blob.arrayBuffer()) }
}

/** ドロップやペーストに入っている、画像と PDF。 */
export const pictures = (from: DataTransfer | null, pdf = false): File[] => [...(from?.files ?? [])].filter((f) => f.type.startsWith('image/') || (pdf && f.type === 'application/pdf'))
