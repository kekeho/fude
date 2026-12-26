//! 開いているフォルダの中だけを読み書きする。

use crate::cloud;
use crate::lang::say;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

/// 相対パスを、根の中の絶対パスにする。`..`、絶対パス、外へ出るシンボリックリンクは断る。
pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    let plain = rel_path
        .components()
        .all(|c| matches!(c, Component::Normal(_)));
    if rel.is_empty() || !plain {
        return Err(format!("{}: {rel}", say("フォルダの外のファイルは開けません", "Can’t open files outside the folder")));
    }
    let path = root.join(rel_path);
    // まだないファイルは、存在するいちばん近い親で確かめる。
    let mut probe = path.as_path();
    while !probe.exists() {
        probe = probe.parent().ok_or(say("親フォルダが見つかりません", "The parent folder doesn’t exist"))?;
    }
    let real = probe.canonicalize().map_err(|e| e.to_string())?;
    let real_root = root.canonicalize().map_err(|e| e.to_string())?;
    if !real.starts_with(&real_root) {
        return Err(format!("{}: {rel}", say("フォルダの外のファイルは開けません", "Can’t open files outside the folder")));
    }
    Ok(path)
}

/// 原稿の一覧。隠しフォルダと、生成物の置き場所は見ない。
pub fn list_qmd(root: &Path) -> Vec<String> {
    fn walk(dir: &Path, root: &Path, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let name = cloud::real_name(&name);
            let Ok(kind) = entry.file_type() else { continue };
            let path = dir.join(name);
            if kind.is_dir() {
                let skip = name.starts_with('.')
                    || matches!(name, "_book" | "_site" | "_extensions" | "node_modules" | "build")
                    // 英語版など、設定を別に持つフォルダは別の本。
                    || cloud::exists(&path.join("_quarto.yml"));
                if !skip {
                    walk(&path, root, out);
                }
            } else if kind.is_file() && name.ends_with(".qmd") {
                if let Ok(rel) = path.strip_prefix(root) {
                    out.push(rel.to_string_lossy().into_owned());
                }
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, &mut out);
    out.sort();
    out
}

/// 本の言語版（`en` など）。元の本の中にあり、自分の `_quarto.yml` を持つ。
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Edition {
    folder: String,
    /// 本のフォルダからの場所。
    files: Vec<String>,
}

/// 言語の符号らしい名前か（`en`、`zh-TW`）。本当に言語かどうかは、画面の側で確かめる。
fn is_lang(name: &str) -> bool {
    let mut parts = name.split('-');
    parts.next().is_some_and(|p| (2..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_lowercase())) && parts.all(|p| (2..=8).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_alphanumeric()))
}

pub fn editions(root: &Path) -> Vec<Edition> {
    let mut names: Vec<String> = fs::read_dir(root).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|k| k.is_dir())).filter_map(|e| e.file_name().into_string().ok()).filter(|n| is_lang(n) && cloud::exists(&root.join(n).join("_quarto.yml"))).collect();
    names.sort();
    names.into_iter().map(|folder| Edition { files: list_qmd(&root.join(&folder)).into_iter().map(|f| format!("{folder}/{f}")).collect(), folder }).collect()
}

pub fn read_text(root: &Path, rel: &str) -> Result<Option<String>, String> {
    let Some(bytes) = read(&resolve(root, rel)?)? else { return Ok(None) };
    String::from_utf8(bytes).map(Some).map_err(|e| e.to_string())
}

/// ファイルがなければ `None`。まだこの端末に来ていないだけのときは、来るまで待つ。
pub fn read(path: &Path) -> Result<Option<Vec<u8>>, String> {
    if !cloud::exists(path) {
        return Ok(None);
    }
    if cloud::shared() { cloud::reading(path, |p| fs::read(p))? } else { fs::read(path) }.map(Some).map_err(|e| e.to_string())
}

/// 書く前に、いまの中身が `expected`（最後に読んだもの）と同じか確かめる。
/// 違えば書かずに `false` を返す。書き込みは一時ファイルからの置き換えで行う。
pub fn write_text(root: &Path, rel: &str, text: &str, expected: Option<&str>) -> Result<bool, String> {
    let path = resolve(root, rel)?;
    let current = read_text(root, rel)?;
    if current.as_deref() != expected {
        return Ok(false);
    }
    if cloud::shared() {
        // 順番を待っている間に、ほかの端末の変更が届いていることがある。
        return cloud::replace(&path, text.as_bytes(), |at| fs::read(at).ok().as_deref() == expected.map(str::as_bytes));
    }
    replace(path, text.as_bytes())?;
    Ok(true)
}

/// 新しい本のフォルダを作る。同じ名前のものがあれば、中身があってもなくても触らない。
pub fn create(place: &Path, name: &str, files: &[(String, String)]) -> Result<PathBuf, String> {
    if name.trim().is_empty() || name.starts_with('.') || name.contains(['/', '\\', '\0']) {
        return Err(say("フォルダの名前にできない書名です", "This title can’t be used as a folder name").into());
    }
    let root = place.join(name);
    fs::create_dir(&root).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => format!("{}: {name}", say("同じ名前のフォルダがすでにあります", "A folder with this name already exists")),
        _ => format!("{}: {e}", say("フォルダを作成できません", "Can’t create the folder")),
    })?;
    for (rel, text) in files {
        write_text(&root, rel, text, None)?;
    }
    Ok(root)
}

/// 付属の本を、選んだ場所に写す。前に写したものがあれば、番号を付けて新しく作る。
pub fn copy_book(from: &Path, place: &Path, name: &str) -> Result<PathBuf, String> {
    fn walk(from: &Path, to: &Path) -> std::io::Result<()> {
        fs::create_dir(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            let name = entry.file_name();
            // 組んだ結果は持っていかない。
            if ["_book", ".quarto", ".DS_Store"].iter().any(|x| name == *x) {
                continue;
            }
            // `.` で始まるフォルダは、アプリに入れるときに落ちることがあるので、別の名前で入れてある。
            let target = to.join(if name == "dot-fude" { ".fude".into() } else if name == "dot-gitignore" { ".gitignore".into() } else { name });
            if entry.path().is_dir() { walk(&entry.path(), &target)? } else { fs::write(&target, fs::read(entry.path())?)? }
        }
        Ok(())
    }
    if !from.is_dir() {
        return Err(say("マニュアルが見つかりません", "The manual can’t be found").into());
    }
    let root = (1..).map(|n| place.join(if n == 1 { name.to_string() } else { format!("{name} {n}") })).find(|p| !p.exists()).unwrap();
    walk(from, &root).map_err(|e| format!("{}: {e}", say("フォルダを作成できません", "Can’t create the folder")))?;
    Ok(root)
}

/// 作り直せるファイル（表紙の PDF など）を書く。前の中身は確かめない。
pub fn write_bytes(root: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    let path = resolve(root, rel)?;
    if fs::read(&path).is_ok_and(|now| now == bytes) {
        return Ok(());
    }
    if cloud::shared() {
        return cloud::replace(&path, bytes, |_| true).map(drop);
    }
    replace(path, bytes)
}

/// 設定、つながり、原稿、メモのファイル。ないものも入る。
fn book_files(root: &Path) -> Vec<String> {
    let mut files = vec!["_quarto.yml".to_string(), ".fude/logic.json".into()];
    let editions = editions(root);
    files.extend(editions.iter().map(|e| format!("{}/_quarto.yml", e.folder)));
    for qmd in list_qmd(root).into_iter().chain(editions.into_iter().flat_map(|e| e.files)) {
        files.push(format!(".fude/{qmd}.json"));
        files.push(qmd);
    }
    files
}

/// 2つの端末で同時に書き換えられたファイルの、選ばれなかったほうの版。
pub fn rivals(root: &Path) -> Vec<cloud::Rival> {
    if !cloud::shared() {
        return vec![];
    }
    book_files(root).iter().flat_map(|f| cloud::rivals(root, f)).collect()
}

/// 本を開くのに要るファイルのうち、まだこの端末に来ていないものの数。取り寄せも始める。
pub fn awaited(root: &Path) -> usize {
    if !cloud::shared() {
        return 0;
    }
    let away = book_files(root).into_iter().map(|f| root.join(f)).filter(|p| cloud::is_away(p));
    away.inspect(|p| cloud::fetch(p)).count()
}

fn replace(path: PathBuf, bytes: &[u8]) -> Result<(), String> {
    // シンボリックリンクは、リンクそのものを置き換えずに指す先へ書く。
    let path = if path.exists() {
        path.canonicalize().map_err(|e| e.to_string())?
    } else {
        path
    };
    let dir = path.parent().ok_or(say("親フォルダが見つかりません", "The parent folder doesn’t exist"))?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let tmp = dir.join(format!(".{name}.fude-tmp"));
    let result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        if let Ok(meta) = fs::metadata(&path) {
            fs::set_permissions(&tmp, meta.permissions())?;
        }
        fs::rename(&tmp, &path)
    })();
    if let Err(e) = result {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

const SOURCES: &str = "sources";
const FIGURES: &str = "figures";
const SOURCE_TYPES: [&str; 7] = ["pdf", "png", "jpg", "jpeg", "svg", "gif", "webp"];

/// `sources/` の中の PDF と画像。
pub fn list_sources(root: &Path) -> Vec<String> {
    fn walk(dir: &Path, root: &Path, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let name = cloud::real_name(&name);
            if name.starts_with('.') {
                continue;
            }
            let path = dir.join(name);
            if path.is_dir() {
                walk(&path, root, out);
            } else if path.extension().is_some_and(|e| SOURCE_TYPES.contains(&e.to_string_lossy().to_lowercase().as_str())) {
                if let Ok(rel) = path.strip_prefix(root) {
                    out.push(rel.to_string_lossy().into_owned());
                }
            }
        }
    }
    let mut out = Vec::new();
    walk(&root.join(SOURCES), root, &mut out);
    out.sort();
    out
}

/// `sources/` にコピーする。
pub fn import_source(root: &Path, from: &Path) -> Result<String, String> {
    let name = from.file_name().unwrap_or_default().to_string_lossy();
    add_file(root, SOURCES, &name, &fs::read(from).map_err(|e| e.to_string())?)
}

/// 本の `figures`、または言語版の `en/figures` など。
/// 表紙を置く場所。言語版は、自分の表紙を持てる。
pub fn cover_place(folder: &str) -> Result<String, String> {
    match folder {
        "" => Ok("cover".into()),
        lang if is_lang(lang) => Ok(format!("{lang}/cover")),
        _ => Err(folder.into()),
    }
}

fn is_figures(folder: &str) -> bool {
    folder == FIGURES || folder.strip_suffix(FIGURES).and_then(|f| f.strip_suffix('/')).is_some_and(is_lang)
}

/// 言語版の `figures/` や TeX 書き出し先の `_tex/figures/`（言語版は `_tex/<lang>/figures/`）に図を写す。
pub fn put_figure(root: &Path, rel: &str, data: &[u8]) -> Result<(), String> {
    let mut parts = rel.split('/');
    let ok = match parts.next() {
        Some("_tex") => match parts.next() {
            Some(FIGURES) => parts.next().is_some(),
            Some(lang) if is_lang(lang) => parts.next() == Some(FIGURES) && parts.next().is_some(),
            _ => false,
        },
        Some(lang) if is_lang(lang) => parts.next() == Some(FIGURES) && parts.next().is_some(),
        _ => false,
    };
    if !ok {
        return Err(say("この場所には図を置けません", "Figures can’t be placed there").into());
    }
    write_bytes(root, rel, data)
}

/// 画像や PDF を、本の `sources/` か `figures/` に置く。同じ中身ならそのまま使い、名前だけ同じなら番号を付ける。
/// `sources/` をここで作るときは、中身を git に入れない設定も置く（論文の PDF を公開しないため）。
pub fn add_file(root: &Path, folder: &str, name: &str, data: &[u8]) -> Result<String, String> {
    let name = Path::new(name);
    let stem = name.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let ext = name.extension().unwrap_or_default().to_string_lossy().into_owned();
    if !(folder == SOURCES || is_figures(folder)) || stem.is_empty() || !SOURCE_TYPES.contains(&ext.to_lowercase().as_str()) {
        return Err(say("この種類のファイルは追加できません", "This kind of file can’t be added").into());
    }
    let dir = root.join(folder);
    if folder == SOURCES && !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        fs::write(dir.join(".gitignore"), "# 根拠の資料。公開しないように、git には入れない。\n*\n!.gitignore\n").map_err(|e| e.to_string())?;
    }
    for n in 1.. {
        let rel = if n == 1 { format!("{folder}/{stem}.{ext}") } else { format!("{folder}/{stem}-{n}.{ext}") };
        let to = resolve(root, &rel)?;
        if to.exists() {
            if fs::read(&to).map_err(|e| e.to_string())? != data {
                continue;
            }
        } else {
            replace(to, data)?;
        }
        return Ok(rel);
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_inside_root() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.qmd"), "x").unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("link")).unwrap();
        for bad in ["", "../a.qmd", "/etc/hosts", "a/../../b", "link/secret.qmd", "link/new.qmd"] {
            assert!(resolve(dir.path(), bad).is_err(), "{bad}");
        }
        assert!(resolve(dir.path(), "chapters/new.qmd").is_ok());
    }

    #[test]
    fn refuses_to_overwrite_outside_changes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(write_text(root, "a/b.qmd", "1", None).unwrap());
        assert!(write_text(root, "a/b.qmd", "2", Some("1")).unwrap());
        fs::write(root.join("a/b.qmd"), "別の道具が書いた").unwrap();
        assert!(!write_text(root, "a/b.qmd", "3", Some("2")).unwrap());
        assert!(!write_text(root, "a/b.qmd", "3", None).unwrap());
        assert_eq!(read_text(root, "a/b.qmd").unwrap().unwrap(), "別の道具が書いた");
        assert_eq!(fs::read_dir(root.join("a")).unwrap().count(), 1, "一時ファイルが残らない");
    }

    #[test]
    fn lists_only_manuscripts() {
        let dir = tempfile::tempdir().unwrap();
        for p in ["index.qmd", "c/x.qmd", "_book/x.qmd", ".fude/x.qmd", "c/x.md"] {
            let path = dir.path().join(p);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "").unwrap();
        }
        fs::write(dir.path().join("_quarto.yml"), "").unwrap();
        fs::create_dir_all(dir.path().join("en")).unwrap();
        fs::write(dir.path().join("en/_quarto.yml"), "").unwrap();
        fs::write(dir.path().join("en/index.qmd"), "").unwrap();
        assert_eq!(list_qmd(dir.path()), ["c/x.qmd", "index.qmd"]);
        assert_eq!(list_qmd(&dir.path().join("en")), ["index.qmd"]);
        // 言語版は、別の一覧にする。設定のないフォルダや、言語の名前でないフォルダは入れない。
        for p in ["sample/_quarto.yml", "sample/index.qmd", "fr/index.qmd", "zh-TW/_quarto.yml", "zh-TW/c/x.qmd"] {
            let path = dir.path().join(p);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "").unwrap();
        }
        let found = editions(dir.path());
        assert_eq!(found, [Edition { folder: "en".into(), files: vec!["en/index.qmd".into()] }, Edition { folder: "zh-TW".into(), files: vec!["zh-TW/c/x.qmd".into()] }]);
        assert!(book_files(dir.path()).contains(&".fude/en/index.qmd.json".to_string()));
    }

    #[test]
    fn imports_sources_without_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        let from = tempfile::tempdir().unwrap();
        let file = from.path().join("論文.pdf");
        fs::write(&file, "1").unwrap();
        assert_eq!(import_source(dir.path(), &file).unwrap(), "sources/論文.pdf");
        assert_eq!(import_source(dir.path(), &file).unwrap(), "sources/論文.pdf");
        fs::write(&file, "2").unwrap();
        assert_eq!(import_source(dir.path(), &file).unwrap(), "sources/論文-2.pdf");
        assert_eq!(fs::read_to_string(dir.path().join("sources/論文.pdf")).unwrap(), "1");
        assert!(fs::read_to_string(dir.path().join("sources/.gitignore")).unwrap().contains("*"));
        assert_eq!(list_sources(dir.path()).len(), 2);
    }

    #[test]
    fn puts_figures_only_in_figure_folders() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(add_file(dir.path(), "en/figures", "a.png", b"1").unwrap(), "en/figures/a.png");
        for bad in ["chapters", "sample/figures", "en/chapters", "../figures", "en/x/figures"] {
            assert!(add_file(dir.path(), bad, "a.png", b"1").is_err(), "{bad}");
        }
        put_figure(dir.path(), "en/figures/sub/b.svg", b"<svg/>").unwrap();
        put_figure(dir.path(), "en/figures/sub/b.svg", b"<svg></svg>").unwrap();
        assert_eq!(fs::read(dir.path().join("en/figures/sub/b.svg")).unwrap(), b"<svg></svg>");
        put_figure(dir.path(), "_tex/figures/c.pdf", b"%PDF").unwrap();
        assert_eq!(fs::read(dir.path().join("_tex/figures/c.pdf")).unwrap(), b"%PDF");
        put_figure(dir.path(), "_tex/en/figures/c.pdf", b"%PDF").unwrap();
        assert_eq!(fs::read(dir.path().join("_tex/en/figures/c.pdf")).unwrap(), b"%PDF");
        for bad in ["figures/b.svg", "en/b.svg", "en/figures", "en/figures/../../x", "en/chapters/a.qmd"] {
            assert!(put_figure(dir.path(), bad, b"x").is_err(), "{bad}");
        }
    }

    #[test]
    fn keeps_an_existing_sources_folder_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("sources")).unwrap();
        let file = dir.path().join("a.png");
        fs::write(&file, "x").unwrap();
        import_source(dir.path(), &file).unwrap();
        assert!(!dir.path().join("sources/.gitignore").exists());
    }

    #[test]
    fn creates_a_new_book_without_touching_others() {
        let dir = tempfile::tempdir().unwrap();
        let files = vec![("_quarto.yml".into(), "lang: ja\n".into()), ("chapters/chapter-1.qmd".into(), "# 第一章\n".into())];
        let root = create(dir.path(), "夜の図書館", &files).unwrap();
        assert_eq!(fs::read_to_string(root.join("chapters/chapter-1.qmd")).unwrap(), "# 第一章\n");
        // 2度目は、すでにある本に触らずに断る。
        fs::write(root.join("_quarto.yml"), "mine").unwrap();
        assert!(create(dir.path(), "夜の図書館", &files).is_err());
        assert_eq!(fs::read_to_string(root.join("_quarto.yml")).unwrap(), "mine");
        for bad in ["", " ", "../x", "a/b", ".hidden"] {
            assert!(create(dir.path(), bad, &files).is_err(), "{bad}");
        }
    }

    #[test]
    fn copies_the_manual_each_time_to_a_new_folder() {
        let dir = tempfile::tempdir().unwrap();
        let from = Path::new(env!("CARGO_MANIFEST_DIR")).join("../manual");
        let first = copy_book(&from, dir.path(), "fude の使い方").unwrap();
        fs::write(first.join("index.qmd"), "書き換えた").unwrap();
        let second = copy_book(&from, dir.path(), "fude の使い方").unwrap();
        assert_eq!(second.file_name().unwrap(), "fude の使い方 2");
        assert_eq!(fs::read_to_string(first.join("index.qmd")).unwrap(), "書き換えた");
        for f in ["_quarto.yml", "chapters/why.qmd", ".fude/logic.json", ".fude/chapters/why.qmd.json", "figures/screen.png", "sources/speed.pdf", "cover/cover.pdf", ".gitignore"] {
            assert!(second.join(f).is_file(), "{f}");
        }
        assert!(!second.join("dot-fude").exists());
        assert!(copy_book(&dir.path().join("none"), dir.path(), "x").is_err());
    }
}
