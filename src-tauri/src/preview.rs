//! 仕上がりのプレビュー。手元の `quarto preview` を動かし、別の窓に出す。保存するたびに、Quarto が組み直して窓を更新する。

use crate::lang::say;
use crate::tools;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

const WINDOW: &str = "preview";
/// これより長く何も言わなければ、止まったとみなす。大きな本の最初の組版は、章ごとに進みを知らせてくる。
const SILENCE: Duration = Duration::from_secs(180);

/// 標準入力のつながりが切れたら、まとめて止まる。fude が急に止まっても、Quarto だけが残らない。
/// Quarto のほうが先に終わったときも、待ち続けずに止まる。
#[cfg(unix)]
const KEEPER: &str = r#"("$@"; kill 0) & read -r _; kill 0"#;

struct Server {
    root: PathBuf,
    url: String,
    child: Child,
}
impl Drop for Server {
    fn drop(&mut self) {
        kill(self.child.id());
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct Preview(Mutex<Option<Server>>);

/// 端末の色の指定を除く。
fn plain(line: &str) -> String {
    let mut out = String::new();
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}
/// `[27/35] chapters/…` の進み具合。
pub fn progress(line: &str) -> Option<(u32, u32)> {
    let (done, rest) = line.trim_start().strip_prefix('[')?.split_once('/')?;
    Some((done.trim().parse().ok()?, rest.split_once(']')?.0.trim().parse().ok()?))
}
fn address(line: &str) -> Option<String> {
    let at = line.find("http://localhost:")?;
    line.contains("Browse at").then(|| line[at..].split_whitespace().next().unwrap_or_default().trim_end_matches('/').to_string())
}
/// 原稿の場所から、組み上がったページの場所を決める。
fn page(path: &str) -> String {
    let stem = path.strip_suffix(".qmd").unwrap_or(path);
    let parts: Vec<String> = stem.split('/').map(|p| percent_encoding::utf8_percent_encode(p, percent_encoding::NON_ALPHANUMERIC).to_string().replace("%2D", "-").replace("%5F", "_").replace("%2E", ".")).collect();
    format!("{}.html", parts.join("/"))
}

/// quarto を始める。言うことは、標準出力も標準エラーも、1行ずつ受け取れる。
pub fn spawn(root: &Path, args: &[&str]) -> Result<(Child, mpsc::Receiver<String>), String> {
    let program = tools::find("quarto").ok_or(say("quarto コマンドが見つかりません。Quarto をインストールしてください", "The quarto command wasn’t found. Please install Quarto"))?;
    #[cfg(unix)]
    let mut command = {
        use std::os::unix::process::CommandExt;
        let mut command = Command::new("/bin/sh");
        command.args(["-c", KEEPER, "sh"]).arg(program).process_group(0);
        command
    };
    #[cfg(windows)]
    let mut command = tools::quiet(Command::new(program));
    command.args(args).current_dir(root).env("PATH", tools::path_for_quarto());
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let (send, lines) = mpsc::channel();
    let streams: Vec<Box<dyn Read + Send>> = vec![Box::new(child.stdout.take().unwrap()), Box::new(child.stderr.take().unwrap())];
    for stream in streams {
        let send = send.clone();
        // 動いているあいだ読み続ける。読まないと、出力が詰まって止まる。
        std::thread::spawn(move || {
            for line in BufReader::new(stream).split(b'\n').map_while(Result::ok) {
                let _ = send.send(plain(&String::from_utf8_lossy(&line)));
            }
        });
    }
    Ok((child, lines))
}
/// quarto は子のプロセスで動く。まとめて止める。
pub fn kill(id: u32) {
    #[cfg(unix)]
    let _ = Command::new("/bin/kill").args(["-TERM", "--", &format!("-{id}")]).status();
    #[cfg(windows)]
    let _ = tools::quiet(Command::new("taskkill")).args(["/T", "/F", "/PID", &id.to_string()]).status();
}

fn start(root: &Path, tell: impl Fn(u32, u32)) -> Result<Server, String> {
    // 書き出してある PDF などを消さないように、--no-clean を付ける。
    let (child, lines) = spawn(root, &["preview", "--no-browser", "--no-clean"])?;
    let mut server = Server { root: root.to_path_buf(), url: String::new(), child };
    let mut said: Vec<String> = Vec::new();
    while let Ok(line) = lines.recv_timeout(SILENCE) {
        if let Some(url) = address(&line) {
            // 場所を言ってから、つながるようになるまでに、わずかに間があることがある。
            let port = url.rsplit(':').next().and_then(|p| p.parse::<u16>().ok()).unwrap_or(80);
            for _ in 0..50 {
                if std::net::TcpStream::connect(("localhost", port)).is_ok() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            server.url = url;
            return Ok(server);
        }
        if let Some((done, all)) = progress(&line) {
            tell(done, all);
        } else if !line.trim().is_empty() {
            said.push(line.trim().to_string());
        }
    }
    let from = said.iter().position(|l| l.contains("ERROR")).unwrap_or(said.len().saturating_sub(4));
    Err(format!("{}: {}", say("Quarto のプレビューを開始できませんでした", "Couldn’t start the Quarto preview"), said[from..].join(" ").chars().take(400).collect::<String>()))
}

/// 章のプレビューを窓に出す。もう動いていれば、そのまま使う。
pub fn show(app: &AppHandle, root: &Path, path: &str) -> Result<(), String> {
    let state = app.state::<Preview>();
    let mut server = state.0.lock().map_err(|e| e.to_string())?;
    let alive = server.as_mut().is_some_and(|s| s.root == root && matches!(s.child.try_wait(), Ok(None)));
    if !alive {
        *server = None;
        *server = Some(start(root, |done, all| {
            let _ = app.emit_to("main", "preview", (done, all));
        })?);
    }
    let url: Url = format!("{}/{}", server.as_ref().unwrap().url, page(path)).parse().map_err(|_| path.to_string())?;
    if let Some(window) = app.get_webview_window(WINDOW) {
        window.navigate(url).map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    let window = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(url))
        .title(say("プレビュー", "Preview"))
        .inner_size(860.0, 900.0)
        .build()
        .map_err(|e| e.to_string())?;
    let app = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            stop(&app);
        }
    });
    Ok(())
}

pub fn stop(app: &AppHandle) {
    let server = app.state::<Preview>().0.lock().ok().and_then(|mut s| s.take());
    // 止まるのを待つあいだ、画面を止めない。
    std::thread::spawn(move || drop(server));
}
/// 本を替えるときと、fude を閉じるとき。
pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.destroy();
    }
    if let Ok(mut server) = app.state::<Preview>().0.lock() {
        *server = None;
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::process::CommandExt;

    #[test]
    fn reads_what_quarto_says() {
        let line = plain("\u{1b}[1m\u{1b}[34m[27/35] chapters/a.qmd\u{1b}[39m\u{1b}[22m");
        assert_eq!((line.as_str(), progress(&line)), ("[27/35] chapters/a.qmd", Some((27, 35))));
        assert_eq!(address(&plain("\u{1b}[32mBrowse at \u{1b}[39m\u{1b}[4mhttp://localhost:7788/\u{1b}[24m")), Some("http://localhost:7788".into()));
        assert_eq!((address("Listening on http://127.0.0.1:7788/"), progress("[a/b]")), (None, None));
    }

    #[test]
    fn finds_the_page_of_a_chapter() {
        assert_eq!(page("chapters/cycle1/bft-async.qmd"), "chapters/cycle1/bft-async.html");
        assert_eq!((page("index.qmd"), page("章/a b.qmd")), ("index.html".into(), "%E7%AB%A0/a%20b.html".into()));
    }

    /// 本物の quarto で、始めて、読んで、止める。入っていなければ飛ばす。
    #[test]
    fn runs_a_real_preview_and_leaves_nothing_behind() {
        if tools::find("quarto").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("_quarto.yml"), "project:\n  type: book\nbook:\n  title: T\n  chapters:\n    - index.qmd\n    - a.qmd\nformat: html\n").unwrap();
        std::fs::write(dir.path().join("index.qmd"), "# はじめに\n\n本文。\n").unwrap();
        std::fs::write(dir.path().join("a.qmd"), "# 章\n\n章の本文。\n").unwrap();
        std::fs::create_dir(dir.path().join("_book")).unwrap();
        std::fs::write(dir.path().join("_book/old.pdf"), "x").unwrap();
        let server = start(dir.path(), |_, _| {}).unwrap();
        let port: u16 = server.url.rsplit(':').next().unwrap().parse().unwrap();
        assert!(std::net::TcpStream::connect(("localhost", port)).is_ok());
        assert!(dir.path().join("_book/a.html").exists() && dir.path().join("_book/old.pdf").exists());
        drop(server);
        // ほかの試験と重なると、止まるまでに少しかかる。
        let gone = (0..25).any(|_| {
            std::thread::sleep(Duration::from_millis(200));
            std::net::TcpStream::connect(("localhost", port)).is_err()
        });
        assert!(gone, "動いたままのものが残らない");
    }

    #[test]
    fn stops_when_fude_is_gone() {
        let mut child = Command::new("/bin/sh").args(["-c", KEEPER, "sh", "/bin/sleep", "987"]).stdin(Stdio::piped()).process_group(0).spawn().unwrap();
        let sleeping = || Command::new("/usr/bin/pgrep").args(["-f", "^/bin/sleep 987$"]).status().unwrap().success();
        std::thread::sleep(Duration::from_millis(300));
        assert!(sleeping());
        drop(child.stdin.take());
        let _ = child.wait();
        std::thread::sleep(Duration::from_millis(200));
        assert!(!sleeping());
    }

    #[test]
    fn says_why_it_failed() {
        if tools::find("quarto").is_none() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("_quarto.yml"), "project:\n  type: book\nbook: [\n").unwrap();
        assert!(start(dir.path(), |_, _| {}).err().unwrap().len() > 20);
    }
}
