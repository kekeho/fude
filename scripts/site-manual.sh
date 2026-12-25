#!/bin/sh
# マニュアルを Web ページにする → site/manual/（日本語）、site/manual-en/（英語）。Quarto が要る。
set -e
cd "$(dirname "$0")/.."
for BOOK in manual manual-en; do
  WORK=$(mktemp -d)
  cp -R "$BOOK" "$WORK/book"
  cp site/manual.css "$WORK/book/manual.css"
  [ "$BOOK" = manual ] && HOME_NAME=製品ページ HASH=ja || { HOME_NAME="Product page"; HASH=en; }
  # Web 版だけの見た目。本の設定（_quarto.yml）は変えない。
  cat > "$WORK/book/_quarto-web.yml" <<YML
book:
  site-url: https://kekeho.github.io/fude/$BOOK/
  navbar:
    title: fude
    left:
      - { text: "$HOME_NAME", href: "https://kekeho.github.io/fude/#$HASH" }
    right:
      - { icon: github, href: "https://github.com/kekeho/fude", aria-label: GitHub }
format:
  html:
    theme: { light: [cosmo], dark: [darkly] }
    css: manual.css
    toc: true
YML
  (cd "$WORK/book" && quarto render --to html --profile web)
  mkdir -p "site/$BOOK"
  cp -R "$WORK/book/_book/." "site/$BOOK/"
done
