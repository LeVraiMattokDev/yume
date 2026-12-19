use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Informations de connexion au daemon local, écrites par le daemon dans `~/.yume/daemon.json`.
#[derive(Debug, Serialize, Deserialize)]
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

/// Lu par l'UI au démarrage pour se connecter au daemon local sans saisie.
/// Renvoie `None` si le daemon n'a jamais été lancé sur cette machine.
#[tauri::command]
fn local_daemon_info() -> Option<DaemonConnection> {
    let path = data_dir()?.join("daemon.json");
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![local_daemon_info])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Yume");
}
