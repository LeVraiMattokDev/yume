use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::Manager;

mod appshot;
mod dictation;

/// Connection info for the local daemon, written by the daemon to `~/.yume/daemon.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DaemonConnection {
    url: String,
    token: String,
}

fn data_dir() -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("YUME_DATA_DIR") {
        return Some(PathBuf::from(dir));
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join(".yume"))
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
    let addr = host_port(url)?;
    let sock = addr.to_socket_addrs().ok().and_then(|mut a| a.next())?;
    let mut stream = TcpStream::connect_timeout(&sock, Duration::from_millis(600)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let request = format!("GET /health HTTP/1.0\r\nHost: {addr}\r\n\r\n");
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

/// Version reported by the daemon on `/health` (`{"name":"yume-daemon","version":"0.6.1",...}`).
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
                    return Ok(info);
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
        cmd.stdin(Stdio::null())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW | DETACHED_PROCESS: no console, survives the app closing.
            cmd.creation_flags(0x0800_0000 | 0x0000_0008);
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
                if fresh && healthy(&info.url) {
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
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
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
