#[tauri::command]
pub fn media_playback_supported() -> bool {
    #[cfg(target_os = "linux")]
    {
        linux::supported()
    }
    #[cfg(not(target_os = "linux"))]
    {
        true
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::{env, path::PathBuf};

    fn plugin_path(key: &str) -> Option<Vec<PathBuf>> {
        let paths = env::var_os(format!("{key}_1_0")).or_else(|| env::var_os(key))?;
        Some(
            env::split_paths(&paths)
                .filter(|p| p.is_absolute())
                .collect(),
        )
    }

    pub(super) fn supported() -> bool {
        // An explicit system path (even empty) replaces the defaults. In particular,
        // AppRun can isolate WebKit from plugins installed on the host.
        let mut dirs = plugin_path("GST_PLUGIN_SYSTEM_PATH").unwrap_or_else(|| {
            if let Some(app) = env::var_os("APPDIR") {
                return vec![PathBuf::from(app).join("usr/lib/gstreamer-1.0")];
            }
            let triplet = format!("{}-linux-gnu", env::consts::ARCH);
            vec![
                "/usr/lib/gstreamer-1.0".into(),
                "/usr/lib64/gstreamer-1.0".into(),
                format!("/usr/lib/{triplet}/gstreamer-1.0").into(),
            ]
        });
        dirs.extend(plugin_path("GST_PLUGIN_PATH").unwrap_or_default());
        has_plugins(&dirs)
    }

    // Never initialize GStreamer or ask WebKit to create a player as a probe.
    fn has_plugins(dirs: &[PathBuf]) -> bool {
        let has = |name: &str| {
            dirs.iter()
                .any(|d| d.join(format!("libgst{name}.so")).is_file())
        };
        [
            "coreelements",
            "playback",
            "app",
            "typefindfunctions",
            "audioconvert",
            "audioresample",
            "autodetect",
        ]
        .into_iter()
        .all(has)
            && (has("pulseaudio") || has("alsa") || has("pipewire"))
            && (has("isomp4") || has("matroska"))
            && (has("libav") || has("vpx"))
    }

    #[test]
    fn media_plugins_require_a_complete_set_across_search_paths() {
        use std::fs;
        let root = env::temp_dir().join(format!("yume-media-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let extra = root.join("extra");
        fs::create_dir(&extra).unwrap();
        let dirs = [root.clone(), extra.clone()];
        assert!(!has_plugins(&dirs));
        for name in [
            "coreelements",
            "playback",
            "typefindfunctions",
            "audioconvert",
            "audioresample",
            "autodetect",
            "alsa",
            "isomp4",
            "libav",
        ] {
            fs::write(root.join(format!("libgst{name}.so")), []).unwrap();
        }
        assert!(!has_plugins(&dirs));
        fs::write(extra.join("libgstapp.so"), []).unwrap();
        assert!(has_plugins(&dirs));
        fs::remove_file(root.join("libgstplayback.so")).unwrap();
        assert!(!has_plugins(&dirs));
        fs::remove_dir_all(root).unwrap();
    }
}
