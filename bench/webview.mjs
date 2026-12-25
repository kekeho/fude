// アプリと同じ WKWebView で、すべての操作を測る。先に `npm run build` をしておく。Mac だけ。
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeBook } from './book.mjs'
import { mark, serve, shown } from './serve.mjs'
const here = fileURLToPath(new URL('.', import.meta.url)), work = mkdtempSync(join(tmpdir(), 'fude-bench-'))
const server = await serve()
writeFileSync(join(work, 'book.json'), JSON.stringify(makeBook({ edition: true })))
execFileSync('swiftc', ['-O', '-o', join(work, 'web'), join(here, 'webview.swift')], { stdio: ['ignore', 'inherit', 'ignore'] })
const child = spawn(join(work, 'web'), [server.url, join(work, 'book.json'), process.argv[2] ?? join(here, 'ops.js')])
let out = ''; child.stdout.on('data', (d) => (out += d)); await new Promise((r) => child.on('close', r)); server.close(); rmSync(work, { recursive: true })
try { for (const [n, ms] of Object.entries(JSON.parse(out))) {
  console.log(`${mark(ms)} ${n}	${shown(ms)}`)
} } catch { console.log(out); process.exitCode = 1 }
