# The Design of fude

English | [日本語](DESIGN.ja.md)

This document records how fude is built and why. For how to use it, see the [manual](manual-en/index.qmd).

## Rules

Every design decision follows these five rules.

1. **The `.qmd` files are the manuscript.** They must work without fude, in any text editor and with `quarto render`.
2. **Paragraphs that weren't edited don't change by a single byte.** An editor that produces a diff when you merely open and save a file can't be used with Git or alongside other tools.
3. **Unknown notation is preserved.** Anything fude can't interpret is kept and shown as a raw block.
4. **Notes, evidence, and logic links stay out of the manuscript.** They live in separate files and refer to paragraphs by ID.
5. **A link is never lost silently.** If the paragraph a note refers to can't be found, the note is kept and listed as detached.

Three decisions about scope and appearance also shape the code.

- fude is for everyone who writes books. Features for a particular field go inside symbols, templates, or later menu items, never in the main screen.
- fude doesn't depend on tools the user may not have, such as `make`. On iPhone, iPad, and Android, no external command can run at all.
- The mark that links a sentence to a source is a thin gray line. The author shouldn't notice it until they wonder why they wrote something.

## Architecture

| Layer | Technology | Location |
|---|---|---|
| Shell | Tauri 2. Rust handles files, Git, export, and the operating system | `src-tauri/` |
| Editing | ProseMirror through Tiptap 3 | `src/editor/` |
| Reading and writing manuscripts | markdown-it with our own Quarto rules, and our own serializer | `src/qmd/` |
| Equations and pseudocode | KaTeX and pseudocode.js | |
| Paragraph IDs and metadata | Our own | `src/sidecar/` |
| Structure and progress of the book | Our own | `src/book.ts` |
| History | The `git` command on desktop, libgit2 on mobile | `src-tauri/src/git/`, `src/history/` |
| Covers | Our own SVG editor, with ttf-parser, svg2pdf, and resvg | `src/cover/`, `src-tauri/src/cover.rs` |
| User interface | React, with colors defined only as CSS variables | `src/ui/` |

### Operating systems

All platforms share the same user interface. The parts that differ are confined to a few Rust files with a common set of function names.

| Purpose | macOS, iOS | Windows, Linux, Android |
|---|---|---|
| File access | `cloud.rs`, through `NSFileCoordinator` | `plain_cloud.rs`, which writes a temporary file and renames it |
| HTTPS | `NSURLSession` | ureq |
| Pronunciation of kanji | The system dictionary (`CFStringTokenizer`) | None. Only katakana is converted to hiragana |
| API keys and tokens | Keychain | Credential Manager on Windows, Secret Service on Linux, app-private storage on Android |
| Mobile specifics | `ios.rs` | `droid.rs` |

Android's folder picker doesn't return an ordinary file path. On Android, books are therefore created in the app's own storage or cloned with Git.

## Reading and writing manuscripts (`src/qmd/`)

When fude reads a file, it remembers each top-level block as a pair: the node and its source text. When it writes, a node that is unchanged is output as its original source, and only a changed node is serialized again. Blank lines between two unchanged blocks are also kept. The same procedure is applied recursively inside `:::`.

The output is then parsed again and compared with the document being edited. If they differ, the save indicator says so.

Some authors put each sentence on its own line. The editor doesn't show those line breaks, and restores them on writing. A paragraph that had several lines is written one sentence per line, any other paragraph on a single line, and a new paragraph follows whichever style is more common in the file.

### Verifying the serializer

- For a changed block, fude tries candidate forms from the plainest to the most cautious and uses the first one that parses back to the same meaning (`FORMS`). Paragraphs and headings are also parsed as blocks, because an opening `` ``` `` or `*`, or a closing `{…}`, can turn them into something else.
- Some sequences look right on the screen but break in the exported book, such as `^[note][@key]`, `[@a][@b]`, and `**bold**@key`. The parser follows Pandoc's reading, so the check above detects them and inserts an empty comment, `<!-- -->`, between the elements.
- `tests/reopen.test.ts` opens and saves random strings and compares 6,000 combinations of adjacent elements with Pandoc on each run. `tests/qmd.test.ts` applies random edits. `e2e/chaos.spec.ts` performs random operations in the user interface.
- Markdown can't represent an empty paragraph, so empty paragraphs aren't written.

## Paragraph IDs and metadata (`src/sidecar/`)

The metadata for `chapters/time.qmd` is stored in `.fude/chapters/time.qmd.json`. Quarto ignores folders whose names begin with a period. The metadata belongs to the author, so it is committed to Git.

Paragraph IDs aren't written into the manuscript. Instead, for each paragraph that has something attached, fude stores its ID with clues for finding it: its text, type, position, and label. On opening, a paragraph is matched by the first rule that succeeds.

1. The label is the same.
2. The text is the same. If there are several, the nearest one is used.
3. The text is similar. Similarity is the overlap of character pairs, adjusted slightly by position.
4. Otherwise, the attached note is listed as detached.

Links therefore survive edits made in other tools. A range inside a paragraph is stored as the quoted text with the words before and after it, as in the TextQuoteSelector of the W3C Web Annotation model, not as character offsets.

```jsonc
{
  "version": 1,
  "anchors": { "k3f9…": { "type": "paragraph", "text": "…", "at": 0.12, "label": null } },
  "notes": [{ "id": "…", "block": "k3f9…", "quote": { "exact": "…", "prefix": "…", "suffix": "…" }, "body": "…", "created": "…" }],
  "evidence": [{ "id": "…", "block": "k3f9…", "quote": { … }, "source": "sources/a.pdf", "target": { "kind": "text", "page": 3, "quote": { … }, "rects": [[0.1, 0.3, 0.5, 0.02]] } }],
  "findings": []
}
```

Blocks that contain only an HTML comment are often markers left by other tools. They are shown as a small faint line and left out of the outline, the progress figures, and search.

### Sources

PDFs and images used as evidence are copied into the book's `sources/` folder. When fude creates the folder, it adds a `.gitignore` that keeps the contents out of Git, so that papers under copyright don't end up in a public repository.

### Logic links

A link has one meaning, from premise to conclusion, and may carry a short comment. Links are stored in `.fude/logic.json`, and cycles are rejected. Each link remembers the premise as it read when the link was made (`Edge.seen`). If the premise changes in more than punctuation or spaces, the dependent paragraph appears in the Review panel (`Project.stale`). This isn't necessarily an error, so it isn't counted in the badge.

### Thinking Canvas (`src/canvas/`)

The Thinking Canvas supports nonlinear exploration alongside the linear manuscript. Its state lives in `.fude/canvas.json` (`version: 1`) and never touches `.qmd`.

- **Cards, edges, and groups.** Supports five card kinds (`idea`, `paragraph`, `figure`, `note`, `source`), associative loose edges (`LooseEdge`), and named groups (`CanvasGroup`) whose membership is computed by rectangle containment. Viewport pan/zoom is kept per-device in `localStorage` to avoid noisy Git diffs.
- **Backward-compatible logic refs.** `Ref` remains `{ file, block }`, using the sentinel `CANVAS_FILE = '.fude/canvas.json'` for canvas-only cards so existing `logic.json` (`version: 1`) files and DAG operations (`refuse`, `premises`, `consequences`, `topological`) work unchanged.
- **Anchoring and non-destructive removal.** `Project.anchorsFor` writes sidecar anchors for any paragraph or manuscript figure placed on the canvas even if it has no notes or logic links. Removing a manuscript-linked card from the canvas never modifies `.qmd` or deletes manuscript-to-manuscript logic edges; if a target paragraph disappears, the card stays visible as detached (`Not in manuscript`).
- **Conversion and history.** `src/canvas/placement.ts` computes the valid book-wide and chapter-local insertion range from transitive premises and consequences (non-blocking even when reversed). Placing a card inserts the paragraph into ProseMirror, converts the card in-place while preserving its position and arrows, and bridges its pre-conversion text (`origin`) into Past Wordings via `Project.originWordings`.
- **Full QMD editing and scoped undo/redo.** Cards edit using a real embedded TipTap/ProseMirror instance (`cardExtensions()`), with `SuggestMenu` and `FieldPopover` portaled to `document.body` so fixed coordinates stay accurate under canvas pan/zoom. `CanvasStore` keeps `{ canvas, logic }` snapshots for undo/redo, and `Workspace` routes `⌘Z` / `⇧⌘Z` based on focus (manuscript, active card editor, or canvas).
- **Conflict-free merge.** `mergeCanvas` (`src/sidecar/merge.ts`, wired into `mergeMeta` and `Project.absorb`) performs commutative 3-way merges: preserving divergent card edits via deterministic `twinId`, saving edits made concurrently with conversion into `origin.history`, and deduplicating same-paragraph cards while remapping loose-edge endpoints.

### Topic sentences (`src/topics.ts`)

The Paragraph Plan lists the topic sentence, role, and number of supporting sentences and sources for each paragraph. Until the author chooses otherwise, the first sentence is used, so the table is useful as soon as it is opened. A choice is stored as a quotation. It follows small changes to the sentence, and falls back to the first sentence if the quoted one is deleted. AI answers with sentence numbers and never overrides the author's choice.

## Saving

fude saves two seconds after the last keystroke. Before writing, it checks that the file still has the content it last read. If another program has changed the file, fude reports it and doesn't overwrite.

`Desk.amend` performs changes that span the book, such as replacing text, correcting terms, and renaming labels. It edits chapters that aren't open as well, keeps an undo history for each, and moves the positions of notes. `unamend` reverts the whole change, leaving out any chapter that has been edited since.

Changing the type of a block (`src/editor/blocktype.ts`) rewrites only its attributes and the prefix of its label (`retype`), along with the references in the same language edition. If the new label is already in use, it gets a number such as `-2`. Labels that only dangling references use are avoided too, since those references may have meant another block. If other chapters refer to the block, the change stays out of the per-chapter histories and ⌘Z reverts all of it at once (`Desk.crossing`). This works only while every affected chapter is exactly as the change left it. Otherwise ⌘Z undoes the current chapter's own history.

A type without numbers, such as a proof, can't be referenced. The label keeps its name as `proof-name`, the references are left as they are without a target, and fude reports how many. Only the block changes, so the edit goes into the current chapter's history even if other chapters refer to it. fude remembers the original label of each such block, and restores the references when the block becomes a numbered type again. It forgets the label when the book is closed, or when the chapter is reloaded because another app changed it. Without that record it never reconnects references by name alone.

## History (`src/history/`)

- Paragraph IDs aren't in the manuscript, so a paragraph is traced through history by its text. fude goes back one version at a time, looking for the same label, the same text, and then similar text (`track.ts`). Small steps can follow a paragraph that has changed gradually, which a direct comparison with a distant version can't.
- Automatic snapshots are made with `git commit-tree` and a temporary index, and only `refs/fude/auto` is moved. The user's index, branches, and working tree aren't touched.
- A commit behaves like `git commit --only`. Changes that were already staged remain staged, and hooks run.
- Restoring an earlier wording is an ordinary edit, so it can be undone, and the notes and sources stay attached.

### Syncing with a remote

Merging is done in memory with libgit2 on every platform. Files are replaced only after the merge is known to succeed. Conflicts are shown for the author to choose from, and conflict markers are never written into the manuscript. Conflicting JSON in `.fude/` is merged automatically against the common ancestor (`src/sidecar/merge.ts`).

Desktop versions use the `git` command to communicate, so that the user's own authentication works. Mobile versions use libgit2 and keep the token in secure storage. The token isn't passed to the user interface.

## iCloud Drive (`cloud.rs`, `git/share.rs`)

- iCloud carries the manuscript and metadata as ordinary files. Reads and writes go through `NSFileCoordinator`.
- `.git` isn't kept inside the book, because it consists of many small files that are corrupted if they arrive out of order. Each device keeps its own repository in the app's storage. On a Mac, a small file named `.git` points to it, so Git also works in a terminal.
- Commits travel as one bundle per device, `.fude/history/<device>.bundle`. Only that device writes to the file, so there are no conflicts.
- If commits arrive before the manuscript, they aren't imported until the manuscript arrives. Otherwise the older manuscript would look like a set of new edits.
- When two devices create the same merge, the order of parents, the time, and the names are fixed so that both produce the same commit.
- Limitation: if two Macs have different user names, the path in `.git` is wrong on the second. The history has to be set up again from the History panel there.

## Chapters

`_quarto.yml` is the only source for the order of chapters. `src/chapters.ts` finds the lines that name chapters and moves only those, then reads the file back to confirm that nothing else has changed.

Moving a section to another chapter (`src/transplant.ts`) keeps its paragraph IDs. Notes, evidence, and findings move to the other chapter's metadata, and logic links are updated to the new file. The move isn't part of either chapter's undo history, because undoing only one side would delete the section from both. Undoing immediately after a move restores both chapters.

A section is moved only after fude has checked both files on disk, and both chapters are written right after the move (`Desk.relocate`), so a move rarely meets a conflict. If one happens anyway and the author chooses to discard their edits and reload, `Desk.reload` follows two rules (`carried` in `src/transplant.ts`). Moved paragraphs that aren't on disk yet stay, at the end of their new chapter. Paragraphs that have moved out are removed from the reloaded chapter only if the file still has exactly the same paragraph. fude doesn't try to merge anything else. It keeps the text and tells the author that something may now appear twice. References follow whichever label is still defined.

## Editions in other languages (`src/editions/`)

- An edition is a folder such as `en/` inside the book, with its own `_quarto.yml` and the same chapter paths. It is a complete Quarto book.
- The pairing of paragraphs is stored on the translation's side, together with the original as it read when it was translated (`Sidecar.pairs`). Comparing it with the current original shows whether the translation is out of date.
- Paragraphs with no stored pairing are aligned in order by type, label, equations, citations, numbers, and length (`pairs.ts`). The aligner is cautious about treating two originals as one translation, because a mistake would hide an untranslated paragraph. On the two versions of the manual, with a fifth of the translations removed, it pairs 99% of paragraphs correctly (`tests/editions.test.ts`).
- AI drafts (`Sidecar.proposals`) don't enter the manuscript until they are applied. `slipsIn` looks for missing equations, references, and citations, and fude asks once more if any are missing.
- An edition uses the original book's figures unless it has its own. Quarto can't include images from outside the book's folder, so they are copied before export (`figures.ts`).

## Split view (`Desk.split`, `SplitPane.tsx`)

- It uses the same second editor (`twin`) as parallel editing. With `split` on, the two chapters are unrelated, so `pairNow` returns null and nothing is matched or moved together.
- `Desk.aside` alone decides the chapter on the right. When another panel or Zen hides the right column, `foldBeside` keeps the chapter you were writing and its tabs on the left (`flipped`), and `openBeside` puts both back.
- A chapter is never open in both columns, because each chapter has one ProseMirror document and one undo history. The same chapter, vertical text, and iPhone show the read-only `ChapterPane` instead.
- Notes, search, and review follow the column with the cursor (`on`).

## Tabs (`Column.tabs`, `Tabs.tsx`)

- Each column has its own tabs. The tabs of the side that isn't on screen are kept in `Desk.hidden`.
- A chapter has one tab across both columns. Opening a chapter that has a tab in the other column goes there, so the same chapter can never be edited in two places.
- A chapter you have only looked at (`glance`) gives its tab to the next one you open. Editing it, ⌘-clicking it, opening it with ⌘T, or double-clicking its tab keeps the tab.
- Dropping a tab on the right side of the manuscript (the lower side in a narrow window) makes the second column and moves it there. With two columns, it can be dropped anywhere on the other one (`DropSeat`).
- Closing a tab keeps the manuscript and the undo history. A tab only says which chapters are at hand.
- Closing the last tab of a column removes the column. ⌘W on the only tab left closes the window. If the preview window is in front, ⌘W closes that one (`lib.rs`).
- Tabs and the two sides are remembered per book on the device (`places`), not in the book's folder.
- iPhone, which has no room, and Zen, which shows only the text, have no tabs.

## AI (`ai.rs`, `http.rs`, `src/ai.ts`)

AI review only produces findings with suggested corrections. The author can use a command (Claude Code, Codex, or Antigravity) on desktop, or an API (Claude, OpenAI, or Google) on any device.

- Commands run in an empty folder outside the book, so that they don't read the manuscript or the author's settings on their own.
- Every API is given a JSON Schema for the answer.
- API keys are kept in secure storage. The user interface is told only whether a key exists.

## Review

- **References** (`src/review/refs.ts`) are checked on every change, since checking the whole book takes a few milliseconds. Nothing is stored.
- **Terms** (`src/review/terms.ts`) use the same rule files as textlint's prh. Underlines are drawn with CSS highlights, which don't change the DOM and so don't interfere with an input method in the middle of a conversion.
- **Tracked changes** (`src/review/redline.ts`) from a Word file become findings of the same kind as AI suggestions. fude finds the paragraph, then locates the change by the text around it. If the surroundings don't match, the change becomes a note, because a note is better than a correction in the wrong place. A change is never dropped.

Searching for similar paragraphs first narrows the candidates with an index of four-character sequences. Comparing every pair took 48 seconds for 430,000 characters and 413 changes, and takes 0.4 seconds with the index.

## Importing

- Word files are converted by the Pandoc that comes with Quarto. Pandoc drops ruby together with the base text, so `intake.rs` first rewrites ruby and emphasis dots as plain notation.
- Pandoc also discards Word comments by default. fude asks for them with `--track-changes=all` and turns them into notes.
- Text files may be in UTF-8, EUC-JP, Shift_JIS, or UTF-16. Chapters are divided at the largest heading or, if there are none, at lines such as "Chapter 1".
- Pasted HTML is cleaned up first (`src/editor/pasted.ts`), because the standard parser silently loses tables, images, and ruby. Images on the web aren't downloaded, so that pasting never causes network traffic.
- Text copied within fude carries a token that differs on each device. HTML from anywhere else loses its `data-` attributes, so that a web page can't pass off its contents as a raw block or executable code.
- Photos are converted to JPEG if necessary and stripped of Exif data, including the location where they were taken.

## Figures (`src/figure/`)

- The basic tools are selection, shapes, arrows, and text. Parts for particular fields are one category under Symbols. All symbols were drawn for fude and are listed as paths in `shapes.ts`.
- A figure stores what is connected to what, not only coordinates, so arrows follow the shapes they join.
- Figures are saved as plain SVG. Text remains `<text>`, so that it can be translated in other tools and editions. The editable data is kept as JSON in a `data-fude` attribute.
- Arrowheads are drawn as shapes, because some exporters lose the color of an SVG `marker`.
- Older versions of Word can't display SVG, so a PNG is added to exported Word files (`word.rs`).

## Export and preview

- Export runs `quarto render`. The exit code comes from a wrapper shell, so success is judged by the `Output created:` line.
- Preview runs `quarto preview` in a separate window. Quarto starts child processes, so fude stops the whole process group. On Unix, Quarto is started through a small shell script that ends it when its standard input closes, so nothing is left running if fude crashes.
- TeX reports a line number and the text up to the point of failure. The line numbers don't match the manuscript, so fude looks for the paragraph that shares the longest text with the message (`src/exportError.ts`). If there is none, fude doesn't guess. The original error is always shown.

## Updates (`src-tauri/src/update.rs`, `src/ui/updates.ts`)

- Each build on `release` gets a higher version number, `0.1.<run number>`, and the release holds `latest.json` with the address and signature of each file. fude reads it 10 seconds after a book is opened and every 6 hours.
- A file is installed only if its signature matches the public key in `tauri.conf.json`. The private key is kept as a GitHub secret.
- macOS and AppImage versions are replaced in place and take effect at the next launch. On Windows, installing closes the app, so it waits until the author clicks Restart to Update. The manuscript is always saved first.
- macOS builds are signed with the same self-made certificate every time. An ad-hoc signature changes with each build, and the keychain would then ask for permission after every update. This certificate does not remove the warning on first launch, which requires a paid Developer ID.
- A failed check is silent, because it has nothing to do with writing. Development builds never update themselves.

## Missing tools

A tool that happens to be installed on the developer's computer may not exist on the user's. For each dependency, the behavior without it is defined.

| Tool | Without it |
|:---|:---|
| Quarto, TeX | fude explains how to install them at the time of export |
| `git` | History is kept with the built-in libgit2. Only syncing with a remote requires installing `git` |
| `rsvg-convert` | fude converts the figures itself, by placing a stand-in with the same name on the `PATH` |
| `claude`, `textlint` | fude says so when they are needed |

On a Mac without the developer tools, every call to `/usr/bin/git` opens a dialog that offers to install them. fude checks with `xcode-select -p` instead of calling it. `FUDE_NO_GIT=1 FUDE_STAND_IN=1 sh scripts/selftest.sh` simulates such a Mac.

## New books and Japanese typesetting (`src/newbook.ts`)

- A new book is an ordinary Quarto project. Books in Japanese use LuaLaTeX with jlreq, and books in English use scrbook.
- Babel's `bidi=basic`, which Quarto loads, shifts Japanese punctuation. `ja-pdf.lua` removes the language setting for PDF output only.
- In vertical text, short runs next to Japanese are set upright: one- and two-digit numbers, decimals like 8.6, `!?`, and single letters, including one-letter formulas such as $\rho$. This follows [JLReq](https://www.w3.org/TR/jlreq/), which sets single letters and two-digit numbers upright and turns words and long formulas sideways. JLReq does not cover decimals, so 8.6 is fude's own choice. `ja-story.lua` and `upright` in `src/tate.ts` implement the same rule and must be changed together.
- Pandoc has no standard notation for ruby and emphasis dots. fude writes `[漢字]{ruby="かんじ"}` and `[文]{.kenten}`, which remain readable without a filter. On first use it adds `fude-ruby.lua` to the book, so that `quarto render` also produces ruby without fude.

### References and index (`src/qmd/backmatter.ts`)

The references and index pages are ordinary files that contain `#refs` and `#index-terms`. The index is made by a Lua filter rather than `makeindex`. PDFs show page numbers, and other formats link to chapters. `tests/quarto.test.ts` checks the filter with the real Quarto.

When a reference is added to a `.bib` file, fude follows the indentation, alignment, key format, and order already used there. Search results from Crossref are sorted again by similarity and number of citations, because well-known papers are otherwise hard to find.

## Covers (`src/cover/`, `src-tauri/src/cover.rs`)

The original is a single file, `cover/cover.svg`. Text is stored as outlines so that it looks the same without the fonts, and the original string, font, and size are kept in `data-*` attributes so that it can be edited again. PDF and PNG files are made in Rust without external commands. The book itself changes by one line in `_quarto.yml`.

## iPhone, iPad, and Android

- `TOUCH` alone decides whether the device is operated by touch. On screens narrower than 700 px, panels fill the screen. Opening a panel never changes the width of the text on any device.
- iOS doesn't change the window height when the keyboard appears. fude stores the visible height in `--tall` and fits the layout to it.
- If a button is tapped during a conversion, iOS runs the button's action while the conversion continues, and the text is entered twice. fude first moves the focus to a hidden field to end the conversion (`settleComposition`).
- On an iPhone, books open in reading mode, so that the keyboard doesn't appear while the author is rereading.
- iOS cancels a tap if `mousemove` changes the page. Hover effects aren't used on touch devices.
- Folders outside the app can be opened only after the user chooses them. fude keeps a bookmark and reopens the same folder next time.

## Language of the interface (`src/i18n.ts`, `src/en.ts`)

- Japanese strings in the code are the keys, and English is looked up in a table. `t()` returns text for the interface, and `inBook()` returns text that appears in the book. The two can be in different languages.
- Terms follow macOS, iOS, and Git. fude doesn't invent its own.
- `tests/i18n.test.ts` finds missing and unused translations. `e2e/english.spec.ts` opens every screen in English and looks for remaining Japanese and overflowing text.

## Notes on WebKit

- `-webkit-line-clamp` cuts lines that contain equations in the middle. Limit the height instead.
- Both the page and the menu receive ⌘ shortcuts. If the same command arrives from the two within 150 ms, the second is ignored (`commands.ts`).
- fude uses features introduced in Safari 18, so it requires macOS 15 or later.

## Self-test

A development build (`npx tauri build --debug --bundles app`) can be tested inside its real window. `FUDE_PROJECT` names the folder to open, `FUDE_SELFTEST` the script to run, and `FUDE_REPORT` the file for the results. `scripts/selftest.sh` sets all three. Release builds don't contain this feature.

## Performance

`bench/` measures a book of 600,000 characters in the same build that is shipped. Install the browser once with `npx playwright install chromium`, run `npm run build`, then `node bench/run.mjs`. On a Mac, `node bench/webview.mjs` measures in the same WebKit view as the app. The Bench workflow compares a branch with `main` in WebKit, the engine of the Mac app, because its results differ from Chromium's.

- Nothing that is done for each keystroke may look at the whole book. Counts for the whole book are made when a menu opens.
- A ProseMirror node that hasn't been edited stays the same object, so results are cached per node in a `WeakMap`.
- The vertical preview is positioned outside the flow of its panel. Otherwise the browser lays out the entire chapter to find the panel's height. It also waits until typing pauses.
- WebAssembly wasn't adopted. The slow parts were repeated work and layout by the browser, neither of which it would speed up.
