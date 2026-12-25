//! 本の書き出し。手元の `quarto render` で、PDF、EPUB、Web のページをつくる。

use crate::lang::say;
use crate::preview::{kill, progress, spawn};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;

/// 動いている書き出しのプロセス。やめるときに使う。
#[derive(Default)]
pub struct Exporting(Mutex<Option<u32>>);
impl Exporting {
    pub fn cancel(&self) {
        // 0 は、始めている途中の印。番号のないまま止めると、fude 自身のまとまりを止めてしまう。
        if let Some(id) = self.0.lock().ok().and_then(|mut x| if *x == Some(0) { None } else { x.take() }) {
            kill(id);
        }
    }
}

/// 進み具合。章を数えているあいだは `done` と `all`、組版に入ったら `stage`。
#[derive(Clone, Serialize)]
pub struct Step {
    done: u32,
    all: u32,
    stage: Option<String>,
}

/// `_quarto-名前.yml` の名前。書き出しのときに重ねられる設定。
pub fn profiles(root: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let stem = name.strip_prefix("_quarto-")?;
            stem.strip_suffix(".yml").or(stem.strip_suffix(".yaml")).map(String::from)
        })
        .collect();
    names.sort();
    names
}

/// `Output created: _book/book.pdf`
fn created(line: &str) -> Option<String> {
    Some(line.trim().strip_prefix("Output created:")?.trim().to_string())
}
/// `running lualatex - 2` など、章を読み終えたあとの仕事。
fn stage(line: &str) -> Option<String> {
    let line = line.trim();
    let rest = line.strip_prefix("running ")?;
    (rest.len() < 60).then(|| rest.to_string())
}

/// 失敗の理由。LaTeX の誤りは `!` の行から、ほかは `ERROR` の行から。
fn reason(said: &[String]) -> String {
    let from = said.iter().position(|l| l.starts_with('!')).or_else(|| said.iter().position(|l| l.contains("ERROR") || l.contains("Error"))).unwrap_or(said.len().saturating_sub(12));
    said[from..].iter().take(30).cloned().collect::<Vec<_>>().join("\n").chars().take(2500).collect()
}

/// `..` をたどって、本のフォルダからの場所にする。`en` で書き出した `../_book/en/x.pdf` は `_book/en/x.pdf`。
fn from_root(folder: &str, made: &str) -> String {
    let mut parts: Vec<&str> = folder.split('/').filter(|p| !p.is_empty()).collect();
    for p in made.split('/') {
        match p {
            "" | "." => {}
            ".." => drop(parts.pop()),
            p => parts.push(p),
        }
    }
    parts.join("/")
}

/// 書き出す。`folder` は言語版のフォルダで、元の本では空。できたファイルの、本のフォルダからの場所を返す。
pub fn run(state: &Exporting, root: &Path, folder: &str, format: &str, profile: Option<&str>, tell: impl Fn(Step)) -> Result<String, String> {
    if format.is_empty() || !format.chars().all(|c| c.is_ascii_alphanumeric() || "-_+".contains(c)) {
        return Err(say("書き出す形式が正しくありません", "Unknown export format").into());
    }
    // ほかの形式で書き出したものを消さないように、--no-clean を付ける。
    let mut args = vec!["render", "--no-clean", "--to", format];
    if let Some(name) = profile {
        args.extend(["--profile", name]);
    }
    {
        let mut running = state.0.lock().map_err(|e| e.to_string())?;
        if running.is_some() {
            return Err(say("ほかの書き出しが終わるまでお待ちください", "Please wait for the other export to finish").into());
        }
        *running = Some(0);
    }
    let place = if folder.is_empty() { Ok(root.to_path_buf()) } else { crate::files::resolve(root, folder) };
    let started = place.and_then(|dir| spawn(&dir, &args));
    let (mut child, lines) = match started {
        Ok(x) => x,
        Err(e) => {
            *state.0.lock().map_err(|e| e.to_string())? = None;
            return Err(e);
        }
    };
    *state.0.lock().map_err(|e| e.to_string())? = Some(child.id());
    let mut said: Vec<String> = Vec::new();
    let mut output = None;
    let mut last = (0, 0);
    for line in lines {
        if let Some((done, all)) = progress(&line) {
            last = (done, all);
            tell(Step { done, all, stage: None });
        } else if let Some(name) = stage(&line) {
            tell(Step { done: last.0, all: last.1, stage: Some(name) });
        } else if let Some(path) = created(&line) {
            output = Some(from_root(folder, &path));
        }
        if !line.trim().is_empty() {
            said.push(line.trim_end().to_string());
        }
    }
    let _ = child.wait();
    let canceled = state.0.lock().map_err(|e| e.to_string())?.take().is_none();
    if canceled {
        return Err(say("キャンセルしました", "Canceled").into());
    }
    if let Some(made) = output.as_ref().filter(|p| p.ends_with(".docx")) {
        // 添えられなくても、書き出したものは使える。
        let _ = crate::files::resolve(root, made).and_then(|file| crate::word::add_pictures(&file));
    }
    // 包んでいるシェルごと止めるので、終わりの番号は当てにできない。できたファイルで見分ける。
    output.ok_or_else(|| format!("{}\n{}", say("書き出せませんでした。", "The export failed."), reason(&said)))
}

/// できたものを、いつものアプリで開くか、Finder で見せる。本のフォルダの中のものだけ。
pub fn open(root: &Path, path: &str, reveal: bool) -> Result<(), String> {
    let file = crate::files::resolve(root, path)?;
    if !file.exists() {
        return Err(format!("{}: {path}", say("ファイルが見つかりません", "File not found")));
    }
    crate::tools::open(file.as_os_str(), reveal)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_progress_and_the_result() {
        assert_eq!(created("Output created: _book/distsys.pdf"), Some("_book/distsys.pdf".into()));
        assert_eq!(stage("running lualatex - 2"), Some("lualatex - 2".into()));
        assert_eq!(stage("[1/3] a.qmd"), None);
        assert_eq!((from_root("en", "../_book/en/x.pdf"), from_root("", "_book/x.pdf")), ("_book/en/x.pdf".into(), "_book/x.pdf".into()));
        let said: Vec<String> = ["compilation failed", "! Undefined control sequence.", "l.12 \\foo"].map(String::from).into();
        assert_eq!(reason(&said), "! Undefined control sequence.\nl.12 \\foo");
    }

    fn book() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("_quarto.yml"), "project:\n  type: book\nbook:\n  title: T\n  chapters:\n    - index.qmd\n    - a.qmd\nformat:\n  epub: default\n").unwrap();
        std::fs::write(dir.path().join("_quarto-release.yml"), "project:\n  output-dir: _release\n").unwrap();
        std::fs::write(dir.path().join("index.qmd"), "# はじめに\n\n本文。\n").unwrap();
        std::fs::write(dir.path().join("a.qmd"), "# 章\n\n章の本文。\n").unwrap();
        dir
    }

    /// 本物の quarto で書き出す。入っていなければ飛ばす。
    #[test]
    fn exports_a_real_book() {
        if crate::tools::find("quarto").is_none() {
            return;
        }
        let dir = book();
        std::fs::create_dir(dir.path().join("_book")).unwrap();
        std::fs::write(dir.path().join("_book/old.pdf"), "x").unwrap();
        assert_eq!(profiles(dir.path()), ["release"]);
        let state = Exporting::default();
        let steps = Mutex::new(vec![]);
        let made = run(&state, dir.path(), "", "epub", None, |s| steps.lock().unwrap().push((s.done, s.all))).unwrap();
        assert!(made.ends_with(".epub") && dir.path().join(&made).exists(), "{made}");
        assert!(steps.lock().unwrap().contains(&(2, 2)));
        assert!(dir.path().join("_book/old.pdf").exists());
        let made = run(&state, dir.path(), "", "epub", Some("release"), |_| {}).unwrap();
        assert!(made.starts_with("_release/"), "{made}");
        // 言語版は、自分のフォルダの設定で組む。
        std::fs::create_dir(dir.path().join("en")).unwrap();
        std::fs::write(dir.path().join("en/_quarto.yml"), "project:\n  type: book\n  output-dir: ../_book/en\nlang: en\nbook:\n  title: E\n  chapters:\n    - index.qmd\nformat:\n  epub: default\n").unwrap();
        std::fs::write(dir.path().join("en/index.qmd"), "# Preface\n\nText.\n").unwrap();
        let made = run(&state, dir.path(), "en", "epub", None, |_| {}).unwrap();
        assert!(made.starts_with("_book/en/") && dir.path().join(&made).exists(), "{made}");
        assert!(run(&state, dir.path(), "..", "epub", None, |_| {}).is_err());
        assert!(run(&state, dir.path(), "", "no such", None, |_| {}).is_err());
        assert!(run(&state, dir.path(), "", "nosuchformat", None, |_| {}).unwrap_err().len() > 20);
    }

    #[test]
    fn cancels_a_running_export() {
        if crate::tools::find("quarto").is_none() {
            return;
        }
        let dir = book();
        let state = std::sync::Arc::new(Exporting::default());
        let other = state.clone();
        // 組み始めたと分かったところで止める。
        let result = run(&state, dir.path(), "", "epub", None, |_| other.cancel());
        assert!(result.is_err());
        assert!(!dir.path().join("_book").join("T.epub").exists());
    }
}
