//! アプリに組み込んだ git（libgit2）で。答えは `cli` と同じになる（`tests.rs` で両方を確かめる）。
#![cfg_attr(not(target_os = "ios"), allow(dead_code))]

use super::*;
use git2::{Delta, DiffFindOptions, DiffOptions, Index, IndexEntry, IndexTime, Oid, Repository, RepositoryState, Signature, Status, StatusOptions, Tree};
use std::collections::{BinaryHeap, HashSet};

pub(super) fn why(e: git2::Error) -> String {
    format!("git: {}", e.message())
}

/// 開いているフォルダと、それを含むリポジトリ。
pub(super) struct Book {
    pub repo: Repository,
    /// リポジトリの中での、フォルダの位置（`本/` など）。
    pub prefix: String,
}

pub(super) fn open(root: &Path) -> Result<Option<Book>, String> {
    let repo = match own(root) {
        Some(dir) if dir.join("HEAD").is_file() => {
            let repo = Repository::open(dir).map_err(why)?;
            repo.set_workdir(root, false).map_err(why)?;
            repo
        }
        // 履歴は別の場所に置く決まりの本で、まだ始めていない。
        Some(_) => return Ok(None),
        None => match Repository::discover(root) {
            Ok(repo) => repo,
            Err(e) if e.code() == git2::ErrorCode::NotFound => return Ok(None),
            Err(e) => return Err(why(e)),
        },
    };
    let real = |p: &Path| p.canonicalize().map_err(|e| e.to_string());
    let Some(top) = repo.workdir() else { return Ok(None) };
    let inner = real(root)?.strip_prefix(real(top)?).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let prefix = if inner.is_empty() { inner } else { format!("{inner}/") };
    Ok(Some(Book { repo, prefix }))
}

pub(super) fn must_open(root: &Path) -> Result<Book, String> {
    open(root)?.ok_or_else(|| say("この本では、まだバージョン管理を始めていません", "This book isn’t under version control yet").into())
}

impl Book {
    pub fn tip(&self, name: &str) -> Option<git2::Commit<'_>> {
        self.repo.revparse_single(name).ok()?.peel_to_commit().ok()
    }
    pub fn path<'a>(&self, full: &'a str) -> Option<&'a str> {
        full.strip_prefix(self.prefix.as_str())
    }
    pub fn full(&self, rel: &str) -> String {
        format!("{}{rel}", self.prefix)
    }
}

fn kind(status: Status) -> &'static str {
    if status.contains(Status::CONFLICTED) {
        "conflict"
    } else if status.intersects(Status::WT_DELETED) || (status.contains(Status::INDEX_DELETED) && !status.contains(Status::WT_NEW)) {
        "deleted"
    } else if status.contains(Status::INDEX_DELETED) {
        "changed"
    } else if status.intersects(Status::INDEX_NEW | Status::WT_NEW) {
        "new"
    } else {
        "changed"
    }
}

pub fn state(root: &Path) -> Result<GitState, String> {
    let Some(book) = open(root)? else { return Ok(GitState { exposed: exposed(root), ..Default::default() }) };
    let Book { repo, .. } = &book;
    let head = book.tip("HEAD").map(|c| c.id().to_string());
    let branch = repo.find_reference("HEAD").ok().and_then(|h| h.symbolic_target()?.strip_prefix("refs/heads/").map(String::from));
    let gap = branch.as_deref().and_then(|b| {
        let up = repo.find_branch(b, git2::BranchType::Local).ok()?.upstream().ok()?.get().target()?;
        repo.graph_ahead_behind(book.tip("HEAD")?.id(), up).ok()
    });
    let busy = match repo.state() {
        RepositoryState::Clean => None,
        RepositoryState::Merge => Some("merge"),
        RepositoryState::Revert | RepositoryState::RevertSequence => Some("revert"),
        RepositoryState::CherryPick | RepositoryState::CherryPickSequence => Some("cherry-pick"),
        RepositoryState::Bisect => Some("bisect"),
        _ => Some("rebase"),
    };
    let config = repo.config().map_err(why)?;
    let set = |key: &str| config.get_string(key).is_ok_and(|v| !v.trim().is_empty());
    let mut options = StatusOptions::new();
    options.include_untracked(true).recurse_untracked_dirs(true).renames_head_to_index(true).disable_pathspec_match(true);
    if !book.prefix.is_empty() {
        options.pathspec(book.prefix.trim_end_matches('/'));
    }
    let mut changes: Vec<Change> = repo
        .statuses(Some(&mut options))
        .map_err(why)?
        .iter()
        .filter(|e| !e.status().contains(Status::IGNORED))
        .filter_map(|e| {
            let moved = e.head_to_index().and_then(|d| d.new_file().path().map(|p| p.to_string_lossy().into_owned()));
            let path = moved.or_else(|| e.path().map(String::from))?;
            Some(Change { path: book.path(&path)?.into(), kind: kind(e.status()) })
        })
        .collect();
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(GitState { repo: true, branch, head, ahead: gap.map(|g| g.0 as u32), behind: gap.map(|g| g.1 as u32), changes, busy, identity: set("user.name") && set("user.email"), remote: share::remote_of(&config), exposed: exposed(root) })
}

pub fn init(root: &Path) -> Result<(), String> {
    let mut options = git2::RepositoryInitOptions::new();
    options.external_template(false).initial_head("main").no_reinit(false).mkpath(true);
    match found(root)? {
        Some(dir) => {
            // 本のフォルダには `.git` を置かない。場所は、開くたびに教える。
            options.bare(true);
            let repo = Repository::init_opts(dir, &options).map_err(why)?;
            repo.config().and_then(|mut c| c.set_bool("core.bare", false)).map_err(why)
        }
        None => Repository::init_opts(root, &options).map(drop).map_err(why),
    }
}

/// 記録に付ける名前とメールを、この本だけに決める。
pub fn identify(root: &Path, name: &str, email: &str) -> Result<(), String> {
    let config = must_open(root)?.repo.config().and_then(|c| c.open_level(git2::ConfigLevel::Local)).map_err(why)?;
    let mut config = config;
    for (key, value) in [("user.name", name.trim()), ("user.email", email.trim())] {
        if value.is_empty() || value.contains(['\n', '\0']) {
            return Err(say("名前とメールアドレスを入力してください", "Enter a name and an email address").into());
        }
        config.set_str(key, value).map_err(why)?;
    }
    Ok(())
}

/// 1970年からの秒を `2026-12-24T12:00:00+09:00` の形にする。
fn stamp(time: git2::Time) -> String {
    let offset = i64::from(time.offset_minutes());
    let local = time.seconds() + offset * 60;
    let (days, rest) = (local.div_euclid(86400), local.rem_euclid(86400));
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + i64::from(m <= 2);
    let zone = if offset == 0 { "Z".into() } else { format!("{}{:02}:{:02}", if offset < 0 { '-' } else { '+' }, offset.abs() / 60, offset.abs() % 60) };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}{zone}", rest / 3600, rest / 60 % 60, rest % 60)
}

fn commit_of(c: &git2::Commit, files: Vec<Change>) -> Commit {
    Commit {
        id: c.id().to_string(),
        date: stamp(c.author().when()),
        author: String::from_utf8_lossy(c.author().name_bytes()).into_owned(),
        message: String::from_utf8_lossy(c.message_bytes()).trim().into(),
        auto: c.committer().name_bytes() == ROBOT.as_bytes(),
        files,
    }
}

/// その場所にあるもの（ファイルかフォルダ）。空なら全体。
fn at(tree: &Tree, path: &str) -> Option<Oid> {
    if path.is_empty() { Some(tree.id()) } else { tree.get_path(Path::new(path)).ok().map(|e| e.id()) }
}

/// 記録をたどる途中の、次に見るもの。新しいものから取り出す。同じ時刻なら、先に入れたものから。
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Next {
    time: i64,
    order: std::cmp::Reverse<usize>,
    id: Oid,
    path: String,
}

/// `path` が変わった記録だけを、新しいものから訪ねる。`git log -- <path>` と同じ選び方。
/// `follow` なら、名前が変わる前へもさかのぼる。`visit` が偽を返したら終わる。
fn walk(repo: &Repository, tip: git2::Commit, path: &str, follow: bool, visit: &mut dyn FnMut(&git2::Commit, &str) -> Result<bool, git2::Error>) -> Result<(), git2::Error> {
    let mut heap = BinaryHeap::new();
    let mut seen = HashSet::from([(tip.id(), path.to_string())]);
    let mut order = 0;
    heap.push(Next { time: tip.time().seconds(), order: std::cmp::Reverse(order), id: tip.id(), path: path.into() });
    while let Some(Next { id, path, .. }) = heap.pop() {
        let commit = repo.find_commit(id)?;
        let tree = commit.tree()?;
        let here = at(&tree, &path);
        let mut parents = Vec::new();
        for p in commit.parents() {
            let there = at(&p.tree()?, &path);
            parents.push((p, there));
        }
        let mut next = Vec::new();
        if let Some(same) = parents.iter().position(|(_, there)| *there == here) {
            // 合流でも、片方と同じなら、そちらだけをたどる。
            next.push((parents.swap_remove(same).0, path.clone()));
        } else {
            if (here.is_some() || !parents.is_empty()) && !visit(&commit, &path)? {
                return Ok(());
            }
            for (p, there) in parents {
                let before = if follow && here.is_some() && there.is_none() { renamed_from(repo, &p.tree()?, &tree, &path)? } else { None };
                next.push((p, before.unwrap_or_else(|| path.clone())));
            }
        }
        for (p, path) in next {
            if seen.insert((p.id(), path.clone())) {
                order += 1;
                heap.push(Next { time: p.time().seconds(), order: std::cmp::Reverse(order), id: p.id(), path });
            }
        }
    }
    Ok(())
}

fn similar(diff: &mut git2::Diff) -> Result<(), git2::Error> {
    diff.find_similar(Some(DiffFindOptions::new().renames(true)))
}

fn renamed_from(repo: &Repository, old: &Tree, new: &Tree, path: &str) -> Result<Option<String>, git2::Error> {
    let mut diff = repo.diff_tree_to_tree(Some(old), Some(new), None)?;
    similar(&mut diff)?;
    let from = diff.deltas().find(|d| d.status() == Delta::Renamed && d.new_file().path() == Some(Path::new(path)));
    Ok(from.and_then(|d| d.old_file().path().map(|p| p.to_string_lossy().into_owned())))
}

/// 記録の一覧。新しいものから。`auto` なら、自動の控えの一覧。
pub fn log(root: &Path, limit: u32, skip: u32, auto: bool) -> Result<Vec<Commit>, String> {
    let Some(book) = open(root)? else { return Ok(vec![]) };
    let Some(tip) = book.tip(if auto { AUTO } else { "HEAD" }) else { return Ok(vec![]) };
    let (mut out, mut left) = (Vec::new(), skip);
    walk(&book.repo, tip, book.prefix.trim_end_matches('/'), false, &mut |c, _| {
        if left > 0 {
            left -= 1;
            return Ok(true);
        }
        if out.len() as u32 >= limit {
            return Ok(false);
        }
        let mut files = Vec::new();
        // 合流そのものには、変わったファイルを付けない。
        if c.parent_count() < 2 {
            let old = c.parent(0).ok().map(|p| p.tree()).transpose()?;
            let mut options = DiffOptions::new();
            options.disable_pathspec_match(true);
            if !book.prefix.is_empty() {
                options.pathspec(book.prefix.trim_end_matches('/'));
            }
            let mut diff = book.repo.diff_tree_to_tree(old.as_ref(), Some(&c.tree()?), Some(&mut options))?;
            similar(&mut diff)?;
            for d in diff.deltas() {
                let Some(path) = d.new_file().path().or(d.old_file().path()).map(|p| p.to_string_lossy().into_owned()) else { continue };
                let kind = match d.status() {
                    Delta::Added => "new",
                    Delta::Deleted => "deleted",
                    _ => "changed",
                };
                files.extend(book.path(&path).map(|p| Change { path: p.into(), kind }));
            }
        }
        out.push(commit_of(c, files));
        Ok(true)
    })
    .map_err(why)?;
    Ok(out)
}

/// 1つの原稿の、過去の中身。新しいものから。名前が変わっていても、さかのぼる。
pub fn versions(root: &Path, rel: &str, limit: u32, auto: bool) -> Result<Vec<Version>, String> {
    resolve(root, rel)?;
    let Some(book) = open(root)? else { return Ok(vec![]) };
    let mut out = Vec::new();
    for tip in [Some("HEAD"), auto.then_some(AUTO)].into_iter().flatten().filter_map(|name| book.tip(name)) {
        let mut left = limit;
        walk(&book.repo, tip, &book.full(rel), true, &mut |c, path| {
            // 消した記録には中身がない。
            if let Some(blob) = at(&c.tree()?, path).and_then(|id| book.repo.find_blob(id).ok()) {
                let Commit { id, date, message, auto, .. } = commit_of(c, vec![]);
                out.push(Version { id, date, message, auto, text: String::from_utf8_lossy(blob.content()).into_owned() });
            }
            left = left.saturating_sub(1);
            Ok(left > 0)
        })
        .map_err(why)?;
    }
    out.sort_by_cached_key(|v| std::cmp::Reverse(seconds(&v.date)));
    Ok(out)
}

/// ある記録での中身。`parent` なら、その1つ前。なければ `None`。
pub fn show(root: &Path, id: &str, rel: &str, parent: bool) -> Result<Option<String>, String> {
    resolve(root, rel)?;
    let id = checked_id(id)?;
    let Some(book) = open(root)? else { return Ok(None) };
    let text = || {
        let commit = book.tip(id)?;
        let commit = if parent { commit.parent(0).ok()? } else { commit };
        let blob = book.repo.find_blob(at(&commit.tree().ok()?, &book.full(rel))?).ok()?;
        Some(String::from_utf8_lossy(blob.content()).into_owned())
    };
    Ok(text())
}

/// 選んだファイルだけを記録する。ほかに準備してあった変更は、そのまま残る。
pub fn commit(root: &Path, message: &str, paths: &[String]) -> Result<(), String> {
    let paths = checked_paths(root, paths)?;
    let message = git2::message_prettify(message, None).map_err(why)?;
    if message.trim().is_empty() {
        return Err(say("コミットメッセージが入力されていません", "The commit message is empty").into());
    }
    let book = must_open(root)?;
    let repo = &book.repo;
    let job = || -> Result<bool, git2::Error> {
        let parent = book.tip("HEAD");
        let mut index = repo.index()?;
        // 記録するのは、前の記録に、選んだファイルだけを重ねたもの。
        let mut only = Index::new()?;
        if let Some(p) = &parent {
            only.read_tree(&p.tree()?)?;
        }
        for rel in &paths {
            let full = book.full(rel);
            let path = Path::new(&full);
            if root.join(rel).exists() {
                index.add_path(path)?;
                if let Some(entry) = index.get_path(path, 0) {
                    only.add(&entry)?;
                }
            } else {
                index.remove_all([path], None)?;
                only.remove_all([path], None)?;
            }
        }
        let tree = repo.find_tree(only.write_tree_to(repo)?)?;
        if parent.as_ref().is_some_and(|p| p.tree_id() == tree.id()) {
            return Ok(false);
        }
        let me = repo.signature()?;
        repo.commit(Some("HEAD"), &me, &me, &message, &tree, &parent.iter().collect::<Vec<_>>())?;
        index.write()?;
        Ok(true)
    };
    if job().map_err(why)? { Ok(()) } else { Err(say("前回のコミットから変更はありません", "Nothing has changed since the last commit").into()) }
}

/// 書いている途中の控えを、本人の枝とは別の場所に残す。前の控えから変わっていなければ `false`。
pub fn snapshot(root: &Path, paths: &[String]) -> Result<bool, String> {
    let Some(book) = open(root)? else { return Ok(false) };
    if paths.is_empty() {
        return Ok(false);
    }
    let paths = checked_paths(root, paths)?;
    let repo = &book.repo;
    let job = || -> Result<bool, git2::Error> {
        let mut index = Index::new()?;
        for rel in paths {
            let Ok(bytes) = std::fs::read(root.join(rel)) else { continue };
            let zero = IndexTime::new(0, 0);
            index.add(&IndexEntry { ctime: zero, mtime: zero, dev: 0, ino: 0, mode: 0o100644, uid: 0, gid: 0, file_size: bytes.len() as u32, id: repo.blob(&bytes)?, flags: 0, flags_extended: 0, path: book.full(rel).into_bytes() })?;
        }
        let tree = repo.find_tree(index.write_tree_to(repo)?)?;
        let parent = book.tip(AUTO);
        if parent.as_ref().is_some_and(|p| p.tree_id() == tree.id()) {
            return Ok(false);
        }
        let robot = Signature::now(ROBOT, "fude@localhost")?;
        repo.commit(Some(AUTO), &robot, &robot, say("自動スナップショット\n", "Automatic snapshot\n"), &tree, &parent.iter().collect::<Vec<_>>())?;
        Ok(true)
    };
    job().map_err(why)
}
