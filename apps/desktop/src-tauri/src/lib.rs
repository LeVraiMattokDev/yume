use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::Manager;

/// Informations de connexion au daemon local, écrites par le daemon dans `~/.yume/daemon.json`.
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

/// Le daemon répond-il sur `/health` ? (HTTP minimal, sans dépendance réseau supplémentaire)
fn healthy(url: &str) -> bool {
    let Some(addr) = host_port(url) else { return false };
    let Some(sock) = addr.to_socket_addrs().ok().and_then(|mut a| a.next()) else { return false };
    let Ok(mut stream) = TcpStream::connect_timeout(&sock, Duration::from_millis(600)) else { return false };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let request = format!("GET /health HTTP/1.0\r\nHost: {addr}\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut buf = String::new();
    let _ = stream.read_to_string(&mut buf);
    buf.starts_with("HTTP/1.") && buf.contains(" 200 ") && buf.contains("yume-daemon")
}

/// Lu par l'UI au démarrage pour se connecter au daemon local sans saisie.
/// Renvoie `None` si le daemon n'a jamais été lancé sur cette machine.
#[tauri::command]
fn local_daemon_info() -> Option<DaemonConnection> {
    read_connection()
}

/// Commande de lancement du daemon, par ordre de priorité :
/// 1. `YUME_DAEMON_COMMAND` (ex. « node /opt/yume/yume-daemon.mjs ») ;
/// 2. le daemon embarqué dans les ressources de l'app (`node daemon/yume-daemon.mjs`) ;
/// 3. en développement, le dépôt lui-même (`pnpm --filter @yume/daemon start`).
fn daemon_command(app: &tauri::AppHandle) -> Option<(Command, String)> {
    if let Ok(custom) = std::env::var("YUME_DAEMON_COMMAND") {
        let mut parts = custom.split_whitespace();
        let program = parts.next()?.to_string();
        let mut cmd = Command::new(&program);
        cmd.args(parts);
        return Some((cmd, custom));
    }
    if let Ok(dir) = app.path().resource_dir() {
        let script = dir.join("daemon").join("yume-daemon.mjs");
        if script.exists() {
            let mut cmd = Command::new(if cfg!(windows) { "node.exe" } else { "node" });
            cmd.arg(&script).current_dir(dir.join("daemon"));
            return Some((cmd, format!("node {}", script.display())));
        }
    }
    if cfg!(debug_assertions) {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
        if repo.join("packages/daemon/package.json").exists() {
            let mut cmd = Command::new(if cfg!(windows) { "pnpm.cmd" } else { "pnpm" });
            cmd.args(["--filter", "@yume/daemon", "start"]).current_dir(repo);
            return Some((cmd, "pnpm --filter @yume/daemon start".into()));
        }
    }
    None
}

/// Garantit qu'un daemon local répond : réutilise celui qui tourne, sinon le lance en arrière-plan
/// (journal dans `~/.yume/daemon.log`) et attend qu'il soit prêt.
#[tauri::command]
async fn ensure_local_daemon(app: tauri::AppHandle) -> Result<DaemonConnection, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(info) = read_connection() {
            if healthy(&info.url) {
                return Ok(info);
            }
        }
        let dir = data_dir().ok_or("Dossier personnel introuvable")?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let (mut cmd, label) = daemon_command(&app)
            .ok_or("Aucun daemon embarqué : lance « yume-daemon » à la main ou définis YUME_DAEMON_COMMAND.")?;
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
            // CREATE_NO_WINDOW | DETACHED_PROCESS : pas de console, survit à la fermeture de l'app.
            cmd.creation_flags(0x0800_0000 | 0x0000_0008);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        cmd.spawn().map_err(|e| format!("Impossible de lancer le daemon ({label}) : {e}"))?;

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
            "Le daemon local ne répond pas après 15 s ({label}). Journal : {}",
            dir.join("daemon.log").display()
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![local_daemon_info, ensure_local_daemon])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Yume");
}
