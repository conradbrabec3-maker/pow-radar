mod cache;
mod fetch;
mod store;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            cache::cache_info,
            cache::cache_clear,
            fetch::fetch_text,
            fetch::fetch_peek,
            store::store_read,
            store::store_write
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
