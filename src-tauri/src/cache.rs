//! "Clear cache" in Settings (§5.6): size and removal of the HTTP disk cache (`fetch.rs`).
//! Map tiles are cached by the webview itself and are not touched here.

use std::{fs, path::Path};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheInfo {
    pub files: u64,
    pub bytes: u64,
}

fn measure(dir: &Path) -> CacheInfo {
    let mut info = CacheInfo { files: 0, bytes: 0 };
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    info.files += 1;
                    info.bytes += m.len();
                }
            }
        }
    }
    info
}

/// Removes only plain files directly inside `dir` (the cache never makes sub-folders).
fn clear(dir: &Path) -> CacheInfo {
    let before = measure(dir);
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            if e.metadata().map(|m| m.is_file()).unwrap_or(false) {
                let _ = fs::remove_file(e.path());
            }
        }
    }
    before
}

fn http_dir<R: Runtime>(app: &AppHandle<R>) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("http"))
}

#[tauri::command]
pub fn cache_info<R: Runtime>(app: AppHandle<R>) -> Result<CacheInfo, String> {
    Ok(measure(&http_dir(&app)?))
}

/// Returns what was removed.
#[tauri::command]
pub fn cache_clear<R: Runtime>(app: AppHandle<R>) -> Result<CacheInfo, String> {
    Ok(clear(&http_dir(&app)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_and_clears_files_only() {
        let dir = std::env::temp_dir().join(format!("powradar-cache-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("keep")).unwrap();
        fs::write(dir.join("a.json"), "12345").unwrap();
        fs::write(dir.join("b.json"), "123").unwrap();
        let m = measure(&dir);
        assert_eq!((m.files, m.bytes), (2, 8));
        let removed = clear(&dir);
        assert_eq!(removed.files, 2);
        assert_eq!(measure(&dir).files, 0);
        assert!(dir.join("keep").is_dir());
        fs::remove_dir_all(&dir).unwrap();
    }
}
