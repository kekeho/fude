//! 言葉の読み。システムの日本語の辞書（CFStringTokenizer）で区切り、ローマ字を経てひらがなにする。

#[cfg(target_vendor = "apple")]
use objc2_core_foundation::{
    kCFStringTokenizerAttributeLatinTranscription, kCFStringTokenizerUnitWord, kCFStringTransformLatinHiragana, CFLocale, CFMutableString, CFRange, CFRetained, CFString, CFStringTokenizer,
    CFStringTokenizerTokenType,
};

/// 仮名と漢字のほか（英字、数字、記号）は、そのまま残す。読めない言葉は、もとの字のまま返す。
#[cfg(target_vendor = "apple")]
pub fn reading(text: &str) -> String {
    let source = CFString::from_str(text);
    let whole = CFRange { location: 0, length: source.length() };
    let locale = CFLocale::new(None, Some(&CFString::from_str("ja_JP")));
    let Some(tokens) = (unsafe { CFStringTokenizer::new(None, Some(&source), whole, kCFStringTokenizerUnitWord, locale.as_deref()) }) else { return text.into() };
    let units: Vec<u16> = text.encode_utf16().collect();
    let slice = |from: usize, to: usize| String::from_utf16_lossy(&units[from..to.min(units.len())]);
    let mut out = String::new();
    let mut last = 0;
    while tokens.advance_to_next_token() != CFStringTokenizerTokenType::None {
        let range = tokens.current_token_range();
        let (from, to) = (range.location as usize, (range.location + range.length) as usize);
        out += &slice(last, from);
        let word = slice(from, to);
        let latin = tokens.current_token_attribute(kCFStringTokenizerAttributeLatinTranscription).and_then(|t| t.downcast::<CFString>().ok());
        out += &match latin {
            Some(latin) if word.chars().any(is_kanji) => hiragana(&latin).unwrap_or(word),
            _ => word.chars().map(soft).collect(),
        };
        last = to;
    }
    out + &slice(last, units.len())
}

#[cfg(target_vendor = "apple")]
fn hiragana(latin: &CFRetained<CFString>) -> Option<String> {
    let text = CFMutableString::new_copy(None, 0, Some(latin))?;
    let done = unsafe { CFMutableString::transform(Some(&text), std::ptr::null_mut(), kCFStringTransformLatinHiragana, false) };
    done.then(|| text.to_string())
}

/// 読みの辞書がない端末では、仮名だけをそろえる。漢字の読みは、本人が打つ。
#[cfg(not(target_vendor = "apple"))]
pub fn reading(text: &str) -> String {
    text.chars().map(soft).collect()
}

#[cfg(target_vendor = "apple")]
fn is_kanji(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{9fff}' | '\u{3005}' | '\u{3006}')
}
/// カタカナをひらがなにする。長音は残す。
fn soft(c: char) -> char {
    match c {
        '\u{30a1}'..='\u{30f6}' => char::from_u32(c as u32 - 0x60).unwrap_or(c),
        _ => c,
    }
}

#[cfg(all(test, target_vendor = "apple"))]
mod tests {
    use super::reading;

    #[test]
    fn reads_terms_of_the_book() {
        assert_eq!(reading("合意"), "ごうい");
        assert_eq!(reading("先行関係"), "せんこうかんけい");
        assert_eq!(reading("線形化可能性"), "せんけいかかのうせい");
        assert_eq!(reading("クォーラム"), "くぉーらむ");
        assert_eq!(reading("Lamportクロック"), "Lamportくろっく");
        assert_eq!(reading("全順序ブロードキャスト"), "ぜんじゅんじょぶろーどきゃすと");
        assert_eq!(reading(""), "");
    }
}
