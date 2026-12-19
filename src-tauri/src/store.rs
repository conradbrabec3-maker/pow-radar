//! Small JSON documents in the app data folder (favourites, settings, the forecast verification
//! log, PROMPT.md §6.7). The webview can only name files matching `[a-z0-9-]+.json` inside
//! `<app data>/store/`, so it can't read or write anything else.

use std::{fs, path::PathBuf};

use tauri::{AppHandle, Manager, Runtime};

/// Largest document we accept (the verification log stays far below this).
const MAX_BYTES: usize = 5 * 1024 * 1024;

fn valid_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".json") else {
        return false;
    };
    !stem.is_empty()
        && stem.len() <= 40
        && stem
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn store_path<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<PathBuf, String> {
    if !valid_name(name) {
        return Err(format!("invalid store name: {name}"));
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("store");
    Ok(dir.join(name))
}

/// Read a document; `None` if it doesn't exist yet.
#[tauri::command]
pub fn store_read<R: Runtime>(app: AppHandle<R>, name: String) -> Result<Option<String>, String> {
    let path = store_path(&app, &name)?;
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Write a document atomically (temp file + rename).
#[tauri::command]
pub fn store_write<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    contents: String,
) -> Result<(), String> {
    if contents.len() > MAX_BYTES {
        return Err("document too large".into());
    }
    let path = store_path(&app, &name)?;
    let dir = path.parent().ok_or("bad path")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::valid_name;

    #[test]
    fn only_plain_json_names_are_allowed() {
        assert!(valid_name("verification-log.json"));
        assert!(valid_name("favourites.json"));
        assert!(!valid_name("../secrets.json"));
        assert!(!valid_name("a/b.json"));
        assert!(!valid_name("Log.json"));
        assert!(!valid_name("log.txt"));
        assert!(!valid_name(".json"));
    }
}
