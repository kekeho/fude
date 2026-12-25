//! 原稿の履歴を読み、記録する。
//!
//! Mac では手元の git コマンド（`cli`）、それがない Mac と、iPhone と iPad では、組み込みの git（`embedded`）を使う。
//! 画面からは相対パスと記録のIDだけを受け取る。本人の枝や準備中の変更（index）には、
//! 「記録する」を押したとき以外は触らない。

#[cfg(desktop)]
mod cli;
mod embedded;
mod share;
#[cfg(test)]
mod tests;

/// 手元の git コマンドが使えるか。
///
/// 開発ツールを入れていない Mac にも `/usr/bin/git` はあるが、呼ぶたびに「インストールしますか」という窓を出すだけなので、呼ばずに見分ける。
#[cfg(desktop)]
fn has_git() -> bool {
    static KNOWN: OnceLock<bool> = OnceLock::new();
    *KNOWN.get_or_init(|| {
        // 開発ビルドでは、入っていても、ない場合を試せる。
        if cfg!(debug_assertions) && std::env::var("FUDE_NO_GIT").is_ok() {
            return false;
        }
        match crate::tools::find("git") {
            None => false,
            Some(at) if at == Path::new("/usr/bin/git") => std::process::Command::new("/usr/bin/xcode-select").arg("-p").output().is_ok_and(|o| o.status.success() && Path::new(String::from_utf8_lossy(&o.stdout).trim()).is_dir()),
            Some(_) => true,
        }
    })
}

/// 同じ働きを、手元の git か組み込みの git で。
#[cfg(desktop)]
macro_rules! either {
    ($($name:ident($($arg:ident: $kind:ty),*) -> $out:ty;)*) => {
        $(pub fn $name(root: &Path, $($arg: $kind),*) -> Result<$out, String> {
            if has_git() { cli::$name(root, $($arg),*) } else { embedded::$name(root, $($arg),*) }
        })*
    };
}
#[cfg(desktop)]
either! {
    state() -> GitState;
    init() -> ();
    identify(name: &str, email: &str) -> ();
    log(limit: u32, skip: u32, auto: bool) -> Vec<Commit>;
    versions(rel: &str, limit: u32, auto: bool) -> Vec<Version>;
    show(id: &str, rel: &str, parent: bool) -> Option<String>;
    commit(message: &str, paths: &[String]) -> ();
    snapshot(paths: &[String]) -> bool;
}
#[cfg(mobile)]
pub use embedded::{commit, identify, init, log, show, snapshot, state, versions};
pub use share::*;

use crate::files::resolve;
use crate::lang::say;
use serde::Serialize;
use crate::cloud;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// 書いている途中の控えを置く場所。枝の一覧にも、送るもの（push）にも入らない。
const AUTO: &str = "refs/fude/auto";
const ROBOT: &str = "fude";

/// 同期しているフォルダの本では、履歴（`.git`）を本の中に置かない。書きかけのまま同期されると壊れるため。
/// 代わりに、この端末だけのこのフォルダに、本ごとに分けて置く。
static HOME: OnceLock<PathBuf> = OnceLock::new();
/// 本の見分けに使う印。本と一緒に同期される。
const BOOK_ID: &str = ".fude/history/id";

pub fn keep_in(dir: PathBuf) {
    let _ = HOME.set(dir);
}

fn home(root: &Path) -> Option<PathBuf> {
    // テストでは、フォルダごとに別の端末とみなす。
    if cfg!(test) { Some(root.parent()?.join("home")) } else { HOME.get().cloned() }
}

/// 履歴を別の場所に置く本なら、その場所。まだ印がなければ、どこにもない場所を返す。
fn own(root: &Path) -> Option<PathBuf> {
    if !cloud::synced(root) {
        return None;
    }
    let id = std::fs::read_to_string(root.join(BOOK_ID)).unwrap_or_default();
    let id: String = id.trim().chars().filter(char::is_ascii_alphanumeric).collect();
    Some(home(root)?.join(if id.is_empty() { "none" } else { &id }))
}

/// 履歴を始めるときに呼ぶ。別の場所に置く本なら、印を付けて、その場所を返す。
fn found(root: &Path) -> Result<Option<PathBuf>, String> {
    if !cloud::synced(root) {
        return Ok(None);
    }
    if crate::files::read_text(root, BOOK_ID)?.is_none() {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        crate::files::write_text(root, BOOK_ID, &format!("{now:x}\n"), None)?;
    }
    // 最初の記録の前に決めておく。あとから足すと、記録した直後に差分が残る。
    share::keep_out(root)?;
    let dir = own(root).ok_or(say("履歴の保存先がありません", "There’s nowhere to keep the history"))?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(Some(dir))
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Change {
    pub path: String,
    pub kind: &'static str,
}

#[derive(Serialize, Debug, Default)]
pub struct GitState {
    pub repo: bool,
    pub branch: Option<String>,
    pub head: Option<String>,
    /// 送っていない記録と、取り込んでいない記録の数。送り先がなければ `None`。
    pub ahead: Option<u32>,
    pub behind: Option<u32>,
    pub changes: Vec<Change>,
    /// 合流や rebase の途中なら、その名前。
    pub busy: Option<&'static str>,
    /// 記録に付ける名前とメールが決まっているか。
    pub identity: bool,
    /// 記録の送り先（GitHub など）。
    pub remote: Option<String>,
    /// ほかの端末と同期しているフォルダの中に、`.git` がそのまま置かれている。
    pub exposed: bool,
}

#[derive(Serialize, Debug)]
pub struct Commit {
    pub id: String,
    pub date: String,
    pub author: String,
    pub message: String,
    pub auto: bool,
    pub files: Vec<Change>,
}

#[derive(Serialize, Debug)]
pub struct Version {
    pub id: String,
    pub date: String,
    pub message: String,
    pub auto: bool,
    pub text: String,
}

/// 同期されるフォルダに、`.git` がそのまま置かれているか。
fn exposed(root: &Path) -> bool {
    cloud::synced(root) && root.join(".git").is_dir()
}

fn checked_id(id: &str) -> Result<&str, String> {
    let ok = (7..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit());
    ok.then_some(id).ok_or_else(|| format!("{}: {id}", say("コミット ID ではありません", "Not a commit ID")))
}

/// `2026-12-24T12:00:00+09:00` を、比べられる数にする。
fn seconds(date: &str) -> i64 {
    let n = |a: usize, b: usize| date.get(a..b).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
    let (y, m, d) = (n(0, 4) - i64::from(n(5, 7) <= 2), (n(5, 7) + 9) % 12, n(8, 10));
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + d;
    let zone = if date.ends_with('Z') { 0 } else { (n(20, 22) * 60 + n(23, 25)) * if date.get(19..20) == Some("-") { -60 } else { 60 } };
    days * 86400 + n(11, 13) * 3600 + n(14, 16) * 60 + n(17, 19) - zone
}

fn checked_paths<'a>(root: &Path, paths: &'a [String]) -> Result<Vec<&'a str>, String> {
    if paths.is_empty() {
        return Err(say("コミットする内容がありません", "There’s nothing to commit").into());
    }
    paths.iter().map(|p| resolve(root, p).map(|_| p.as_str())).collect()
}
