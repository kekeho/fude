# fude

English | [日本語](README.ja.md)

fude is an editor for writing long books. To any sentence in the manuscript you can attach notes, the sources behind it, the paragraphs it depends on, and its earlier wordings. The manuscript itself is a set of ordinary [Quarto](https://quarto.org) files (`.qmd`), so you can edit it with other tools and export it as a PDF, an EPUB, a website, or a Word file.

![The fude window, with the outline of the book on the left, the manuscript in the center, and notes in the margin on the right](site/img/en-try-light.webp)

- Try fude in your browser on the [product page](https://fude.kekeho.net/#en), with nothing to install.
- Read the [manual](https://fude.kekeho.net/manual-en/) on the web, which is also available from the Help menu in the app.

## Download

[Releases](https://github.com/kekeho/fude/releases/tag/latest) holds the latest build of the `release` branch. It is rebuilt automatically on every push to `release`. On macOS, Windows, and Linux, fude downloads new versions by itself and asks you to restart. You can turn this off in Settings.

| OS | File | Status |
|---|---|---|
| macOS 15 or later | `.dmg` | The main platform for development and testing |
| iOS 18 or later (iPad and iPhone) | `.ipa`, unsigned | Tested in the simulator |
| Windows 10 or later | `-setup.exe`, `.msi` | Builds, but has not been tested by hand |
| Linux (x64) | `.AppImage`, `.deb`, `.rpm` | Builds, but has not been tested by hand |
| Android (arm64) | `.apk` | Builds, but has not been tested by hand |

None of these files carries a signature that identifies the developer. macOS shows a warning the first time you open the app. To continue, go to System Settings > Privacy & Security and choose Open Anyway. To install the `.ipa` on a device, you need to sign it again with your own Apple ID.

Export and preview also require [Quarto](https://quarto.org/docs/download/), and PDF export requires TeX. Both features are available on desktop only.

## Features

**Record why you wrote it.** Select a sentence and attach a note or a source. A source can be a passage in a PDF or a photo of a handwritten page. If you link a paragraph to the ones it depends on, fude tells you which paragraphs to check when you rewrite a premise.

**Write in a form close to the finished book.** Equations, figures, tables, footnotes, and citations are edited in place, and figures can be drawn in the built-in drawing screen. Books in Japanese can use ruby and show a vertical preview.

**Revise.** A table of topic sentences shows how a chapter is built. Inconsistent terms, broken references, and comments from an AI review are listed in one panel.

**Write in several languages.** Edit two language editions side by side. When you change the original, the paragraphs whose translations need updating are marked.

**Work on several devices.** The manuscript and its notes sync through iCloud Drive or Git. Earlier versions are kept as Git history.

## How fude treats your manuscript

fude never changes a paragraph you haven't edited, not even by a single character. Notation it doesn't support is saved as it was written. Notes and links to sources are stored in the `.fude/` folder of the book, not in the manuscript. Results of an AI review or translation enter the manuscript only when you click Apply.

fude sends your data to outside services in three cases only. Apart from these, it contacts GitHub to check for updates, which sends nothing about your book.

| Action | Sent to | What is sent |
|---|---|---|
| Searching for references | Crossref, DataCite | The title or number you typed |
| Checking for retracted references | Crossref | DOIs in your bibliography (only when you click the button) |
| AI review, translation, and topic sentence extraction | The AI service chosen in Settings | The range you chose and the text around it |
| Git sync and clone | The remote you set up | The manuscript, notes, and history |

## Development

You need Node.js 24 or later and stable Rust. For what each operating system requires, see the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm ci
npm run app      # run the app in development mode
npm run dev      # run in a browser with a sample book; changes are not saved
```

To build an app for distribution, use one of these commands.

```bash
npx tauri build                 # for the operating system you are using
sh scripts/ios-sim.sh           # for the iOS simulator
sh scripts/ios-device.sh        # for a connected iPhone or iPad, signed with your Apple ID
```

The tests require pandoc.

```bash
npm test                        # reading and writing manuscripts, attaching notes, review
npm run e2e                     # the user interface, with Playwright
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run check                   # all of the above, plus a run in the real Mac app
```

After changing the user interface, saving, or syncing, also run the test that performs random operations. `CHAOS` takes the random seeds.

```bash
CHAOS=1,2,3 npx playwright test e2e/chaos.spec.ts
```

| Location | Contents |
|---|---|
| `src/` | The user interface and the reading and writing of manuscripts (TypeScript, React, ProseMirror) |
| `src-tauri/` | Files, Git, export, and integration with the operating system (Rust, Tauri) |
| `manual/`, `manual-en/` | The manual in Japanese and English; `scripts/manual.sh` turns it into PDFs |
| `sample/` | The sample book used in development |
| `site/` | The product page; `scripts/site.sh` builds the trial version it contains |
| `.github/workflows/` | Tests, builds for each operating system, and publication of the product page |

[DESIGN.md](DESIGN.md) explains the reasons behind the design. To report a problem or send a change, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

fude is available under the [MIT License](LICENSE).
