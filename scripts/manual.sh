#!/bin/sh
# 付属のマニュアルを PDF にする → fude-manual.pdf、fude-manual-en.pdf（Quarto と TeX が要る）
set -e
cd "$(dirname "$0")/.."
for BOOK in manual manual-en; do
  WORK=$(mktemp -d)
  cp -R "$BOOK" "$WORK/book"
  mv "$WORK/book/dot-fude" "$WORK/book/.fude"
  mv "$WORK/book/dot-gitignore" "$WORK/book/.gitignore"
  (cd "$WORK/book" && quarto render --to pdf -M latex-auto-install:false)
  cp "$WORK/book/_book/"*.pdf "fude-$BOOK.pdf"
done
