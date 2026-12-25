//! Android だけのこと。画面の側からは、iPhone と iPad（`ios.rs`）と同じ名前で呼ぶ。
//! Android のフォルダ選びは、ふつうのファイルの場所を返さない。本は、アプリの中の置き場所に作るか、Git から取り込む。

use crate::lang::say;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const SERVICE: &str = "fude.git";

pub fn pick_folder(_: &AppHandle) -> Result<Option<PathBuf>, String> {
    Err(say("Android では、新しい本を作成するか、Git からクローンしてください", "On Android, create a new book or clone one with Git").into())
}
/// 新しい本の置き場所。
pub fn pick_place(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let dir = app.path().document_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(Some(dir))
}
pub fn font_files() -> Vec<PathBuf> {
    std::fs::read_dir("/system/fonts").map(|d| d.flatten().map(|f| f.path()).collect()).unwrap_or_default()
}
pub fn dress(app: &AppHandle) {
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = crate::secrets::HOME.set(dir);
    }
    // 組み込みの git が、端末の証明書を使うようにする。
    let _ = unsafe { git2::opts::set_ssl_cert_dir("/system/etc/security/cacerts") };
}
pub fn secret(host: &str) -> Option<String> {
    crate::secrets::get(SERVICE, host)
}
pub fn keep_secret(host: &str, secret: &str) -> Result<(), String> {
    crate::secrets::set(SERVICE, host, secret)
}
pub fn bookmark(path: &Path) -> Option<Vec<u8>> {
    Some(path.to_string_lossy().into_owned().into_bytes())
}
pub fn follow(bookmark: &[u8]) -> Option<PathBuf> {
    Some(PathBuf::from(String::from_utf8(bookmark.to_vec()).ok()?)).filter(|p| p.is_dir())
}
