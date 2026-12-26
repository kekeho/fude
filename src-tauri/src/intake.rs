//! よそで書いた原稿（Word、テキストなど）を読む。

use crate::lang::say;
use serde::Serialize;
use std::fs;
use std::path::Path;

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Text,
    Markdown,
}

#[derive(Serialize)]
pub struct Taken {
    /// 拡張子を除いた名前
    name: String,
    kind: Kind,
    /// コメントや変更の印が入っているか
    commented: bool,
    /// UTF-8 として読めたとき
    text: Option<String>,
    /// 読めなかったとき。符号は画面の側で見分ける
    bytes: Option<Vec<u8>>,
}

pub const KINDS: &[&str] = &["docx", "odt", "rtf", "txt", "text", "md", "markdown", "qmd", "html", "tex", "latex"];

/// 原稿を読む。Word や LaTeX などは、Quarto に入っている Pandoc で Markdown にする。中の画像は `figures/` に置く。
pub fn read(root: &Path, file: &Path) -> Result<Taken, String> {
    let name = file.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let ext = file.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    match ext.as_str() {
        "docx" | "odt" | "rtf" | "html" | "tex" | "latex" => Ok(Taken {
            text: Some(convert(root, file, if ext == "tex" { "latex" } else { &ext })?),
            name,
            kind: Kind::Markdown,
            commented: ext == "docx",
            bytes: None,
        }),
        _ => {
            let kind = if matches!(ext.as_str(), "md" | "markdown" | "qmd") { Kind::Markdown } else { Kind::Text };
            let bytes = fs::read(file).map_err(|e| format!("{}: {e}", say("ファイルを読み込めません", "Can’t read the file")))?;
            match String::from_utf8(bytes) {
                Ok(text) => Ok(Taken { name, kind, commented: false, text: Some(text.trim_start_matches('\u{feff}').into()), bytes: None }),
                Err(e) => Ok(Taken { name, kind, commented: false, text: None, bytes: Some(e.into_bytes()) }),
            }
        }
    }
}

/// `<name …>…</name>` の中身を、初めの1つだけ。
fn inside<'a>(xml: &'a str, name: &str) -> &'a str {
    let Some(from) = open_tag(xml, name) else { return "" };
    let start = from + xml[from..].find('>').map_or(0, |i| i + 1);
    let end = xml[start..].find(&format!("</{name}>")).map_or(xml.len(), |i| start + i);
    &xml[start..end]
}
/// `<name>` か `<name …>` の始まり。`<w:rt>` を探すときに `<w:rtl/>` で止まらないようにする。
fn open_tag(xml: &str, name: &str) -> Option<usize> {
    let tag = format!("<{name}");
    let mut at = 0;
    while let Some(i) = xml[at..].find(&tag) {
        let next = xml[at + i + tag.len()..].chars().next();
        if matches!(next, Some('>' | ' ')) {
            return Some(at + i);
        }
        at += i + tag.len();
    }
    None
}
/// 中の文字（`<w:t>`）をつなげたもの。
fn letters(mut xml: &str) -> String {
    let mut out = String::new();
    while let Some(i) = open_tag(xml, "w:t") {
        let text = inside(&xml[i..], "w:t");
        out.push_str(text);
        xml = &xml[i + 4..];
    }
    out
}

/// Pandoc は、Word のルビを親文字ごと落とし、圏点も落とす。先に `｜親文字《よみ》` と `《《文》》` に書き直しておく。
fn spell_out(xml: &str) -> String {
    let mut out = String::with_capacity(xml.len());
    let mut left = xml;
    while let Some(i) = open_tag(left, "w:ruby") {
        out.push_str(&left[..i]);
        let end = left[i..].find("</w:ruby>").map_or(left.len(), |j| i + j + "</w:ruby>".len());
        let ruby = &left[i..end];
        let (base, reading) = (letters(inside(ruby, "w:rubyBase")), letters(inside(ruby, "w:rt")));
        let text = if reading.trim().is_empty() { base } else { format!("\u{ff5c}{base}\u{300a}{reading}\u{300b}") };
        out.push_str(&format!("<w:t xml:space=\"preserve\">{text}</w:t>"));
        left = &left[end..];
    }
    out.push_str(left);

    let (xml, mut out, mut at) = (out, String::new(), 0);
    while let Some(i) = open_tag(&xml[at..], "w:r") {
        let from = at + i;
        let end = xml[from..].find("</w:r>").map_or(xml.len(), |j| from + j + "</w:r>".len());
        let run = &xml[from..end];
        let dotted = run.find("<w:em w:val=\"").is_some_and(|j| !run[j..].starts_with("<w:em w:val=\"none\""));
        out.push_str(&xml[at..from]);
        match (dotted && !run.contains('\u{300a}'), open_tag(run, "w:t")) {
            (true, Some(t)) => {
                let text = letters(run);
                let close = run.rfind("</w:t>").map_or(run.len(), |j| j + "</w:t>".len());
                out.push_str(&format!("{}<w:t xml:space=\"preserve\">\u{300a}\u{300a}{text}\u{300b}\u{300b}</w:t>{}", &run[..t], &run[close..]));
            }
            _ => out.push_str(run),
        }
        at = end;
    }
    out.push_str(&xml[at..]);
    out
}

/// ルビと圏点を書き直した Word ファイルを、作業用のフォルダに作る。どちらもなければ、もとのファイルのまま使う。
#[cfg(desktop)]
fn prepared(file: &Path, work: &Path) -> Result<std::path::PathBuf, String> {
    let failed = |_| say("Word ファイルを読み込めません", "Can’t read the Word file").to_string();
    let mut parts = Vec::new();
    for part in ["word/document.xml", "word/footnotes.xml", "word/endnotes.xml"] {
        // 脚注のない文書もある。
        let Some(bytes) = crate::archive::part(file, part).map_err(failed)? else {
            if part == "word/document.xml" {
                return Err(failed(String::new()));
            }
            continue;
        };
        let before = String::from_utf8(bytes).map_err(|e| failed(e.to_string()))?;
        let after = spell_out(&before);
        if after != before {
            parts.push((part.to_string(), after.into_bytes()));
        }
    }
    if parts.is_empty() {
        return Ok(file.into());
    }
    let copy = work.join("manuscript.docx");
    crate::archive::rewrite(file, &copy, &parts).map_err(failed)?;
    Ok(copy)
}

/// `\input{...}` と `\include{...}` を再帰的に展開し、文中の `\ce{...}` を数式で包んで保護する。
fn prepare_latex(file: &Path, work: &Path) -> Result<std::path::PathBuf, String> {
    let mut seen = std::collections::HashSet::new();
    let expanded = expand_tex(file, &mut seen)?;
    let protected = protect_inline_ce(&expanded);
    let copy = work.join("manuscript.tex");
    fs::write(&copy, protected).map_err(|e| e.to_string())?;
    Ok(copy)
}

fn expand_tex(file: &Path, seen: &mut std::collections::HashSet<std::path::PathBuf>) -> Result<String, String> {
    let canon = fs::canonicalize(file).unwrap_or_else(|_| file.to_path_buf());
    if !seen.insert(canon.clone()) {
        return Ok(String::new());
    }
    let text = fs::read_to_string(file).map_err(|e| format!("{}: {e}", say("ファイルを読み込めません", "Can’t read the file")))?;
    let base = file.parent().unwrap_or_else(|| Path::new("."));
    let mut out = String::with_capacity(text.len());
    for line in text.lines() {
        let trimmed = line.trim();
        let target = trimmed
            .strip_prefix("\\input{")
            .or_else(|| trimmed.strip_prefix("\\include{"))
            .and_then(|s| s.strip_suffix('}'));
        if let Some(rel) = target {
            let mut sub = base.join(rel.trim());
            if !sub.exists() && sub.extension().is_none() {
                sub.set_extension("tex");
            }
            if sub.exists() {
                out.push_str(&expand_tex(&sub, seen)?);
                out.push('\n');
                continue;
            }
        }
        out.push_str(line);
        out.push('\n');
    }
    seen.remove(&canon);
    Ok(out)
}

/// Pandoc は数式の外にある `\ce{...}` を消すので、`$\ce{...}$` にして守る。
fn protect_inline_ce(tex: &str) -> String {
    let bytes = tex.as_bytes();
    let mut out = String::with_capacity(tex.len());
    let mut i = 0;
    let mut in_math = false;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() && bytes[i + 1] == b'$' {
            out.push_str("\\$");
            i += 2;
            continue;
        }
        if bytes[i] == b'$' {
            in_math = !in_math;
            out.push('$');
            i += 1;
            continue;
        }
        if !in_math && tex[i..].starts_with("\\ce{") {
            let mut depth = 0usize;
            let mut j = i + 3;
            while j < bytes.len() {
                if bytes[j] == b'\\' {
                    j += 2;
                    continue;
                }
                if bytes[j] == b'{' {
                    depth += 1;
                } else if bytes[j] == b'}' {
                    depth -= 1;
                    if depth == 0 {
                        out.push('$');
                        out.push_str(&tex[i..=j]);
                        out.push('$');
                        i = j + 1;
                        break;
                    }
                }
                j += 1;
            }
            if depth == 0 {
                continue;
            }
        }
        let ch = tex[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[cfg(desktop)]
fn convert(root: &Path, file: &Path, ext: &str) -> Result<String, String> {
    use crate::tools;
    let program = tools::find("quarto").ok_or(say("quarto コマンドが見つかりません。Quarto をインストールしてください", "The quarto command wasn’t found. Please install Quarto"))?;
    // 画像は、同じ名前のものを上書きしないよう、空いているフォルダに出す。
    let media = (1..).map(|n| if n == 1 { "figures/imported".to_string() } else { format!("figures/imported-{n}") }).find(|p| !root.join(p).exists()).unwrap();
    static SEQ: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let seq = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let work = std::env::temp_dir().join(format!("fude-intake-{}-{seq}", std::process::id()));
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let source = if ext == "docx" {
        prepared(file, &work)
    } else if ext == "latex" {
        prepare_latex(file, &work)
    } else {
        Ok(file.into())
    };
    let mut command = std::process::Command::new(program);
    command
        .current_dir(root)
        // 原稿に外の画像の場所が書いてあっても、取りに行かせない。
        .args(["pandoc", "--sandbox", "--standalone", "--from", ext, "--wrap=none", "--markdown-headings=atx", "--to"])
        // 題のスタイルの段落は、--standalone でないと黙って落ちる。
        // 引用符やダッシュを、記号の並びに書き換えさせない（-smart）。
        // Word のコメントは、印の付いた形で出させて、画面の側でメモにする。変更の記録は、受け入れたあとの文にする。
        .arg(format!("markdown-simple_tables-multiline_tables-grid_tables-fenced_divs-header_attributes-smart{}", if ext == "docx" { "" } else { "-bracketed_spans" }))
        .args(if ext == "docx" { &["--track-changes=all"][..] } else { &[] })
        .arg(format!("--extract-media={media}"))
        .arg(source.inspect_err(|_| drop(fs::remove_dir_all(&work)))?);
    let out = tools::run(command, "", None);
    let _ = fs::remove_dir_all(&work);
    let out = out?;
    if !out.ok {
        return Err(format!("{}: {}", say("このファイルを変換できませんでした", "Couldn’t convert this file"), out.stderr.trim().chars().take(300).collect::<String>()));
    }
    // 章は `chapters/` に置くので、画像への道を1つ上からにする。
    // 図の入った表は、HTML のまま出てくる。
    Ok(out.text().replace(&format!("]({media}/"), &format!("](../{media}/")).replace(&format!("src=\"{media}/"), &format!("src=\"../{media}/")))
}
#[cfg(mobile)]
fn convert(_: &Path, _: &Path, _: &str) -> Result<String, String> {
    Err(say("Word などのファイルは、Mac 版で取り込めます。iPad と iPhone では、テキストと Markdown を取り込めます", "Import Word and similar files on a Mac. On iPad and iPhone, you can import plain text and Markdown").into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_text_and_leaves_other_encodings_to_the_page() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("夜の図書館.txt");
        fs::write(&file, "\u{feff}第一章\n本文").unwrap();
        let taken = read(dir.path(), &file).unwrap();
        assert_eq!((taken.name.as_str(), taken.text.as_deref()), ("夜の図書館", Some("第一章\n本文")));
        fs::write(&file, [0x91, 0xe6]).unwrap();
        assert_eq!(read(dir.path(), &file).unwrap().bytes, Some(vec![0x91, 0xe6]));
    }

    #[test]
    fn keeps_the_letters_under_ruby() {
        let xml = r#"<w:p><w:r><w:rPr><w:rtl/></w:rPr><w:t>前</w:t></w:r><w:r><w:ruby><w:rubyPr><w:lid w:val="ja-JP"/></w:rubyPr><w:rt><w:r><w:t>きりん</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>麒</w:t></w:r><w:r><w:t>麟</w:t></w:r></w:rubyBase></w:ruby></w:r><w:r><w:rPr><w:em w:val="dot"/></w:rPr><w:t xml:space="preserve">強調</w:t></w:r><w:r><w:rPr><w:em w:val="none"/></w:rPr><w:t>後</w:t></w:r></w:p>"#;
        let out = spell_out(xml);
        assert_eq!(letters(&out), "前｜麒麟《きりん》《《強調》》後");
        assert!(!out.contains("w:ruby"));
        let plain = "<w:p><w:r><w:t>本文</w:t></w:r></w:p>";
        assert_eq!(spell_out(plain), plain);
    }

    /// 本物の Pandoc で変換する。入っていなければ飛ばす。
    #[test]
    fn converts_a_word_file() {
        let Some(quarto) = crate::tools::find("quarto") else { return };
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.md"), "# 第一章\n\n本文の**強調**。\n\n![説明](dot.png)\n").unwrap();
        // 1画素の PNG
        let png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 227, 85, 242, 156, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
        fs::write(dir.path().join("dot.png"), png).unwrap();
        assert!(std::process::Command::new(quarto).current_dir(dir.path()).args(["pandoc", "a.md", "-o", "a.docx"]).status().unwrap().success());
        let text = read(dir.path(), &dir.path().join("a.docx")).unwrap().text.unwrap();
        assert!(text.contains("# 第一章") && text.contains("本文の**強調**。"), "{text}");
        assert!(text.contains("](../figures/imported/media/"), "{text}");
        // コメントは、印の付いた形で残る。
        fs::write(dir.path().join("c.md"), "鐘が[出典は]{.comment-start id=\"0\" author=\"編集者\"}鳴った[]{.comment-end id=\"0\"}。\n").unwrap();
        assert!(std::process::Command::new(crate::tools::find("quarto").unwrap()).current_dir(dir.path()).args(["pandoc", "c.md", "-o", "c.docx"]).status().unwrap().success());
        assert!(read(dir.path(), &dir.path().join("c.docx")).unwrap().text.unwrap().contains("[出典は]{.comment-start"));
        assert!(dir.path().join("figures/imported/media").is_dir());
        // ルビと圏点のある Word ファイル
        let part = dir.path().join("word");
        fs::create_dir_all(&part).unwrap();
        let xml = String::from_utf8(std::process::Command::new("/usr/bin/unzip").current_dir(dir.path()).args(["-p", "a.docx", "word/document.xml"]).output().unwrap().stdout).unwrap();
        let ruby = r#"<w:ruby><w:rt><w:r><w:t>ほんぶん</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>本文</w:t></w:r></w:rubyBase></w:ruby>"#;
        let changed = xml.replacen(r#"<w:t xml:space="preserve">本文の</w:t>"#, ruby, 1);
        assert_ne!(xml, changed, "{xml}");
        fs::write(part.join("document.xml"), changed).unwrap();
        fs::copy(dir.path().join("a.docx"), dir.path().join("b.docx")).unwrap();
        assert!(std::process::Command::new("/usr/bin/zip").current_dir(dir.path()).args(["-q", "b.docx", "word/document.xml"]).status().unwrap().success());
        let with = read(dir.path(), &dir.path().join("b.docx")).unwrap().text.unwrap();
        assert!(with.contains("｜本文《ほんぶん》"), "{with}");
        // 2つ目の原稿は、別のフォルダに画像を出す。
        assert!(read(dir.path(), &dir.path().join("a.docx")).unwrap().text.unwrap().contains("figures/imported-3/"));
    }

    #[test]
    fn never_goes_out_to_the_network() {
        if crate::tools::find("quarto").is_none() {
            return;
        }
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        server.set_nonblocking(true).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.html");
        let address = format!("http://{}/x.png", server.local_addr().unwrap());
        fs::write(&file, format!("<h1>第一章</h1><p>本文<img src=\"{address}\"></p>")).unwrap();
        let text = read(dir.path(), &file).unwrap().text.unwrap();
        assert!(text.contains("# 第一章") && text.contains(&address), "{text}");
        assert!(server.accept().is_err());
    }

    #[test]
    fn expands_latex_inputs_and_protects_inline_ce() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("main.tex");
        let sub = dir.path().join("sec1.tex");
        fs::write(&sub, "\\section{化学}\n水は \\ce{H2O} で、数式中は $\\ce{O2}$。\n\\input{main}\n").unwrap();
        fs::write(&main, "\\chapter{序論}\n\\input{sec1}\n").unwrap();

        let mut seen = std::collections::HashSet::new();
        let expanded = expand_tex(&main, &mut seen).unwrap();
        assert!(expanded.contains("\\chapter{序論}"));
        assert!(expanded.contains("\\section{化学}"));
        assert!(expanded.contains("\\ce{H2O}"));

        let protected = protect_inline_ce(&expanded);
        assert!(protected.contains("$\\ce{H2O}$"), "{protected}");
        assert!(protected.contains("$\\ce{O2}$"), "{protected}");
        assert!(!protected.contains("$$\\ce{O2}$$"), "{protected}");

        // 本物の Pandoc があれば .tex 取り込みまで通す。
        if crate::tools::find("quarto").is_some() {
            let text = read(dir.path(), &main).unwrap().text.unwrap();
            assert!(text.contains("\\ce{H2O}"), "{text}");
        }
    }
}
