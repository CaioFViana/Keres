use std::path::{Path, PathBuf};

/// The media root: where `media:*` commands may read and write, and nowhere else.
///
/// `KERES_MEDIA_DIR` (used by tests and the smoke harness) overrides the app data dir's
/// `media-storage` folder. Deliberately not `../media-storage` beside the executable: in a
/// packaged install that location is not writable on macOS/Linux and breaks MSIX-style installs
/// on Windows, and it would leak media files into whatever folder the app happens to launch from.
pub fn media_root(app_data_dir: &Path) -> PathBuf {
    if let Ok(override_dir) = std::env::var("KERES_MEDIA_DIR") {
        if !override_dir.trim().is_empty() {
            return PathBuf::from(override_dir);
        }
    }
    app_data_dir.join("media-storage")
}

/// Resolves a renderer-supplied media path to a path inside `root`.
///
/// The path is normalized segment by segment (`..` pops, `.` is dropped); anything that would
/// climb out of the root is refused with the offending path named, so the log is actionable.
/// Paths are the layout the client writes (`media/<storyId>/<file>`); backslashes are treated
/// as separators too, so no spelling of an escape slips past on any platform.
pub fn resolve_media_path(root: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let normalized = relative_path.replace('\\', "/");
    let mut segments: Vec<String> = Vec::new();
    for segment in normalized.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                if segments.pop().is_none() {
                    return Err(format!(
                        "Media path \"{relative_path}\" is outside media storage"
                    ));
                }
            }
            other => segments.push(other.to_string()),
        }
    }
    let mut resolved = root.to_path_buf();
    for segment in &segments {
        if Path::new(segment).components().count() != 1 {
            return Err(format!(
                "Media path \"{relative_path}\" is outside media storage"
            ));
        }
        resolved.push(segment);
    }
    // One more line of defense: the lexical result must start with the root (component-wise,
    // so a sibling sharing the root's name prefix does not pass).
    if !resolved.starts_with(root) {
        return Err(format!(
            "Media path \"{relative_path}\" is outside media storage"
        ));
    }
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn root() -> PathBuf {
        PathBuf::from("media-storage")
    }

    #[test]
    fn resolves_a_media_path_in_the_client_layout() {
        assert_eq!(
            resolve_media_path(&root(), "media/story-1/abc123.png").unwrap(),
            root().join("media/story-1/abc123.png")
        );
    }

    #[test]
    fn accepts_the_root_itself() {
        assert_eq!(resolve_media_path(&root(), "").unwrap(), root());
        assert_eq!(resolve_media_path(&root(), ".").unwrap(), root());
    }

    #[test]
    fn refuses_escapes() {
        for escape in [
            "../secrets.txt",
            "media/../../secrets.txt",
            "../media-storage-evil/secrets.txt",
            "../../../../../../etc/passwd",
            "..\\secrets.txt",
        ] {
            let err = resolve_media_path(&root(), escape).unwrap_err();
            assert!(err.contains("outside media storage"), "{escape}: {err}");
            assert!(err.contains(&format!("\"{escape}\"")), "{escape}: {err}");
        }
    }

    #[test]
    fn keeps_a_relative_segment_that_only_looks_like_an_escape() {
        assert_eq!(
            resolve_media_path(&root(), "media/story-1/../story-2/a.png").unwrap(),
            root().join("media/story-2/a.png")
        );
    }
}
