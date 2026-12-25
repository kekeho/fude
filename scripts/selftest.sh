#!/bin/sh
# 実際の Mac アプリ（開発ビルド）で、付属のマニュアルの写しを使って通しで確かめる。
# 先に `npm run dev` を動かしておく。`sh scripts/selftest.sh dist` なら、配布版と同じ組み方で確かめる（dev は要らない）。Quarto と TeX が要る。落ちたものがあれば、終わりの番号が 1 になる。
set -e
cd "$(dirname "$0")/.."
if [ "$1" = dist ]; then
  # 配布版と同じように、画面をアプリの中に組み込んで（tauri://）確かめる。
  CARGO_PROFILE_DEV_DEBUG=0 npx tauri build --debug --no-bundle --config '{"identifier":"local.fude.trial"}' 2>&1 | tail -1
else
  curl -fs http://localhost:5178/ >/dev/null || { echo "npm run dev を動かしてください"; exit 1; }
  (cd src-tauri && TAURI_CONFIG='{"identifier":"local.fude.trial"}' CARGO_PROFILE_DEV_DEBUG=0 cargo build 2>&1 | tail -1)
fi
WORK=$(mktemp -d)
cp -R manual "$WORK/book"
mv "$WORK/book/dot-fude" "$WORK/book/.fude"
mv "$WORK/book/dot-gitignore" "$WORK/book/.gitignore"
FUDE_SELFTEST=scripts/selftest.js FUDE_REPORT="$WORK/report.txt" FUDE_PROJECT="$WORK/book" src-tauri/target/debug/fude >"$WORK/app.log" 2>&1 &
APP=$!
N=0
while kill -0 $APP 2>/dev/null && [ $N -lt 360 ]; do sleep 1; N=$((N + 1)); done
kill $APP 2>/dev/null && echo "時間切れ" >>"$WORK/report.txt"
cat "$WORK/report.txt"
if grep -q "^NG\|時間切れ" "$WORK/report.txt"; then
  echo "$WORK"
  exit 1
fi
# 通ったら、使ったフォルダは残さない。
rm -rf "$WORK"
