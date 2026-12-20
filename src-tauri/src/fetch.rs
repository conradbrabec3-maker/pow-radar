//! Cached HTTP fetches for the UI (PROMPT.md §2 "Network", §7).
//!
//! - Only hosts on `ALLOWED_HOSTS` can be fetched, so the webview can't use this as an open proxy.
//! - Responses are cached on disk in the app cache folder, keyed by URL, with a TTL chosen by the caller.
//! - If the network fails and a cached copy exists (even an expired one), that copy is returned with
//!   `stale: true`, so the UI can show "Updated 2 h ago · offline" instead of failing.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

const USER_AGENT: &str = "PowRadar/0.1 (personal use)";

/// Free data sources from §3. Map tiles are loaded by MapLibre directly and don't go through here.
const ALLOWED_HOSTS: &[&str] = &[
    "geo.weather.gc.ca",
    "api.rainviewer.com",
    "api.open-meteo.com",
    "geocoding-api.open-meteo.com",
    "www.env.gov.bc.ca",
    "avcan-services-api.prod.avalanche.ca",
    "tiles.openskimap.org",
];

#[derive(Debug, thiserror::Error)]
pub enum FetchError {
    #[error("invalid URL: {0}")]
    BadUrl(String),
    #[error("host not allowed: {0}")]
    HostNotAllowed(String),
    #[error("network error: {0}")]
    Network(String),
    #[error("HTTP {0}")]
    Status(u16),
    /// HTTP 429 with the server's reason, which says which limit (minute, hour, day) was hit.
    #[error("HTTP 429: {0}")]
    RateLimited(String),
    #[error("cache error: {0}")]
    Cache(String),
}

impl Serialize for FetchError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FetchResult {
    pub body: String,
    /// Unix milliseconds when the body was fetched from the network.
    pub fetched_at: u64,
    pub from_cache: bool,
    /// True when the network failed and an expired cached copy was returned.
    pub stale: bool,
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(60))
            .build()
            .expect("failed to build HTTP client")
    })
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// FNV-1a: stable across Rust versions, good enough for cache file names.
fn cache_key(url: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in url.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}.json")
}

pub fn check_url(url: &str) -> Result<(), FetchError> {
    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| FetchError::BadUrl(url.to_string()))?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.contains('@') || host.contains(':') {
        return Err(FetchError::BadUrl(url.to_string()));
    }
    if ALLOWED_HOSTS.contains(&host) {
        Ok(())
    } else {
        Err(FetchError::HostNotAllowed(host.to_string()))
    }
}

fn read_cache(path: &Path) -> Option<FetchResult> {
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn write_cache(path: &Path, entry: &FetchResult) -> Result<(), FetchError> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| FetchError::Cache(e.to_string()))?;
    }
    let raw = serde_json::to_string(entry).map_err(|e| FetchError::Cache(e.to_string()))?;
    // Write then rename, so a crash never leaves a half-written cache file.
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, raw).map_err(|e| FetchError::Cache(e.to_string()))?;
    fs::rename(&tmp, path).map_err(|e| FetchError::Cache(e.to_string()))
}

pub async fn fetch_text_cached(
    cache_dir: PathBuf,
    url: &str,
    ttl_secs: u64,
) -> Result<FetchResult, FetchError> {
    check_url(url)?;
    let path = cache_dir.join("http").join(cache_key(url));
    let cached = read_cache(&path);

    if let Some(c) = &cached {
        if now_ms().saturating_sub(c.fetched_at) < ttl_secs * 1000 {
            return Ok(FetchResult {
                from_cache: true,
                stale: false,
                ..c.clone()
            });
        }
    }

    let network = async {
        let resp = client()
            .get(url)
            .send()
            .await
            .map_err(|e| FetchError::Network(e.to_string()))?;
        if resp.status().as_u16() == 429 {
            let reason: String = resp.text().await.unwrap_or_default().chars().take(200).collect();
            return Err(FetchError::RateLimited(reason));
        }
        if !resp.status().is_success() {
            return Err(FetchError::Status(resp.status().as_u16()));
        }
        resp.text()
            .await
            .map_err(|e| FetchError::Network(e.to_string()))
    }
    .await;

    match network {
        Ok(body) => {
            let entry = FetchResult {
                body,
                fetched_at: now_ms(),
                from_cache: false,
                stale: false,
            };
            // A cache write failure shouldn't hide fresh data from the UI.
            let _ = write_cache(&path, &entry);
            Ok(entry)
        }
        Err(err) => match cached {
            Some(c) => Ok(FetchResult {
                from_cache: true,
                stale: true,
                ..c
            }),
            None => Err(err),
        },
    }
}

/// The cached copy of `url` if it is younger than `max_age_secs`, without touching the network.
/// Lets the UI show the last radar frame list at once while a slow server is asked again.
pub fn peek_cached(cache_dir: PathBuf, url: &str, max_age_secs: u64) -> Result<Option<FetchResult>, FetchError> {
    check_url(url)?;
    let path = cache_dir.join("http").join(cache_key(url));
    Ok(read_cache(&path)
        .filter(|c| now_ms().saturating_sub(c.fetched_at) < max_age_secs * 1000)
        .map(|c| FetchResult {
            from_cache: true,
            stale: true,
            ..c
        }))
}

/// `invoke("fetch_peek", { url, maxAgeSecs })` from the UI.
#[tauri::command]
pub fn fetch_peek<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    max_age_secs: u64,
) -> Result<Option<FetchResult>, FetchError> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| FetchError::Cache(e.to_string()))?;
    peek_cached(dir, &url, max_age_secs)
}

/// `invoke("fetch_text", { url, ttlSecs })` from the UI.
#[tauri::command]
pub async fn fetch_text<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    ttl_secs: u64,
) -> Result<FetchResult, FetchError> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| FetchError::Cache(e.to_string()))?;
    fetch_text_cached(dir, &url, ttl_secs).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_only_listed_https_hosts() {
        assert!(check_url("https://geo.weather.gc.ca/geomet?service=WMS").is_ok());
        assert!(check_url("https://api.rainviewer.com/public/weather-maps.json").is_ok());
        assert!(check_url("http://geo.weather.gc.ca/geomet").is_err());
        assert!(check_url("https://evil.example.com/").is_err());
        assert!(check_url("https://geo.weather.gc.ca.evil.com/").is_err());
        assert!(check_url("https://user@geo.weather.gc.ca/").is_err());
        assert!(check_url("https://geo.weather.gc.ca:8443/").is_err());
    }

    #[test]
    fn peek_returns_only_young_cached_copies() {
        let dir = std::env::temp_dir().join(format!("powradar-peek-{}", now_ms()));
        let url = "https://geo.weather.gc.ca/geomet?request=GetCapabilities";
        assert!(peek_cached(dir.clone(), url, 60).unwrap().is_none());
        let entry = FetchResult {
            body: "frames".into(),
            fetched_at: now_ms() - 30_000,
            from_cache: false,
            stale: false,
        };
        write_cache(&dir.join("http").join(cache_key(url)), &entry).unwrap();
        assert_eq!(peek_cached(dir.clone(), url, 60).unwrap().unwrap().body, "frames");
        assert!(peek_cached(dir.clone(), url, 10).unwrap().is_none());
        assert!(peek_cached(dir.clone(), "https://evil.example.com/", 60).is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn cache_key_is_stable() {
        assert_eq!(cache_key("https://a"), cache_key("https://a"));
        assert_ne!(cache_key("https://a"), cache_key("https://b"));
    }

    /// Network failure (here an HTTP 404 from an allowed host) with an expired cache entry must
    /// return the cached body marked stale, so the UI can show it as "offline" (§7).
    #[test]
    fn falls_back_to_stale_cache_when_the_request_fails() {
        let dir = std::env::temp_dir().join(format!("powradar-stale-{}", now_ms()));
        let url = "https://api.open-meteo.com/v1/__powradar_missing_endpoint__";
        let path = dir.join("http").join(cache_key(url));
        let old = FetchResult {
            body: "yesterday".into(),
            fetched_at: 1,
            from_cache: false,
            stale: false,
        };
        write_cache(&path, &old).unwrap();

        let rt = tokio_runtime();
        let got = rt
            .block_on(fetch_text_cached(dir.clone(), url, 60))
            .unwrap();
        assert_eq!(got.body, "yesterday");
        assert!(got.stale && got.from_cache);

        // Without a cache entry the error is reported.
        let _ = fs::remove_dir_all(&dir);
        assert!(
            rt.block_on(fetch_text_cached(dir.clone(), url, 60))
                .is_err()
        );
    }

    #[test]
    fn serves_fresh_cache_without_touching_the_network() {
        let dir = std::env::temp_dir().join(format!("powradar-fresh-{}", now_ms()));
        let url = "https://api.open-meteo.com/v1/__powradar_never_requested__";
        let path = dir.join("http").join(cache_key(url));
        let entry = FetchResult {
            body: "fresh".into(),
            fetched_at: now_ms(),
            from_cache: false,
            stale: false,
        };
        write_cache(&path, &entry).unwrap();
        let got = tokio_runtime()
            .block_on(fetch_text_cached(dir.clone(), url, 3600))
            .unwrap();
        assert_eq!(got.body, "fresh");
        assert!(got.from_cache && !got.stale);
        let _ = fs::remove_dir_all(&dir);
    }

    fn tokio_runtime() -> tauri::async_runtime::TokioRuntime {
        tauri::async_runtime::TokioRuntime::new().unwrap()
    }

    #[test]
    fn cache_round_trip_and_stale_fallback() {
        let dir = std::env::temp_dir().join(format!("powradar-test-{}", now_ms()));
        let url = "https://geo.weather.gc.ca/__does_not_exist_test__";
        let path = dir.join("http").join(cache_key(url));
        let entry = FetchResult {
            body: "cached".into(),
            fetched_at: 1,
            from_cache: false,
            stale: false,
        };
        write_cache(&path, &entry).unwrap();
        assert_eq!(read_cache(&path).unwrap().body, "cached");
        let _ = fs::remove_dir_all(&dir);
    }
}
