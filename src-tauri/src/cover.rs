//! 表紙。文字を図形にし、SVG から PDF（TeX 用）と PNG（EPUB 用）を作る。

use crate::lang::say;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};
use svg2pdf::usvg::{self, fontdb};
use ttf_parser::{Face, GlyphId, OutlineBuilder};

/// 端末の書体。読むのに1秒近くかかるので、最初の1回だけ。
fn fonts() -> Arc<fontdb::Database> {
    static FONTS: OnceLock<Arc<fontdb::Database>> = OnceLock::new();
    FONTS
        .get_or_init(|| {
            let mut db = fontdb::Database::new();
            #[cfg(desktop)]
            db.load_system_fonts();
            #[cfg(mobile)]
            for file in crate::ios::font_files() {
                let _ = db.load_font_file(file);
            }
            Arc::new(db)
        })
        .clone()
}

#[derive(Serialize)]
pub struct Font {
    family: String,
    name: String,
    /// 太さと、斜体かどうか。
    weights: Vec<u16>,
    italic: bool,
    japanese: bool,
}

/// 表紙に使える書体。日本語の字があるものを先に。
pub fn list() -> Vec<Font> {
    use fontdb::Language::{English_UnitedStates, Japanese_Japan};
    let db = fonts();
    let mut out: BTreeMap<String, Font> = BTreeMap::new();
    for info in db.faces() {
        let Some((family, _)) = info.families.iter().find(|f| f.1 == English_UnitedStates).or(info.families.first()) else { continue };
        if family.starts_with('.') || info.stretch != fontdb::Stretch::Normal {
            continue;
        }
        let has = |chars: &str| {
            db.with_face_data(info.id, |data, index| Face::parse(data, index).is_ok_and(|f| chars.chars().all(|c| f.glyph_index(c).is_some()))).unwrap_or(false)
        };
        if !out.contains_key(family) {
            if !has("aZ9") {
                continue;
            }
            // 中国語の書体にも仮名はある。日本の字体の漢字で見分ける。
            let name = info.families.iter().find(|f| f.1 == Japanese_Japan).map_or(family, |f| &f.0);
            let foreign = ["簡", "繁", "Song", "Unicode"].iter().any(|s| name.contains(s));
            let japanese = !foreign && has("のア込働");
            out.insert(family.clone(), Font { family: family.clone(), name: name.clone(), weights: vec![], italic: false, japanese });
        }
        let font = out.get_mut(family).unwrap();
        if info.style == fontdb::Style::Normal {
            font.weights.push(info.weight.0);
        } else {
            font.italic = true;
        }
    }
    let mut list: Vec<Font> = out.into_values().filter(|f| !f.weights.is_empty()).collect();
    for f in &mut list {
        f.weights.sort_unstable();
        f.weights.dedup();
    }
    list.sort_by_key(|f| !f.japanese);
    list
}

#[derive(Deserialize)]
pub struct Style {
    family: String,
    weight: u16,
    italic: bool,
    vertical: bool,
    /// 仮名や約物を、字の幅に合わせて詰める。
    tight: bool,
}

/// 1文字の形。長さの単位は文字の大きさ。横組みは基線の左端、縦組みは字の枠の上の中央が原点で、下向きが正。
#[derive(Serialize, Debug, PartialEq)]
pub struct Glyph {
    d: String,
    adv: f32,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Cjk,
    Latin,
}

/// 記号や空白は、前の文字に合わせる。
fn kinds(chars: &[char]) -> Vec<Kind> {
    let sure = |c: char| match c as u32 {
        0x2010..=0x205E | 0x20 | 0xA0 | 0xB0 | 0xB1 | 0xD7 | 0xF7 => None,
        0x2190..=0x27BF | 0x2E80.. => Some(Kind::Cjk),
        _ => Some(Kind::Latin),
    };
    let first = chars.iter().find_map(|&c| sure(c)).unwrap_or(Kind::Cjk);
    chars.iter().scan(first, |now, &c| {
        *now = sure(c).unwrap_or(*now);
        Some(*now)
    }).collect()
}

struct Pen {
    d: String,
    /// 書体の座標（上向き）から、出力の座標へ。
    m: [f32; 6],
}
impl Pen {
    fn at(&self, x: f32, y: f32) -> String {
        let m = &self.m;
        let n = |v: f32| {
            let s = format!("{v:.4}");
            let s = s.trim_end_matches('0').trim_end_matches('.');
            if s == "-0" { "0".to_string() } else { s.to_string() }
        };
        format!("{} {}", n(m[0] * x + m[2] * y + m[4]), n(m[1] * x + m[3] * y + m[5]))
    }
    fn add(&mut self, op: char, points: &[(f32, f32)]) {
        self.d.push(op);
        let all: Vec<String> = points.iter().map(|p| self.at(p.0, p.1)).collect();
        self.d.push_str(&all.join(" "));
    }
}
impl OutlineBuilder for Pen {
    fn move_to(&mut self, x: f32, y: f32) {
        self.add('M', &[(x, y)]);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.add('L', &[(x, y)]);
    }
    fn quad_to(&mut self, a: f32, b: f32, x: f32, y: f32) {
        self.add('Q', &[(a, b), (x, y)]);
    }
    fn curve_to(&mut self, a: f32, b: f32, c: f32, d: f32, x: f32, y: f32) {
        self.add('C', &[(a, b), (c, d), (x, y)]);
    }
    fn close(&mut self) {
        self.d.push('Z');
    }
}

struct Set<'a> {
    db: &'a fontdb::Database,
    /// 使う順。先頭が選んだ書体で、字がなければ次を見る。
    faces: Vec<fontdb::ID>,
    tight: bool,
}

impl Set<'_> {
    fn has(&self, id: fontdb::ID, c: char) -> bool {
        self.db.with_face_data(id, |data, i| Face::parse(data, i).is_ok_and(|f| f.glyph_index(c).is_some())).unwrap_or(false)
    }
    fn face_for(&self, c: char) -> Option<fontdb::ID> {
        self.faces.iter().copied().find(|&id| self.has(id, c)).or(self.faces.first().copied())
    }

    /// 同じ書体で続く文字を組む。
    fn run(&self, id: fontdb::ID, text: &str, kind: Kind, vertical: bool) -> Vec<Glyph> {
        use rustybuzz::{Direction, Feature, UnicodeBuffer};
        let shape = |data: &[u8], index: u32| -> Option<Vec<Glyph>> {
            let face = rustybuzz::Face::from_slice(data, index)?;
            let em = face.units_per_em() as f32;
            let mut buffer = UnicodeBuffer::new();
            buffer.push_str(text);
            buffer.set_direction(if vertical { Direction::TopToBottom } else { Direction::LeftToRight });
            buffer.set_language("ja".parse().ok()?);
            buffer.guess_segment_properties();
            let on = |tag: &[u8; 4], on: bool| Feature::new(ttf_parser::Tag::from_bytes(tag), on as u32, ..);
            let features = match (kind, vertical) {
                (Kind::Latin, _) => vec![],
                (_, false) => vec![on(b"palt", self.tight), on(b"kern", self.tight)],
                (_, true) => vec![on(b"vpal", self.tight), on(b"vkrn", self.tight)],
            };
            let shaped = rustybuzz::shape(&face, &features, buffer);
            let glyphs = shaped.glyph_infos().iter().zip(shaped.glyph_positions()).map(|(g, p)| {
                let k = 1.0 / em;
                let mut pen = Pen { d: String::new(), m: [k, 0.0, 0.0, -k, p.x_offset as f32 * k, -p.y_offset as f32 * k] };
                face.outline_glyph(GlyphId(g.glyph_id as u16), &mut pen);
                Glyph { d: pen.d, adv: if vertical { -p.y_advance } else { p.x_advance } as f32 * k }
            });
            Some(glyphs.collect())
        };
        self.db.with_face_data(id, shape).flatten().unwrap_or_default()
    }

    /// 縦の行に置く欧文。1文字と2桁までの数字は立てて1文字分に収め、ほかは横に倒す。
    fn turned(&self, id: fontdb::ID, text: &str) -> Vec<Glyph> {
        let flat = self.run(id, text, Kind::Latin, false);
        let n = text.chars().count();
        if n == 1 && text != " " || n <= 2 && text.chars().all(|c| c.is_ascii_digit()) {
            let width: f32 = flat.iter().map(|g| g.adv).sum();
            let k = (1.0 / width).min(1.0);
            let cap = 0.7;
            let mut x = -width * k / 2.0;
            let mut d = String::new();
            for g in &flat {
                d.push_str(&moved(&g.d, [k, 0.0, 0.0, 1.0, x, 0.5 + cap / 2.0]));
                x += g.adv * k;
            }
            return vec![Glyph { d, adv: 1.0 }];
        }
        // 和文の枠の中央は、欧文の基線から 0.38 上。
        flat.into_iter().map(|g| Glyph { d: moved(&g.d, [0.0, 1.0, -1.0, 0.0, -0.38, 0.0]), adv: g.adv }).collect()
    }
}

/// 自分で書いた path（命令は M L Q C Z だけ、座標は絶対）を変換する。
fn moved(d: &str, m: [f32; 6]) -> String {
    let mut pen = Pen { d: String::new(), m };
    let mut rest = d;
    while let Some(op) = rest.chars().next() {
        let end = rest[1..].find(|c: char| c.is_ascii_uppercase()).map_or(rest.len(), |i| i + 1);
        let n: Vec<f32> = rest[1..end].split(' ').filter_map(|s| s.parse().ok()).collect();
        let points: Vec<(f32, f32)> = n.chunks_exact(2).map(|p| (p[0], p[1])).collect();
        if points.is_empty() { pen.d.push(op) } else { pen.add(op, &points) }
        rest = &rest[end..];
    }
    pen.d
}

/// 行ごとの、文字の形。
pub fn shape(lines: &[String], style: &Style) -> Vec<Vec<Glyph>> {
    let db = fonts();
    let find = |name: &str| {
        db.query(&fontdb::Query {
            families: &[fontdb::Family::Name(name)],
            weight: fontdb::Weight(style.weight),
            style: if style.italic { fontdb::Style::Italic } else { fontdb::Style::Normal },
            ..Default::default()
        })
    };
    let sans = ["Sans", "Gothic", "Helvetica", "Avenir", "Futura", "Arial", "Gill"].iter().any(|s| style.family.contains(s));
    let spare = if sans { ["Hiragino Sans", "Hiragino Mincho ProN"] } else { ["Hiragino Mincho ProN", "Hiragino Sans"] };
    let faces = [style.family.as_str()].into_iter().chain(spare).filter_map(find).collect();
    let set = Set { db: &db, faces, tight: style.tight };
    lines.iter().map(|line| {
        let chars: Vec<char> = line.chars().collect();
        let keys: Vec<(Kind, Option<fontdb::ID>)> = kinds(&chars).into_iter().zip(&chars).map(|(k, &c)| (k, set.face_for(c))).collect();
        let mut out = vec![];
        let mut from = 0;
        while from < chars.len() {
            let to = (from..chars.len()).find(|&i| keys[i] != keys[from]).unwrap_or(chars.len());
            let text: String = chars[from..to].iter().collect();
            if let (kind, Some(id)) = keys[from] {
                out.extend(if style.vertical && kind == Kind::Latin { set.turned(id, &text) } else { set.run(id, &text, kind, style.vertical) });
            }
            from = to;
        }
        out
    }).collect()
}

fn tree(svg: &str) -> Result<usvg::Tree, String> {
    let mut options = usvg::Options { fontdb: fonts(), ..Default::default() };
    // ほかのファイルは読まない。画像は SVG の中に入っている。
    options.image_href_resolver.resolve_string = Box::new(|_, _| None);
    usvg::Tree::from_str(svg, &options).map_err(|e| format!("{}: {e}", say("SVG を読み込めません", "Can’t read the SVG")))
}

/// よそから持ってきた SVG の文字を図形にし、書き方を揃える。
pub fn outlined(svg: &str) -> Result<String, String> {
    Ok(tree(svg)?.to_string(&usvg::WriteOptions { preserve_text: false, ..Default::default() }))
}

pub struct Output {
    pub pdf: Vec<u8>,
    pub png: Vec<u8>,
}

/// PNG の高さ。電子書籍の店が求める大きさ（長辺 2560 が目安）に合わせる。
const HEIGHT: u32 = 2560;

pub fn export(svg: &str) -> Result<Output, String> {
    let tree = tree(svg)?;
    let pdf = svg2pdf::to_pdf(&tree, svg2pdf::ConversionOptions { embed_text: false, ..Default::default() }, svg2pdf::PageOptions { dpi: 96.0 })
        .map_err(|e| format!("{}: {e}", say("PDF を作成できません", "Can’t create the PDF")))?;
    let k = HEIGHT as f32 / tree.size().height();
    let mut pixels = resvg::tiny_skia::Pixmap::new((tree.size().width() * k).round() as u32, HEIGHT).ok_or(say("表紙のサイズが正しくありません", "The cover size isn’t valid"))?;
    resvg::render(&tree, resvg::tiny_skia::Transform::from_scale(k, k), &mut pixels.as_mut());
    Ok(Output { pdf, png: pixels.encode_png().map_err(|e| e.to_string())? })
}

/// SVG を PDF にする。文字は文字のまま入れるので、できた本の中で検索できる。
#[cfg(desktop)]
pub fn pdf(svg: &str) -> Result<Vec<u8>, String> {
    svg2pdf::to_pdf(&tree(svg)?, svg2pdf::ConversionOptions::default(), svg2pdf::PageOptions { dpi: 96.0 }).map_err(|e| e.to_string())
}

/// SVG を、長いほうの辺が `longest` の PNG にする。
#[cfg(desktop)]
pub fn png(svg: &str, longest: u32) -> Result<Vec<u8>, String> {
    let tree = tree(svg)?;
    let (w, h) = (tree.size().width(), tree.size().height());
    let k = longest as f32 / w.max(h);
    let mut pixels = resvg::tiny_skia::Pixmap::new(((w * k).round() as u32).max(1), ((h * k).round() as u32).max(1)).ok_or("size")?;
    resvg::render(&tree, resvg::tiny_skia::Transform::from_scale(k, k), &mut pixels.as_mut());
    pixels.encode_png().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn style(family: &str, vertical: bool, tight: bool) -> Style {
        Style { family: family.into(), weight: 600, italic: false, vertical, tight }
    }
    fn line(text: &str, s: &Style) -> Vec<Glyph> {
        shape(&[text.to_string()], s).pop().unwrap()
    }
    /// 形の左、上、右、下。
    fn bounds(d: &str) -> [f32; 4] {
        let n: Vec<f32> = d.split(|c: char| c.is_ascii_uppercase() || c == ' ').filter_map(|s| s.parse().ok()).collect();
        n.chunks_exact(2).fold([9.0, 9.0, -9.0, -9.0], |b, p| [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])])
    }
    const MINCHO: &str = "Hiragino Mincho ProN";

    #[test]
    fn 横組みは基線に載り_全角で進む() {
        let g = line("分散", &style(MINCHO, false, false));
        assert_eq!(g.len(), 2);
        assert!((g[0].adv - 1.0).abs() < 0.01);
        let b = bounds(&g[0].d);
        assert!(b[0] > 0.0 && b[2] < 1.0 && b[1] < -0.7 && b[3] < 0.15, "{b:?}");
    }
    #[test]
    fn 詰めると仮名が狭くなる() {
        let sum = |tight| line("システム、", &style(MINCHO, false, tight)).iter().map(|g| g.adv).sum::<f32>();
        assert!(sum(true) < sum(false) - 0.3);
    }
    #[test]
    fn 縦組みの読点は右上_小さい仮名は右に寄り_長音は縦になる() {
        let g = line("、っー「", &style(MINCHO, true, false));
        assert!(g.iter().all(|g| (g.adv - 1.0).abs() < 0.01));
        let [comma, small, long, open] = [0, 1, 2, 3].map(|i| bounds(&g[i].d));
        assert!(comma[0] > 0.0 && comma[3] < 0.5, "読点 {comma:?}");
        assert!((small[0] + small[2]) / 2.0 > 0.02, "っ {small:?}");
        assert!(long[3] - long[1] > 0.6 && long[2] - long[0] < 0.4, "長音 {long:?}");
        assert!(open[1] > 0.4, "かぎ {open:?}");
    }
    #[test]
    fn 縦の行の欧文は倒し_2桁の数字は立てる() {
        let g = line("第12版ABC", &style(MINCHO, true, false));
        assert_eq!(g.len(), 1 + 1 + 1 + 3);
        let n = bounds(&g[1].d);
        assert!(n[0] >= -0.51 && n[2] <= 0.51 && n[1] > 0.0 && n[3] < 1.0, "{n:?}");
        let a = bounds(&g[3].d);
        assert!(a[0] > -0.5 && a[2] < 0.5, "{a:?}");
    }
    #[test]
    fn 欧文の書体にない字は_和文の書体から取る() {
        let g = line("CAPの定理", &style("Helvetica", false, false));
        assert_eq!(g.len(), 6);
        assert!(g.iter().all(|g| !g.d.is_empty()));
    }
    #[test]
    fn 変換を2度かけても形が崩れない() {
        assert_eq!(moved("M0 -1L1 0Q1 1 0.5 0.5Z", [1.0, 0.0, 0.0, 1.0, 2.0, 0.0]), "M2 -1L3 0Q3 1 2.5 0.5Z");
    }
    #[test]
    fn 書体の一覧は日本語を先に() {
        let all = list();
        assert!(all[0].japanese && !all.last().unwrap().japanese);
        let m = all.iter().find(|f| f.family == MINCHO).unwrap();
        assert_eq!((m.name.as_str(), m.weights.as_slice(), m.japanese), ("ヒラギノ明朝 ProN", [300, 600].as_slice(), true));
    }
    #[test]
    fn pdfは紙の大きさ_pngは縦2560() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 176 250" width="176mm" height="250mm"><rect width="176" height="250" fill="#1f4e79"/><text x="9" y="50" font-size="20">外の字</text></svg>"##;
        let out = export(svg).unwrap();
        assert!(out.pdf.starts_with(b"%PDF") && out.png.starts_with(b"\x89PNG"));
        // 176mm × 250mm は 498.9pt × 708.7pt
        let text = String::from_utf8_lossy(&out.pdf);
        let size: Vec<f32> = text.split("/MediaBox [").nth(1).unwrap().split(']').next().unwrap().split(' ').filter_map(|s| s.parse().ok()).collect();
        assert!((size[2] - 498.9).abs() < 0.1 && (size[3] - 708.66).abs() < 0.1, "{size:?}");
        assert!(!outlined(svg).unwrap().contains("<text"));
        assert!(export("<svg").is_err());
    }
    fn base64(bytes: &[u8]) -> String {
        const SIGNS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for c in bytes.chunks(3) {
            let n = c.iter().chain([&0, &0]).take(3).fold(0u32, |n, &b| n << 8 | b as u32);
            (0..4).for_each(|i| out.push(if i <= c.len() { SIGNS[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' }));
        }
        out
    }
    #[test]
    fn 写真をページの全体に敷ける() {
        // 横長の絵を、縦長の紙に敷く。左右が切れ、上下に余白は残らない。
        let mut art = resvg::tiny_skia::Pixmap::new(40, 20).unwrap();
        art.fill(resvg::tiny_skia::Color::from_rgba8(200, 30, 30, 255));
        let url = base64(&art.encode_png().unwrap());
        let svg = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 200" width="100mm" height="200mm"><image x="0" y="0" width="100" height="200" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,{url}"/></svg>"#);
        let out = export(&svg).unwrap();
        assert!(String::from_utf8_lossy(&out.pdf).contains("/Subtype/Image") || String::from_utf8_lossy(&out.pdf).contains("/Subtype /Image"));
        let png = resvg::tiny_skia::Pixmap::decode_png(&out.png).unwrap();
        for (x, y) in [(3, 3), (png.width() - 4, png.height() - 4), (png.width() / 2, 3)] {
            let p = png.pixel(x, y).unwrap();
            assert!(p.red() > 180 && p.green() < 60 && p.alpha() == 255, "{x},{y} {p:?}");
        }
    }
    #[test]
    fn ほかのファイルを取り込まない() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 9 9"><image width="9" height="9" xlink:href="/System/Library/Desktop Pictures/x.png"/></svg>"#;
        assert!(!outlined(svg).unwrap().contains("<image"));
    }
}
