mod ai;
mod archive;
#[cfg(target_vendor = "apple")]
mod cloud;
#[cfg(not(target_vendor = "apple"))]
#[path = "plain_cloud.rs"]
mod cloud;
mod cover;
#[cfg(desktop)]
mod export;
mod files;
mod http;
mod intake;
mod kana;
mod git;
#[cfg(target_os = "ios")]
mod ios;
#[cfg(target_os = "android")]
#[path = "droid.rs"]
mod ios;
mod lang;
#[cfg(desktop)]
mod preview;
mod secrets;
mod tools;
#[cfg(desktop)]
mod update;
#[cfg(desktop)]
mod word;

use lang::say;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{ipc::Response, AppHandle, Manager, State};
#[cfg(desktop)]
use tauri::{Emitter, Wry};
use tauri_plugin_dialog::DialogExt;
use tools::Running;

/// 開いているフォルダ。画面側からは相対パスしか受け取らない。
#[derive(Default)]
struct Project(Mutex<Option<PathBuf>>);

#[derive(Serialize)]
struct ProjectInfo {
    name: String,
    path: String,
    files: Vec<String>,
    quarto: Option<String>,
    /// 言語版。
    editions: Vec<files::Edition>,
    /// まだこの端末に来ていないファイルの数（iCloud Drive の本）。0 でなければ、来るまで中身を読まない。
    away: usize,
}

fn root(project: &State<Project>) -> Result<PathBuf, String> {
    let guard = project.0.lock().map_err(|e| e.to_string())?;
    guard.clone().ok_or_else(|| say("フォルダが開かれていません", "No folder is open").into())
}

fn info(root: &Path) -> ProjectInfo {
    let away = files::awaited(root);
    ProjectInfo {
        name: name_of(root),
        path: root.to_string_lossy().into_owned(),
        files: files::list_qmd(root),
        editions: files::editions(root),
        quarto: if away > 0 { None } else { files::read_text(root, "_quarto.yml").ok().flatten() },
        away,
    }
}

/// 画面の言語に、メニューと断りの言葉を合わせる。次に開くときのために覚えておく。
#[tauri::command]
fn set_language(app: AppHandle, lang: String) -> Result<(), String> {
    lang::set(&lang);
    if let Some(file) = config_file(&app, "language") {
        if let Some(dir) = file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = fs::write(file, &lang);
    }
    remenu(&app);
    Ok(())
}

/// 言語や最近開いたフォルダが変わったら、メニューバーを作り直す。
fn remenu(app: &AppHandle) {
    #[cfg(desktop)]
    let _ = menu(app).and_then(|m| app.set_menu(m));
    #[cfg(mobile)]
    let _ = app;
}

/// 前に選んだ言語で始める。
fn speak(app: &AppHandle) {
    if let Some(lang) = config_file(app, "language").and_then(|f| fs::read_to_string(f).ok()) {
        lang::set(&lang);
    }
}

/// 最近開いたフォルダ。新しいものから。
const RECENT: usize = 8;

fn config_file(app: &AppHandle, name: &str) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(name))
}

fn recent(app: &AppHandle) -> Vec<PathBuf> {
    let read = |name| config_file(app, name).and_then(|f| fs::read_to_string(f).ok());
    // 前の版は、最後のフォルダだけを `last-project` に書いていた。
    let list = read("recent-projects").or_else(|| read("last-project")).unwrap_or_default();
    let list = list.lines().filter(|l| !l.is_empty()).map(PathBuf::from);
    #[cfg(mobile)]
    return shelf::with_own(app, list);
    #[cfg(desktop)]
    list.filter(|p| p.is_dir()).collect()
}

/// アプリの中の置き場所。ファイルアプリでは「このiPad内 › fude」に見える。
#[cfg(mobile)]
mod shelf {
    use super::*;

    pub fn dir(app: &AppHandle) -> Option<PathBuf> {
        app.path().document_dir().ok()
    }

    /// 最近の一覧に、アプリの中にある本を足す。
    /// アプリを入れ直すと、アプリの中の場所は変わるので、いまの場所に直す。
    pub fn with_own(app: &AppHandle, list: impl Iterator<Item = PathBuf>) -> Vec<PathBuf> {
        let Some(dir) = dir(app) else { return list.collect() };
        let own = |p: &Path| p.to_string_lossy().split_once("/Containers/Data/Application/")?.1.split_once("/Documents/").map(|(_, rest)| dir.join(rest));
        // アプリの外は、入る許しを得るまで、あるかどうかも分からない。
        let mut out: Vec<PathBuf> = list.map(|p| own(&p).unwrap_or(p)).filter(|p| !p.starts_with(&dir) || p.is_dir()).collect();
        let mut found: Vec<PathBuf> = fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.join("_quarto.yml").is_file() && !out.contains(p)).collect();
        found.sort();
        out.append(&mut found);
        out
    }
}

fn opened(app: &AppHandle, project: &State<Project>, path: PathBuf) -> Result<ProjectInfo, String> {
    let mut list = recent(app);
    list.retain(|p| *p != path);
    list.insert(0, path.clone());
    list.truncate(RECENT);
    if let Some(file) = config_file(app, "recent-projects") {
        if let Some(dir) = file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let text: String = list.iter().map(|p| format!("{}\n", p.to_string_lossy())).collect();
        let _ = fs::write(file, text);
    }
    #[cfg(mobile)]
    marks::keep(app, &list, &path);
    cloud::look(&path);
    let before = project.0.lock().map_err(|e| e.to_string())?.replace(path.clone());
    #[cfg(desktop)]
    if before.as_ref() != Some(&path) {
        preview::close(app);
    }
    let _ = before;
    remenu(app);
    Ok(info(&path))
}

/// 選んだフォルダに、次からも入れるようにする印。場所ごとに1つ。
#[cfg(mobile)]
mod marks {
    use super::*;
    use std::collections::BTreeMap;

    type Marks = BTreeMap<PathBuf, Vec<u8>>;
    fn read(app: &AppHandle) -> Marks {
        config_file(app, "bookmarks.json").and_then(|f| fs::read(f).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    /// 一覧から外れたものは捨てる。
    pub fn keep(app: &AppHandle, list: &[PathBuf], path: &Path) {
        let mut marks = read(app);
        marks.retain(|p, _| list.contains(p));
        if let Some(mark) = ios::bookmark(path) {
            marks.insert(path.into(), mark);
        }
        if let (Some(file), Ok(text)) = (config_file(app, "bookmarks.json"), serde_json::to_vec(&marks)) {
            let _ = fs::write(file, text);
        }
    }

    /// 前に選んだフォルダに入る。移されていれば、一覧の場所も直す。
    pub fn follow(app: &AppHandle, path: &Path) -> Option<PathBuf> {
        let found = ios::follow(read(app).get(path)?)?;
        if found != path {
            let list = recent(app).iter().map(|p| format!("{}\n", if p == path { &found } else { p }.to_string_lossy())).collect::<String>();
            let _ = fs::write(config_file(app, "recent-projects")?, list);
        }
        Some(found)
    }
}

/// 前に開いたフォルダに入れるようにする。
fn enter(app: &AppHandle, path: PathBuf) -> Result<PathBuf, String> {
    #[cfg(mobile)]
    if shelf::dir(app).is_some_and(|dir| path.starts_with(dir)) && path.is_dir() {
        return Ok(path);
    }
    #[cfg(mobile)]
    let path = marks::follow(app, &path).ok_or(say("フォルダが見つかりません。もう一度選択してください", "The folder can’t be found. Please choose it again"))?;
    let _ = app;
    Ok(path)
}

fn pick_folder(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    #[cfg(mobile)]
    return ios::pick_folder(app);
    #[cfg(desktop)]
    app.dialog().file().set_title(say("本のフォルダを開く", "Open a Book Folder")).blocking_pick_folder().map(|p| p.into_path().map_err(|e| e.to_string())).transpose()
}

/// フォルダを選ばせる。やめたら `None`。
#[tauri::command]
async fn pick_project(app: AppHandle, project: State<'_, Project>) -> Result<Option<ProjectInfo>, String> {
    let picker = app.clone();
    let picked = apart(move || pick_folder(&picker)).await??;
    picked.map(|path| opened(&app, &project, path)).transpose()
}

/// 置く場所を選ばせ、その中に新しい本のフォルダを作って開く。やめたら `None`。
#[tauri::command]
async fn create_project(app: AppHandle, project: State<'_, Project>, name: String, files: Vec<(String, String)>) -> Result<Option<ProjectInfo>, String> {
    let picker = app.clone();
    let Some(place) = apart(move || pick_place(&picker)).await?? else { return Ok(None) };
    let path = apart(move || files::create(&place, &name, &files)).await??;
    opened(&app, &project, path).map(Some)
}

/// 付属のマニュアルを、選んだ場所に写して開く。書き換えて試せるように、もとのものは開かない。
#[tauri::command]
async fn open_manual(app: AppHandle, project: State<'_, Project>) -> Result<Option<ProjectInfo>, String> {
    let picker = app.clone();
    let Some(place) = apart(move || pick_place(&picker)).await?? else { return Ok(None) };
    let book = say("manual", "manual-en");
    let from = app.path().resource_dir().map_err(|e| e.to_string())?.join(book);
    #[cfg(debug_assertions)]
    let from = if from.is_dir() { from } else { Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(book) };
    let path = apart(move || files::copy_book(&from, &place, say("fude の使い方", "fude Manual"))).await??;
    opened(&app, &project, path).map(Some)
}

fn pick_place(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    #[cfg(target_os = "android")]
    return ios::pick_place(app);
    #[cfg(target_os = "ios")]
    return ios::pick_folder(app);
    #[cfg(desktop)]
    app.dialog().file().set_title(say("本を保存する場所を選択", "Choose Where to Save the Book")).set_can_create_directories(true).blocking_pick_folder().map(|p| p.into_path().map_err(|e| e.to_string())).transpose()
}

/// 最近開いたフォルダだけを、選ぶ画面なしで開ける。
#[tauri::command]
async fn open_recent(app: AppHandle, project: State<'_, Project>, path: String) -> Result<ProjectInfo, String> {
    let path = recent(&app).into_iter().find(|p| p.to_string_lossy() == path).ok_or(say("最近使ったフォルダの一覧にありません", "Not in the list of recent folders"))?;
    let path = enter(&app, path)?;
    opened(&app, &project, path)
}

#[derive(Serialize)]
struct RecentProject {
    name: String,
    path: String,
}

#[tauri::command]
fn recent_projects(app: AppHandle) -> Vec<RecentProject> {
    recent(&app).iter().map(|p| RecentProject { name: name_of(p), path: p.to_string_lossy().into_owned() }).collect()
}

fn name_of(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// いま開いているフォルダか、前回のフォルダ。
#[tauri::command]
async fn current_project(app: AppHandle, project: State<'_, Project>) -> Result<Option<ProjectInfo>, String> {
    let now = project.0.lock().map_err(|e| e.to_string())?.clone();
    #[cfg(debug_assertions)]
    let now = now.or_else(|| std::env::var("FUDE_PROJECT").ok().map(PathBuf::from));
    if let Some(path) = now {
        cloud::look(&path);
        *project.0.lock().map_err(|e| e.to_string())? = Some(path.clone());
        return Ok(Some(info(&path)));
    }
    // アプリの中にあるだけで、まだ開いたことのない本は、選ぶ画面に並べる。
    if config_file(&app, "recent-projects").is_none_or(|f| !f.exists()) && cfg!(mobile) {
        return Ok(None);
    }
    let Some(last) = recent(&app).into_iter().next() else { return Ok(None) };
    let path = enter(&app, last)?;
    opened(&app, &project, path).map(Some)
}

/// まだこの端末に来ていないファイルの数。
#[tauri::command]
async fn awaited(project: State<'_, Project>) -> Result<usize, String> {
    in_background(project, |root| Ok(files::awaited(&root))).await
}

#[tauri::command]
async fn read_text(project: State<'_, Project>, path: String) -> Result<Option<String>, String> {
    in_background(project, move |root| files::read_text(&root, &path)).await
}

#[tauri::command]
async fn read_bytes(project: State<'_, Project>, path: String) -> Result<Response, String> {
    let read = move |root: PathBuf| files::read(&files::resolve(&root, &path)?)?.ok_or_else(|| format!("{}: {path}", say("ファイルが見つかりません", "File not found")));
    in_background(project, read).await.map(Response::new)
}

#[tauri::command]
async fn write_text(project: State<'_, Project>, path: String, text: String, expected: Option<String>) -> Result<bool, String> {
    in_background(project, move |root| files::write_text(&root, &path, &text, expected.as_deref())).await
}

/// 書体を読むのに時間がかかるので、表紙の仕事は画面の外で行う。
async fn apart<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())
}

/// 言葉の読みを、ひらがなで返す。索引の並び順に使う。
#[tauri::command]
async fn kana(text: String) -> Result<String, String> {
    apart(move || kana::reading(&text)).await
}

#[tauri::command]
async fn cover_fonts() -> Result<Vec<cover::Font>, String> {
    apart(cover::list).await
}

#[tauri::command]
async fn cover_shape(lines: Vec<String>, style: cover::Style) -> Result<Vec<Vec<cover::Glyph>>, String> {
    apart(move || cover::shape(&lines, &style)).await
}

#[tauri::command]
async fn cover_outlined(svg: String) -> Result<String, String> {
    apart(move || cover::outlined(&svg)).await?
}

/// 表紙の PDF と PNG を、本の `cover/` に書く。`folder` は言語版のフォルダ。
#[tauri::command]
async fn cover_export(project: State<'_, Project>, svg: String, folder: String) -> Result<(), String> {
    let root = root(&project)?;
    let place = files::cover_place(&folder)?;
    apart(move || {
        let out = cover::export(&svg)?;
        files::write_bytes(&root, &format!("{place}/cover.pdf"), &out.pdf)?;
        files::write_bytes(&root, &format!("{place}/cover.png"), &out.png)
    })
    .await?
}

#[tauri::command]
fn list_sources(project: State<Project>) -> Result<Vec<String>, String> {
    Ok(files::list_sources(&root(&project)?))
}

/// 選んだファイルを `sources/` に入れる。
#[tauri::command]
async fn import_sources(app: AppHandle, project: State<'_, Project>) -> Result<Vec<String>, String> {
    let root = root(&project)?;
    let picked = app
        .dialog()
        .file()
        .add_filter(say("PDF と画像", "PDFs and Images"), &["pdf", "png", "jpg", "jpeg", "svg", "gif", "webp"])
        .blocking_pick_files();
    let mut out = Vec::new();
    for file in picked.unwrap_or_default() {
        out.push(files::import_source(&root, &file.into_path().map_err(|e| e.to_string())?)?);
    }
    Ok(out)
}

/// よそで書いた原稿を選ばせて読む。やめたら `None`。
#[tauri::command]
async fn take_manuscript(app: AppHandle, project: State<'_, Project>) -> Result<Option<intake::Taken>, String> {
    let root = root(&project)?;
    let picked = apart(move || app.dialog().file().set_title(say("取り込む原稿を選択", "Choose a Manuscript to Import")).add_filter(say("原稿", "Manuscripts"), intake::KINDS).blocking_pick_file()).await?;
    let Some(file) = picked else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    apart(move || intake::read(&root, &path)).await?.map(Some)
}

/// 画面が持っている画像や PDF（撮った写真、貼り付けた図など）を、本に入れる。中身は生のまま、名前はヘッダで受け取る。
#[tauri::command]
async fn add_file(project: State<'_, Project>, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let header = |key: &str| request.headers().get(key).and_then(|v| v.to_str().ok()).and_then(|v| percent_encoding::percent_decode_str(v).decode_utf8().ok()).map(|v| v.into_owned()).unwrap_or_default();
    let (folder, name) = (header("folder"), header("name"));
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err(say("ファイルの中身を受け取れませんでした", "The file’s contents didn’t arrive").into());
    };
    let data = data.clone();
    in_background(project, move |root| files::add_file(&root, &folder, &name, &data)).await
}

/// 言語版の `figures/` に、図を写す。
#[tauri::command]
async fn put_figure(project: State<'_, Project>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let path = request.headers().get("path").and_then(|v| v.to_str().ok()).and_then(|v| percent_encoding::percent_decode_str(v).decode_utf8().ok()).map(|v| v.into_owned()).unwrap_or_default();
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err(say("ファイルの中身を受け取れませんでした", "The file’s contents didn’t arrive").into());
    };
    let data = data.clone();
    in_background(project, move |root| files::put_figure(&root, &path, &data)).await
}

/// SVG を PDF に変換する（TeX 書き出しで図を同梱するために使う）。
#[tauri::command]
async fn svg_to_pdf(svg: String) -> Result<tauri::ipc::Response, String> {
    #[cfg(desktop)]
    {
        apart(move || cover::pdf(&svg).map(tauri::ipc::Response::new)).await?
    }
    #[cfg(not(desktop))]
    {
        let _ = svg;
        Err(say("この端末では SVG の PDF 変換に対応していません", "SVG to PDF conversion isn’t available on this device").into())
    }
}

/// 設定で選んだ AI に頼む。
#[tauri::command]
async fn ask_ai(running: State<'_, Running>, via: String, model: String, system: String, prompt: String, schema: String) -> Result<String, String> {
    let running = running.inner().clone();
    apart(move || ai::ask(&running, &via, model.trim(), &ai::Job { system: &system, prompt: &prompt, schema: &schema })).await?
}
#[tauri::command]
async fn ai_state() -> Result<ai::State, String> {
    apart(ai::state).await
}
#[tauri::command]
async fn ai_models(api: String) -> Result<Vec<String>, String> {
    apart(move || ai::models(&api)).await?
}
#[tauri::command]
async fn keep_ai_key(api: String, key: Option<String>) -> Result<(), String> {
    apart(move || ai::keep_key(&api, key.as_deref())).await?
}

/// 章の仕上がりを、別の窓に出す。
#[cfg(desktop)]
#[tauri::command]
async fn preview(app: AppHandle, project: State<'_, Project>, path: String, folder: String) -> Result<(), String> {
    in_background(project, move |root| {
        let place = if folder.is_empty() { root } else { files::resolve(&root, &folder)? };
        preview::show(&app, &place, path.strip_prefix(&format!("{folder}/")).unwrap_or(&path))
    })
    .await
}
#[cfg(mobile)]
#[tauri::command]
async fn preview(path: String, folder: String) -> Result<(), String> {
    let _ = (path, folder);
    Err(say("プレビューは Mac 版の fude で利用できます", "Previews are available in fude for Mac").into())
}

/// 書き出しに使える、重ねる設定の名前。
#[cfg(desktop)]
#[tauri::command]
async fn export_profiles(project: State<'_, Project>, folder: String) -> Result<Vec<String>, String> {
    in_background(project, move |root| Ok(export::profiles(&if folder.is_empty() { root } else { files::resolve(&root, &folder)? }))).await
}
#[cfg(desktop)]
#[tauri::command]
async fn export_book(app: AppHandle, project: State<'_, Project>, folder: String, format: String, profile: Option<String>) -> Result<String, String> {
    in_background(project, move |root| {
        export::run(&app.state::<export::Exporting>(), &root, &folder, &format, profile.as_deref(), |step| {
            let _ = app.emit_to("main", "export", step);
        })
    })
    .await
}
#[cfg(desktop)]
#[tauri::command]
fn cancel_export(state: State<export::Exporting>) {
    state.cancel();
}
#[cfg(desktop)]
#[tauri::command]
async fn open_file(project: State<'_, Project>, path: String, reveal: bool) -> Result<(), String> {
    in_background(project, move |root| export::open(&root, &path, reveal)).await
}
/// Quarto のダウンロードページを、ふだんのブラウザで開く。開けるのは、ここに書いたページだけ。
#[cfg(desktop)]
#[tauri::command]
async fn open_quarto_site() -> Result<(), String> {
    apart(|| tools::open(std::ffi::OsStr::new("https://quarto.org/docs/download/"), false)).await?
}
#[cfg(mobile)]
#[tauri::command]
async fn open_quarto_site() -> Result<(), String> {
    Ok(())
}
#[cfg(mobile)]
#[tauri::command]
async fn export_profiles() -> Result<Vec<String>, String> {
    Ok(vec![])
}
#[cfg(mobile)]
#[tauri::command]
async fn export_book() -> Result<String, String> {
    Err(say("書き出しは Mac 版の fude で利用できます", "Exporting is available in fude for Mac").into())
}
#[cfg(mobile)]
#[tauri::command]
fn cancel_export() {}
#[cfg(mobile)]
#[tauri::command]
async fn open_file() -> Result<(), String> {
    Ok(())
}

#[tauri::command]
fn cancel_ai(running: State<Running>) {
    running.cancel();
}

#[tauri::command]
async fn textlint(project: State<'_, Project>, path: String, text: String) -> Result<Option<String>, String> {
    let root = root(&project)?;
    tauri::async_runtime::spawn_blocking(move || tools::textlint(&root, &path, &text))
        .await
        .map_err(|e| e.to_string())?
}

async fn in_background<T: Send + 'static>(project: State<'_, Project>, job: impl FnOnce(PathBuf) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let root = root(&project)?;
    tauri::async_runtime::spawn_blocking(move || job(root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_state(project: State<'_, Project>) -> Result<git::GitState, String> {
    in_background(project, |root| git::state(&root)).await
}

#[tauri::command]
async fn git_init(project: State<'_, Project>) -> Result<(), String> {
    in_background(project, |root| git::init(&root)).await
}

#[tauri::command]
async fn git_identify(project: State<'_, Project>, name: String, email: String) -> Result<(), String> {
    in_background(project, move |root| git::identify(&root, &name, &email)).await
}

#[tauri::command]
async fn git_log(project: State<'_, Project>, limit: u32, skip: u32, auto: bool) -> Result<Vec<git::Commit>, String> {
    in_background(project, move |root| git::log(&root, limit, skip, auto)).await
}

#[tauri::command]
async fn git_versions(project: State<'_, Project>, path: String, limit: u32) -> Result<Vec<git::Version>, String> {
    in_background(project, move |root| git::versions(&root, &path, limit, true)).await
}

#[tauri::command]
async fn git_show(project: State<'_, Project>, id: String, path: String, parent: bool) -> Result<Option<String>, String> {
    in_background(project, move |root| git::show(&root, &id, &path, parent)).await
}

#[tauri::command]
async fn git_commit(project: State<'_, Project>, message: String, paths: Vec<String>) -> Result<(), String> {
    in_background(project, move |root| {
        git::commit(&root, &message, &paths)?;
        // iCloud Drive の本なら、記録をほかの端末にも届ける。届けられなくても、記録はできている。
        let _ = git::exchange(&root);
        Ok(())
    })
    .await
}

/// 送り先と合わせる。`secret` は、いま入れたばかりのトークン。
#[tauri::command]
async fn git_sync(project: State<'_, Project>, secret: Option<String>, choices: git::Choices) -> Result<git::Synced, String> {
    in_background(project, move |root| {
        #[cfg(mobile)]
        let host = git::state(&root)?.remote.map(|url| host(&url)).unwrap_or_default();
        #[cfg(mobile)]
        let secret = secret.map(|s| (s, true)).or_else(|| ios::secret(&host).map(|s| (s, false)));
        #[cfg(desktop)]
        let secret = secret.map(|s| (s, false));
        let done = git::sync(&root, secret.as_ref().map(|s| s.0.as_str()), &choices)?;
        #[cfg(mobile)]
        if let Some((secret, true)) = &secret {
            ios::keep_secret(&host, secret)?;
        }
        Ok(done)
    })
    .await
}

/// 送り先を見るだけ見る（iPhone と iPad）。Mac では、認証の窓が急に出ることがあるので、押されたときだけ行く。
#[tauri::command]
async fn git_peek(project: State<'_, Project>) -> Result<(), String> {
    #[cfg(mobile)]
    return in_background(project, |root| {
        let secret = git::state(&root)?.remote.and_then(|url| ios::secret(&host(&url)));
        git::peek(&root, secret.as_deref())
    })
    .await;
    #[cfg(desktop)]
    in_background(project, |_| Ok(())).await
}

/// アドレスの、機械の名前（`github.com`）。
#[cfg(mobile)]
fn host(url: &str) -> String {
    let url = git::net::over_https(url);
    url.split("://").nth(1).unwrap_or(&url).split('/').next().unwrap_or_default().into()
}

#[tauri::command]
async fn git_set_remote(project: State<'_, Project>, url: String) -> Result<(), String> {
    in_background(project, move |root| git::set_remote(&root, &url)).await
}

/// iCloud Drive の本で、ほかの端末と記録を受け渡す。
#[tauri::command]
async fn git_exchange(project: State<'_, Project>) -> Result<usize, String> {
    in_background(project, |root| git::exchange(&root)).await
}

/// iCloud Drive に置かれた `.git` を、この端末だけの場所へ移す。
#[tauri::command]
async fn git_move_out(project: State<'_, Project>) -> Result<(), String> {
    #[cfg(desktop)]
    return in_background(project, |root| git::move_out(&root)).await;
    #[cfg(mobile)]
    in_background(project, |_| Err(say("Mac 版の fude で移動してください", "Please move it with fude on your Mac").into())).await
}

/// 送り先から本を取り込んで開く（iPhone と iPad）。
#[tauri::command]
async fn git_clone(app: AppHandle, project: State<'_, Project>, url: String, secret: Option<String>) -> Result<ProjectInfo, String> {
    #[cfg(mobile)]
    {
        let dir = shelf::dir(&app).ok_or("no folder")?;
        let path = apart(move || {
            let host = host(&url);
            let known = secret.clone().or_else(|| ios::secret(&host));
            let path = git::net::clone(&url, &dir, known.as_deref())?;
            if let Some(secret) = &secret {
                ios::keep_secret(&host, secret)?;
            }
            Ok::<_, String>(path)
        })
        .await??;
        opened(&app, &project, path)
    }
    #[cfg(desktop)]
    {
        let _ = (app, project, url, secret);
        Err(say("Mac では、Git でクローンしてからフォルダを開いてください", "On a Mac, clone with Git and then open the folder").into())
    }
}

/// 取り込みの進み具合。受け取った数と、全部の数。
#[tauri::command]
fn git_progress() -> (usize, usize) {
    #[cfg(mobile)]
    {
        use std::sync::atomic::Ordering::Relaxed;
        (git::net::GOT.load(Relaxed), git::net::ALL.load(Relaxed))
    }
    #[cfg(desktop)]
    (0, 0)
}

/// 2つの端末で同時に書き換えられたファイルの、選ばれなかったほうの版。
#[tauri::command]
async fn rivals(project: State<'_, Project>) -> Result<Vec<cloud::Rival>, String> {
    in_background(project, |root| Ok(files::rivals(&root))).await
}

/// 選び終えた。残りの版を片付ける。
#[tauri::command]
async fn settle(project: State<'_, Project>, path: String) -> Result<(), String> {
    in_background(project, move |root| cloud::settle(&files::resolve(&root, &path)?)).await
}

#[tauri::command]
async fn git_snapshot(project: State<'_, Project>, paths: Vec<String>) -> Result<bool, String> {
    in_background(project, move |root| git::snapshot(&root, &paths)).await
}

/// 開発ビルドだけの自己診断。`FUDE_SELFTEST` のスクリプトを画面で動かし、結果を `FUDE_REPORT` に書いて終わる。
#[tauri::command]
fn selftest_report(app: AppHandle, report: String, done: bool) -> Result<(), String> {
    #[cfg(debug_assertions)]
    if let Ok(path) = std::env::var("FUDE_REPORT") {
        fs::write(path, report).map_err(|e| e.to_string())?;
        if done {
            app.exit(0);
        }
        return Ok(());
    }
    let _ = (app, report, done);
    Err(say("セルフテストの実行中ではありません", "Not running a self-test").into())
}

/// 開発ビルドだけ。メニューの「終了」と同じ道を通して終わる。
#[tauri::command]
fn selftest_quit(app: AppHandle) {
    #[cfg(all(debug_assertions, desktop))]
    quit(&app);
    let _ = app;
}

#[cfg(desktop)]
fn quit(app: &AppHandle) {
    for window in app.webview_windows().values() {
        let _ = window.close();
    }
}

/// 項目のIDは、そのまま画面へ送る。`recent:<パス>` は、最近開いたフォルダ。
#[cfg(desktop)]
fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, text: &str, key: &str| {
        let item = MenuItemBuilder::with_id(id, text);
        // Windows と Linux には ⌘ がない。Ctrl にし、もとから Ctrl も使うものは Alt を足す。
        let key = if cfg!(target_os = "macos") { key.to_string() } else { key.replace("Ctrl+Cmd+", "Ctrl+Alt+").replace("Alt+Cmd+", "Alt+Ctrl+") };
        if key.is_empty() { item } else { item.accelerator(key) }.build(app)
    };
    // macOS の標準の「終了」は、閉じる前の保存を待たずに終わる。窓を閉じる形にして、保存を通す。
    let quit = item("quit", say("fude を終了", "Quit fude"), "CmdOrCtrl+Q")?;
    let main = SubmenuBuilder::new(app, "fude")
        .about_with_text(say("fude について", "About fude"), None)
        .item(&item("update", say("アップデートを確認…", "Check for Updates…"), "")?)
        .separator()
        .item(&item("settings", say("設定…", "Settings…"), "CmdOrCtrl+,")?)
        .separator()
        .hide_with_text(say("fude を非表示", "Hide fude"))
        .hide_others_with_text(say("ほかを非表示", "Hide Others"))
        .show_all_with_text(say("すべてを表示", "Show All"))
        .separator()
        .item(&quit)
        .build()?;
    let mut folders = SubmenuBuilder::new(app, say("最近使ったフォルダ", "Open Recent"));
    for path in recent(app) {
        folders = folders.item(&item(&format!("recent:{}", path.to_string_lossy()), &name_of(&path), "")?);
    }
    let file = SubmenuBuilder::new(app, say("ファイル", "File"))
        .item(&item("new", say("新しい本を作成…", "New Book…"), "CmdOrCtrl+Shift+N")?)
        .item(&item("open", say("フォルダを開く…", "Open Folder…"), "CmdOrCtrl+O")?)
        .item(&item("new-tab", say("章をタブで開く…", "Open Chapter in Tab…"), "CmdOrCtrl+T")?)
        .item(&item("close-tab", say("タブを閉じる", "Close Tab"), "CmdOrCtrl+W")?)
        .item(&folders.build()?)
        .separator()
        .item(&item("save", say("保存", "Save"), "CmdOrCtrl+S")?)
        .item(&item("record", say("コミット…", "Commit…"), "CmdOrCtrl+Shift+S")?)
        .separator()
        .item(&item("export", say("書き出す…", "Export…"), "Alt+Cmd+E")?)
        .separator()
        .item(&item("book", say("本の設定…", "Book Settings…"), "")?)
        .item(&item("language", say("言語版を追加…", "Add a Language Edition…"), "")?)
        .item(&item("intake", say("原稿を取り込む…", "Import Manuscript…"), "")?)
        .item(&item("cover", say("表紙をデザイン", "Design the Cover"), "")?)
        .separator()
        .item(&item("lift-drafts", say("執筆メモを原稿から移動…", "Move Draft Notes Out of the Manuscript…"), "")?)
        .item(&item("lower-drafts", say("執筆メモを原稿に戻す…", "Put Draft Notes Back in the Manuscript…"), "")?)
        .build()?;
    let edit = SubmenuBuilder::new(app, say("編集", "Edit"))
        // 標準の項目は WebKit の履歴を戻してしまう。原稿の履歴は画面が持っている。
        .item(&item("undo", say("取り消す", "Undo"), "CmdOrCtrl+Z")?)
        .item(&item("redo", say("やり直す", "Redo"), "CmdOrCtrl+Shift+Z")?)
        .separator()
        .cut_with_text(say("カット", "Cut"))
        .copy_with_text(say("コピー", "Copy"))
        .paste_with_text(say("ペースト", "Paste"))
        .select_all_with_text(say("すべてを選択", "Select All"))
        .separator()
        .item(&item("find", say("章内を検索…", "Find in Chapter…"), "CmdOrCtrl+F")?)
        .item(&item("find-all", say("本全体を検索…", "Find in Book…"), "CmdOrCtrl+Shift+F")?)
        .item(&item("find-next", say("次を検索", "Find Next"), "CmdOrCtrl+G")?)
        .item(&item("find-back", say("前を検索", "Find Previous"), "CmdOrCtrl+Shift+G")?)
        .item(&item("replace", say("検索と置換…", "Find and Replace…"), "Alt+Cmd+F")?)
        .build()?;
    let place = SubmenuBuilder::new(app, say("移動", "Go"))
        .item(&item("find-book", say("見出しやメモへ移動…", "Go to Heading or Note…"), "CmdOrCtrl+P")?)
        .separator()
        .item(&item("tab-back", say("前のタブ", "Previous Tab"), "CmdOrCtrl+Shift+[")?)
        .item(&item("tab-next", say("次のタブ", "Next Tab"), "CmdOrCtrl+Shift+]")?)
        .separator()
        .item(&item("back", say("戻る", "Back"), "CmdOrCtrl+[")?)
        .item(&item("forward", say("進む", "Forward"), "CmdOrCtrl+]")?)
        .separator()
        .item(&item("next-blank", say("次の未執筆の節", "Next Unwritten Section"), "CmdOrCtrl+J")?)
        .build()?;
    let add = SubmenuBuilder::new(app, say("段落", "Paragraph"))
        .item(&item("note", say("メモを追加", "Add Note"), "CmdOrCtrl+Shift+M")?)
        .item(&item("evidence", say("根拠を追加", "Add Evidence"), "CmdOrCtrl+Shift+E")?)
        .item(&item("link", say("前提となる段落を追加", "Add a Premise"), "CmdOrCtrl+Shift+L")?)
        .separator()
        .item(&item("picture", say("画像を挿入…", "Insert Image…"), "")?)
        .item(&item("draw", say("図を描く…", "Draw a Figure…"), "")?)
        .separator()
        .item(&item("reasons", say("この段落について…", "About This Paragraph…"), "Alt+CmdOrCtrl+R")?)
        .item(&item("past", say("過去の表現を表示", "Show Past Wordings"), "CmdOrCtrl+Shift+H")?)
        .separator()
        .item(&item("up", say("上へ移動", "Move Up"), "Ctrl+Cmd+Up")?)
        .item(&item("down", say("下へ移動", "Move Down"), "Ctrl+Cmd+Down")?)
        .separator()
        .item(&item("read", say("ここから読み上げ", "Read Aloud from Here"), "CmdOrCtrl+Shift+R")?)
        .build()?;
    let view = SubmenuBuilder::new(app, say("表示", "View"))
        .item(&item("side", say("サイドバー", "Sidebar"), "CmdOrCtrl+\\")?)
        .item(&item("margin", say("余白のメモ", "Margin Notes"), "")?)
        .item(&item("finished", say("解決済みのメモ", "Resolved Notes"), "")?)
        .separator()
        .item(&item("sources", say("資料", "Sources"), "CmdOrCtrl+1")?)
        .item(&item("canvas", say("キャンバス", "Canvas"), "Alt+CmdOrCtrl+C")?)
        .item(&item("logic", say("論理関係", "Logic"), "CmdOrCtrl+2")?)
        .item(&item("review", say("校正", "Review"), "CmdOrCtrl+3")?)
        .item(&item("history", say("履歴", "History"), "CmdOrCtrl+4")?)
        .item(&item("progress", say("進捗", "Progress"), "")?)
        .item(&item("design", say("パラグラフ設計表", "Paragraph Plan"), "Alt+Cmd+P")?)
        .item(&item("beside", say("別の章を横に表示", "Show Another Chapter Beside"), "CmdOrCtrl+5")?)
        .item(&item("twin", say("対訳を並べて編集", "Edit Translations Side by Side"), "Alt+Cmd+T")?)
        .item(&item("tate", say("縦書きで確認", "Show Vertically (Japanese Books)"), "Alt+CmdOrCtrl+5")?)
        .separator()
        .item(&item("preview", say("プレビュー", "Preview"), "CmdOrCtrl+Shift+P")?)
        .item(&item("zen", "Zen", "CmdOrCtrl+.")?)
        .build()?;
    let window = SubmenuBuilder::new(app, say("ウインドウ", "Window"))
        .minimize_with_text(say("しまう", "Minimize"))
        .fullscreen_with_text(say("フルスクリーンにする", "Enter Full Screen"))
        .separator()
        .item(&item("close-window", say("ウインドウを閉じる", "Close Window"), "CmdOrCtrl+Shift+W")?)
        .build()?;
    let help = SubmenuBuilder::new(app, say("ヘルプ", "Help")).item(&item("manual", say("fude の使い方…", "fude Manual…"), "")?).build()?;
    MenuBuilder::new(app).items(&[&main, &file, &edit, &place, &add, &view, &window, &help]).build()
}

/// 図の変換だけをして終わる。`main` が、窓を開く前に呼ぶ。終わりの番号を返す。
pub fn convert_figure(args: &[String]) -> i32 {
    #[cfg(desktop)]
    match tools::stand_in(args) {
        Ok(()) => return 0,
        Err(why) => eprintln!("rsvg-convert (fude): {why}"),
    }
    let _ = args;
    1
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .menu(|app| {
            speak(app);
            menu(app)
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => quit(app),
            // プレビューの窓が前にあるときの ⌘W は、その窓を閉じる。
            id @ ("close-tab" | "close-window") => match app.webview_windows().values().find(|w| w.is_focused().unwrap_or(false)) {
                Some(window) if id == "close-window" || window.label() != "main" => {
                    let _ = window.close();
                }
                _ => {
                    let _ = app.emit("menu", id);
                }
            },
            id => {
                let _ = app.emit("menu", id);
            }
        });
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .manage(Project::default())
        .manage(Running::default());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build()).manage(preview::Preview::default()).manage(export::Exporting::default()).on_window_event(|window, event| {
        // 原稿の窓を閉じたら、プレビューも一緒に終える。
        if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
            preview::close(window.app_handle());
            window.app_handle().state::<export::Exporting>().cancel();
        }
    });
    builder
        .setup(|_app| {
            #[cfg(mobile)]
            speak(_app.handle());
            #[cfg(mobile)]
            ios::dress(_app.handle());
            if let Ok(dir) = _app.path().app_data_dir() {
                git::keep_in(dir.join("git"));
            }
            // 画面が消えていても自己診断を進めるため、隠れているかどうかを見ないようにする。
            #[cfg(all(debug_assertions, target_os = "macos"))]
            if std::env::var("FUDE_SELFTEST").is_ok() {
                if let Some(window) = _app.get_webview_window("main") {
                    window.with_webview(|view| unsafe {
                        let view = view.inner() as *mut objc2::runtime::AnyObject;
                        let _: () = objc2::msg_send![view, _setWindowOcclusionDetectionEnabled: false];
                    })?;
                }
            }
            Ok(())
        })
        .on_page_load(|_view, _payload| {
            #[cfg(debug_assertions)]
            if _payload.event() == tauri::webview::PageLoadEvent::Finished {
                if let Some(script) = std::env::var("FUDE_SELFTEST").ok().and_then(|p| fs::read_to_string(p).ok()) {
                    let _ = _view.eval(script);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(desktop)]
            update::update_fetch,
            #[cfg(desktop)]
            update::update_restart,
            set_language,
            pick_project,
            create_project,
            open_manual,
            open_recent,
            recent_projects,
            current_project,
            awaited,
            read_text,
            read_bytes,
            write_text,
            kana,
            cover_fonts,
            cover_shape,
            cover_outlined,
            cover_export,
            list_sources,
            import_sources,
            take_manuscript,
            add_file,
            put_figure,
            svg_to_pdf,
            ask_ai,
            ai_state,
            ai_models,
            keep_ai_key,
            cancel_ai,
            preview,
            textlint,
            export_profiles,
            export_book,
            cancel_export,
            open_file,
            open_quarto_site,
            git_state,
            git_init,
            git_identify,
            git_log,
            git_versions,
            git_show,
            git_commit,
            git_snapshot,
            git_sync,
            git_set_remote,
            git_peek,
            git_exchange,
            git_move_out,
            git_clone,
            git_progress,
            rivals,
            settle,
            selftest_report,
            selftest_quit
        ])
        .run(tauri::generate_context!())
        .expect("fude を起動できませんでした");
}
