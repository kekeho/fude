// アプリと同じ WKWebView で、すべての操作を測る。先に `npm run build` をしておく。Mac だけ。
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeBook } from './book.mjs'
const DIST = process.env.DIST ?? new URL('../dist/', import.meta.url).pathname, here = new URL('.', import.meta.url).pathname, work = mkdtempSync(join(tmpdir(), 'fude-bench-'))
const T = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', woff2: 'font/woff2' }
const server = http.createServer((q, r) => { try { const f = DIST + (q.url === '/' ? 'index.html' : q.url.split('?')[0].slice(1)); r.writeHead(200, { 'content-type': T[f.split('.').pop()] ?? 'application/octet-stream' }); r.end(readFileSync(f)) } catch { r.end() } }).listen(0)
writeFileSync(join(work, 'book.json'), JSON.stringify(makeBook({ edition: true })))
execFileSync('swiftc', ['-O', '-o', join(work, 'web'), join(here, 'webview.swift')], { stdio: ['ignore', 'inherit', 'ignore'] })
const child = spawn(join(work, 'web'), [`http://localhost:${server.address().port}/`, join(work, 'book.json'), process.argv[2] ?? join(here, 'ops.js')])
let out = ''; child.stdout.on('data', (d) => (out += d)); await new Promise((r) => child.on('close', r)); server.close(); rmSync(work, { recursive: true })
try { for (const [n, ms] of Object.entries(JSON.parse(out))) {
  // 4秒待っても出なければ、遅いのではなく、壊れている。
  if (ms >= 4000) process.exitCode = 1
  console.log(`${ms > 100 ? '✗' : ms > 50 ? '△' : '○'} ${n}\t${ms}`)
} } catch { console.log(out); process.exitCode = 1 }
