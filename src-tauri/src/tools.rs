//! 手元のコマンド（claude、textlint）を呼ぶ。

use crate::lang::say;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

/// 動いている AI への頼みごと。コマンドと、API との通信。やめるときに止める。
#[derive(Default, Clone)]
pub struct Running(Arc<Mutex<HashMap<u32, Child>>>, Arc<AtomicU64>);

impl Running {
    /// いまから先に取り消されたかを調べる関数。
    pub fn watch(&self) -> impl Fn() -> bool {
        let (count, from) = (self.1.clone(), self.1.load(Ordering::Relaxed));
        move || count.load(Ordering::Relaxed) != from
    }
    pub fn cancel(&self) {
        self.1.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut map) = self.0.lock() {
            for child in map.values_mut() {
                let _ = child.kill();
            }
        }
    }
}

/// Finder から開いたアプリの PATH は短い。よくある置き場所を足す。
pub fn search_path() -> String {
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    let home = std::env::home_dir().unwrap_or_default();
    let mut extra: Vec<PathBuf> = [".local/bin", ".claude/local", ".npm-global/bin", ".volta/bin", ".local/share/quarto/bin"].iter().map(|d| home.join(d)).collect();
    if cfg!(windows) {
        extra.extend(["LOCALAPPDATA", "ProgramFiles"].iter().filter_map(|v| std::env::var_os(v)).flat_map(|d| [PathBuf::from(&d).join("Programs/Quarto/bin"), PathBuf::from(d).join("Quarto/bin")]));
        extra.extend(std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join("npm")));
    } else {
        extra.extend(["/Applications/quarto/bin", "/opt/quarto/bin", "/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    for dir in extra {
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    std::env::join_paths(dirs).unwrap_or_default().to_string_lossy().into_owned()
}

pub fn find(name: &str) -> Option<PathBuf> {
    let endings: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat"] } else { &[""] };
    std::env::split_paths(&search_path()).flat_map(|d| endings.iter().map(move |e| d.join(format!("{name}{e}")))).find(|p| p.is_file())
}

/// 黒い窓を出さずに動かす。
#[cfg(windows)]
pub fn quiet(mut command: Command) -> Command {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000);
    command
}

/// いつものアプリやブラウザで開く。`reveal` なら、ファイルのある場所を見せる。
#[cfg(desktop)]
pub fn open(target: &std::ffi::OsStr, reveal: bool) -> Result<(), String> {
    let mut command;
    if cfg!(target_os = "macos") {
        command = Command::new("/usr/bin/open");
        if reveal {
            command.arg("-R");
        }
        command.arg(target);
    } else if cfg!(windows) {
        command = Command::new("explorer");
        if reveal {
            command.arg("/select,");
        }
        command.arg(target);
    } else {
        command = Command::new("xdg-open");
        command.arg(if reveal { Path::new(target).parent().map_or(target, Path::as_os_str) } else { target });
    }
    command.status().map(drop).map_err(|e| e.to_string())
}

/// Quarto は、PDF に入れる SVG の図を `rsvg-convert` で変換する。それがない Mac では、図が1つあるだけで書き出し全体が失敗する。
/// ないときは、fude 自身を呼ぶだけの同じ名前のものを置いて、その場所を PATH に足す。
/// Windows の Quarto には、`rsvg-convert` が付いてくる。
#[cfg(windows)]
pub fn path_for_quarto() -> String {
    search_path()
}
#[cfg(all(desktop, unix))]
pub fn path_for_quarto() -> String {
    use std::os::unix::fs::PermissionsExt;
    const NAME: &str = "rsvg-convert";
    // 開発ビルドでは、入っていても代わりのほうを試せる。
    let forced = cfg!(debug_assertions) && std::env::var("FUDE_STAND_IN").is_ok();
    let path = search_path();
    if !forced && find(NAME).is_some() {
        return path;
    }
    let dir = std::env::temp_dir().join("fude-tools");
    let put = || -> std::io::Result<()> {
        let me = std::env::current_exe()?.to_string_lossy().replace('\'', "'\\''");
        std::fs::create_dir_all(&dir)?;
        std::fs::write(dir.join(NAME), format!("#!/bin/sh\nexec '{me}' --{NAME} \"$@\"\n"))?;
        std::fs::set_permissions(dir.join(NAME), std::fs::Permissions::from_mode(0o755))
    };
    match put() {
        Ok(()) => format!("{}:{path}", dir.display()),
        Err(_) => path,
    }
}

/// `rsvg-convert -f pdf -a -o 出力 入力` の代わり。ほかの頼み方は断る。
#[cfg(desktop)]
pub fn stand_in(args: &[String]) -> Result<(), String> {
    let at = args.iter().position(|a| a == "-o").ok_or("-o")?;
    let (output, input) = (args.get(at + 1).ok_or("-o")?, args.last().filter(|_| args.len() > at + 2).ok_or("input")?);
    if !args.windows(2).any(|w| w == ["-f", "pdf"]) {
        return Err("only -f pdf".into());
    }
    let svg = std::fs::read_to_string(input).map_err(|e| e.to_string())?;
    std::fs::write(output, crate::cover::pdf(&svg)?).map_err(|e| e.to_string())
}

pub struct Output {
    pub ok: bool,
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: String,
}

impl Output {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
}

pub fn run(command: Command, input: &str, running: Option<&Running>) -> Result<Output, String> {
    #[cfg(windows)]
    let command = quiet(command);
    let mut command = command;
    let mut child = command
        .env("PATH", search_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let id = child.id();
    let mut stdin = child.stdin.take().ok_or(say("標準入力がありません", "No standard input"))?;
    let mut stdout = child.stdout.take().ok_or(say("標準出力がありません", "No standard output"))?;
    let mut stderr = child.stderr.take().ok_or(say("標準エラーがありません", "No standard error"))?;
    let registry = running.cloned().unwrap_or_default();
    registry.0.lock().map_err(|e| e.to_string())?.insert(id, child);

    // 書き込みと読み出しを同時に進めないと、互いに待ち合って止まることがある。
    let input = input.to_owned();
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(input.as_bytes());
    });
    let errors = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = stderr.read_to_end(&mut text);
        String::from_utf8_lossy(&text).into_owned()
    });
    let mut text = Vec::new();
    let _ = stdout.read_to_end(&mut text);
    let _ = writer.join();
    let stderr = errors.join().unwrap_or_default();
    let mut child = registry.0.lock().map_err(|e| e.to_string())?.remove(&id).ok_or(say("停止しました", "Stopped"))?;
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.code().is_none() {
        return Err(say("キャンセルしました", "Canceled").into());
    }
    Ok(Output {
        ok: status.success(),
        code: status.code(),
        stdout: text,
        stderr,
    })
}

/// 設定のないフォルダでは `None`。
pub fn textlint(root: &Path, rel: &str, text: &str) -> Result<Option<String>, String> {
    let configured = [".textlintrc.json", ".textlintrc", ".textlintrc.yml", ".textlintrc.yaml", ".textlintrc.js"]
        .iter()
        .any(|f| root.join(f).is_file());
    if !configured {
        return Ok(None);
    }
    let local = root.join("node_modules/.bin/textlint");
    let program = if local.is_file() { Some(local) } else { find("textlint") }.ok_or(say("textlint コマンドが見つかりません", "The textlint command wasn’t found"))?;
    // .qmd は知らない拡張子なので、Markdown として渡す。
    let name = Path::new(rel).with_extension("md");
    let mut command = Command::new(program);
    command.args(["--format", "json", "--stdin", "--stdin-filename"]).arg(name).current_dir(root);
    let out = run(command, text, None)?;
    // 指摘があると 1 で終わる。
    let stdout = out.text();
    if out.ok || (out.code == Some(1) && stdout.trim_start().starts_with('[')) {
        return Ok(Some(stdout));
    }
    let why = if out.stderr.trim().is_empty() { stdout } else { out.stderr };
    Err(format!("{}: {}", say("textlint を実行できませんでした", "Couldn’t run textlint"), why.trim().chars().take(300).collect::<String>()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn large_input_does_not_deadlock() {
        let big = "あ".repeat(400_000);
        let out = run(Command::new("cat"), &big, None).unwrap();
        assert_eq!(out.text(), big);
    }

    #[test]
    fn cancel_stops_the_command() {
        let running = Running::default();
        let other = running.clone();
        let started = std::time::Instant::now();
        let handle = std::thread::spawn(move || {
            let mut sleep = Command::new("sleep");
            sleep.arg("20");
            run(sleep, "", Some(&other)).map(|_| ())
        });
        std::thread::sleep(std::time::Duration::from_millis(300));
        running.cancel();
        assert_eq!(handle.join().unwrap().unwrap_err(), "キャンセルしました");
        assert!(started.elapsed().as_secs() < 5);
    }

    #[test]
    fn stands_in_for_the_figure_converter() {
        let dir = tempfile::tempdir().unwrap();
        let at = |n: &str| dir.path().join(n).to_string_lossy().into_owned();
        std::fs::write(at("鐘 1.svg"), r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 80" width="200" height="80"><path d="M20 70H180" stroke="#1f4e79"/><text x="70" y="50" font-family="Hiragino Mincho ProN">鐘の図</text></svg>"##).unwrap();
        let ask = |list: &[&str]| stand_in(&list.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        ask(&["-f", "pdf", "-a", "-o", &at("鐘 1.pdf"), &at("鐘 1.svg")]).unwrap();
        let pdf = std::fs::read(at("鐘 1.pdf")).unwrap();
        // 200×80 ピクセルは、150×60 ポイント。
        assert!(pdf.starts_with(b"%PDF") && String::from_utf8_lossy(&pdf).contains("150 60"));
        assert!(ask(&["-f", "png", "-o", &at("x"), &at("鐘 1.svg")]).is_err());
        assert!(ask(&["-f", "pdf", "-a", "-o", &at("x.pdf"), &at("ない.svg")]).is_err());
        assert!(ask(&["-f", "pdf", "-o"]).is_err());
        assert!(ask(&["--version"]).is_err());
    }

    #[test]
    fn textlint_needs_a_config() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(textlint(dir.path(), "a.qmd", "本文").unwrap(), None);
    }
}
