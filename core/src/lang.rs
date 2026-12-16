//! Sprache der Meldungen, die aus dem Rust-Teil kommen. Die Oberfläche setzt
//! sie beim Start; ohne Angabe gilt Deutsch.

use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);

pub fn set(lang: &str) {
    ENGLISH.store(lang.eq_ignore_ascii_case("en"), Ordering::Relaxed);
}

pub fn english() -> bool {
    ENGLISH.load(Ordering::Relaxed)
}

/// Deutsche oder englische Fassung, je nach gewählter Sprache.
pub fn t<T>(de: T, en: T) -> T {
    if english() { en } else { de }
}
