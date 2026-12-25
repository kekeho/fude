use super::cli::{call, must};
use super::Change;
use std::fs;
use std::path::Path;

struct Repo(tempfile::TempDir);
impl Repo {
    fn new() -> Self {
        let r = Repo(tempfile::tempdir().unwrap());
        super::cli::init(r.root()).unwrap();
        for (k, v) in [("user.name", "書き手"), ("user.email", "w@localhost"), ("commit.gpgsign", "false")] {
            must(call(r.root(), &["config", k, v]).unwrap()).unwrap();
        }
        r
    }
    fn root(&self) -> &Path {
        self.0.path()
    }
    fn put(&self, rel: &str, text: &str) {
        let p = self.root().join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }
    fn git(&self, args: &[&str]) -> String {
        must(call(self.root(), args).unwrap()).unwrap()
    }
}

/// 手元の git と、組み込みの git が、同じ約束を守るか。
macro_rules! suite {
    ($name:ident) => {
        mod $name {
            use super::super::$name::*;
            use super::{fs, Change, Repo};

            fn record(r: &Repo, message: &str, paths: &[&str]) {
                commit(r.root(), message, &paths.iter().map(|p| p.to_string()).collect::<Vec<_>>()).unwrap();
            }

            #[test]
            fn a_plain_folder_is_not_a_repo() {
                let dir = tempfile::tempdir().unwrap();
                assert!(!state(dir.path()).unwrap().repo);
                assert!(log(dir.path(), 10, 0, false).unwrap().is_empty());
                assert!(!snapshot(dir.path(), &["a.qmd".into()]).unwrap());
            }

            #[test]
            fn records_only_the_chosen_files() {
                let r = Repo::new();
                r.put("章/時間.qmd", "一\n");
                r.put("ほか.txt", "x\n");
                let s = state(r.root()).unwrap();
                assert!(s.repo && s.head.is_none());
                assert_eq!(s.changes, [Change { path: "ほか.txt".into(), kind: "new" }, Change { path: "章/時間.qmd".into(), kind: "new" }]);
                // 本人が準備した変更は、記録に混ざらず、準備したまま残る。
                r.git(&["add", "ほか.txt"]);
                record(&r, "最初の記録\n\n詳しく", &["章/時間.qmd"]);
                let s = state(r.root()).unwrap();
                assert!(s.head.is_some());
                assert_eq!(s.changes, [Change { path: "ほか.txt".into(), kind: "new" }]);
                assert_eq!(r.git(&["diff", "--cached", "--name-only"]).trim(), "ほか.txt");
                let log = log(r.root(), 10, 0, false).unwrap();
                assert_eq!((log.len(), log[0].message.as_str(), log[0].author.as_str(), log[0].auto), (1, "最初の記録\n\n詳しく", "書き手", false));
                assert_eq!(log[0].files, [Change { path: "章/時間.qmd".into(), kind: "new" }]);
                assert_eq!(show(r.root(), &log[0].id, "章/時間.qmd", false).unwrap().as_deref(), Some("一\n"));
                assert_eq!(show(r.root(), &log[0].id, "章/時間.qmd", true).unwrap(), None);
            }

            #[test]
            fn follows_renames_and_deletions() {
                let r = Repo::new();
                let body = "同じ文章が続く。\n".repeat(20);
                r.put("a.qmd", &format!("{body}初め\n"));
                record(&r, "一", &["a.qmd"]);
                r.git(&["mv", "a.qmd", "b.qmd"]);
                record(&r, "移した", &["a.qmd", "b.qmd"]);
                r.put("b.qmd", &format!("{body}後\n"));
                record(&r, "直した", &["b.qmd"]);
                let v = versions(r.root(), "b.qmd", 100, true).unwrap();
                assert_eq!(v.iter().map(|v| v.message.as_str()).collect::<Vec<_>>(), ["直した", "移した", "一"]);
                assert!(v[2].text.ends_with("初め\n"));
                fs::remove_file(r.root().join("b.qmd")).unwrap();
                record(&r, "消した", &["b.qmd"]);
                assert_eq!(versions(r.root(), "b.qmd", 100, true).unwrap().len(), 3);
            }

            #[test]
            fn snapshots_stay_out_of_the_way() {
                let r = Repo::new();
                let files = ["a.qmd".to_string()];
                r.put("a.qmd", "一\n");
                assert!(snapshot(r.root(), &files).unwrap());
                assert!(!snapshot(r.root(), &files).unwrap());
                r.put("a.qmd", "二\n");
                assert!(snapshot(r.root(), &files).unwrap());
                // 枝も、準備中の変更も、作業の状態も変わらない。
                let s = state(r.root()).unwrap();
                assert!(s.head.is_none());
                assert_eq!(s.changes, [Change { path: "a.qmd".into(), kind: "new" }]);
                assert_eq!(r.git(&["branch", "--all"]), "");
                record(&r, "手で", &["a.qmd"]);
                assert_eq!(log(r.root(), 10, 0, false).unwrap().len(), 1);
                let autos = log(r.root(), 10, 0, true).unwrap();
                assert_eq!(autos.iter().map(|c| (c.auto, c.files.len())).collect::<Vec<_>>(), [(true, 1), (true, 1)]);
                assert_eq!(show(r.root(), &autos[0].id, "a.qmd", true).unwrap().as_deref(), Some("一\n"));
                let v = versions(r.root(), "a.qmd", 100, true).unwrap();
                assert_eq!(v.iter().filter(|v| v.auto).map(|v| v.text.as_str()).collect::<Vec<_>>(), ["二\n", "一\n"]);
                assert_eq!(versions(r.root(), "a.qmd", 100, false).unwrap().len(), 1);
            }

            #[test]
            fn works_in_a_subfolder() {
                let r = Repo::new();
                r.put("本/a.qmd", "一\n");
                r.put("外.txt", "x\n");
                let book = r.root().join("本");
                assert_eq!(state(&book).unwrap().changes, [Change { path: "a.qmd".into(), kind: "new" }]);
                commit(&book, "記録", &["a.qmd".into()]).unwrap();
                assert_eq!(log(&book, 10, 0, false).unwrap()[0].files[0].path, "a.qmd");
                assert_eq!(versions(&book, "a.qmd", 10, true).unwrap()[0].text, "一\n");
            }

            #[test]
            fn refuses_odd_input() {
                let r = Repo::new();
                r.put("a.qmd", "一\n");
                assert!(commit(r.root(), "x", &["../外".into()]).is_err());
                assert!(commit(r.root(), " ", &["a.qmd".into()]).is_err());
                assert!(commit(r.root(), "x", &[]).is_err());
                assert!(show(r.root(), "--help", "a.qmd", false).is_err());
                assert!(versions(r.root(), "/etc/hosts", 1, true).is_err());
            }

            #[test]
            fn tells_when_a_record_cannot_be_made() {
                let r = Repo::new();
                r.put("a.qmd", "一\n");
                record(&r, "一", &["a.qmd"]);
                assert_eq!((state(r.root()).unwrap().busy, state(r.root()).unwrap().identity), (None, true));
                identify(r.root(), "別名", "x@localhost").unwrap();
                assert_eq!(r.git(&["config", "--local", "user.name"]).trim(), "別名");
                assert!(identify(r.root(), " ", "x@localhost").is_err());
                fs::write(r.root().join(".git/MERGE_HEAD"), "").unwrap();
                assert_eq!(state(r.root()).unwrap().busy, Some("merge"));
                fs::remove_file(r.root().join(".git/MERGE_HEAD")).unwrap();
            }
        }
    };
}
suite!(cli);
suite!(embedded);

#[test]
fn a_hook_can_stop_a_record() {
    use super::cli::*;
    let r = Repo::new();
    r.put("a.qmd", "一\n");
    commit(r.root(), "一", &["a.qmd".into()]).unwrap();
    // フックが止めたら、その理由が返る。
    use std::os::unix::fs::PermissionsExt;
    let hook = r.root().join(".git/hooks/pre-commit");
    fs::create_dir_all(hook.parent().unwrap()).unwrap();
    fs::write(&hook, "#!/bin/sh\nseq 1 20\necho だめ >&2\nexit 1\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    r.put("a.qmd", "二\n");
    let why = commit(r.root(), "二", &["a.qmd".into()]).unwrap_err();
    assert!(why.ends_with("だめ") && !why.contains("\n3\n"), "{why}");
    assert_eq!(state(r.root()).unwrap().changes.len(), 1);
}

#[test]
fn dates_compare_across_zones() {
    use super::seconds;
    assert_eq!(seconds("2026-12-24T12:00:00+09:00"), seconds("2026-12-24T03:00:00Z"));
    assert_eq!(seconds("2026-03-01T00:00:00Z") - seconds("2026-02-28T00:00:00Z"), 86400);
    assert_eq!(seconds("2024-03-01T00:00:00Z") - seconds("2024-02-28T00:00:00Z"), 2 * 86400);
    assert_eq!(seconds("2027-01-01T00:00:00-05:00") - seconds("2026-12-31T23:59:59-05:00"), 1);
}

/// 枝分かれ、合流、改名、消去の混じった履歴でも、2つの git の答えが同じになるか。
#[test]
fn both_gits_agree_on_a_tangled_history() {
    use super::{cli, embedded};
    let r = Repo::new();
    let body = "同じ文章が続く。\n".repeat(20);
    let mut clock = 1_790_000_000;
    let mut step = |r: &Repo, args: &[&str]| {
        clock += 60;
        let out = std::process::Command::new("git").current_dir(r.root()).args(args).env("GIT_AUTHOR_DATE", format!("{clock} +0900")).env("GIT_COMMITTER_DATE", format!("{clock} +0900")).output().unwrap();
        assert!(out.status.success(), "{args:?} {}", String::from_utf8_lossy(&out.stderr));
    };
    r.put("本/a.qmd", &format!("{body}一\n"));
    r.put("外.txt", "x\n");
    step(&r, &["add", "."]);
    step(&r, &["commit", "-qm", "一"]);
    r.put("外.txt", "y\n");
    step(&r, &["commit", "-qam", "本の外だけ"]);
    step(&r, &["checkout", "-qb", "枝"]);
    step(&r, &["mv", "本/a.qmd", "本/時間.qmd"]);
    step(&r, &["commit", "-qm", "枝で名前を変えた"]);
    r.put("本/時間.qmd", &format!("{body}枝\n"));
    step(&r, &["commit", "-qam", "枝で直した\n\n詳しく"]);
    step(&r, &["checkout", "-q", "-"]);
    r.put("本/b.qmd", "b\n");
    step(&r, &["add", "."]);
    step(&r, &["commit", "-qm", "幹で足した"]);
    step(&r, &["merge", "-q", "--no-ff", "-m", "合流", "枝"]);
    step(&r, &["rm", "-q", "本/b.qmd"]);
    step(&r, &["commit", "-qm", "消した"]);
    r.put("本/時間.qmd", &format!("{body}後\n"));
    step(&r, &["commit", "-qam", "合流の後で直した"]);
    r.put("本/時間.qmd", "書きかけ\n");
    r.put("本/新 しい.qmd", "新\n");
    step(&r, &["mv", "外.txt", "本/中.txt"]);
    for root in [r.root().to_path_buf(), r.root().join("本")] {
        assert_eq!(json(&cli::state(&root).unwrap()), json(&embedded::state(&root).unwrap()));
        for (limit, skip) in [(100, 0), (2, 1)] {
            let log = cli::log(&root, limit, skip, false).unwrap();
            assert!(!log.is_empty());
            assert_eq!(json(&log), json(&embedded::log(&root, limit, skip, false).unwrap()));
        }
    }
    let book = r.root().join("本");
    for file in ["時間.qmd", "b.qmd", "中.txt", "ない.qmd"] {
        assert_eq!(json(&cli::versions(&book, file, 100, true).unwrap()), json(&embedded::versions(&book, file, 100, true).unwrap()), "{file}");
    }
    assert_eq!(cli::versions(&book, "時間.qmd", 100, true).unwrap().len(), 4);
}

fn json(x: &impl serde::Serialize) -> String {
    serde_json::to_string_pretty(x).unwrap()
}

// ───── 送り先と、ほかの端末 ─────

use super::share::{self, Choices, Clash};

/// 送り先1つと、そこから取り込んだ2つの端末。
struct Two {
    _dir: tempfile::TempDir,
    a: std::path::PathBuf,
    b: std::path::PathBuf,
}
fn sh(at: &Path, args: &[&str]) -> String {
    must(call(at, args).unwrap()).unwrap()
}
fn write(root: &Path, rel: &str, text: &str) {
    let p = root.join(rel);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, text).unwrap();
}
fn read(root: &Path, rel: &str) -> String {
    fs::read_to_string(root.join(rel)).unwrap()
}
fn record(root: &Path, message: &str, paths: &[&str]) {
    super::cli::commit(root, message, &paths.iter().map(|p| p.to_string()).collect::<Vec<_>>()).unwrap();
}
fn name(root: &Path) {
    for (k, v) in [("user.name", "書き手"), ("user.email", "w@localhost"), ("commit.gpgsign", "false")] {
        sh(root, &["config", k, v]);
    }
}
impl Two {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let at = |n: &str| dir.path().join(n);
        fs::create_dir(at("a")).unwrap();
        sh(dir.path(), &["init", "-q", "--bare", "-b", "main", "hub.git"]);
        sh(&at("a"), &["init", "-q", "-b", "main"]);
        name(&at("a"));
        write(&at("a"), "本/一.qmd", "一の一\n\n一の二\n");
        write(&at("a"), "本/二.qmd", "二\n");
        record(&at("a"), "初め", &["本/一.qmd", "本/二.qmd"]);
        share::set_remote(&at("a"), at("hub.git").to_str().unwrap()).unwrap();
        let first = share::sync(&at("a"), None, &Choices::new()).unwrap();
        assert_eq!((first.pulled, first.sent), (0, 1));
        // iPad の側は、組み込みの git で取り込む。
        let b = share::net::clone(at("hub.git").to_str().unwrap(), dir.path(), None).unwrap();
        assert_eq!((b.file_name().unwrap().to_str().unwrap(), read(&b, "本/二.qmd").as_str()), ("hub", "二\n"));
        name(&b);
        Two { a: at("a"), b, _dir: dir }
    }
}
fn sync(root: &Path) -> (usize, usize, Vec<Clash>) {
    let s = share::sync(root, None, &Choices::new()).unwrap();
    (s.pulled, s.sent, s.clashes)
}

#[test]
fn commits_travel_through_the_remote() {
    let t = Two::new();
    write(&t.a, "本/一.qmd", "一の一（直した）\n\n一の二\n");
    write(&t.a, "本/三.qmd", "三\n");
    fs::remove_file(t.a.join("本/二.qmd")).unwrap();
    record(&t.a, "直した", &["本/一.qmd", "本/三.qmd", "本/二.qmd"]);
    let s = super::embedded::state(&t.a).unwrap();
    assert_eq!((s.ahead, s.behind, json(&super::cli::state(&t.a).unwrap()) == json(&s)), (Some(1), Some(0), true));
    assert_eq!(sync(&t.a), (0, 1, vec![]));
    assert_eq!(sync(&t.b), (1, 0, vec![]));
    assert_eq!((read(&t.b, "本/一.qmd"), t.b.join("本/二.qmd").exists(), read(&t.b, "本/三.qmd")), ("一の一（直した）\n\n一の二\n".into(), false, "三\n".into()));
    assert!(super::cli::state(&t.b).unwrap().changes.is_empty());
    assert_eq!(sync(&t.b), (0, 0, vec![]));
}

#[test]
fn both_sides_are_kept_when_they_differ() {
    let t = Two::new();
    // 別々の段落なら、黙って合わせる。
    write(&t.a, "本/一.qmd", "一の一（Mac）\n\n一の二\n");
    record(&t.a, "Mac で", &["本/一.qmd"]);
    write(&t.b, "本/一.qmd", "一の一\n\n一の二（iPad）\n");
    record(&t.b, "iPad で", &["本/一.qmd"]);
    sync(&t.a);
    assert_eq!(sync(&t.b), (1, 2, vec![]));
    assert_eq!(read(&t.b, "本/一.qmd"), "一の一（Mac）\n\n一の二（iPad）\n");
    assert_eq!(sync(&t.a), (2, 0, vec![]));
    assert_eq!(read(&t.a, "本/一.qmd"), read(&t.b, "本/一.qmd"));

    // 同じ段落なら、選んでもらうまで何も変えない。
    write(&t.a, "本/二.qmd", "二（Mac）\n");
    record(&t.a, "Mac で", &["本/二.qmd"]);
    write(&t.b, "本/二.qmd", "二（iPad）\n");
    record(&t.b, "iPad で", &["本/二.qmd"]);
    sync(&t.a);
    let before = super::cli::state(&t.b).unwrap().head;
    let (_, _, clashes) = sync(&t.b);
    assert_eq!(clashes, [Clash { path: "本/二.qmd".into(), ours: Some("二（iPad）\n".into()), theirs: Some("二（Mac）\n".into()), base: Some("二\n".into()) }]);
    assert_eq!((read(&t.b, "本/二.qmd").as_str(), super::cli::state(&t.b).unwrap().head), ("二（iPad）\n", before));
    let chosen = share::sync(&t.b, None, &Choices::from([("本/二.qmd".into(), share::Choice::Text("二（両方）\n".into()))])).unwrap();
    assert_eq!((chosen.clashes.len(), chosen.sent), (0, 2));
    assert_eq!(read(&t.b, "本/二.qmd"), "二（両方）\n");
    // 選ばなかったほうも、履歴には残っている。
    assert!(super::cli::versions(&t.b, "本/二.qmd", 10, true).unwrap().iter().any(|v| v.text == "二（Mac）\n"));
}

/// でたらめな数。種が同じなら、同じ順になる。
struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: usize) -> usize {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((self.0 >> 33) as usize) % n
    }
}

/// 何通り試すか。じっくり試すときは `FUDE_ROUNDS=20 cargo test` のように増やす。
fn rounds(usual: u64) -> u64 {
    std::env::var("FUDE_ROUNDS").ok().and_then(|n| n.parse().ok()).unwrap_or(usual)
}

/// どんな順で書いて同期しても、書いた言葉はどれも失われず、最後は両方の端末が同じになる。
#[test]
fn nothing_written_is_lost_in_any_order() {
    const CHAPTERS: [&str; 4] = ["本/一.qmd", "本/二.qmd", "本/三.qmd", "本/図 1.txt"];
    for seed in 0..rounds(2) {
        let t = Two::new();
        let mut dice = Dice(seed * 7919 + 1);
        let mut words: Vec<String> = Vec::new();
        // ぶつかったら、両方の行を残す。
        let settle = |root: &Path| {
            for _ in 0..4 {
                let clashes = share::sync(root, None, &Choices::new()).unwrap().clashes;
                if clashes.is_empty() {
                    return;
                }
                let choices = clashes
                    .into_iter()
                    .map(|c| {
                        let (ours, theirs) = (c.ours.unwrap_or_default(), c.theirs.unwrap_or_default());
                        let extra: Vec<_> = theirs.split("\n\n").filter(|x| !ours.contains(x.trim())).map(str::trim).collect();
                        (c.path, share::Choice::Text(format!("{}\n\n{}\n", ours.trim_end(), extra.join("\n\n"))))
                    })
                    .collect();
                assert!(share::sync(root, None, &choices).unwrap().clashes.is_empty());
            }
            panic!("種 {seed}: 合わせ終わらない");
        };
        for step in 0..30 {
            let root = if dice.roll(2) == 0 { &t.a } else { &t.b };
            for _ in 0..1 + dice.roll(3) {
                let rel = CHAPTERS[dice.roll(CHAPTERS.len())];
                let now = fs::read_to_string(root.join(rel)).unwrap_or_default();
                let mut parts: Vec<String> = now.trim().split("\n\n").filter(|x| !x.is_empty()).map(String::from).collect();
                let word = format!("〔{seed}-{step}-{}〕", words.len());
                if parts.is_empty() || dice.roll(3) == 0 {
                    let at = dice.roll(parts.len() + 1);
                    parts.insert(at, format!("新しい段落{word}"));
                } else {
                    let at = dice.roll(parts.len());
                    if dice.roll(2) == 0 { parts[at].push_str(&word) } else { parts[at].insert_str(0, &word) }
                }
                words.push(word);
                write(root, rel, &format!("{}\n", parts.join("\n\n")));
                record(root, &format!("{step}"), &[rel]);
            }
            if dice.roll(3) == 0 {
                settle(root);
            }
        }
        for root in [&t.a, &t.b, &t.a] {
            settle(root);
        }
        for rel in CHAPTERS {
            let text = |root: &Path| fs::read_to_string(root.join(rel)).unwrap_or_default();
            assert_eq!(text(&t.a), text(&t.b), "種 {seed}: {rel}");
        }
        let all: String = CHAPTERS.iter().map(|rel| fs::read_to_string(t.a.join(rel)).unwrap_or_default()).collect();
        for w in &words {
            assert!(all.contains(w.as_str()), "種 {seed}: {w} がない");
        }
        for root in [&t.a, &t.b] {
            assert!(super::cli::state(root).unwrap().changes.is_empty());
        }
    }
}

#[test]
fn work_in_progress_is_never_overwritten() {
    let t = Two::new();
    write(&t.a, "本/一.qmd", "一の一（Mac）\n\n一の二\n");
    record(&t.a, "Mac で", &["本/一.qmd"]);
    sync(&t.a);
    write(&t.b, "本/一.qmd", "書きかけ\n");
    let why = share::sync(&t.b, None, &Choices::new()).unwrap_err();
    assert!(why.contains("本/一.qmd"), "{why}");
    assert_eq!(read(&t.b, "本/一.qmd"), "書きかけ\n");
    assert_eq!(super::cli::state(&t.b).unwrap().behind, Some(1));
    // ほかの章の書きかけは、そのまま残して取り込める。
    write(&t.b, "本/一.qmd", "一の一\n\n一の二\n");
    write(&t.b, "本/二.qmd", "書きかけ\n");
    assert_eq!(sync(&t.b), (1, 0, vec![]));
    assert_eq!(read(&t.b, "本/二.qmd"), "書きかけ\n");
    assert_eq!(super::cli::state(&t.b).unwrap().changes, [Change { path: "本/二.qmd".into(), kind: "changed" }]);
}

#[test]
fn addresses_are_checked_and_shown_without_secrets() {
    use share::net::over_https;
    let r = Repo::new();
    for bad in ["https://me:token@github.com/a/b.git", "--upload-pack=x", "あ い", "github"] {
        assert!(share::set_remote(r.root(), bad).is_err(), "{bad}");
    }
    r.git(&["remote", "add", "origin", "https://me:token@github.com/a/b.git"]);
    for state in [super::cli::state(r.root()).unwrap(), super::embedded::state(r.root()).unwrap()] {
        assert_eq!(state.remote.as_deref(), Some("https://github.com/a/b.git"));
    }
    share::set_remote(r.root(), "").unwrap();
    assert_eq!(super::cli::state(r.root()).unwrap().remote, None);
    assert_eq!(over_https("git@github.com:a/b.git"), "https://github.com/a/b.git");
    assert_eq!(over_https("ssh://git@example.com:22/a/b.git"), "https://example.com/a/b.git");
    assert_eq!(over_https("https://github.com/a/b.git"), "https://github.com/a/b.git");
}

/// iCloud Drive で同じ本を開いている2つの端末。`carry` が、同期の代わりにファイルを運ぶ。
struct Cloud {
    dir: tempfile::TempDir,
}
impl Cloud {
    fn new() -> Self {
        let c = Cloud { dir: tempfile::tempdir().unwrap() };
        for d in ["mac", "ipad"] {
            fs::create_dir_all(c.at(d)).unwrap();
            crate::cloud::PRETEND.lock().unwrap().push(c.at(d));
        }
        c
    }
    fn at(&self, device: &str) -> std::path::PathBuf {
        self.dir.path().join(device).join("book")
    }
    fn carry(&self, from: &str, to: &str, only: &str) {
        for f in sh(&self.at(from), &["-c", "core.quotepath=off", "ls-files", "--others", "--cached"]).lines().filter(|f| f.contains(only)) {
            if let Ok(text) = fs::read(self.at(from).join(f)) {
                let p = self.at(to).join(f);
                fs::create_dir_all(p.parent().unwrap()).unwrap();
                fs::write(p, text).unwrap();
            }
        }
    }
}

#[test]
fn devices_share_commits_through_the_cloud_folder() {
    let c = Cloud::new();
    let (mac, ipad) = (c.at("mac"), c.at("ipad"));
    let all = |root: &Path| super::embedded::log(root, 100, 0, false).unwrap().iter().map(|c| c.message.clone()).collect::<Vec<_>>();
    super::cli::init(&mac).unwrap();
    name(&mac);
    // `.git` は、外の置き場所を指す小さなファイルになる。
    assert!(mac.join(".git").is_file() && !super::cli::state(&mac).unwrap().exposed);
    write(&mac, "一.qmd", "一\n");
    write(&mac, "二.qmd", "二\n");
    record(&mac, "初め", &["一.qmd", "二.qmd"]);
    assert_eq!(share::exchange(&mac).unwrap(), 0);
    assert!(read(&mac, ".fude/.gitignore").contains("history/"));
    assert!(super::cli::state(&mac).unwrap().changes.iter().all(|c| !c.path.contains("bundle")));

    c.carry("mac", "ipad", "");
    assert_eq!(share::exchange(&ipad).unwrap(), 1);
    let s = super::embedded::state(&ipad).unwrap();
    assert!(s.repo && s.identity && s.changes.iter().all(|c| c.path.starts_with(".fude/")), "{s:?}");
    assert_eq!(all(&ipad), ["初め"]);

    // 記録だけが先に届いたら、原稿が届くまで待つ。
    write(&ipad, "一.qmd", "一（iPad）\n");
    super::embedded::commit(&ipad, "iPad で", &["一.qmd".into()]).unwrap();
    share::exchange(&ipad).unwrap();
    c.carry("ipad", "mac", ".bundle");
    assert_eq!(share::exchange(&mac).unwrap(), 0);
    assert_eq!(all(&mac), ["初め"]);
    c.carry("ipad", "mac", "一.qmd");
    assert_eq!(share::exchange(&mac).unwrap(), 1);
    assert_eq!(all(&mac), ["iPad で", "初め"]);
    assert!(super::cli::state(&mac).unwrap().changes.iter().all(|c| c.path.starts_with(".fude/")));

    // 別々に記録しても、両方が残り、同じ記録に落ち着く。
    write(&mac, "一.qmd", "一（Mac）\n");
    record(&mac, "Mac で", &["一.qmd"]);
    write(&ipad, "二.qmd", "二（iPad）\n");
    super::embedded::commit(&ipad, "iPad でも", &["二.qmd".into()]).unwrap();
    share::exchange(&mac).unwrap();
    share::exchange(&ipad).unwrap();
    let own = |device: &str| format!("{}.bundle", read(&c.dir.path().join(device), "home/device"));
    c.carry("mac", "ipad", &own("mac"));
    c.carry("ipad", "mac", &own("ipad"));
    c.carry("mac", "ipad", "一.qmd");
    c.carry("ipad", "mac", "二.qmd");
    assert_eq!((share::exchange(&mac).unwrap(), share::exchange(&ipad).unwrap()), (1, 1));
    let head = |r: &Path| super::embedded::state(r).unwrap().head;
    assert_eq!(head(&mac), head(&ipad));
    assert_eq!(all(&mac).len(), 5);
}

/// iCloud Drive が、原稿と記録をばらばらの順で、ときには途中までしか運ばなくても、
/// 原稿には触らず、最後は両方の端末が同じ記録に落ち着く。
#[test]
fn cloud_history_settles_in_any_order() {
    for seed in 0..rounds(6) {
        let c = Cloud::new();
        let mut dice = Dice(seed * 104729 + 3);
        let (mac, ipad) = (c.at("mac"), c.at("ipad"));
        super::cli::init(&mac).unwrap();
        name(&mac);
        write(&mac, "共通.qmd", "共通\n");
        record(&mac, "初め", &["共通.qmd"]);
        share::exchange(&mac).unwrap();
        c.carry("mac", "ipad", "");
        share::exchange(&ipad).unwrap();
        let own = |d: &str| format!("{}.bundle", read(&c.dir.path().join(d), "home/device"));
        let mut messages = vec!["初め".to_string()];
        for step in 0..40 {
            let (me, other) = if dice.roll(2) == 0 { ("mac", "ipad") } else { ("ipad", "mac") };
            let root = c.at(me);
            match dice.roll(6) {
                // 自分の章に書いて、記録する。
                0 | 1 => {
                    let rel = format!("{me}-{}.qmd", dice.roll(3));
                    write(&root, &rel, &format!("{}{step}\n", fs::read_to_string(root.join(&rel)).unwrap_or_default()));
                    messages.push(format!("{me} {step}"));
                    super::embedded::commit(&root, messages.last().unwrap(), &[rel]).unwrap();
                }
                // 原稿が1つだけ届く。
                2 => c.carry(me, other, &format!("{me}-{}.qmd", dice.roll(3))),
                // 記録が届く。途中までのこともある。
                3 | 4 => {
                    share::exchange(&root).unwrap();
                    let rel = format!(".fude/history/{}", own(me));
                    if let Ok(bytes) = fs::read(root.join(&rel)) {
                        let to = c.at(other).join(&rel);
                        fs::create_dir_all(to.parent().unwrap()).unwrap();
                        let part = if dice.roll(4) == 0 { dice.roll(bytes.len()) } else { bytes.len() };
                        fs::write(to, &bytes[..part]).unwrap();
                    }
                }
                _ => {
                    let list = |r: &Path| fs::read_dir(r).unwrap().flatten().filter(|e| e.path().is_file() && e.file_name() != ".git").map(|e| (e.file_name(), fs::read(e.path()).unwrap())).collect::<std::collections::BTreeMap<_, _>>();
                    let before = list(&root);
                    share::exchange(&root).unwrap();
                    assert_eq!(list(&root), before, "種 {seed}: 原稿が変わった");
                }
            }
        }
        // 最後には、すべて届く。
        for _ in 0..4 {
            for (me, other) in [("mac", "ipad"), ("ipad", "mac")] {
                share::exchange(&c.at(me)).unwrap();
                c.carry(me, other, &format!("{me}-"));
                c.carry(me, other, &own(me));
            }
        }
        share::exchange(&mac).unwrap();
        share::exchange(&ipad).unwrap();
        let head = |r: &Path| super::embedded::state(r).unwrap().head;
        assert_eq!(head(&mac), head(&ipad), "種 {seed}: 記録が揃わない");
        for root in [&mac, &ipad] {
            let log: Vec<_> = super::embedded::log(root, 500, 0, false).unwrap().iter().map(|c| c.message.trim().to_string()).collect();
            for m in &messages {
                assert!(log.contains(m), "種 {seed}: {m} が履歴にない");
            }
            let changes = super::embedded::state(root).unwrap().changes;
            assert!(changes.iter().all(|c| c.path.starts_with(".fude/")), "種 {seed}: {changes:?}");
        }
    }
}

#[test]
fn a_bare_git_folder_is_moved_out_of_the_cloud() {
    let c = Cloud::new();
    let mac = c.at("mac");
    sh(&mac, &["init", "-q"]);
    name(&mac);
    write(&mac, "一.qmd", "一\n");
    record(&mac, "初め", &["一.qmd"]);
    assert!(super::cli::state(&mac).unwrap().exposed);
    // 移すまでは、受け渡しを始めない。
    share::exchange(&mac).unwrap();
    assert!(!mac.join(".fude/history").exists());
    share::move_out(&mac).unwrap();
    assert!(mac.join(".git").is_file() && !super::cli::state(&mac).unwrap().exposed);
    assert_eq!(super::cli::log(&mac, 10, 0, false).unwrap().len(), 1);
    share::exchange(&mac).unwrap();
    assert_eq!(fs::read_dir(mac.join(".fude/history")).unwrap().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "bundle")).count(), 1);
}

// ───── 組み込みの git の通信 ─────

/// トークンを求める送り先。`git http-backend` に渡すだけの、小さなサーバー。
fn serve(root: std::path::PathBuf, token: &'static str) -> u16 {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::process::{Command, Stdio};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let answer = move |stream: std::net::TcpStream| -> std::io::Result<()> {
        let mut input = BufReader::new(stream.try_clone()?);
        let mut out = stream;
        loop {
            let mut first = String::new();
            if input.read_line(&mut first)? == 0 {
                return Ok(());
            }
            let mut head = std::collections::HashMap::new();
            loop {
                let mut line = String::new();
                input.read_line(&mut line)?;
                let Some((k, v)) = line.trim().split_once(':') else { break };
                head.insert(k.to_lowercase(), v.trim().to_string());
            }
            let mut body = Vec::new();
            if head.get("transfer-encoding").is_some_and(|v| v == "chunked") {
                loop {
                    let mut size = String::new();
                    input.read_line(&mut size)?;
                    let size = usize::from_str_radix(size.trim(), 16).unwrap();
                    let mut chunk = vec![0; size + 2];
                    input.read_exact(&mut chunk)?;
                    if size == 0 {
                        break;
                    }
                    body.extend_from_slice(&chunk[..size]);
                }
            } else if let Some(n) = head.get("content-length").and_then(|v| v.parse().ok()) {
                body.resize(n, 0);
                input.read_exact(&mut body)?;
            }
            // 「x-access-token:<トークン>」を base64 にしたもの。
            if head.get("authorization").map(String::as_str) != Some(token) {
                out.write_all(b"HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\n\r\n")?;
                continue;
            }
            let mut words = first.split(' ');
            let (method, url) = (words.next().unwrap(), words.next().unwrap());
            let (path, query) = url.split_once('?').unwrap_or((url, ""));
            let mut child = Command::new("git")
                .arg("http-backend")
                .envs([("GIT_PROJECT_ROOT", root.to_str().unwrap()), ("GIT_HTTP_EXPORT_ALL", "1"), ("REMOTE_USER", "x"), ("REQUEST_METHOD", method), ("PATH_INFO", path), ("QUERY_STRING", query)])
                .env("CONTENT_TYPE", head.get("content-type").cloned().unwrap_or_default())
                .env("CONTENT_LENGTH", body.len().to_string())
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()?;
            child.stdin.take().unwrap().write_all(&body)?;
            let reply = child.wait_with_output()?.stdout;
            let at = reply.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            let (top, rest) = (String::from_utf8_lossy(&reply[..at]).into_owned(), &reply[at + 4..]);
            let status = top.lines().find_map(|l| l.strip_prefix("Status: ")).unwrap_or("200 OK");
            write!(out, "HTTP/1.1 {status}\r\n{top}\r\nContent-Length: {}\r\n\r\n", rest.len())?;
            out.write_all(rest)?;
        }
    };
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let answer = answer.clone();
            std::thread::spawn(move || answer(stream));
        }
    });
    port
}

#[test]
fn the_built_in_git_talks_to_a_guarded_remote() {
    use share::net::{clone, fetch, push, DENIED};
    let t = Two::new();
    let dir = t.a.parent().unwrap().to_path_buf();
    sh(&dir.join("hub.git"), &["config", "http.receivepack", "true"]);
    // x-access-token:letmein
    let port = serve(dir.clone(), "Basic eC1hY2Nlc3MtdG9rZW46bGV0bWVpbg==");
    let url = format!("http://127.0.0.1:{port}/hub.git");
    let into = dir.join("ios");
    fs::create_dir(&into).unwrap();
    // トークンがないときと違うときは、尋ねるための決まった言葉が返り、途中までのものは残らない。
    assert_eq!(clone(&url, &into, None).unwrap_err(), DENIED);
    assert_eq!(clone(&url, &into, Some("wrong")).unwrap_err(), DENIED);
    assert_eq!(fs::read_dir(&into).unwrap().count(), 0);
    let book = clone(&url, &into, Some("letmein")).unwrap();
    assert_eq!(read(&book, "本/二.qmd"), "二\n");
    // トークンは、本のフォルダのどこにも書かれない。
    assert!(!read(&book, ".git/config").contains("letmein"));

    name(&book);
    write(&book, "本/二.qmd", "二（iPad）\n");
    super::embedded::commit(&book, "iPad で", &["本/二.qmd".into()]).unwrap();
    let repo = git2::Repository::open(&book).unwrap();
    assert_eq!(push(&repo, "main", Some("wrong")).unwrap_err(), DENIED);
    push(&repo, "main", Some("letmein")).unwrap();
    assert_eq!(sync(&t.a), (1, 0, vec![]));
    assert_eq!(read(&t.a, "本/二.qmd"), "二（iPad）\n");
    // 送り先が進んでいたら、上書きせずに断られる。
    write(&t.a, "本/一.qmd", "一（Mac）\n");
    record(&t.a, "Mac で", &["本/一.qmd"]);
    sync(&t.a);
    write(&book, "本/二.qmd", "二（また）\n");
    super::embedded::commit(&book, "また", &["本/二.qmd".into()]).unwrap();
    assert!(push(&repo, "main", Some("letmein")).is_err());
    fetch(&repo, Some("letmein")).unwrap();
    assert_eq!(super::embedded::state(&book).unwrap().behind, Some(1));
}
