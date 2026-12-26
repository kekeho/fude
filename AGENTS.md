# エージェント向け作業ルール

このファイルは、Antigravity・Claude Code を含むすべての AI エージェントが守るべきプロジェクト固有のルールを定めます（`CLAUDE.md` からも読み込まれます）。

## ブランチ運用とリリース

- `main`: 開発用ブランチ。通常の作業や PR のマージ先です。`main` にマージしてもリリース・自動更新は配信されません。
- `release`: 配布・自動更新用ブランチ。`release` への PR で全 OS のビルド確認（配信なし）が走り、`release` にプッシュされると `.github/workflows/build.yml` が全 OS 向けビルドとテストを実行して GitHub Releases の `latest` と自動更新用の `latest.json` を更新し、`.github/workflows/pages.yml` が製品ページ（試用版・マニュアル）を公開します。

## `release` ブランチへのマージ・プッシュ前の必須ルール（厳守）

`release` への反映は、デスクトップ版利用者の自動更新に直結します。**`release` ブランチへマージまたはプッシュする前に、必ず以下をすべて満たしてください。**

1. **Mac 実機で配布版相当の通しテストを実行し、全項目 OK（終了コード 0）を確認すること**
   ```bash
   sh scripts/selftest.sh dist
   ```
   - `dist` を付けることで、配布版と同じ組み方（`tauri://`）で実際の Mac アプリを起動し、付属マニュアルの写しを使って通し確認します（`npm run dev` は不要、macOS・Quarto・TeX が必要）。
   - 単体テスト・Playwright E2E・CI の結果だけで代替してはなりません。

2. **自動テストもすべて通っていることを確認すること**
   ```bash
   npx tsc --noEmit && npm test && npm run e2e && npm run build && cargo test --manifest-path src-tauri/Cargo.toml --lib
   ```

3. **Mac 実機テストを実行できない環境ではマージ・プッシュしないこと**
   - macOS 以外の環境、Quarto / TeX 未導入、GUI アプリを起動できないサンドボックスなどで `sh scripts/selftest.sh dist` を実行・確認できない場合は、推測で進めず作業を止め、ユーザーに Mac 実機でのテスト実行を依頼してください。

4. **テスト結果と変更内容をユーザーに報告してから反映すること**
   - `release` へマージ・プッシュする前に、実機テストの結果と `release` に入る変更の概要をユーザーに提示し、確認を得てください。

5. **マージ方法と急ぎの修正（hotfix）のルール**
   - `main` から `release` へ取り込むときは **必ずマージコミット（または fast-forward）** を使い、**squash マージはしないこと**（履歴が分かれて次回の PR に同じ変更が再出現するため）。
   - 急ぎの修正を `release` から分岐して先に `release` へマージした場合は、**すぐに `release` を `main` へマージして戻すこと**（戻し忘れると次回配信で衝突や修正漏れが起きるため）。

## その他の開発ルール

設計方針やテスト・翻訳の細則は [DESIGN.ja.md](DESIGN.ja.md) および [CONTRIBUTING.ja.md](CONTRIBUTING.ja.md) に従ってください。
