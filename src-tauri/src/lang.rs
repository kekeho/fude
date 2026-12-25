//! メニューと、画面に出す断りの言葉。どちらの言語で出すかは、画面の側が決めて知らせる。

use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);

pub fn set(lang: &str) {
    ENGLISH.store(lang.starts_with("en"), Ordering::Relaxed);
}

pub fn say(ja: &'static str, en: &'static str) -> &'static str {
    if ENGLISH.load(Ordering::Relaxed) {
        en
    } else {
        ja
    }
}
