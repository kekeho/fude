//! iCloud Drive のない端末での読み書き。`cloud.rs` と同じ名前で呼べるようにする。

use serde::Serialize;
use std::fs;
use std::path::Path;

pub fn shared() -> bool {
    false
}
pub fn look(_: &Path) {}
pub fn synced(_: &Path) -> bool {
    false
}
pub fn real_name(name: &str) -> &str {
    name
}
pub fn exists(path: &Path) -> bool {
    path.exists()
}
pub fn is_away(_: &Path) -> bool {
    false
}
pub fn fetch(_: &Path) {}
pub fn reading<T>(path: &Path, work: impl FnOnce(&Path) -> T) -> Result<T, String> {
    Ok(work(path))
}
/// 書きかけのファイルが残らないように、隣に作ってから置き換える。
pub fn replace(path: &Path, bytes: &[u8], still: impl FnOnce(&Path) -> bool) -> Result<bool, String> {
    if !still(path) {
        return Ok(false);
    }
    let dir = path.parent().unwrap_or(path);
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let made = dir.join(format!(".fude-{}-{}", std::process::id(), path.file_name().unwrap_or_default().to_string_lossy()));
    fs::write(&made, bytes).and_then(|()| fs::rename(&made, path)).map_err(|e| e.to_string())?;
    Ok(true)
}
#[derive(Serialize)]
pub struct Rival {
    pub path: String,
    pub device: Option<String>,
    pub at: Option<f64>,
    pub text: String,
}
pub fn rivals(_: &Path, _: &str) -> Vec<Rival> {
    vec![]
}
pub fn settle(_: &Path) -> Result<(), String> {
    Ok(())
}
