//! 書き出した Word ファイルの後処理。
//!
//! Pandoc は、SVG の図を SVG のまま入れ、代わりの画像を付けない。最近の Word では見えるが、
//! 古い Word、Google ドキュメント、Pages などでは、図が空の枠になる。同じ図の PNG を添えて、どれでも見えるようにする。

use std::fs;
use std::path::Path;

/// 長いほうの辺。紙の幅いっぱいに置いても粗く見えない大きさ。
const LONGEST: u32 = 2000;
const DOCUMENT: &str = "word/document.xml";
const LINKS: &str = "word/_rels/document.xml.rels";
const TYPES: &str = "[Content_Types].xml";

fn part(file: &Path, name: &str) -> Result<Vec<u8>, String> {
    crate::archive::part(file, name)?.ok_or_else(|| format!("docx: {name}"))
}
fn text(file: &Path, name: &str) -> Result<String, String> {
    String::from_utf8(part(file, name)?).map_err(|e| e.to_string())
}

fn value<'a>(tag: &'a str, key: &str) -> Option<&'a str> {
    let from = tag.find(&format!(" {key}=\""))? + key.len() + 3;
    tag[from..].split('"').next()
}

/// `(参照の名前, ファイル)` の並び。SVG だけ。
fn drawings(links: &str) -> Vec<(String, String)> {
    links
        .split("<Relationship ")
        .skip(1)
        .filter_map(|tag| {
            let tag = format!(" {}", tag.split('>').next()?);
            Some((value(&tag, "Id")?.to_string(), value(&tag, "Target")?.to_string()))
        })
        .filter(|(_, target)| target.ends_with(".svg") && target.starts_with("media/") && !target.contains(".."))
        .collect()
}

/// 代わりの画像がない図（`<a:blip>` に `r:embed` がない）に、`with` が答える名前の画像を付ける。
fn point(document: &str, with: impl Fn(&str) -> Option<String>) -> String {
    const OPEN: &str = "<a:blip>";
    let mut out = String::with_capacity(document.len());
    let mut left = document;
    while let Some(at) = left.find(OPEN) {
        out.push_str(&left[..at]);
        let body = &left[at + OPEN.len()..];
        let inside = &body[..body.find("</a:blip>").unwrap_or(0)];
        let png = inside.find("svgBlip").and_then(|i| value(&inside[i..], "r:embed")).and_then(&with);
        match png {
            Some(id) => out.push_str(&format!("<a:blip r:embed=\"{id}\">")),
            None => out.push_str(OPEN),
        }
        left = body;
    }
    out.push_str(left);
    out
}

/// 図に PNG を添える。添えた数を返す。
pub fn add_pictures(file: &Path) -> Result<usize, String> {
    let links = text(file, LINKS)?;
    let drawings = drawings(&links);
    if drawings.is_empty() {
        return Ok(0);
    }
    let mut parts: Vec<(String, Vec<u8>)> = Vec::new();
    let mut made: Vec<(String, String)> = Vec::new();
    for (id, target) in &drawings {
        // 描けない図があっても、ほかの図には付ける。
        let Some(png) = text(file, &format!("word/{target}")).ok().and_then(|svg| crate::cover::png(&svg, LONGEST).ok()) else { continue };
        let name = target.replace(".svg", "-fude.png");
        parts.push((format!("word/{name}"), png));
        made.push((id.clone(), name));
    }
    if made.is_empty() {
        return Ok(0);
    }
    let document = point(&text(file, DOCUMENT)?, |id| made.iter().find(|(m, _)| m == id).map(|(m, _)| format!("{m}fude")));
    let more: String = made.iter().map(|(id, name)| format!("<Relationship Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Id=\"{id}fude\" Target=\"{name}\" />")).collect();
    let kinds: String = made.iter().map(|(_, name)| format!("<Override PartName=\"/word/{name}\" ContentType=\"image/png\" />")).collect();
    parts.push((DOCUMENT.into(), document.into_bytes()));
    parts.push((LINKS.into(), links.replace("</Relationships>", &format!("{more}</Relationships>")).into_bytes()));
    parts.push((TYPES.into(), text(file, TYPES)?.replace("</Types>", &format!("{kinds}</Types>")).into_bytes()));
    // 写しを直してから入れ替える。途中で失敗しても、書き出したファイルは残る。
    let copy = std::env::temp_dir().join(format!("fude-word-{}.docx", std::process::id()));
    let done = crate::archive::rewrite(file, &copy, &parts).and_then(|()| fs::copy(&copy, file).map_err(|e| e.to_string()));
    let _ = fs::remove_file(&copy);
    done.map(|_| made.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn only_bare_drawings_get_a_picture() {
        let svg = |id: &str| format!("<a:extLst><asvg:svgBlip xmlns:asvg=\"x\" r:embed=\"{id}\" /></a:extLst></a:blip>");
        let doc = format!("前<a:blip>{}中<a:blip r:embed=\"rId9\">{}<a:blip>{}後", svg("rId1"), svg("rId2"), svg("rId3"));
        let got = point(&doc, |id| (id != "rId3").then(|| format!("{id}fude")));
        assert_eq!(got, format!("前<a:blip r:embed=\"rId1fude\">{}中<a:blip r:embed=\"rId9\">{}<a:blip>{}後", svg("rId1"), svg("rId2"), svg("rId3")));
        assert_eq!(drawings("<Relationships><Relationship Type=\"image\" Id=\"rId1\" Target=\"media/rId1.svg\" /><Relationship Id=\"a\" Target=\"media/b.png\" /><Relationship Id=\"c\" Target=\"media/../../x.svg\" /></Relationships>"), [("rId1".into(), "media/rId1.svg".into())]);
    }

    /// 本物の Pandoc で作った Word ファイルで確かめる。入っていなければ飛ばす。
    #[test]
    fn a_real_word_file_shows_its_drawings_everywhere() {
        let Some(quarto) = crate::tools::find("quarto") else { return };
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("鐘.svg"), r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 80" width="200" height="80"><path d="M20 70H180" stroke="#1f4e79" fill="none"/><text x="70" y="50" font-family="Hiragino Sans">鐘</text></svg>"##).unwrap();
        fs::write(dir.path().join("a.md"), "![図](鐘.svg)\n\n文。\n\n![](鐘.svg)\n").unwrap();
        assert!(Command::new(&quarto).current_dir(dir.path()).args(["pandoc", "a.md", "-o", "a.docx"]).status().unwrap().success());
        let file = dir.path().join("a.docx");
        assert!(add_pictures(&file).unwrap() >= 1);
        let document = text(&file, DOCUMENT).unwrap();
        assert_eq!((document.matches("svgBlip xmlns").count(), document.matches("<a:blip>").count()), (2, 0));
        let id = value(&document[document.find("<a:blip r:embed").unwrap()..], "r:embed").unwrap().to_string();
        let links = text(&file, LINKS).unwrap();
        let tag = links.split("<Relationship ").find(|t| t.contains(&format!("Id=\"{id}\""))).unwrap();
        let png = part(&file, &format!("word/{}", value(&format!(" {tag}"), "Target").unwrap())).unwrap();
        assert!(png.starts_with(b"\x89PNG"));
        let types = text(&file, TYPES).unwrap();
        assert_eq!(types.matches(&format!("/word/{}\"", value(&format!(" {tag}"), "Target").unwrap())).count(), 1);
        // 角括弧の名前の部品が、二重になっていない。
        let list = Command::new("/usr/bin/unzip").arg("-l").arg(&file).output().unwrap().stdout;
        assert_eq!(String::from_utf8_lossy(&list).matches("[Content_Types].xml").count(), 1);
        // Word として読める。
        let again = Command::new(&quarto).current_dir(dir.path()).args(["pandoc", "a.docx", "-t", "markdown"]).output().unwrap();
        assert!(again.status.success() && String::from_utf8_lossy(&again.stdout).contains("文。"));
    }
}
