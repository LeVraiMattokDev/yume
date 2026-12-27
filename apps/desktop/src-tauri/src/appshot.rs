//! AppShot: a picture of the whole screen, taken on a key chord (Left Shift + Right Shift by
//! default) from any app, then handed to Yume's composer.
//!
//! The chord is read by polling the keyboard state every 40 ms, because global shortcut APIs do not
//! accept a chord made of modifiers alone. Keys are named like `KeyboardEvent.code` in the UI
//! ("ShiftLeft", "KeyS", "F9"), so the Settings recorder can send them as they come.
//! - Windows: `GetAsyncKeyState`. macOS: `CGEventSourceKeyState`. Linux: `XQueryKeymap` on X11.
//!   On Wayland no app can read the keyboard globally: the chord is unavailable, the command
//!   palette still takes an AppShot.
//! - Capture: xcap on Windows and macOS (the monitor under the pointer), the desktop's screenshot
//!   portal on Linux (works on X11 and Wayland, no system library needed at build time).

use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct AppShot {
    /// Chord to watch; empty: off.
    keys: Mutex<Vec<String>>,
    /// Last picture taken by the chord, waiting for the UI (PNG).
    last: Mutex<Option<Vec<u8>>>,
}

/// Starts the chord watcher. Called once at startup.
pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        let mut keyboard = keyboard::Keyboard::open();
        let mut was_down = false;
        loop {
            thread::sleep(Duration::from_millis(40));
            let keys = app.state::<AppShot>().keys.lock().map(|k| k.clone()).unwrap_or_default();
            let Some(kb) = keyboard.as_mut() else {
                thread::sleep(Duration::from_secs(2));
                keyboard = keyboard::Keyboard::open();
                continue;
            };
            let down = !keys.is_empty() && keys.iter().all(|k| kb.is_down(k));
            if down && !was_down {
                let app = app.clone();
                thread::spawn(move || on_chord(&app));
            }
            was_down = down;
        }
    });
}

/// Chord pressed: picture first (Yume may be behind), then Yume comes forward with it.
fn on_chord(app: &AppHandle) {
    let shot = capture(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    match shot {
        Ok(png) => {
            if let Ok(mut last) = app.state::<AppShot>().last.lock() {
                *last = Some(png);
            }
            let _ = app.emit("appshot", ());
        }
        Err(error) => {
            let _ = app.emit("appshot-error", error);
        }
    }
}

/// Sets the chord to watch (empty: off). Returns whether this machine can watch it.
#[tauri::command]
pub fn appshot_set_keys(state: State<'_, AppShot>, keys: Vec<String>) -> bool {
    let usable = keyboard::supported() && keys.iter().all(|k| keyboard::known(k));
    if let Ok(mut current) = state.keys.lock() {
        *current = if usable { keys } else { Vec::new() };
    }
    usable
}

/// The picture the chord just took (PNG bytes), once.
#[tauri::command]
pub fn appshot_take(state: State<'_, AppShot>) -> Result<Response, String> {
    let png = state.last.lock().map_err(|e| e.to_string())?.take();
    png.map(Response::new).ok_or_else(|| "No AppShot waiting".into())
}

/// AppShot from inside Yume (command palette): Yume steps aside for the picture, then comes back.
#[tauri::command]
pub async fn appshot_capture(app: AppHandle) -> Result<Response, String> {
    let window = app.get_webview_window("main");
    if let Some(w) = &window {
        let _ = w.hide();
    }
    // Long enough for the window manager to take Yume off the screen.
    tokio_sleep(Duration::from_millis(350)).await;
    let handle = app.clone();
    let shot = tauri::async_runtime::spawn_blocking(move || capture(&handle))
        .await
        .map_err(|e| e.to_string())?;
    if let Some(w) = &window {
        let _ = w.show();
        let _ = w.set_focus();
    }
    shot.map(Response::new)
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || thread::sleep(d)).await;
}

/* Capture --------------------------------------------------------------------------------- */

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn capture(app: &AppHandle) -> Result<Vec<u8>, String> {
    use xcap::image::ImageFormat;
    use xcap::Monitor;
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| Monitor::from_point(p.x as i32, p.y as i32).ok())
        .or_else(|| {
            let all = Monitor::all().ok()?;
            let primary = all.iter().position(|m| m.is_primary().unwrap_or(false)).unwrap_or(0);
            all.into_iter().nth(primary)
        })
        .ok_or("No screen found")?;
    let image = monitor.capture_image().map_err(|e| {
        if cfg!(target_os = "macos") {
            format!("Screen capture refused ({e}). Allow Yume in System Settings > Privacy & Security > Screen Recording.")
        } else {
            e.to_string()
        }
    })?;
    let mut png = std::io::Cursor::new(Vec::new());
    image.write_to(&mut png, ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(png.into_inner())
}

#[cfg(target_os = "linux")]
fn capture(_app: &AppHandle) -> Result<Vec<u8>, String> {
    use ashpd::desktop::screenshot::Screenshot;
    let path = tauri::async_runtime::block_on(async {
        let shot = Screenshot::request()
            .interactive(false)
            .modal(false)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .response()
            .map_err(|e| format!("Screenshot refused: {e}"))?;
        tauri::Url::parse(shot.uri().as_str())
            .ok()
            .and_then(|url| url.to_file_path().ok())
            .ok_or("The screenshot is not a local file".to_string())
    })?;
    let png = std::fs::read(&path).map_err(|e| e.to_string())?;
    // The portal saved it for us alone (often in Pictures): it lives on in the thread instead.
    let _ = std::fs::remove_file(&path);
    Ok(png)
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn capture(_app: &AppHandle) -> Result<Vec<u8>, String> {
    Err("AppShot is not available on this system".into())
}

/* Keyboard state -------------------------------------------------------------------------- */

#[cfg(target_os = "windows")]
mod keyboard {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

    pub struct Keyboard;

    impl Keyboard {
        pub fn open() -> Option<Self> {
            Some(Keyboard)
        }
        pub fn is_down(&mut self, key: &str) -> bool {
            code(key).is_some_and(|vk| unsafe { GetAsyncKeyState(vk) } as u16 & 0x8000 != 0)
        }
    }

    pub fn supported() -> bool {
        true
    }

    pub fn known(key: &str) -> bool {
        code(key).is_some()
    }

    fn code(key: &str) -> Option<i32> {
        Some(match key {
            "ShiftLeft" => 0xA0,
            "ShiftRight" => 0xA1,
            "ControlLeft" => 0xA2,
            "ControlRight" => 0xA3,
            "AltLeft" => 0xA4,
            "AltRight" => 0xA5,
            "MetaLeft" => 0x5B,
            "MetaRight" => 0x5C,
            "Space" => 0x20,
            _ => return super::common_code(key, 0x41, 0x30, 0x70),
        })
    }
}

#[cfg(target_os = "macos")]
mod keyboard {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
    }
    /// kCGEventSourceStateCombinedSessionState
    const COMBINED: i32 = 0;

    pub struct Keyboard;

    impl Keyboard {
        pub fn open() -> Option<Self> {
            Some(Keyboard)
        }
        pub fn is_down(&mut self, key: &str) -> bool {
            code(key).is_some_and(|k| unsafe { CGEventSourceKeyState(COMBINED, k) })
        }
    }

    pub fn supported() -> bool {
        true
    }

    pub fn known(key: &str) -> bool {
        code(key).is_some()
    }

    /// Virtual key codes of the ANSI layout (Carbon `kVK_*`).
    fn code(key: &str) -> Option<u16> {
        const LETTERS: [u16; 26] = [
            0x00, 0x0B, 0x08, 0x02, 0x0E, 0x03, 0x05, 0x04, 0x22, 0x26, 0x28, 0x25, 0x2E, 0x2D, 0x1F, 0x23, 0x0C, 0x0F, 0x01, 0x11, 0x20, 0x09,
            0x0D, 0x07, 0x10, 0x06,
        ];
        const DIGITS: [u16; 10] = [0x1D, 0x12, 0x13, 0x14, 0x15, 0x17, 0x16, 0x1A, 0x1C, 0x19];
        const FKEYS: [u16; 12] = [0x7A, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6D, 0x67, 0x6F];
        Some(match key {
            "ShiftLeft" => 0x38,
            "ShiftRight" => 0x3C,
            "ControlLeft" => 0x3B,
            "ControlRight" => 0x3E,
            "AltLeft" => 0x3A,
            "AltRight" => 0x3D,
            "MetaLeft" => 0x37,
            "MetaRight" => 0x36,
            "Space" => 0x31,
            _ => {
                let i = super::common_index(key)?;
                match i {
                    super::Index::Letter(n) => LETTERS[n],
                    super::Index::Digit(n) => DIGITS[n],
                    super::Index::F(n) => FKEYS[n],
                }
            }
        })
    }
}

#[cfg(target_os = "linux")]
mod keyboard {
    use std::os::raw::c_char;
    use x11_dl::xlib::{Display, Xlib};

    /// X11 connection, opened at runtime (no link-time dependency on libX11).
    pub struct Keyboard {
        xlib: Xlib,
        display: *mut Display,
    }

    // The display is only used from the watcher thread.
    unsafe impl Send for Keyboard {}

    impl Keyboard {
        pub fn open() -> Option<Self> {
            if !supported() {
                return None;
            }
            let xlib = Xlib::open().ok()?;
            let display = unsafe { (xlib.XOpenDisplay)(std::ptr::null()) };
            (!display.is_null()).then_some(Keyboard { xlib, display })
        }

        pub fn is_down(&mut self, key: &str) -> bool {
            let Some(sym) = keysym(key) else { return false };
            let mut map = [0 as c_char; 32];
            unsafe {
                let code = (self.xlib.XKeysymToKeycode)(self.display, sym) as usize;
                (self.xlib.XQueryKeymap)(self.display, map.as_mut_ptr());
                code != 0 && (map[code / 8] as u8 >> (code % 8)) & 1 == 1
            }
        }
    }

    /// X11 session only: under Wayland, X11 sees keys only while one of its windows has the focus.
    pub fn supported() -> bool {
        std::env::var_os("WAYLAND_DISPLAY").is_none() && std::env::var_os("DISPLAY").is_some()
    }

    pub fn known(key: &str) -> bool {
        keysym(key).is_some()
    }

    fn keysym(key: &str) -> Option<u64> {
        Some(match key {
            "ShiftLeft" => 0xffe1,
            "ShiftRight" => 0xffe2,
            "ControlLeft" => 0xffe3,
            "ControlRight" => 0xffe4,
            "AltLeft" => 0xffe9,
            "AltRight" => 0xffea,
            "MetaLeft" => 0xffeb,
            "MetaRight" => 0xffec,
            "Space" => 0x20,
            _ => super::common_code(key, 0x61, 0x30, 0xffbe)? as u64,
        })
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
mod keyboard {
    pub struct Keyboard;
    impl Keyboard {
        pub fn open() -> Option<Self> {
            None
        }
        pub fn is_down(&mut self, _key: &str) -> bool {
            false
        }
    }
    pub fn supported() -> bool {
        false
    }
    pub fn known(_key: &str) -> bool {
        false
    }
}

#[allow(dead_code)]
enum Index {
    Letter(usize),
    Digit(usize),
    F(usize),
}

/// "KeyS" → letter 18, "Digit4" → digit 4, "F9" → function key 8.
#[allow(dead_code)]
fn common_index(key: &str) -> Option<Index> {
    if let Some(c) = key.strip_prefix("Key") {
        let b = *c.as_bytes().first()?;
        return (c.len() == 1 && b.is_ascii_uppercase()).then(|| Index::Letter((b - b'A') as usize));
    }
    if let Some(d) = key.strip_prefix("Digit") {
        let b = *d.as_bytes().first()?;
        return (d.len() == 1 && b.is_ascii_digit()).then(|| Index::Digit((b - b'0') as usize));
    }
    let n: usize = key.strip_prefix('F')?.parse().ok()?;
    (1..=12).contains(&n).then(|| Index::F(n - 1))
}

/// Codes laid out in runs (Windows virtual keys, X11 keysyms): first letter, first digit, F1.
#[allow(dead_code)]
fn common_code(key: &str, letter: i32, digit: i32, f1: i32) -> Option<i32> {
    Some(match common_index(key)? {
        Index::Letter(n) => letter + n as i32,
        Index::Digit(n) => digit + n as i32,
        Index::F(n) => f1 + n as i32,
    })
}
