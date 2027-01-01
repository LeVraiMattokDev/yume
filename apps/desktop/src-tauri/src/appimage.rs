// AppRun prepends its private libraries and Python prefix to the desktop environment.
// Passing these paths to the daemon breaks host tools launched by coding agents.
use std::{env, ffi::OsStr, path::Path, process::Command};

pub fn prepare_daemon(cmd: &mut Command) {
    let Some(dir) = env::var_os("APPDIR") else {
        return;
    };
    if env::var_os("APPIMAGE").is_none() || !Path::new(&dir).is_absolute() {
        return;
    }
    for name in [
        "PATH",
        "LD_LIBRARY_PATH",
        "PYTHONHOME",
        "PYTHONPATH",
        "PERLLIB",
        "XDG_DATA_DIRS",
        "GDK_PIXBUF_MODULE_FILE",
        "GTK_DATA_PREFIX",
        "GTK_EXE_PREFIX",
        "GTK_PATH",
        "GTK_IM_MODULE_FILE",
        "GSETTINGS_SCHEMA_DIR",
        "GI_TYPELIB_PATH",
        "GIO_MODULE_DIR",
        "QT_PLUGIN_PATH",
        "GST_PLUGIN_SYSTEM_PATH",
        "GST_PLUGIN_SYSTEM_PATH_1_0",
    ] {
        if let Some(value) = env::var_os(name) {
            filter_paths(cmd, name, &value, Path::new(&dir));
        }
    }
    cmd.env_remove("APPDIR").env_remove("APPIMAGE");
}

fn filter_paths(cmd: &mut Command, name: &str, value: &OsStr, dir: &Path) {
    if !env::split_paths(value).any(|path| path.starts_with(dir)) {
        return;
    }
    let paths = env::split_paths(value)
        .filter(|path| !path.starts_with(dir) && !path.as_os_str().is_empty());
    if let Ok(clean) = env::join_paths(paths) {
        if clean.is_empty() {
            cmd.env_remove(name);
        } else {
            cmd.env(name, clean);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_private_prefixes_and_preserves_host_paths() {
        let mut cmd = Command::new("node");
        let dir = Path::new("/tmp/yume");
        filter_paths(&mut cmd, "PYTHONHOME", OsStr::new("/tmp/yume/usr/"), dir);
        filter_paths(
            &mut cmd,
            "PYTHONPATH",
            OsStr::new("/tmp/yume/usr/lib:"),
            dir,
        );
        filter_paths(
            &mut cmd,
            "PATH",
            OsStr::new("/tmp/yume/bin:/tmp/yume2/bin:/usr/bin"),
            dir,
        );
        filter_paths(&mut cmd, "PERLLIB", OsStr::new("/opt/perl"), dir);
        assert_eq!(
            cmd.get_envs().collect::<Vec<_>>(),
            vec![
                (
                    OsStr::new("PATH"),
                    Some(OsStr::new("/tmp/yume2/bin:/usr/bin"))
                ),
                (OsStr::new("PYTHONHOME"), None),
                (OsStr::new("PYTHONPATH"), None),
            ]
        );
    }
}
