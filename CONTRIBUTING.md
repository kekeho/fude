# Contributing to fude

English | [日本語](CONTRIBUTING.ja.md)

Thank you for helping with fude. Bug reports, proposals, fixes, and improvements to the manual and translations are all welcome. You can write issues and pull requests in English or Japanese.

## Reporting a problem

Open an [issue](https://github.com/kekeho/fude/issues) and include:

- your operating system and the version of fude
- the steps to reproduce the problem
- what you expected and what happened
- if the problem concerns a manuscript, the smallest `.qmd` text that shows it

Issues are public, so don't paste unpublished writing or API keys. Replace the text with something else that still shows the problem.

If you find a security vulnerability, don't open a public issue. [Report it privately](https://github.com/kekeho/fude/security/advisories/new) through GitHub. Only you and the maintainers can see the report.

## Proposing a change

fude is for everyone who writes books, and each field needs different things. If there is a feature you want for science, fiction, or any other kind of writing, please tell us in an [issue](https://github.com/kekeho/fude/issues). Talk with us first, before you write any code. It is enough to describe what you are writing, where you get stuck, and what feature you would like. You don't necessarily need to have a detailed design in mind.

Small fixes can go straight to a pull request. Before you work on a new feature or a change in behavior, open an issue so that we can agree on the direction. Read [DESIGN.md](DESIGN.md) first. In particular:

- The `.qmd` files are the manuscript and must work without fude.
- Paragraphs that weren't edited don't change by a single byte.
- Unknown notation is preserved.
- Notes, evidence, and logic links stay out of the manuscript.
- A link is never lost silently.
- Features for a particular field don't go on the main screen.

## Setting up

You need Node.js 24 or later, stable Rust, and what the [Tauri prerequisites](https://tauri.app/start/prerequisites/) list for your operating system. The tests also require [pandoc](https://pandoc.org/installing.html). CI uses 3.8.2.1, and older versions read Markdown differently.

```bash
npm ci
npm run dev      # in a browser with a sample book; changes are not saved
npm run app      # the desktop app in development mode
```

## Testing

```bash
npx tsc --noEmit
npm test
npx playwright install chromium   # once, before the first run of the UI tests
npm run e2e
npm run build                     # the Rust tests need the built user interface
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

CI checks the types and runs `npm test`, the Rust tests, and the UI tests (on macOS). When the UI tests fail, the run keeps the report and traces as `playwright-report`.

After changing the user interface, saving, or syncing, also run the test that performs random operations. `CHAOS` takes the random seeds.

```bash
CHAOS=1,2,3 npx playwright test e2e/chaos.spec.ts
```

`npm run check` runs the type check, all the tests, and a run in the real Mac app. That last step needs macOS, Quarto, TeX, and `npm run dev` running in another terminal.

A fix for a bug should come with a test that fails without it.

## Writing code

- Follow the style of the surrounding code. Existing comments are in Japanese; yours may be in Japanese or English.
- Text shown in the interface is written in Japanese and passed to `t()`, with its English added to `src/en.ts`. Text that appears in the book uses `inBook()`. In Rust, use `say("日本語", "English")`. `tests/i18n.test.ts` finds what is missing. If you don't write Japanese, say so in the pull request and we will help with the wording.
- Use the terms of macOS, iOS, and Git instead of inventing new ones.
- Define colors only as CSS variables.
- Define what happens when an external tool such as Quarto or `git` is not installed.
- File access, HTTPS, and secret storage differ between operating systems. If you change them, check both sides described in [DESIGN.md](DESIGN.md#operating-systems).

## Documentation

The README, the design document, this guide, and the manual each have an English and a Japanese version. Update both when you can. If you can only write one, say so in the pull request.

## Pull requests

- Branch from `main` and keep one topic per pull request.
- Write the commit summary as one line that says what changes for the user or the code. The history is in Japanese; English is fine.
- Describe why the change is needed, and how you tested it, including the operating system. Add screenshots for visible changes.

Development happens on `main`, and regular pull requests continue to target `main`. A new version is published on every push to `release`. Before merging into `release`, we verify the build on a real Mac with `sh scripts/selftest.sh dist` and merge with a merge commit rather than squashing so the two branches keep a shared history. For an urgent fix that needs to ship ahead of `main`, branch from `release`, merge into `release`, and immediately merge `release` back into `main`. If automatic updates are enabled, the desktop version of fude downloads the new version and updates when restarted.

## License

fude is available under the [MIT License](LICENSE). By contributing, you agree that your contribution is licensed under the same terms. Only submit code, text, and images that you have the right to license this way.
