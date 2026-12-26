# fude

[English](README.md) | 日本語

fudeは、長い本を書くためのエディタです。原稿の一文ごとに、メモ、根拠にした資料、前提にした段落、過去の表現を結び付けておけます。原稿は[Quarto](https://quarto.org)の普通のファイル（`.qmd`）なので、ほかの道具でも編集でき、PDF、EPUB、Webページ、Wordに書き出せます。

![fudeの画面。左に本のアウトライン、中央に原稿、右の余白にメモが並んでいる](site/img/try-light.webp)

- [製品ページ](https://fude.kekeho.net/)では、インストールせずに試用できます。
- 使い方は[マニュアル](https://fude.kekeho.net/manual/)にまとめています。アプリの「ヘルプ」メニューからも開けます。

## ダウンロード

[Releases](https://github.com/kekeho/fude/releases/tag/latest)に、`release`ブランチの最新版があります。`release`ブランチへ反映されるたびに自動で作り直されます。macOS、Windows、Linuxでは、新しい版が自動でダウンロードされ、再起動すると更新されます。設定で無効にもできます。

| OS | ファイル | 確認の状況 |
|---|---|---|
| macOS 15以降 | `.dmg` | 動作を確認しながら開発しています |
| iOS 18以降（iPad、iPhone） | `.ipa`（署名なし） | シミュレータで確認しています |
| Windows 10以降 | `-setup.exe`、`.msi` | ビルドのみ。動作は未確認です |
| Linux（x64） | `.AppImage`、`.deb`、`.rpm` | ビルドのみ。動作は未確認です |
| Android（arm64） | `.apk` | ビルドのみ。動作は未確認です |

どのファイルにも、開発元を証明する署名は付いていません。macOSでは、初めて開くときに警告が出ます。「システム設定」→「プライバシーとセキュリティ」で「このまま開く」を選んでください。`.ipa`を端末に入れるには、自分のApple IDで署名し直す必要があります。

書き出しとプレビューには、別に[Quarto](https://quarto.org/docs/download/)が必要です。PDFの書き出しには、TeXも必要です。どちらもパソコン版だけの機能です。

## 主な機能

**書いた理由を残す。** 文を選択して、メモや根拠を付けられます。根拠には、PDFの該当箇所や、手書きのノートの写真を使えます。段落どうしの前提と帰結を結ぶと、前提を書き直したときに、見直しの必要な段落が分かります。

**仕上がりに近い見た目で書く。** 数式、図、表、脚注、引用、ルビを、原稿の中で編集できます。図は、付属の作図画面で描けます。日本語の本では、縦書きの表示も確認できます。

**原稿を整える。** 段落ごとのトピックセンテンスを一覧にして、章の構成を確かめられます。表記の揺れ、参照の誤り、AIによる校正の指摘も、一か所で確認できます。

**複数の言語で書く。** 二つの言語の原稿を並べて編集できます。原文を書き換えると、訳の更新が必要な段落に印が付きます。

**複数の端末で使う。** iCloud DriveかGitで、原稿とメモを同期できます。過去の版は、Gitの履歴として残ります。

## 原稿の扱い

fudeは、編集していない段落を1文字も変えません。対応していない記法も、元のまま保存します。メモや根拠は原稿に書き込まず、本のフォルダの`.fude/`に保存します。AIの校正や翻訳の結果は、「反映」を押したものだけが原稿に入ります。

本の内容や入力した文字を外部に送信するのは、次の三つの場合に限られます。このほかに、更新を確認するためにGitHubへ接続しますが、本の情報は送信しません。

| 操作 | 送信先 | 送信する内容 |
|---|---|---|
| 文献の検索 | Crossref、DataCite | 入力した題名か番号 |
| 文献の撤回・訂正の確認 | Crossref | 文献リストにある DOI（ボタンを押したときだけ） |
| AIの校正、翻訳、トピックセンテンスの抽出 | 設定で選んだAIのサービス | 選んだ範囲と、その前後の文章 |
| Gitの同期とクローン | 自分で設定したリモート | 原稿、メモ、履歴 |

## 開発

Node.js 24以降と、Rustの安定版が必要です。OSごとに必要なものは、[Tauriの準備の手順](https://tauri.app/start/prerequisites/)を参照してください。

```bash
npm ci
npm run app      # アプリを開発用に起動する
npm run dev      # ブラウザで起動する。サンプルの本が開き、変更は保存されない
```

配布用のアプリは、次のコマンドで作ります。

```bash
npx tauri build                 # いま使っているOS用
sh scripts/ios-sim.sh           # iOSシミュレータ用
sh scripts/ios-device.sh        # 接続したiPhone、iPad用（自分のApple IDで署名する）
```

テストには、pandocが必要です。

```bash
npm test                        # 原稿の読み書き、メモの結び付き、校正など
npm run e2e                     # 画面の操作（Playwright）
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run check                   # 上のすべてと、実際のMacアプリでの確認
```

画面の操作、保存、同期を変更したときは、無作為な操作を重ねるテストも実行してください。`CHAOS`には、乱数の種を指定します。

```bash
CHAOS=1,2,3 npx playwright test e2e/chaos.spec.ts
```

| 場所 | 内容 |
|---|---|
| `src/` | 画面と、原稿の読み書き（TypeScript、React、ProseMirror） |
| `src-tauri/` | ファイル、Git、書き出し、OSとの連携（Rust、Tauri） |
| `manual/`、`manual-en/` | マニュアルの原稿。`scripts/manual.sh`でPDFにする |
| `sample/` | 開発に使うサンプルの本 |
| `site/` | 製品ページ。試用版は`scripts/site.sh`で作る |
| `.github/workflows/` | テスト、各OS用のビルド、製品ページの公開 |

設計の理由は、[DESIGN.ja.md](DESIGN.ja.md)に書いています。不具合の報告や変更の送り方は、[CONTRIBUTING.ja.md](CONTRIBUTING.ja.md)を見てください。

## ライセンス

fudeは[MITライセンス](LICENSE)で公開しています。
