//! Dictation: speech to text on this machine, with whisper.cpp. Nothing leaves the computer.
//!
//! The UI records the microphone and sends 16 kHz mono samples (f32, little endian) as the raw
//! body of `dictation_transcribe`. The model is a quantized Whisper file from the whisper.cpp
//! repository on Hugging Face, downloaded once into the app's data folder and checked against the
//! SHA-256 the repository publishes. It stays loaded in memory after the first use.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager, State};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

/// Models offered: id, file in the repository, size shown before download (MB).
const MODELS: &[(&str, &str, u32)] = &[("base", "ggml-base-q5_1.bin", 57), ("small", "ggml-small-q5_1.bin", 181)];
const REPO: &str = "https://huggingface.co/ggerganov/whisper.cpp";

#[derive(Default)]
pub struct Dictation {
    /// Loaded model and its id: loading takes a moment, so it is kept.
    loaded: Mutex<Option<(String, Arc<WhisperContext>)>>,
    /// Model being downloaded, so two clicks never download it twice.
    downloading: Mutex<Option<String>>,
}

#[derive(Serialize)]
pub struct ModelInfo {
    id: &'static str,
    megabytes: u32,
    installed: bool,
}

#[derive(Serialize, Clone)]
struct Progress {
    model: String,
    received: u64,
    total: u64,
}

fn file_of(model: &str) -> Result<&'static str, String> {
    MODELS
        .iter()
        .find(|(id, _, _)| *id == model)
        .map(|(_, file, _)| *file)
        .ok_or_else(|| format!("Unknown model: {model}"))
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("whisper"))
}

/// Models and whether each one is on disk.
#[tauri::command]
pub fn dictation_models(app: AppHandle) -> Result<Vec<ModelInfo>, String> {
    let dir = models_dir(&app)?;
    Ok(MODELS
        .iter()
        .map(|(id, file, megabytes)| ModelInfo { id, megabytes: *megabytes, installed: dir.join(file).is_file() })
        .collect())
}

/// Downloads a model, with `dictation-progress` events, then checks its SHA-256.
#[tauri::command]
pub async fn dictation_download(app: AppHandle, state: State<'_, Dictation>, model: String) -> Result<(), String> {
    // No point downloading a model this processor cannot run.
    if !cpu_supported() {
        return Err(CPU_TOO_OLD.into());
    }
    let file = file_of(&model)?;
    {
        let mut busy = state.downloading.lock().map_err(|e| e.to_string())?;
        if busy.is_some() {
            return Err("A model is already downloading".into());
        }
        *busy = Some(model.clone());
    }
    let result = download(&app, &model, file).await;
    if let Ok(mut busy) = state.downloading.lock() {
        *busy = None;
    }
    result
}

async fn download(app: &AppHandle, model: &str, file: &str) -> Result<(), String> {
    // The same TLS provider as the updater (ring), installed once for the whole app.
    #[allow(deprecated)]
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("Yume/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;

    // The checksum the repository publishes for this file (Git LFS object id).
    let listing: serde_json::Value = serde_json::from_slice(
        &client
            .get("https://huggingface.co/api/models/ggerganov/whisper.cpp/tree/main")
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("Could not reach Hugging Face: {e}"))?
            .bytes()
            .await
            .map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let entry = listing
        .as_array()
        .and_then(|files| files.iter().find(|f| f["path"] == file))
        .ok_or("The model is not listed on Hugging Face")?;
    let expected = entry["lfs"]["oid"].as_str().ok_or("No checksum published for the model")?.to_string();

    let dir = models_dir(app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let part = dir.join(format!("{file}.part"));
    let mut response = client
        .get(format!("{REPO}/resolve/main/{file}"))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Download failed: {e}"))?;
    let total = response.content_length().unwrap_or(0);
    let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut received = 0u64;
    let mut last = Instant::now();
    loop {
        let chunk = match response.chunk().await {
            Ok(Some(chunk)) => chunk,
            Ok(None) => break,
            Err(e) => {
                let _ = std::fs::remove_file(&part);
                return Err(format!("Download failed: {e}"));
            }
        };
        hasher.update(&chunk);
        out.write_all(&chunk).map_err(|e| e.to_string())?;
        received += chunk.len() as u64;
        if last.elapsed().as_millis() > 150 {
            last = Instant::now();
            let _ = app.emit("dictation-progress", Progress { model: model.into(), received, total });
        }
    }
    drop(out);
    if hex::encode(hasher.finalize()) != expected {
        let _ = std::fs::remove_file(&part);
        return Err("The downloaded model is damaged (checksum mismatch). Try again.".into());
    }
    std::fs::rename(&part, dir.join(file)).map_err(|e| e.to_string())?;
    let _ = app.emit("dictation-progress", Progress { model: model.into(), received, total: received });
    Ok(())
}

/// Deletes a downloaded model.
#[tauri::command]
pub fn dictation_remove(app: AppHandle, state: State<'_, Dictation>, model: String) -> Result<(), String> {
    let file = file_of(&model)?;
    if let Ok(mut loaded) = state.loaded.lock() {
        if loaded.as_ref().is_some_and(|(id, _)| *id == model) {
            *loaded = None;
        }
    }
    let path = models_dir(&app)?.join(file);
    if path.exists() {
        std::fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Text spoken in the samples (raw body: f32 little endian, 16 kHz mono). Header `x-model`.
#[tauri::command]
pub async fn dictation_transcribe(app: AppHandle, state: State<'_, Dictation>, request: Request<'_>) -> Result<String, String> {
    let model = request
        .headers()
        .get("x-model")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("base")
        .to_string();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected raw audio".into());
    };
    let samples: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    // Under a quarter of a second there is nothing to hear.
    if samples.len() < 4_000 {
        return Ok(String::new());
    }

    let ctx = context(&app, &state, &model)?;
    tauri::async_runtime::spawn_blocking(move || transcribe(&ctx, &samples))
        .await
        .map_err(|e| e.to_string())?
}

/// Release builds run whisper.cpp with AVX2, FMA and F16C: an older processor would crash on them.
fn cpu_supported() -> bool {
    #[cfg(target_arch = "x86_64")]
    {
        std::arch::is_x86_feature_detected!("avx2") && std::arch::is_x86_feature_detected!("fma") && std::arch::is_x86_feature_detected!("f16c")
    }
    #[cfg(not(target_arch = "x86_64"))]
    {
        true
    }
}

const CPU_TOO_OLD: &str = "This processor is too old for dictation (it needs AVX2)";

/// The model, loaded once and kept for the next dictations.
fn context(app: &AppHandle, state: &Dictation, model: &str) -> Result<Arc<WhisperContext>, String> {
    if !cpu_supported() {
        return Err(CPU_TOO_OLD.into());
    }
    let mut loaded = state.loaded.lock().map_err(|e| e.to_string())?;
    if let Some((id, ctx)) = loaded.as_ref() {
        if id == model {
            return Ok(ctx.clone());
        }
    }
    let path = models_dir(app)?.join(file_of(model)?);
    if !path.is_file() {
        return Err("The dictation model is not downloaded yet".into());
    }
    let ctx = Arc::new(WhisperContext::new_with_params(&path, WhisperContextParameters::default()).map_err(|e| e.to_string())?);
    *loaded = Some((model.to_string(), ctx.clone()));
    Ok(ctx)
}

fn transcribe(ctx: &WhisperContext, samples: &[f32]) -> Result<String, String> {
    let mut state = ctx.create_state().map_err(|e| e.to_string())?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    // The spoken language is detected: people dictate in English with a French interface, and back.
    params.set_language(Some("auto"));
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(1, 8);
    params.set_n_threads(threads as i32);
    params.set_translate(false);
    params.set_no_context(true);
    params.set_suppress_blank(true);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    state.full(params, samples).map_err(|e| e.to_string())?;
    let text = state
        .as_iter()
        .filter_map(|segment| segment.to_str_lossy().ok().map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty() && !is_noise(s))
        .collect::<Vec<_>>()
        .join(" ");
    Ok(text)
}

/// Whisper writes these for silence or music: never worth inserting.
fn is_noise(segment: &str) -> bool {
    let s = segment
        .trim_matches(|c: char| c.is_whitespace() || matches!(c, '[' | ']' | '(' | ')' | '*'))
        .to_lowercase();
    matches!(s.as_str(), "blank_audio" | "silence" | "music" | "musique" | "inaudible" | "no speech")
}

/// Linux: WebKitGTK keeps the microphone off unless the app turns media streams on, and asks the
/// app about each request. Yume asks for the microphone only when the user starts a dictation.
#[cfg(target_os = "linux")]
pub fn allow_microphone(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebViewExt};
        use webkit2gtk::glib::object::Cast;
        let view = webview.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_media_stream(true);
        }
        view.connect_permission_request(|_, request| {
            match request.downcast_ref::<UserMediaPermissionRequest>() {
                Some(media) if media.is_for_audio_device() && !media.is_for_video_device() => {
                    request.allow();
                    true
                }
                _ => false,
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn silence_markers_are_noise() {
        assert!(is_noise("[BLANK_AUDIO]"));
        assert!(is_noise("(music)"));
        assert!(is_noise(" *silence* "));
        assert!(!is_noise("Fix the login bug"));
    }

    /// Real model on a real recording: `YUME_WHISPER_MODEL=<ggml file> YUME_WHISPER_WAV=<16 kHz mono
    /// 16 bit wav> cargo test transcribes -- --ignored`.
    #[test]
    #[ignore]
    fn transcribes_a_recording() {
        let model = std::env::var("YUME_WHISPER_MODEL").expect("YUME_WHISPER_MODEL");
        let wav = std::fs::read(std::env::var("YUME_WHISPER_WAV").expect("YUME_WHISPER_WAV")).unwrap();
        // 44 byte header, then 16 bit samples.
        let samples: Vec<f32> = wav[44..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).collect();
        let ctx = WhisperContext::new_with_params(&model, WhisperContextParameters::default()).unwrap();
        let text = transcribe(&ctx, &samples).unwrap();
        println!("{text}");
        assert!(text.to_lowercase().contains("ask not what your country can do for you"), "{text}");
    }
}
