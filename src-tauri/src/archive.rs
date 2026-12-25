//! Word ファイル（ZIP）の中身を読み書きする。外のコマンドは使わない。

use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

/// 中のファイル。なければ `None`。
pub fn part(file: &Path, name: &str) -> Result<Option<Vec<u8>>, String> {
    let mut zip = ZipArchive::new(File::open(file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mut entry = match zip.by_name(name) {
        Ok(entry) => entry,
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let mut out = Vec::new();
    entry.read_to_end(&mut out).map_err(|e| e.to_string())?;
    Ok(Some(out))
}

/// `from` を写し、`parts` の中身だけを入れ替えるか足して、`to` に作る。ほかの中身は、圧縮したまま写す。
pub fn rewrite(from: &Path, to: &Path, parts: &[(String, Vec<u8>)]) -> Result<(), String> {
    let why = |e: zip::result::ZipError| e.to_string();
    let mut old = ZipArchive::new(File::open(from).map_err(|e| e.to_string())?).map_err(why)?;
    let mut new = ZipWriter::new(File::create(to).map_err(|e| e.to_string())?);
    let mut left: Vec<_> = parts.iter().collect();
    let put = |new: &mut ZipWriter<File>, (name, bytes): &(String, Vec<u8>)| {
        new.start_file(name.as_str(), SimpleFileOptions::default()).map_err(why)?;
        new.write_all(bytes).map_err(|e| e.to_string())
    };
    for i in 0..old.len() {
        let entry = old.by_index_raw(i).map_err(why)?;
        match left.iter().position(|(name, _)| name == entry.name()) {
            Some(at) => put(&mut new, left.remove(at))?,
            None => new.raw_copy_file(entry).map_err(why)?,
        }
    }
    for part in left {
        put(&mut new, part)?;
    }
    new.finish().map(drop).map_err(why)
}
