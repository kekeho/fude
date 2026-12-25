//! トークンや API キーのしまい場所。端末ごとの、鍵のかかった場所に置く。

#[cfg(target_vendor = "apple")]
mod place {
    use security_framework::passwords as p;
    pub fn get(service: &str, name: &str) -> Option<String> {
        p::get_generic_password(service, name).ok().and_then(|b| String::from_utf8(b).ok())
    }
    pub fn set(service: &str, name: &str, value: &str) -> Result<(), String> {
        p::set_generic_password(service, name, value.as_bytes()).map_err(|e| e.to_string())
    }
    pub fn remove(service: &str, name: &str) -> Result<(), String> {
        p::delete_generic_password(service, name).map_err(|e| e.to_string())
    }
}

/// Windows の資格情報マネージャー、Linux の Secret Service。
#[cfg(any(target_os = "windows", target_os = "linux"))]
mod place {
    use keyring::Entry;
    pub fn get(service: &str, name: &str) -> Option<String> {
        Entry::new(service, name).ok()?.get_password().ok()
    }
    pub fn set(service: &str, name: &str, value: &str) -> Result<(), String> {
        Entry::new(service, name).and_then(|e| e.set_password(value)).map_err(|e| e.to_string())
    }
    pub fn remove(service: &str, name: &str) -> Result<(), String> {
        Entry::new(service, name).and_then(|e| e.delete_credential()).map_err(|e| e.to_string())
    }
}

/// Android では、ほかのアプリから見えない、アプリ専用の場所に置く。
#[cfg(target_os = "android")]
mod place {
    use std::path::PathBuf;
    use std::sync::OnceLock;
    pub static HOME: OnceLock<PathBuf> = OnceLock::new();
    fn file(service: &str, name: &str) -> Result<PathBuf, String> {
        let dir = HOME.get().ok_or("no data folder")?.join("secrets");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir.join(percent_encoding::utf8_percent_encode(&format!("{service}.{name}"), percent_encoding::NON_ALPHANUMERIC).to_string()))
    }
    pub fn get(service: &str, name: &str) -> Option<String> {
        std::fs::read_to_string(file(service, name).ok()?).ok()
    }
    pub fn set(service: &str, name: &str, value: &str) -> Result<(), String> {
        std::fs::write(file(service, name)?, value).map_err(|e| e.to_string())
    }
    pub fn remove(service: &str, name: &str) -> Result<(), String> {
        std::fs::remove_file(file(service, name)?).map_err(|e| e.to_string())
    }
}

pub use place::*;
