//! 記録を、GitHub などの送り先や、ほかの端末とやりとりする。
//!
//! 合流は、どの端末でも組み込みの git で行う。原稿に合流の目印（`<<<<<<<`）を書き込まないため。
//! 通信だけは、Mac では手元の git に任せる（本人の認証の設定を使うため）。

use super::embedded::{must_open, open, why, Book};
use super::*;
use git2::{Commit as Record, Oid, Repository, Tree};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;

const ORIGIN: &str = "origin";

/// 自動で合わせられなかったファイル。画面で選んでもらう。
#[derive(Serialize, Debug, PartialEq)]
pub struct Clash {
    pub path: String,
    /// こちらの版、相手の版、分かれる前の版。消したほうは `None`。
    pub ours: Option<String>,
    pub theirs: Option<String>,
    pub base: Option<String>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Synced {
    /// 取り込んだ記録と、送った記録の数。
    pub pulled: usize,
    pub sent: usize,
    /// 空でなければ、まだ何も変えていない。選んだ中身を添えて、もう一度呼ぶ。
    pub clashes: Vec<Clash>,
}

/// 自動で合わせられなかったファイルで、残すもの。
#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Choice {
    Ours,
    Theirs,
    Text(String),
}
pub type Choices = HashMap<String, Choice>;

pub(super) fn remote_of(config: &git2::Config) -> Option<String> {
    config.get_string("remote.origin.url").ok().map(|u| shown(&u))
}

/// 送り先を画面に出すときは、名前やトークンを隠す。
pub(super) fn shown(url: &str) -> String {
    match url.split_once("://") {
        Some((scheme, rest)) => {
            let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
            format!("{scheme}://{}/{path}", host.rsplit('@').next().unwrap_or(host))
        }
        None => url.into(),
    }
}

/// 送り先を決める。空なら、送り先をなくす。
pub fn set_remote(root: &Path, url: &str) -> Result<(), String> {
    let book = must_open(root)?;
    let url = checked_url(url)?;
    if book.repo.find_remote(ORIGIN).is_ok() {
        if url.is_empty() { book.repo.remote_delete(ORIGIN) } else { book.repo.remote_set_url(ORIGIN, &url) }.map_err(why)
    } else if url.is_empty() {
        Ok(())
    } else {
        book.repo.remote(ORIGIN, &url).map(drop).map_err(why)
    }
}

fn checked_url(url: &str) -> Result<String, String> {
    let url = url.trim();
    let secret = url.split_once("://").is_some_and(|(_, rest)| rest.split('/').next().is_some_and(|host| host.contains('@') && host.contains(':')));
    if secret {
        return Err(say("URL にパスワードやトークンを含めないでください", "Don’t include a password or token in the URL").into());
    }
    let ok = url.is_empty() || ["https://", "http://", "ssh://", "file://", "/"].iter().any(|s| url.starts_with(s)) || (url.contains('@') && url.contains(':'));
    if !ok || url.contains(char::is_whitespace) || url.starts_with('-') {
        return Err(say("git のアドレスを入れてください（https://… か git@…）", "Enter a git address (https://… or git@…)").into());
    }
    Ok(url.into())
}

/// 送り先と合わせる。取り込んでから送る。
pub fn sync(root: &Path, secret: Option<&str>, choices: &Choices) -> Result<Synced, String> {
    let book = must_open(root)?;
    if book.repo.state() != git2::RepositoryState::Clean {
        return Err(say("Git の操作が完了していません。完了させてから同期してください", "Another Git operation is in progress. Finish it before you sync").into());
    }
    let branch = book.repo.find_reference("HEAD").ok().and_then(|h| h.symbolic_target()?.strip_prefix("refs/heads/").map(String::from)).ok_or(say("ブランチが選択されていません", "Not on a branch"))?;
    wire::fetch(root, &book, secret)?;
    let theirs = book.tip(&format!("refs/remotes/{ORIGIN}/{branch}"));
    let mut out = match &theirs {
        Some(theirs) => join(root, &book, theirs, choices, false)?.ok_or(say("同期できませんでした", "Couldn’t sync"))?,
        None => Synced::default(),
    };
    if !out.clashes.is_empty() {
        return Ok(out);
    }
    let Some(head) = book.tip("HEAD") else { return Ok(out) };
    out.sent = match &theirs {
        Some(t) => book.repo.graph_ahead_behind(head.id(), t.id()).map_err(why)?.0,
        None => count(&book.repo, head.id())?,
    };
    if out.sent > 0 {
        wire::push(root, &book, &branch, secret)?;
    }
    if let Ok(mut b) = book.repo.find_branch(&branch, git2::BranchType::Local) {
        if b.upstream().is_err() {
            let _ = b.set_upstream(Some(&format!("{ORIGIN}/{branch}")));
        }
    }
    Ok(out)
}

/// 送り先に新しい記録があるかを見る。手元の枝とファイルは変えない。
#[cfg(mobile)]
pub fn peek(root: &Path, secret: Option<&str>) -> Result<(), String> {
    wire::fetch(root, &must_open(root)?, secret)
}

fn count(repo: &Repository, tip: Oid) -> Result<usize, String> {
    let mut walk = repo.revwalk().map_err(why)?;
    walk.push(tip).map_err(why)?;
    Ok(walk.count())
}

type Files = BTreeMap<String, Oid>;

/// 木の中のファイルを、全部並べる。
fn files(tree: &Tree) -> Result<Files, git2::Error> {
    let mut out = BTreeMap::new();
    tree.walk(git2::TreeWalkMode::PreOrder, |dir, entry| {
        if entry.kind() == Some(git2::ObjectType::Blob) {
            if let Some(name) = entry.name() {
                out.insert(format!("{dir}{name}"), entry.id());
            }
        }
        git2::TreeWalkResult::Ok
    })?;
    Ok(out)
}

/// 相手の記録を、こちらの枝に合わせる。
///
/// `shared` は、原稿そのものは iCloud Drive が運ぶとき。原稿には触らず、記録だけを進める。
/// 記録だけが先に届いて、原稿がまだなら `None`（次の機会を待つ）。
fn join(root: &Path, book: &Book, theirs: &Record, choices: &Choices, shared: bool) -> Result<Option<Synced>, String> {
    let repo = &book.repo;
    let ours = book.tip("HEAD");
    let behind = match &ours {
        Some(o) => repo.graph_ahead_behind(o.id(), theirs.id()).map_err(why)?,
        None => (0, count(repo, theirs.id())?),
    };
    let mut out = Synced { pulled: behind.1, ..Default::default() };
    if behind.1 == 0 {
        return Ok(Some(out));
    }
    let top = repo.workdir().ok_or("no workdir")?.to_path_buf();
    let disk = |path: &str| fs::read(top.join(path)).ok();
    let merged; // 枝分かれしていれば、合わせた木
    let target = if behind.0 == 0 {
        theirs.tree().map_err(why)?
    } else {
        let ours = ours.as_ref().expect("ahead");
        let mut index = repo.merge_commits(ours, theirs, None).map_err(why)?;
        let text = |id: Option<Oid>| id.and_then(|id| repo.find_blob(id).ok()).map(|b| String::from_utf8_lossy(b.content()).into_owned());
        let conflicts: Vec<_> = index.conflicts().map_err(why)?.flatten().collect();
        for c in conflicts {
            let name = |e: &Option<git2::IndexEntry>| e.as_ref().map(|e| String::from_utf8_lossy(&e.path).into_owned());
            let Some(path) = name(&c.our).or(name(&c.their)).or(name(&c.ancestor)) else { continue };
            let id = |e: &Option<git2::IndexEntry>| e.as_ref().map(|e| e.id);
            let rel = book.path(&path).map(String::from);
            let kept = |id: Option<Oid>| id.and_then(|id| repo.find_blob(id).ok()).map(|b| b.content().to_vec());
            let chosen = match rel.as_ref().and_then(|r| choices.get(r)) {
                Some(Choice::Ours) => kept(id(&c.our)),
                Some(Choice::Theirs) => kept(id(&c.their)),
                Some(Choice::Text(text)) => Some(text.clone().into_bytes()),
                // iCloud の本では、いま手元にある原稿が、両方の端末で同じ、いちばん新しいもの。
                None if shared => disk(&path),
                None => {
                    out.clashes.push(Clash { path: rel.unwrap_or(path), ours: text(id(&c.our)), theirs: text(id(&c.their)), base: text(id(&c.ancestor)) });
                    continue;
                }
            };
            let mode = c.our.or(c.their).map_or(0o100644, |e| e.mode);
            index.conflict_remove(Path::new(&path)).map_err(why)?;
            if let Some(bytes) = chosen {
                let zero = git2::IndexTime::new(0, 0);
                index
                    .add(&git2::IndexEntry { ctime: zero, mtime: zero, dev: 0, ino: 0, mode, uid: 0, gid: 0, file_size: bytes.len() as u32, id: repo.blob(&bytes).map_err(why)?, flags: 0, flags_extended: 0, path: path.into_bytes() })
                    .map_err(why)?;
            }
        }
        if !out.clashes.is_empty() {
            return Ok(Some(out));
        }
        merged = index.write_tree_to(repo).and_then(|id| repo.find_tree(id)).map_err(why)?;
        merged
    };

    // 手元のファイルのうち、替えるもの。記録していない変更があるものには、触らない。
    let old = ours.as_ref().map(|c| c.tree().and_then(|t| files(&t))).transpose().map_err(why)?.unwrap_or_default();
    let new = files(&target).map_err(why)?;
    let moved: BTreeSet<&String> = old.keys().chain(new.keys()).filter(|p| old.get(*p) != new.get(*p)).collect();
    let blob = |id: Option<&Oid>| id.map(|id| repo.find_blob(*id).map(|b| b.content().to_vec())).transpose().map_err(why);
    let (mut writes, mut dirty, mut late) = (Vec::new(), Vec::new(), false);
    for path in &moved {
        let (was, want, now) = (blob(old.get(*path))?, blob(new.get(*path))?, disk(path));
        if now == want {
            continue;
        } else if now == was {
            late = true;
            writes.push((path.as_str(), want));
        } else {
            dirty.push(path.as_str());
        }
    }
    if shared {
        if late {
            return Ok(None);
        }
    } else if !dirty.is_empty() {
        return Err(format!("{}: {}", say("コミットしていない変更があるため、取得できません。先にコミットしてください", "There are uncommitted changes. Commit them before you pull"), dirty.join(", ")));
    }

    let id = if behind.0 == 0 {
        theirs.id()
    } else {
        let ours = ours.as_ref().expect("ahead");
        if shared {
            // 2つの端末が同時に合わせても、同じ記録になるようにする。違うものになると、合わせ合いが終わらない。
            let time = ours.time().max(theirs.time());
            let me = git2::Signature::new("fude iCloud", "fude@localhost", &time).map_err(why)?;
            let mut parents = [ours, theirs];
            parents.sort_by_key(|c| c.id());
            repo.commit(None, &me, &me, "Merge (iCloud Drive)\n", &target, &parents).map_err(why)?
        } else {
            let me = repo.signature().or_else(|_| git2::Signature::now("fude sync", "fude@localhost")).map_err(why)?;
            repo.commit(None, &me, &me, say("リモートの変更をマージ\n", "Merge from the remote\n"), &target, &[ours, theirs]).map_err(why)?
        }
    };
    if !shared {
        for (path, want) in writes {
            put(root, &top, path, want)?;
        }
    }
    let mut index = repo.index().map_err(why)?;
    let mut fresh = git2::Index::new().map_err(why)?;
    fresh.read_tree(&target).map_err(why)?;
    for path in &moved {
        match fresh.get_path(Path::new(path), 0) {
            Some(entry) => index.add(&entry),
            None => index.remove_path(Path::new(path)),
        }
        .map_err(why)?;
    }
    let log = "fude: sync";
    match repo.head() {
        Ok(mut head) => head.set_target(id, log).map(drop),
        // まだ1つも記録がない枝。
        Err(_) => repo.find_reference("HEAD").and_then(|h| repo.reference(h.symbolic_target().unwrap_or("refs/heads/main"), id, true, log)).map(drop),
    }
    .map_err(why)?;
    index.write().map_err(why)?;
    Ok(Some(out))
}

fn put(root: &Path, top: &Path, path: &str, want: Option<Vec<u8>>) -> Result<(), String> {
    let at = top.join(path);
    let Some(bytes) = want else { return fs::remove_file(at).map_err(|e| e.to_string()) };
    // 本の外（リポジトリのほかの所）のファイルもある。
    match at.strip_prefix(root) {
        Ok(rel) => crate::files::write_bytes(root, &rel.to_string_lossy(), &bytes),
        Err(_) => fs::create_dir_all(at.parent().unwrap_or(top)).and_then(|()| fs::write(&at, bytes)).map_err(|e| e.to_string()),
    }
}

// ───── iCloud Drive での受け渡し ─────

/// 記録を運ぶファイル。端末ごとに1つで、書くのはその端末だけ。だから、同期の途中でぶつからない。
/// 中身は git の bundle で、`git clone` や `git fetch` でも読める。
const SHELF: &str = ".fude/history";
const HEADER: &str = "# v2 git bundle\n";

/// この端末の名前。履歴の置き場所の隣に、1つだけ作る。
fn device(root: &Path) -> Result<String, String> {
    let home = home(root).ok_or("no home")?;
    let file = home.join("device");
    if let Ok(name) = fs::read_to_string(&file) {
        return Ok(name.trim().into());
    }
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let name = format!("{}-{:x}", if cfg!(target_os = "ios") { "ios" } else { std::env::consts::OS.trim_end_matches("os") }, now >> 16);
    fs::create_dir_all(&home).and_then(|()| fs::write(&file, &name)).map_err(|e| e.to_string())?;
    Ok(name)
}

/// 頭の行にある、いちばん新しい記録。
fn first_id(bytes: &[u8]) -> Option<Oid> {
    let line = bytes.strip_prefix(HEADER.as_bytes())?.split(|b| *b == b'\n').next()?;
    Oid::from_str(std::str::from_utf8(line).ok()?.split(' ').next()?).ok()
}

/// iCloud Drive の本で、ほかの端末の記録を受け取り、この端末の記録を置く。取り込んだ数を返す。
pub fn exchange(root: &Path) -> Result<usize, String> {
    if !cloud::synced(root) || home(root).is_none() {
        return Ok(0);
    }
    let me = &device(root)?;
    let shelf = root.join(SHELF);
    let mut others: Vec<String> = fs::read_dir(&shelf)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| cloud::real_name(&e.file_name().to_string_lossy()).strip_suffix(".bundle").map(String::from))
        .filter(|name| name != me)
        .collect();
    others.sort();
    if open(root)?.is_none() {
        // `.git` がそのまま置かれている本は、それを外へ移すまで始めない。
        if others.is_empty() || exposed(root) {
            return Ok(0);
        }
        super::init(root)?;
    }
    let book = must_open(root)?;
    let mut pulled = 0;
    for name in others {
        let Some(bytes) = crate::files::read(&shelf.join(format!("{name}.bundle")))? else { continue };
        let Some(id) = first_id(&bytes) else { continue };
        if book.repo.find_commit(id).is_err() {
            let Some(at) = bytes.windows(2).position(|w| w == b"\n\n") else { continue };
            let odb = book.repo.odb().map_err(why)?;
            let mut writer = odb.packwriter().map_err(why)?;
            use std::io::Write;
            // 途中までしか届いていないファイルは、次の機会に読む。
            if writer.write_all(&bytes[at + 2..]).is_err() || writer.commit().is_err() {
                continue;
            }
        }
        let Ok(theirs) = book.repo.find_commit(id) else { continue };
        let _ = book.repo.reference(&format!("refs/fude/devices/{name}"), id, true, "fude: exchange");
        greet(&book, &theirs);
        if let Some(done) = join(root, &book, &theirs, &Choices::new(), true)? {
            pulled += done.pulled;
        }
    }
    offer(root, &book, me)?;
    Ok(pulled)
}

/// 記録に付ける名前がまだなら、ほかの端末と同じ名前にする。
fn greet(book: &Book, theirs: &Record) {
    let (Ok(config), who) = (book.repo.config(), theirs.author()) else { return };
    if config.get_string("user.name").is_ok() || who.name_bytes() == ROBOT.as_bytes() {
        return;
    }
    if let (Ok(mut local), Some(name), Some(email)) = (config.open_level(git2::ConfigLevel::Local), who.name(), who.email()) {
        let _ = local.set_str("user.name", name).and_then(|()| local.set_str("user.email", email));
    }
}

/// この端末の記録を置く。前に置いたものから進んでいなければ、何もしない。
fn offer(root: &Path, book: &Book, me: &str) -> Result<(), String> {
    let Some(head) = book.tip("HEAD") else { return Ok(()) };
    let rel = format!("{SHELF}/{me}.bundle");
    if crate::files::read(&root.join(&rel))?.as_deref().and_then(first_id) == Some(head.id()) {
        return Ok(());
    }
    let mut walk = book.repo.revwalk().map_err(why)?;
    walk.push(head.id()).map_err(why)?;
    let mut pack = book.repo.packbuilder().map_err(why)?;
    pack.insert_walk(&mut walk).map_err(why)?;
    let mut buf = git2::Buf::new();
    pack.write_buf(&mut buf).map_err(why)?;
    let mut bytes = format!("{HEADER}{} HEAD\n{0} refs/heads/main\n\n", head.id()).into_bytes();
    bytes.extend_from_slice(&buf);
    keep_out(root)?;
    crate::files::write_bytes(root, &rel, &bytes)
}

/// 端末のあいだで受け渡すファイルは、記録の相手にしない。
pub(super) fn keep_out(root: &Path) -> Result<(), String> {
    const FILE: &str = ".fude/.gitignore";
    let old = crate::files::read_text(root, FILE)?;
    let text = old.clone().unwrap_or_else(|| "backup/\n".into());
    if text.lines().any(|l| l.trim() == "history/") {
        return Ok(());
    }
    let text = format!("{}{}history/\n", text, if text.is_empty() || text.ends_with('\n') { "" } else { "\n" });
    crate::files::write_text(root, FILE, &text, old.as_deref()).map(drop)
}

/// 同期されるフォルダに置かれている `.git` を、この端末だけの場所へ移す。本の中には、場所を書いた小さなファイルが残る。
#[cfg(desktop)]
pub fn move_out(root: &Path) -> Result<(), String> {
    if !exposed(root) {
        return Ok(());
    }
    let dir = found(root)?.ok_or(say("履歴の保存先がありません", "There’s nowhere to keep the history"))?;
    // git は、空のフォルダになら移せる。
    if fs::read_dir(&dir).is_ok_and(|mut d| d.next().is_some()) {
        return Err(format!("{}: {}", say("移動先に、すでに履歴があります", "There’s already a history at the destination"), dir.display()));
    }
    let _ = fs::remove_dir(&dir);
    super::cli::must(super::cli::call(root, &["init", "--quiet", "--separate-git-dir", &dir.to_string_lossy()])?).map(drop)
}

// ───── 通信 ─────

#[cfg(desktop)]
mod wire {
    use super::super::cli::{call, must};
    use super::*;

    /// 送り先との通信には、本人の認証の設定を使う。組み込みの git では代われない。
    fn need() -> Result<(), String> {
        if super::super::has_git() {
            return Ok(());
        }
        Err(say("リモートとの同期には、git コマンドが必要です。ターミナルで xcode-select --install を実行すると、インストールできます", "Syncing with a remote needs the git command. To install it, run xcode-select --install in Terminal").into())
    }
    pub fn fetch(root: &Path, _: &Book, _: Option<&str>) -> Result<(), String> {
        need()?;
        must(call(root, &["fetch", "--quiet", ORIGIN])?).map(drop)
    }
    pub fn push(root: &Path, _: &Book, branch: &str, _: Option<&str>) -> Result<(), String> {
        need()?;
        must(call(root, &["push", "--quiet", ORIGIN, &format!("refs/heads/{branch}:refs/heads/{branch}")])?).map(drop)
    }
}

#[cfg(mobile)]
mod wire {
    use super::*;
    pub fn fetch(_: &Path, book: &Book, secret: Option<&str>) -> Result<(), String> {
        net::fetch(&book.repo, secret)
    }
    pub fn push(_: &Path, book: &Book, branch: &str, secret: Option<&str>) -> Result<(), String> {
        net::push(&book.repo, branch, secret)
    }
}

/// 組み込みの git での通信。
#[cfg(any(mobile, test))]
pub mod net {
    use super::*;
    use git2::{Cred, FetchOptions, PushOptions, RemoteCallbacks};
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// 受け取った数と、全部の数。画面が、進み具合を聞きに来る。
    pub static GOT: AtomicUsize = AtomicUsize::new(0);
    pub static ALL: AtomicUsize = AtomicUsize::new(0);
    /// 画面は、この言葉を見て、トークンを尋ねる。
    pub const DENIED: &str = "NEEDS_TOKEN";

    fn callbacks(secret: Option<&str>) -> RemoteCallbacks<'_> {
        let mut c = RemoteCallbacks::new();
        let mut tried = false;
        c.credentials(move |_url, user, _allowed| match secret {
            Some(secret) if !tried => {
                tried = true;
                Cred::userpass_plaintext(user.unwrap_or("x-access-token"), secret)
            }
            _ => Err(git2::Error::from_str(DENIED)),
        });
        c.transfer_progress(|p| {
            GOT.store(p.received_objects(), Ordering::Relaxed);
            ALL.store(p.total_objects(), Ordering::Relaxed);
            true
        });
        c
    }

    fn explain(e: git2::Error) -> String {
        if e.message().contains(DENIED) || e.code() == git2::ErrorCode::Auth { DENIED.into() } else { why(e) }
    }

    /// SSH のアドレスは、同じ場所の HTTPS のアドレスに直す（iPhone と iPad には SSH の鍵がない）。
    pub fn over_https(url: &str) -> String {
        let place = match url.strip_prefix("ssh://") {
            Some(rest) => {
                let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
                format!("{}/{path}", host.split(':').next().unwrap_or(host))
            }
            None if !url.contains("://") && url.contains('@') => url.replacen(':', "/", 1),
            None => return url.into(),
        };
        format!("https://{}", place.split_once('@').map_or(place.as_str(), |(_, rest)| rest))
    }

    fn remote<'a>(repo: &'a Repository) -> Result<git2::Remote<'a>, String> {
        let url = repo.find_remote(ORIGIN).ok().and_then(|r| r.url().map(over_https)).ok_or(say("リモートが設定されていません", "No remote is set"))?;
        repo.remote_anonymous(&url).map_err(why)
    }

    pub fn fetch(repo: &Repository, secret: Option<&str>) -> Result<(), String> {
        let mut options = FetchOptions::new();
        options.remote_callbacks(callbacks(secret)).download_tags(git2::AutotagOption::None);
        remote(repo)?.fetch(&[format!("+refs/heads/*:refs/remotes/{ORIGIN}/*")], Some(&mut options), None).map_err(explain)
    }

    pub fn push(repo: &Repository, branch: &str, secret: Option<&str>) -> Result<(), String> {
        let refused = std::cell::RefCell::new(None);
        {
            let mut c = callbacks(secret);
            c.push_update_reference(|_, status| {
                *refused.borrow_mut() = status.map(String::from);
                Ok(())
            });
            let mut options = PushOptions::new();
            options.remote_callbacks(c);
            remote(repo)?.push(&[format!("refs/heads/{branch}:refs/heads/{branch}")], Some(&mut options)).map_err(explain)?;
        }
        if let Some(reason) = refused.into_inner() {
            return Err(format!("{}: {reason}", say("リモートに拒否されました", "The remote rejected the push")));
        }
        // 送った所まで、送り先の印も進める。
        let id = repo.refname_to_id(&format!("refs/heads/{branch}")).map_err(why)?;
        repo.reference(&format!("refs/remotes/{ORIGIN}/{branch}"), id, true, "fude: push").map(drop).map_err(why)
    }

    /// 送り先から、本をまるごと取り込む。`dir` の下に作り、その場所を返す。
    pub fn clone(url: &str, dir: &Path, secret: Option<&str>) -> Result<PathBuf, String> {
        let url = checked_url(url)?;
        let name: String = url.trim_end_matches('/').rsplit(['/', ':']).next().unwrap_or_default().trim_end_matches(".git").chars().filter(|c| !"\\/:*?\"<>|".contains(*c)).collect();
        if name.trim_matches('.').is_empty() {
            return Err(say("git のアドレスを入れてください（https://… か git@…）", "Enter a git address (https://… or git@…)").into());
        }
        let to = (1..).map(|n| dir.join(if n == 1 { name.clone() } else { format!("{name} {n}") })).find(|p| !p.exists()).expect("endless");
        GOT.store(0, Ordering::Relaxed);
        ALL.store(0, Ordering::Relaxed);
        let mut options = FetchOptions::new();
        options.remote_callbacks(callbacks(secret));
        let made = git2::build::RepoBuilder::new().fetch_options(options).clone(&over_https(&url), &to).map_err(explain);
        if let Err(e) = made {
            // 途中までのものを残さない。ここで作ったばかりのフォルダ。
            let _ = fs::remove_dir_all(&to);
            return Err(e);
        }
        Ok(to)
    }
}
