//! Writing an output file so that a symlink at the path is replaced, not followed.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};

/// Write `contents` to `path`, replacing whatever is at `path`.
///
/// Unlike `std::fs::write`, a symlink at `path` (even a dangling one) is
/// replaced by a regular file and its target is never created or changed.
/// The contents go to a temporary file in the same directory, which is then
/// renamed over `path`, so a failed write leaves `path` as it was and no
/// temporary file behind. An existing regular file keeps its permissions.
pub(crate) fn replace_file(path: &Path, contents: impl AsRef<[u8]>) -> io::Result<()> {
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
    let tmp = path.with_file_name(format!(
        ".{}.{}.{}.tmp",
        name.to_string_lossy(),
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let result = write_then_rename(&tmp, path, contents.as_ref());
    if result.is_err() {
        // Best effort: the original error is the one worth reporting.
        let _ = fs::remove_file(&tmp);
    }
    result
}

fn write_then_rename(tmp: &Path, path: &Path, contents: &[u8]) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(tmp)?;
    file.write_all(contents)?;
    // `symlink_metadata`: a symlink is replaced, so its target's mode is irrelevant.
    if let Ok(existing) = fs::symlink_metadata(path) {
        if existing.is_file() {
            file.set_permissions(existing.permissions())?;
        }
    }
    drop(file);
    fs::rename(tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "data-dict-replace-file-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn entries(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[cfg(unix)]
    #[test]
    fn dangling_symlink_is_replaced_and_its_target_is_not_created() {
        let dir = temp_dir("dangling");
        let target = dir.join("elsewhere.html");
        let output = dir.join("page.html");
        std::os::unix::fs::symlink(&target, &output).unwrap();

        replace_file(&output, "rendered").unwrap();

        assert!(!target.exists(), "the link target must not be created");
        let meta = fs::symlink_metadata(&output).unwrap();
        assert!(meta.is_file(), "output must be a regular file, not a link");
        assert_eq!(fs::read_to_string(&output).unwrap(), "rendered");
    }

    #[cfg(unix)]
    #[test]
    fn live_symlink_is_replaced_and_its_target_is_left_alone() {
        let dir = temp_dir("live");
        let target = dir.join("elsewhere.html");
        let output = dir.join("page.html");
        fs::write(&target, "untouched").unwrap();
        std::os::unix::fs::symlink(&target, &output).unwrap();

        replace_file(&output, "rendered").unwrap();

        assert_eq!(fs::read_to_string(&target).unwrap(), "untouched");
        assert!(fs::symlink_metadata(&output).unwrap().is_file());
        assert_eq!(fs::read_to_string(&output).unwrap(), "rendered");
    }

    #[test]
    fn existing_regular_file_is_overwritten() {
        let dir = temp_dir("overwrite");
        let output = dir.join("page.html");
        fs::write(&output, "a much longer previous page").unwrap();

        replace_file(&output, "new").unwrap();

        assert_eq!(fs::read_to_string(&output).unwrap(), "new");
    }

    #[test]
    fn missing_output_is_created() {
        let dir = temp_dir("create");
        let output = dir.join("page.html");

        replace_file(&output, b"fresh").unwrap();

        assert_eq!(fs::read(&output).unwrap(), b"fresh");
    }

    #[test]
    fn no_temporary_file_remains_after_success() {
        let dir = temp_dir("clean");
        let output = dir.join("page.html");
        fs::write(&output, "old").unwrap();

        replace_file(&output, "new").unwrap();
        replace_file(&output, "newer").unwrap();

        assert_eq!(entries(&dir), vec!["page.html".to_string()]);
    }

    #[test]
    fn failed_write_leaves_no_temporary_file_and_keeps_the_directory() {
        let dir = temp_dir("failure");
        let output = dir.join("occupied");
        fs::create_dir(&output).unwrap();
        fs::write(output.join("inner"), "x").unwrap();

        assert!(replace_file(&output, "page").is_err());

        assert_eq!(entries(&dir), vec!["occupied".to_string()]);
        assert_eq!(fs::read_to_string(output.join("inner")).unwrap(), "x");
    }

    #[cfg(unix)]
    #[test]
    fn existing_file_keeps_its_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("mode");
        let output = dir.join("page.html");
        fs::write(&output, "old").unwrap();
        fs::set_permissions(&output, fs::Permissions::from_mode(0o600)).unwrap();

        replace_file(&output, "new").unwrap();

        let mode = fs::metadata(&output).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

    #[test]
    fn path_without_a_file_name_is_an_error() {
        let err = replace_file(Path::new("/"), "x").unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
    }
}
