use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use tauri::{AppHandle, Manager as _};

use crate::open;
use crate::paths::{media_root, resolve_media_path};

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn root_for(app: &AppHandle) -> Result<PathBuf, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve the app data directory: {e}"))?;
    Ok(media_root(&data_dir))
}

/// Writes `bytes` to `target` through a unique temp file inside the media root, then replaces
/// the target. The rename is what makes the write atomic for a reader mid-overwrite; replacing
/// on Windows needs the destination gone first (std rename refuses to overwrite there). The temp
/// lives outside `media/` so a crash leftover never shows up in `media_list_all`.
fn write_atomically(root: &Path, target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| format!("Media path \"{}\" has no parent folder", target.display()))?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    let counter = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_dir = root.join(".keres-tmp");
    std::fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("Could not create {}: {e}", tmp_dir.display()))?;
    let tmp = tmp_dir.join(format!("write-{}-{counter}", std::process::id()));
    let result = std::fs::write(&tmp, bytes).and_then(|()| {
        if target.exists() {
            std::fs::remove_file(target)?;
        }
        std::fs::rename(&tmp, target)
    });
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result.map_err(|e| format!("Could not write {}: {e}", target.display()))
}

#[tauri::command]
pub async fn media_write(app: AppHandle, relative_path: String, bytes: Vec<u8>) -> Result<(), String> {
    let root = root_for(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let target = resolve_media_path(&root, &relative_path)?;
        write_atomically(&root, &target, &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_read(app: AppHandle, relative_path: String) -> Result<Vec<u8>, String> {
    let root = root_for(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let target = resolve_media_path(&root, &relative_path)?;
        std::fs::read(&target).map_err(|e| format!("Could not read media file: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_delete_file(app: AppHandle, relative_path: String) -> Result<(), String> {
    let root = root_for(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let target = resolve_media_path(&root, &relative_path)?;
        match std::fs::remove_file(&target) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("Could not delete media file: {e}")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn media_delete_directory(app: AppHandle, relative_path: String) -> Result<(), String> {
    let root = root_for(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let target = resolve_media_path(&root, &relative_path)?;
        match std::fs::remove_dir_all(&target) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("Could not delete media directory: {e}")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Lists every file as a `media/<storyId>/<file>` relative path, matching the layout the client
/// writes (`webMediaRelativePath`), for the boot-time existence cache. One level only, like the
/// Electron shell: deeper nesting and stray files are not media.
#[tauri::command]
pub async fn media_list_all(app: AppHandle) -> Result<Vec<String>, String> {
    let root = root_for(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut results = Vec::new();
        let media_dir = root.join("media");
        let Ok(story_dirs) = std::fs::read_dir(&media_dir) else {
            return Ok(results);
        };
        for story_dir in story_dirs.flatten() {
            let story_path = story_dir.path();
            if !story_path.is_dir() {
                continue;
            }
            let story_id = story_dir.file_name().to_string_lossy().into_owned();
            let Ok(entries) = std::fs::read_dir(&story_path) else {
                continue;
            };
            for entry in entries.flatten() {
                if entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                    results.push(format!(
                        "media/{story_id}/{}",
                        entry.file_name().to_string_lossy()
                    ));
                }
            }
        }
        results.sort();
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Hands the file to the OS (the PDF reader, Word, the browser) instead of opening it inside
/// this window, mirroring Electron's `shell.openPath`.
#[tauri::command]
pub async fn media_open(app: AppHandle, relative_path: String) -> Result<(), String> {
    let root = root_for(&app)?;
    let target = resolve_media_path(&root, &relative_path)?;
    open::open_path(&target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp_behind() {
        let dir = std::env::temp_dir().join(format!("keres-media-test-{}", std::process::id()));
        let target = dir.join("media/story-1/a.bin");
        write_atomically(&dir, &target, b"one").unwrap();
        write_atomically(&dir, &target, b"two-two").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"two-two");
        let leftovers: Vec<_> = std::fs::read_dir(dir.join(".keres-tmp"))
            .unwrap()
            .flatten()
            .collect();
        assert!(leftovers.is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }
}
