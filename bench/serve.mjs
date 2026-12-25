// 組み立てた画面を配る。この Mac の中からだけ開けて、`dist` の外のファイルは返さない。
import { readFileSync, realpathSync } from 'node:fs'
import http from 'node:http'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
const T = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', wasm: 'application/wasm', woff2: 'font/woff2' }
export async function serve(dist = process.env.DIST ?? fileURLToPath(new URL('../dist/', import.meta.url))) {
  const root = realpathSync(dist)
  const server = http.createServer((q, r) => {
    let path
    try { path = decodeURIComponent(q.url.split('?')[0]) } catch { return r.writeHead(400).end() }
    try {
      const file = realpathSync(resolve(root, '.' + (path === '/' ? '/index.html' : path)))
      if (!file.startsWith(root + sep)) return r.writeHead(403).end()
      const body = readFileSync(file)
      r.writeHead(200, { 'content-type': T[file.split('.').pop()] ?? 'application/octet-stream' }).end(body)
    } catch { r.writeHead(404).end() }
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }
}
/** 1つの操作の結果。待っても出なかったもの（null）は、遅いのではなく壊れているので、終わりの番号を 1 にする。 */
export function mark(ms) {
  if (ms === null) process.exitCode = 1
  return ms === null || ms > 100 ? '✗' : ms > 50 ? '△' : '○'
}
export const shown = (ms) => ms ?? '出なかった'
