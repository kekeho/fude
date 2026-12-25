//! iCloud Drive など、ほかの端末と同期しているフォルダのファイルを、順番を守って読み書きする。
//!
//! 同期の係（iCloud の側）も同じファイルを読み書きするので、`NSFileCoordinator` で互いに待つ。
//! まだこの端末に来ていないファイルは、読む前に取り寄せる。

use block2::StackBlock;
use objc2::rc::Retained;
use objc2::AnyThread;
use objc2_foundation::{
    NSDate, NSError, NSFileCoordinator, NSFileCoordinatorReadingOptions, NSFileCoordinatorWritingOptions, NSFileManager, NSFileManagerItemReplacementOptions, NSFileVersion, NSString, NSURL,
};
use serde::Serialize;
use std::cell::{Cell, RefCell};
use std::fs;
use std::os::darwin::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};

/// 開いているフォルダが、同期の対象か。
static SHARED: AtomicBool = AtomicBool::new(false);

pub fn shared() -> bool {
    SHARED.load(Ordering::Relaxed)
}

/// フォルダを開いたときに呼ぶ。iPhone と iPad では、置き場所によらず順番を守る（ファイルアプリも同じ所を触るため）。
pub fn look(root: &Path) {
    let on = cfg!(target_os = "ios") || in_cloud(root);
    SHARED.store(on, Ordering::Relaxed);
}

/// iCloud Drive の中か。
pub fn in_cloud(path: &Path) -> bool {
    NSFileManager::defaultManager().isUbiquitousItemAtURL(&url(path))
}

/// 本のフォルダが、ほかの端末と同期されているか。
/// iPhone と iPad では、このアプリの中のほかは、どこも同期されうるものとして扱う。
pub fn synced(root: &Path) -> bool {
    #[cfg(test)]
    if PRETEND.lock().is_ok_and(|list| list.iter().any(|p| p == root)) {
        return true;
    }
    if cfg!(target_os = "ios") { std::env::home_dir().is_none_or(|home| !inside(root, &home)) } else { in_cloud(root) }
}

/// テストで、同期されていることにするフォルダ。
#[cfg(test)]
pub static PRETEND: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());

fn inside(path: &Path, dir: &Path) -> bool {
    let real = |p: &Path| p.canonicalize().unwrap_or_else(|_| p.into());
    real(path).starts_with(real(dir))
}

fn url(path: &Path) -> Retained<NSURL> {
    NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()))
}

fn why(e: &NSError) -> String {
    e.localizedDescription().to_string()
}

/// まだ来ていないファイルは、前の世代の iCloud では `.名前.icloud` という代わりの札で置かれる。
fn stand_in(path: &Path) -> PathBuf {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    path.with_file_name(format!(".{name}.icloud"))
}

/// 一覧に出てきた名前を、本当の名前にする。
pub fn real_name(name: &str) -> &str {
    name.strip_prefix('.').and_then(|n| n.strip_suffix(".icloud")).unwrap_or(name)
}

/// 中身がまだ来ていなくても、あれば真。
pub fn exists(path: &Path) -> bool {
    path.exists() || stand_in(path).exists()
}

/// 名前だけあって、中身がまだこの端末に来ていないか。
pub fn is_away(path: &Path) -> bool {
    const DATALESS: u32 = 0x4000_0000;
    match fs::metadata(path) {
        Ok(meta) => meta.st_flags() & DATALESS != 0,
        Err(_) => stand_in(path).exists(),
    }
}

/// 取り寄せを始める。終わるのは待たない。
pub fn fetch(path: &Path) {
    let _ = NSFileManager::defaultManager().startDownloadingUbiquitousItemAtURL_error(&url(path));
}

enum Turn {
    Read,
    Write,
}

fn coordinate<T>(path: &Path, turn: Turn, work: impl FnOnce(&Path) -> T) -> Result<T, String> {
    let work = Cell::new(Some(work));
    let done = RefCell::new(None);
    let mut error = None;
    {
        let block = StackBlock::new(|at: NonNull<NSURL>| {
            // 待っている間に、名前が変わっていることがある。
            let at = unsafe { at.as_ref() }.path().map(|p| PathBuf::from(p.to_string()));
            if let Some(work) = work.take() {
                *done.borrow_mut() = Some(work(at.as_deref().unwrap_or(path)));
            }
        });
        let (c, at) = (NSFileCoordinator::initWithFilePresenter(NSFileCoordinator::alloc(), None), url(path));
        match turn {
            Turn::Read => c.coordinateReadingItemAtURL_options_error_byAccessor(&at, NSFileCoordinatorReadingOptions::empty(), Some(&mut error), &block),
            Turn::Write => c.coordinateWritingItemAtURL_options_error_byAccessor(&at, NSFileCoordinatorWritingOptions::ForReplacing, Some(&mut error), &block),
        }
    }
    done.into_inner().ok_or_else(|| error.map(|e| why(&e)).unwrap_or_default())
}

/// 読む。まだ来ていなければ、来るまで待つ。
pub fn reading<T>(path: &Path, work: impl FnOnce(&Path) -> T) -> Result<T, String> {
    coordinate(path, Turn::Read, work)
}

/// 中身を入れ替える。書きかけのファイルが同期されないように、よそで作ってから置き換える。
pub fn replace(path: &Path, bytes: &[u8], still: impl FnOnce(&Path) -> bool) -> Result<bool, String> {
    let dir = path.parent().unwrap_or(path);
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let made = std::env::temp_dir().join(format!("fude-{}-{}", std::process::id(), path.file_name().unwrap_or_default().to_string_lossy()));
    fs::write(&made, bytes).map_err(|e| e.to_string())?;
    let result = coordinate(path, Turn::Write, |at| {
        if !still(at) {
            return Ok(false);
        }
        if !at.exists() {
            return fs::copy(&made, at).map(|_| true).map_err(|e| e.to_string());
        }
        NSFileManager::defaultManager()
            .replaceItemAtURL_withItemAtURL_backupItemName_options_resultingItemURL_error(&url(at), &url(&made), None, NSFileManagerItemReplacementOptions::empty(), None)
            .map(|_| true)
            .map_err(|e| why(&e))
    });
    let _ = fs::remove_file(&made);
    result?
}

/// 別々の端末で同時に書き換えられ、iCloud が選ばなかったほうの版。
#[derive(Serialize)]
pub struct Rival {
    pub path: String,
    /// 書いた端末の名前。
    pub device: Option<String>,
    /// 1970年からの秒。
    pub at: Option<f64>,
    pub text: String,
}

pub fn rivals(root: &Path, rel: &str) -> Vec<Rival> {
    let Some(list) = NSFileVersion::unresolvedConflictVersionsOfItemAtURL(&url(&root.join(rel))) else { return vec![] };
    let read = |v: &NSFileVersion| {
        let at = PathBuf::from(v.URL().path()?.to_string());
        Some(Rival {
            path: rel.into(),
            device: v.localizedNameOfSavingComputer().map(|n| n.to_string()),
            at: v.modificationDate().map(|d: Retained<NSDate>| d.timeIntervalSince1970()),
            text: reading(&at, |p| fs::read_to_string(p).ok()).ok().flatten()?,
        })
    };
    list.iter().filter_map(|v| read(&v)).collect()
}

/// 選び終えた。残りの版を片付ける。
pub fn settle(path: &Path) -> Result<(), String> {
    let at = url(path);
    for v in NSFileVersion::unresolvedConflictVersionsOfItemAtURL(&at).iter().flat_map(|l| l.iter()) {
        v.setResolved(true);
    }
    NSFileVersion::removeOtherVersionsOfItemAtURL_error(&at).map_err(|e| why(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_and_replaces_in_turn() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("章/時間 と 順序.qmd");
        assert!(replace(&file, "一".as_bytes(), |at| !at.exists()).unwrap());
        assert_eq!(reading(&file, |p| fs::read_to_string(p).unwrap()).unwrap(), "一");
        // 書く直前に中身が変わっていたら、書かない。
        let same = |want: &'static str| move |at: &Path| fs::read_to_string(at).is_ok_and(|t| t == want);
        assert!(!replace(&file, "三".as_bytes(), same("二")).unwrap());
        assert!(replace(&file, "二".as_bytes(), same("一")).unwrap());
        assert_eq!(fs::read_to_string(&file).unwrap(), "二");
        assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
        assert!(!in_cloud(&file) && !is_away(&file) && rivals(dir.path(), "章/時間 と 順序.qmd").is_empty());
    }

    #[test]
    fn sees_files_that_have_not_arrived() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(".時間.qmd.icloud"), "").unwrap();
        let file = dir.path().join("時間.qmd");
        assert!(!file.exists() && exists(&file) && is_away(&file));
        assert_eq!((real_name(".時間.qmd.icloud"), real_name("時間.qmd"), real_name(".fude")), ("時間.qmd", "時間.qmd", ".fude"));
    }
}
