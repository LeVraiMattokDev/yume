use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::Manager;

#[cfg(target_os = "linux")]
mod appimage;
mod appshot;
mod dictation;
pub mod vault;

/// Connection info for the local daemon, written by the daemon to `~/.yume/daemon.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DaemonConnection {
    url: String,
    token: String,
}

/// Home directory used for `~/.yume`. The daemon uses Node `os.homedir()`, which
/// is `USERPROFILE` on Windows. Git Bash and MSYS can set a different `HOME`.
fn pick_home(windows: bool, home: Option<std::ffi::OsString>, profile: Option<std::ffi::OsString>) -> Option<std::ffi::OsString> {
    if windows {
        profile.or(home)
    } else {
        home.or(profile)
    }
}

fn home_dir() -> Option<std::ffi::OsString> {
    pick_home(cfg!(windows), std::env::var_os("HOME"), std::env::var_os("USERPROFILE"))
}

fn data_dir() -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("YUME_DATA_DIR") {
        return Some(PathBuf::from(dir));
    }
    let folder = if option_env!("YUME_NIGHTLY_SHA").is_some() {
        ".yume-nightly"
    } else {
        ".yume"
    };
    Some(PathBuf::from(home_dir()?).join(folder))
}

fn read_connection() -> Option<DaemonConnection> {
    let raw = std::fs::read_to_string(data_dir()?.join("daemon.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

/// `ws://127.0.0.1:7420/ws` → `127.0.0.1:7420`
fn host_port(url: &str) -> Option<String> {
    let rest = url.split("://").nth(1)?;
    let authority = rest.split('/').next()?;
    if authority.contains(':') {
        Some(authority.to_string())
    } else {
        Some(format!("{authority}:80"))
    }
}

/// Body of `/health` if a Yume daemon answers there (minimal HTTP, no extra networking dependency).
fn health(url: &str) -> Option<String> {
    ask_health(url, "/health")
}

fn ask_health(url: &str, path: &str) -> Option<String> {
    let addr = host_port(url)?;
    let sock = addr.to_socket_addrs().ok().and_then(|mut a| a.next())?;
    let mut stream = TcpStream::connect_timeout(&sock, Duration::from_millis(600)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let request = format!("GET {path} HTTP/1.0\r\nHost: {addr}\r\n\r\n");
    stream.write_all(request.as_bytes()).ok()?;
    let mut buf = String::new();
    let _ = stream.read_to_string(&mut buf);
    if !(buf.starts_with("HTTP/1.") && buf.contains(" 200 ") && buf.contains("yume-daemon")) {
        return None;
    }
    Some(buf.split("\r\n\r\n").nth(1).unwrap_or_default().to_string())
}

fn healthy(url: &str) -> bool {
    health(url).is_some()
}

/// Whether the daemon of `info` is what answers there: only it can sign with the token. Any program can take
/// its port while it is down.
fn proven(info: &DaemonConnection) -> bool {
    #[derive(Deserialize)]
    struct Health {
        proof: String,
    }
    let mut bytes = [0u8; 32];
    if getrandom::fill(&mut bytes).is_err() {
        return false;
    }
    let nonce = hex::encode(bytes);
    ask_health(&info.url, &format!("/health?nonce={nonce}"))
        .and_then(|body| serde_json::from_str::<Health>(body.trim()).ok())
        .is_some_and(|h| signs(&info.token, &format!("health:{nonce}"), &h.proof))
}

/// Same signature as `proofOf` in `packages/protocol`.
fn signs(token: &str, message: &str, proof: &str) -> bool {
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(token.as_bytes()) else {
        return false;
    };
    mac.update(message.as_bytes());
    hex::decode(proof).is_ok_and(|p| mac.verify_slice(&p).is_ok())
}

/// Version reported by the daemon on `/health` (`{"name":"yume-daemon","version":"0.7.1",...}`).
fn daemon_version(body: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Health {
        version: String,
    }
    serde_json::from_str::<Health>(body.trim())
        .ok()
        .map(|h| h.version)
}

/// Read by the UI at startup to connect to the local daemon without manual input.
/// Returns `None` if the daemon has never run on this machine.
#[tauri::command]
fn local_daemon_info() -> Option<DaemonConnection> {
    read_connection()
}

/// Command that launches the daemon, in order of priority:
/// 1. `YUME_DAEMON_COMMAND` (e.g. "node /opt/yume/yume-daemon.mjs");
/// 2. the daemon bundled in the app's resources (`node daemon/yume-daemon.mjs`);
/// 3. in development, the repository itself (`pnpm --filter @yume/daemon start`).
/// The flag is true for the daemon bundled with the app, which must match the app version.
fn daemon_command(app: &tauri::AppHandle) -> Option<(Command, String, bool)> {
    if let Ok(custom) = std::env::var("YUME_DAEMON_COMMAND") {
        let mut parts = custom.split_whitespace();
        let program = parts.next()?.to_string();
        let mut cmd = Command::new(&program);
        cmd.args(parts);
        return Some((cmd, custom, false));
    }
    if let Ok(dir) = app.path().resource_dir() {
        let daemon = dir.join("daemon");
        let script = daemon.join("yume-daemon.mjs");
        if script.exists() {
            // Release builds ship the Node that built the native modules; otherwise use the one on PATH.
            let node_name = if cfg!(windows) { "node.exe" } else { "node" };
            let bundled = daemon.join(node_name);
            let node = if bundled.exists() {
                bundled
            } else {
                PathBuf::from(node_name)
            };
            let mut cmd = Command::new(&node);
            if option_env!("YUME_NIGHTLY_SHA").is_some() {
                cmd.env("YUME_DATA_DIR", data_dir()?).env("YUME_PORT", "7422");
            }
            cmd.arg(&script).current_dir(&daemon);
            return Some((
                cmd,
                format!("{} {}", node.display(), script.display()),
                true,
            ));
        }
    }
    if cfg!(debug_assertions) {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
        if repo.join("packages/daemon/package.json").exists() {
            let mut cmd = Command::new(if cfg!(windows) { "pnpm.cmd" } else { "pnpm" });
            cmd.args(["--filter", "@yume/daemon", "start"])
                .current_dir(repo);
            return Some((cmd, "pnpm --filter @yume/daemon start".into(), false));
        }
    }
    None
}

/// Ensures a local daemon is answering: reuses the running one, otherwise starts it in the background
/// (log in `~/.yume/daemon.log`) and waits until it is ready.
#[tauri::command]
async fn ensure_local_daemon(app: tauri::AppHandle) -> Result<DaemonConnection, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let command = daemon_command(&app);
        let bundled = command.as_ref().is_some_and(|c| c.2);
        if let Some(info) = read_connection() {
            if let Some(body) = health(&info.url) {
                // A daemon from an older install keeps running after an update (it outlives the app).
                // The bundled one must match the app, so an outdated daemon is replaced.
                let app_version = app.package_info().version.to_string();
                let outdated = bundled && daemon_version(&body).is_some_and(|v| v != app_version);
                if !outdated {
                    return if proven(&info) {
                        Ok(info)
                    } else {
                        Err(format!("Another program, or an older Yume daemon, answers at {}: stop it first.", info.url))
                    };
                }
                stop_daemon()?;
            }
        }
        let dir = data_dir().ok_or("Home directory not found")?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let (mut cmd, label, _) = command
            .ok_or("No bundled daemon: run `yume-daemon` manually or set YUME_DAEMON_COMMAND.")?;
        let log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("daemon.log"))
            .map_err(|e| e.to_string())?;
        let started = std::time::SystemTime::now();
        #[cfg(target_os = "linux")]
        appimage::prepare_daemon(&mut cmd);
        cmd.stdin(Stdio::null())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW: a console nobody sees, which survives the app closing. Not DETACHED_PROCESS:
            // without a console to share, each program the daemon starts would open one on the screen.
            cmd.creation_flags(0x0800_0000);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        cmd.spawn()
            .map_err(|e| format!("Could not start the daemon ({label}): {e}"))?;

        let deadline = Instant::now() + Duration::from_secs(15);
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(250));
            let fresh = std::fs::metadata(dir.join("daemon.json"))
                .and_then(|m| m.modified())
                .map(|t| t >= started)
                .unwrap_or(false);
            if let Some(info) = read_connection() {
                if fresh && proven(&info) {
                    return Ok(info);
                }
            }
        }
        Err(format!(
            "The local daemon is not answering after 15 s ({label}). Log: {}",
            dir.join("daemon.log").display()
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Stops the local daemon of `daemon.json` and waits until its port is free.
fn stop_daemon() -> Result<(), String> {
    #[derive(Deserialize)]
    struct Pid {
        url: String,
        pid: u32,
    }
    let Some(dir) = data_dir() else { return Ok(()) };
    let Ok(raw) = std::fs::read_to_string(dir.join("daemon.json")) else {
        return Ok(());
    };
    let Ok(Pid { url, pid }) = serde_json::from_str::<Pid>(&raw) else {
        return Ok(());
    };
    // Only a daemon that answers: a stale pid may belong to another process by now.
    if !healthy(&url) {
        return Ok(());
    }
    let status = if cfg!(windows) {
        let mut kill = Command::new("taskkill");
        kill.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            kill.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flash
        }
        kill.status()
    } else {
        Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .status()
    };
    status.map_err(|e| format!("Could not stop the daemon: {e}"))?;
    let deadline = Instant::now() + Duration::from_secs(10);
    while healthy(&url) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(200));
    }
    // Give Windows a moment to release the file handles.
    std::thread::sleep(Duration::from_millis(500));
    Ok(())
}

/// Stops the local daemon before an update, so the installer can replace the bundled Node
/// and native modules (Windows locks files in use). The relaunched app starts it again.
#[tauri::command]
async fn stop_local_daemon() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(stop_daemon)
        .await
        .map_err(|e| e.to_string())?
}

// Keep the release public key and the plugin's normal download and install path.
// Only the manifest URL and version comparison change for Nightly.
#[tauri::command]
async fn check_nightly(webview: tauri::Webview) -> Result<Option<serde_json::Value>, String> {
    use tauri_plugin_updater::UpdaterExt;
    if !webview.config().plugins.0.contains_key("updater") {
        return Err("plugin updater not found".into());
    }
    let url = "https://github.com/LeVraiMattokDev/yume/releases/download/nightly/latest.json";
    let updater = webview.updater_builder()
        .endpoints(vec![url.parse().expect("valid nightly URL")])
        .map_err(|e| e.to_string())?
        .version_comparator(|current, release| {
            release.version.pre.starts_with("nightly.") && release.version != current
        })
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|update| {
        let version = update.version.clone();
        let current = update.current_version.clone();
        let rid = webview.resources_table().add(update);
        serde_json::json!({ "rid": rid, "version": version, "currentVersion": current, "rawJson": {} })
    }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // The updater is configured only in release builds (see .github/workflows/release.yml).
            #[cfg(desktop)]
            if app.config().plugins.0.contains_key("updater") {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new()
                        .default_version_comparator(|current, release| {
                            current.pre.starts_with("nightly.") || release.version > current
                        })
                        .build())?;
            }
            #[cfg(desktop)]
            appshot::watch(app.handle().clone());
            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main") {
                dictation::allow_microphone(&window);
            }
            Ok(())
        })
        .manage(appshot::AppShot::default())
        .manage(dictation::Dictation::default())
        .invoke_handler(tauri::generate_handler![
            local_daemon_info,
            ensure_local_daemon,
            stop_local_daemon,
            check_nightly,
            appshot::appshot_set_keys,
            appshot::appshot_take,
            appshot::appshot_capture,
            dictation::dictation_models,
            dictation::dictation_download,
            dictation::dictation_remove,
            dictation::dictation_transcribe
        ])
        .run(tauri::generate_context!())
        .expect("error while starting Yume");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_token_signs() {
        // The same values as in packages/daemon/test/proof.test.ts.
        let proof = "4144c5da1004072110d33821cc09ef0953b6a9e3790abc6c88ee4e7658f44dcd";
        assert!(signs("token", "health:abc", proof));
        assert!(!signs("other", "health:abc", proof));
        assert!(!signs("token", "daemon:abc", proof));
        assert!(!signs("token", "health:abc", ""));
    }

    #[test]
    fn data_dir_home_precedence() {
        let home = Some(std::ffi::OsString::from("/tmp/yume-home-from-home"));
        let profile = Some(std::ffi::OsString::from("C:\\Users\\YumeProfile"));
        assert_eq!(pick_home(true, home.clone(), profile.clone()).as_deref(), Some(std::ffi::OsStr::new("C:\\Users\\YumeProfile")));
        assert_eq!(pick_home(false, home, profile).as_deref(), Some(std::ffi::OsStr::new("/tmp/yume-home-from-home")));
    }
}
