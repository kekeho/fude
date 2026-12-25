#!/bin/sh
# 製品ページの試用版を作り直す（site/demo/）。開く本は、日本語が site/book.js、英語が site/book-en.js。
set -e
cd "$(dirname "$0")/.."
npx vite build --config vite.site.config.ts
find site/demo -name '*.ttf' -delete -o -name '*.woff' -delete
cp site/book.js site/book-en.js site/demo/
mkdir -p site/demo/en
cp site/book-en/sources/* site/demo/en/
# ブラウザでは表紙の文字の形を作れないので、表紙の入り口は出さない。
node -e "
const fs = require('fs'), dir = 'site/demo/', html = fs.readFileSync(dir + 'index.html', 'utf8')
const page = (book) => html.replace('<script type=\"module\"', '<style>.cover-row { display: none !important }</style>\n    <script src=\"./' + book + '\"></script>\n    <script type=\"module\"')
fs.writeFileSync(dir + 'index.html', page('book.js'))
fs.writeFileSync(dir + 'en.html', page('book-en.js').replace('lang=\"ja\"', 'lang=\"en\"'))
"
