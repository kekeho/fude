//! アプリの自動アップデート。GitHub のリリースに載った新しい版を取り込む。
//! 受け取ったものが本物かどうかは、`tauri.conf.json` の公開鍵で確かめてから入れる。

use std::sync::Mutex;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

/// 取り込んだ版と、まだ入れていない中身。
static READY: Mutex<Option<(String, Option<(Update, Vec<u8>)>)>> = Mutex::new(None);

/// 動かしたまま入れ替えられるか。Windows では、入れるときにアプリが終わる。deb と rpm では、管理者のパスワードが要る。
fn silent() -> bool {
    cfg!(target_os = "macos") || (cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some())
}

/// 新しい版があれば取り込み、その番号を返す。
#[tauri::command]
pub async fn update_fetch(app: AppHandle) -> Result<Option<String>, String> {
    // 開発中のアプリは、配布版に置き換えない。`FUDE_UPDATE` は、更新そのものを試すとき。
    if cfg!(debug_assertions) && std::env::var_os("FUDE_UPDATE").is_none() {
        return Ok(None);
    }
    let why = |e: tauri_plugin_updater::Error| e.to_string();
    let Some(update) = app.updater().map_err(why)?.check().await.map_err(why)? else { return Ok(None) };
    let version = update.version.clone();
    if READY.lock().unwrap().as_ref().is_some_and(|(v, _)| *v == version) {
        return Ok(Some(version));
    }
    let bytes = update.download(|_, _| {}, || {}).await.map_err(why)?;
    let left = if silent() {
        update.install(bytes).map_err(why)?;
        None
    } else {
        Some((update, bytes))
    };
    *READY.lock().unwrap() = Some((version.clone(), left));
    Ok(Some(version))
}

/// 新しい版で起動し直す。原稿は、呼ぶ前に保存しておく。
#[tauri::command]
pub fn update_restart(app: AppHandle) -> Result<(), String> {
    if let Some((_, Some((update, bytes)))) = READY.lock().unwrap().take() {
        update.install(bytes).map_err(|e| e.to_string())?;
    }
    app.restart()
}
