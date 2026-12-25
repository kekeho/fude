//! 手元の git コマンドで。

use super::*;
use crate::tools::{run, Output};
use std::path::PathBuf;
use std::process::Command;

fn command(root: &Path) -> Command {
    let mut c = Command::new("git");
    c.current_dir(root)
        .args(["-c", "core.quotepath=off", "-c", "color.ui=false"])
        .env("GIT_TERMINAL_PROMPT", "0")
        // ほかで git を使っている最中に、読むだけの操作で邪魔をしない。
        .env("GIT_OPTIONAL_LOCKS", "0")
        // 失敗の理由を見分けるので、言葉を固定する。
        .env("LC_ALL", "en_US.UTF-8");
    c
}

/// git そのものがない。画面では、入れ方を案内する。
const MISSING: &str = "NO_GIT";

pub(super) fn call(root: &Path, args: &[&str]) -> Result<Output, String> {
    let mut c = command(root);
    c.args(args);
    let out = run(c, "", None).map_err(|e| if root.is_dir() && e.contains("os error 2") { MISSING.into() } else { e })?;
    // macOS では、開発用の道具を入れる前から、案内を出すだけの git がある。
    let stub = !out.ok && (out.stderr.contains("xcode-select") || out.stderr.contains("xcrun: error"));
    if stub { Err(MISSING.into()) } else { Ok(out) }
}

pub(super) fn must(out: Output) -> Result<String, String> {
    if out.ok {
        return Ok(out.text());
    }
    let stdout = out.text();
    let why = if out.stderr.trim().is_empty() { stdout.trim() } else { out.stderr.trim() };
    Err(format!("git: {}", why.chars().take(400).collect::<String>()))
}

/// リポジトリの中での、開いているフォルダの位置（`本/` など）。リポジトリでなければ `None`。
fn prefix(root: &Path) -> Result<Option<String>, String> {
    let out = call(root, &["rev-parse", "--show-prefix"])?;
    if !out.ok && out.stderr.contains("not a git repository") {
        return Ok(None);
    }
    must(out).map(|t| Some(t.trim_end_matches('\n').to_string()))
}

fn kind(code: &str) -> &'static str {
    if code.contains('U') || code == "AA" || code == "DD" {
        "conflict"
    } else if code.contains('D') {
        "deleted"
    } else if code.contains('A') || code.contains('?') {
        "new"
    } else {
        "changed"
    }
}

pub fn state(root: &Path) -> Result<GitState, String> {
    let Some(prefix) = prefix(root)? else {
        return Ok(GitState::default());
    };
    let text = must(call(root, &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--", "."])?)?;
    let set = |key: &str, env: &str| std::env::var(env).is_ok_and(|v| !v.is_empty()) || call(root, &["config", "--get", key]).is_ok_and(|o| o.ok && !o.text().trim().is_empty());
    let mut state = GitState {
        repo: true,
        busy: busy(root)?,
        identity: set("user.name", "GIT_AUTHOR_NAME") && set("user.email", "GIT_AUTHOR_EMAIL"),
        remote: call(root, &["config", "--get", "remote.origin.url"]).ok().filter(|o| o.ok).map(|o| share::shown(o.text().trim())),
        exposed: exposed(root),
        ..Default::default()
    };
    let mut entries = text.split('\0');
    while let Some(entry) = entries.next() {
        let Some((mark, rest)) = entry.split_once(' ') else { continue };
        let (code, path) = match mark {
            "#" => {
                match rest.split_once(' ') {
                    Some(("branch.oid", v)) if v != "(initial)" => state.head = Some(v.into()),
                    Some(("branch.head", v)) if v != "(detached)" => state.branch = Some(v.into()),
                    Some(("branch.ab", v)) => {
                        let mut n = v.split(' ').map(|x| x[1..].parse().ok());
                        state.ahead = n.next().flatten();
                        state.behind = n.next().flatten();
                    }
                    _ => {}
                }
                continue;
            }
            "1" => (&rest[..2], rest.splitn(8, ' ').nth(7)),
            "2" => {
                entries.next(); // 前の名前
                (&rest[..2], rest.splitn(9, ' ').nth(8))
            }
            "u" => ("UU", rest.splitn(10, ' ').nth(9)),
            "?" => ("?", Some(rest)),
            _ => continue,
        };
        if let Some(path) = path.and_then(|p| p.strip_prefix(prefix.as_str())) {
            state.changes.push(Change { path: path.into(), kind: kind(code) });
        }
    }
    state.changes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(state)
}

fn busy(root: &Path) -> Result<Option<&'static str>, String> {
    let dir = PathBuf::from(must(call(root, &["rev-parse", "--absolute-git-dir"])?)?.trim_end_matches('\n'));
    let signs = [("rebase-merge", "rebase"), ("rebase-apply", "rebase"), ("MERGE_HEAD", "merge"), ("CHERRY_PICK_HEAD", "cherry-pick"), ("REVERT_HEAD", "revert"), ("BISECT_LOG", "bisect")];
    Ok(signs.iter().find(|(file, _)| dir.join(file).exists()).map(|(_, name)| *name))
}

pub fn init(root: &Path) -> Result<(), String> {
    let Some(dir) = found(root)? else { return must(call(root, &["init", "--quiet"])?).map(drop) };
    let dir = dir.to_string_lossy();
    must(call(root, &["init", "--quiet", "--separate-git-dir", &dir])?).map(drop)
}

/// 記録に付ける名前とメールを、この本だけに決める。
pub fn identify(root: &Path, name: &str, email: &str) -> Result<(), String> {
    for (key, value) in [("user.name", name.trim()), ("user.email", email.trim())] {
        if value.is_empty() || value.contains(['\n', '\0']) {
            return Err(say("名前とメールアドレスを入力してください", "Enter a name and an email address").into());
        }
        must(call(root, &["config", "--local", key, value])?)?;
    }
    Ok(())
}

fn exists(root: &Path, name: &str) -> Result<bool, String> {
    Ok(call(root, &["rev-parse", "--quiet", "--verify", &format!("{name}^{{commit}}")])?.ok)
}

/// 記録をたどる始まり。まだないものは除く。
fn tips(root: &Path, auto: bool) -> Result<Vec<&'static str>, String> {
    let mut out = Vec::new();
    for name in ["HEAD", AUTO] {
        if (name == "HEAD" || auto) && exists(root, name)? {
            out.push(name);
        }
    }
    Ok(out)
}

const FORMAT: &str = "--format=%x1e%H%x1f%aI%x1f%an%x1f%cn%x1f%B%x1f";

struct Entry {
    commit: Commit,
    /// リポジトリの根からのパス。
    paths: Vec<String>,
}

fn entries(text: &str, prefix: &str) -> Vec<Entry> {
    text.split('\x1e')
        .skip(1)
        .filter_map(|chunk| {
            let mut f = chunk.splitn(6, '\x1f');
            let (id, date, author, committer, message, rest) = (f.next()?, f.next()?, f.next()?, f.next()?, f.next()?, f.next()?);
            let mut files = Vec::new();
            let mut paths = Vec::new();
            for line in rest.lines().filter(|l| !l.is_empty()) {
                let mut cols = line.split('\t');
                let code = cols.next()?;
                let path = cols.next_back()?;
                paths.push(path.to_string());
                if let Some(rel) = path.strip_prefix(prefix) {
                    files.push(Change { path: rel.into(), kind: kind(&code[..1]) });
                }
            }
            let commit = Commit { id: id.into(), date: date.into(), author: author.into(), message: message.trim().into(), auto: committer == ROBOT, files };
            Some(Entry { commit, paths })
        })
        .collect()
}

/// 記録の一覧。新しいものから。`auto` なら、自動の控えの一覧。
pub fn log(root: &Path, limit: u32, skip: u32, auto: bool) -> Result<Vec<Commit>, String> {
    let Some(prefix) = prefix(root)? else { return Ok(vec![]) };
    let tip = if auto { AUTO } else { "HEAD" };
    if !exists(root, tip)? {
        return Ok(vec![]);
    }
    let (limit, skip) = (format!("--max-count={limit}"), format!("--skip={skip}"));
    let args = ["log", "--name-status", FORMAT, &limit, &skip, tip, "--", "."];
    Ok(entries(&must(call(root, &args)?)?, &prefix).into_iter().map(|e| e.commit).collect())
}

/// 1つの原稿の、過去の中身。新しいものから。名前が変わっていても、さかのぼる。
pub fn versions(root: &Path, rel: &str, limit: u32, auto: bool) -> Result<Vec<Version>, String> {
    resolve(root, rel)?;
    let Some(prefix) = prefix(root)? else { return Ok(vec![]) };
    let limit = format!("--max-count={limit}");
    let mut found = Vec::new();
    // 名前の追跡は始まりが1つのときしか確かでないので、別々にたどって混ぜる。
    for tip in tips(root, auto)? {
        let args = ["log", "--follow", "--name-status", FORMAT, &limit, tip, "--", rel];
        found.extend(entries(&must(call(root, &args)?)?, &prefix));
    }
    let wanted: String = found.iter().map(|e| format!("{}:{}\n", e.commit.id, e.paths.first().map(String::as_str).unwrap_or_default())).collect();
    let mut c = command(root);
    c.args(["cat-file", "--batch"]);
    let out = run(c, &wanted, None)?;
    if !out.ok {
        return Err(must(out).unwrap_err());
    }
    let mut bytes = out.stdout.as_slice();
    let mut versions = Vec::new();
    for e in found {
        let end = bytes.iter().position(|b| *b == b'\n').ok_or(say("Git の応答が途中で切れています", "The response from Git was cut off"))?;
        let head = String::from_utf8_lossy(&bytes[..end]).into_owned();
        bytes = &bytes[end + 1..];
        // 消した記録には中身がない。
        if head.ends_with(" missing") {
            continue;
        }
        let size: usize = head.rsplit(' ').next().and_then(|n| n.parse().ok()).ok_or(say("Git の応答を解析できません", "Can’t parse the response from Git"))?;
        let text = bytes.get(..size).ok_or(say("Git の応答が途中で切れています", "The response from Git was cut off"))?;
        versions.push(Version { id: e.commit.id, date: e.commit.date, message: e.commit.message, auto: e.commit.auto, text: String::from_utf8_lossy(text).into_owned() });
        bytes = &bytes[size + 1..];
    }
    versions.sort_by_cached_key(|v| std::cmp::Reverse(seconds(&v.date)));
    Ok(versions)
}

/// ある記録での中身。`parent` なら、その1つ前。なければ `None`。
pub fn show(root: &Path, id: &str, rel: &str, parent: bool) -> Result<Option<String>, String> {
    resolve(root, rel)?;
    let id = checked_id(id)?;
    let Some(prefix) = prefix(root)? else { return Ok(None) };
    let out = call(root, &["cat-file", "blob", &format!("{id}{}:{prefix}{rel}", if parent { "^" } else { "" })])?;
    Ok(out.ok.then(|| out.text()))
}

/// 選んだファイルだけを記録する。ほかに準備してあった変更は、そのまま残る。
pub fn commit(root: &Path, message: &str, paths: &[String]) -> Result<(), String> {
    let paths = checked_paths(root, paths)?;
    if message.trim().is_empty() {
        return Err(say("コミットメッセージが入力されていません", "The commit message is empty").into());
    }
    // ほかの道具で `git rm` や `git mv` をしたファイルは、もう add の相手にならない。commit には渡せる。
    let mut list = vec!["--literal-pathspecs", "ls-files", "-z", "--"];
    list.extend(&paths);
    let known = must(call(root, &list)?)?;
    let known: Vec<&str> = known.split('\0').collect();
    let mut add = vec!["--literal-pathspecs", "add", "--all", "--"];
    let before = add.len();
    add.extend(paths.iter().filter(|p| root.join(p).exists() || known.contains(p)));
    if add.len() > before {
        must(call(root, &add)?)?;
    }
    let mut c = command(root);
    c.args(["--literal-pathspecs", "commit", "--quiet", "--file=-", "--"]).args(&paths);
    let out = run(c, message, None)?;
    if out.ok {
        return Ok(());
    }
    // フックの出力は長いことがある。理由はたいてい終わりにある。
    let all = format!("{}\n{}", out.text(), out.stderr);
    let lines: Vec<&str> = all.lines().filter(|l| !l.trim().is_empty()).collect();
    Err(lines[lines.len().saturating_sub(8)..].join("\n"))
}

/// 書いている途中の控えを、本人の枝とは別の場所に残す。前の控えから変わっていなければ `false`。
pub fn snapshot(root: &Path, paths: &[String]) -> Result<bool, String> {
    if prefix(root)?.is_none() || paths.is_empty() {
        return Ok(false);
    }
    let paths = checked_paths(root, paths)?;
    let index = PathBuf::from(must(call(root, &["rev-parse", "--path-format=absolute", "--git-path", "fude-index"])?)?.trim_end_matches('\n'));
    let with_index = |args: &[&str]| {
        let mut c = command(root);
        c.env("GIT_INDEX_FILE", &index).args(args);
        must(run(c, "", None)?)
    };
    let before = exists(root, AUTO)?.then(|| call(root, &["rev-parse", AUTO, &format!("{AUTO}^{{tree}}")])).transpose()?.map(must).transpose()?;
    let mut before = before.as_deref().unwrap_or_default().lines();
    let (parent, old_tree) = (before.next(), before.next());
    with_index(&["read-tree", "--empty"])?;
    let mut add = vec!["--literal-pathspecs", "add", "--force", "--"];
    add.extend(&paths);
    with_index(&add)?;
    let tree = with_index(&["write-tree"])?.trim().to_string();
    if old_tree == Some(tree.as_str()) {
        return Ok(false);
    }
    let mut c = command(root);
    c.args(["commit-tree", &tree, "-m", say("自動スナップショット", "Automatic snapshot")]);
    if let Some(parent) = parent {
        c.args(["-p", parent]);
    }
    for who in ["AUTHOR", "COMMITTER"] {
        c.env(format!("GIT_{who}_NAME"), ROBOT).env(format!("GIT_{who}_EMAIL"), "fude@localhost");
    }
    let id = must(run(c, "", None)?)?.trim().to_string();
    must(call(root, &["update-ref", AUTO, &id, parent.unwrap_or("0000000000000000000000000000000000000000")])?)?;
    Ok(true)
}
