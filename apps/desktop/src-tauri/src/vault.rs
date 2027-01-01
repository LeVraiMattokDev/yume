//! Cross-platform master-key store for the local vault.
//!
//! Windows keeps DPAPI (CurrentUser). Linux uses the Secret Service (GNOME Keyring,
//! KWallet, or another provider). Headless and CI sessions can fall back to a file
//! readable only by the vault account. The key itself is never logged.

use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

/// 32-byte vault master key. Callers must not print or log the bytes.
pub type MasterKey = [u8; 32];

/// OS-backed (or fallback) storage for the vault master key.
pub trait MasterKeyStore {
    fn name(&self) -> &'static str;
    fn load(&self) -> Result<Option<MasterKey>, String>;
    fn create(&self) -> Result<MasterKey, String>;
}

/// True when the vault already holds a key file or encrypted grants.
pub fn vault_has_data(dir: &Path) -> bool {
    ["grants.sqlite", "master.key", "master.dpapi"]
        .iter()
        .any(|name| dir.join(name).is_file())
}

fn refuse_new_key(dir: &Path) -> Result<(), String> {
    if vault_has_data(dir) {
        Err("Vault data already exists and the master key could not be read. Refusing to create a new key.".into())
    } else {
        Ok(())
    }
}

/// Restrict a vault directory to the current account.
pub fn lock_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
            let path = entry.map_err(|e| e.to_string())?.path();
            if path.is_file() {
                fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

fn random_key() -> Result<MasterKey, String> {
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).map_err(|e| e.to_string())?;
    Ok(key)
}

fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path).map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    Ok(())
}

/// File fallback for headless Linux, CI, and self-tests. Mode 0600 on Unix.
pub struct FileStore {
    path: PathBuf,
}

impl FileStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }
}

impl MasterKeyStore for FileStore {
    fn name(&self) -> &'static str {
        "file"
    }

    fn load(&self) -> Result<Option<MasterKey>, String> {
        if !self.path.is_file() {
            return Ok(None);
        }
        let mut buf = Vec::new();
        fs::File::open(&self.path)
            .and_then(|mut f| f.read_to_end(&mut buf))
            .map_err(|e| e.to_string())?;
        if buf.len() != 32 {
            return Err("Vault master key file is unreadable.".into());
        }
        let mut key = [0u8; 32];
        key.copy_from_slice(&buf);
        buf.fill(0);
        Ok(Some(key))
    }

    fn create(&self) -> Result<MasterKey, String> {
        if let Some(parent) = self.path.parent() {
            lock_dir(parent)?;
            refuse_new_key(parent)?;
        }
        if self.path.is_file() {
            return Err("Vault master key file already exists.".into());
        }
        let key = random_key()?;
        write_private(&self.path, &key)?;
        Ok(key)
    }
}

/// Linux Secret Service (GNOME Keyring, KWallet).
#[cfg(target_os = "linux")]
pub struct SecretServiceStore {
    service: String,
    account: String,
}

#[cfg(target_os = "linux")]
impl SecretServiceStore {
    pub fn new() -> Self {
        Self {
            service: "ch.mattok.yume.vault".into(),
            account: "master".into(),
        }
    }
}

#[cfg(target_os = "linux")]
impl MasterKeyStore for SecretServiceStore {
    fn name(&self) -> &'static str {
        "secret-service"
    }

    fn load(&self) -> Result<Option<MasterKey>, String> {
        let entry = keyring::Entry::new(&self.service, &self.account).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(hex) => Ok(Some(decode_hex_key(&hex)?)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(format!("Secret Service unavailable: {err}")),
        }
    }

    fn create(&self) -> Result<MasterKey, String> {
        let entry = keyring::Entry::new(&self.service, &self.account).map_err(|e| e.to_string())?;
        let key = random_key()?;
        entry.set_password(&hex::encode(key)).map_err(|e| e.to_string())?;
        Ok(key)
    }
}

/// Windows DPAPI, CurrentUser scope. Matches the PowerShell vault.
#[cfg(windows)]
pub struct DpapiStore {
    path: PathBuf,
}

#[cfg(windows)]
impl DpapiStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }
}

#[cfg(windows)]
impl MasterKeyStore for DpapiStore {
    fn name(&self) -> &'static str {
        "dpapi"
    }

    fn load(&self) -> Result<Option<MasterKey>, String> {
        if !self.path.is_file() {
            return Ok(None);
        }
        let blob = fs::read(&self.path).map_err(|e| e.to_string())?;
        Ok(Some(dpapi_unprotect(&blob)?))
    }

    fn create(&self) -> Result<MasterKey, String> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            refuse_new_key(parent)?;
        }
        if self.path.is_file() {
            return Err("DPAPI master key file already exists.".into());
        }
        let key = random_key()?;
        let blob = dpapi_protect(&key)?;
        write_private(&self.path, &blob)?;
        Ok(key)
    }
}

#[cfg(windows)]
fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    unsafe {
        let input = CRYPT_INTEGER_BLOB {
            cbData: plain.len() as u32,
            pbData: plain.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = CryptProtectData(
            &input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        );
        if ok == 0 {
            return Err("DPAPI protect failed.".into());
        }
        let blob = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData as _);
        Ok(blob)
    }
}

#[cfg(windows)]
fn dpapi_unprotect(blob: &[u8]) -> Result<MasterKey, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    unsafe {
        let input = CRYPT_INTEGER_BLOB {
            cbData: blob.len() as u32,
            pbData: blob.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let ok = CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        );
        if ok == 0 {
            return Err("DPAPI unprotect failed.".into());
        }
        if output.cbData != 32 {
            LocalFree(output.pbData as _);
            return Err("DPAPI master key has the wrong length.".into());
        }
        let mut key = [0u8; 32];
        std::ptr::copy_nonoverlapping(output.pbData, key.as_mut_ptr(), 32);
        std::ptr::write_bytes(output.pbData, 0, 32);
        LocalFree(output.pbData as _);
        Ok(key)
    }
}

fn decode_hex_key(hex_key: &str) -> Result<MasterKey, String> {
    let bytes = hex::decode(hex_key.trim()).map_err(|_| "Secret Service master key is unreadable.".to_string())?;
    if bytes.len() != 32 {
        return Err("Secret Service master key has the wrong length.".into());
    }
    let mut key = [0u8; 32];
    key.copy_from_slice(&bytes);
    Ok(key)
}

/// File fallback is on only when the environment value is exactly `1`.
pub fn file_fallback_enabled(value: Option<&str>) -> bool {
    value == Some("1")
}

fn warn_file_fallback() {
    eprintln!("Warning: Secret Service is unavailable. Using a 0600 file store for the vault master key.");
}

/// Load the existing master key, or create one only when the vault has no data yet.
pub fn load_or_create_key(store: &dyn MasterKeyStore, vault_dir: &Path) -> Result<MasterKey, String> {
    match store.load()? {
        Some(key) => Ok(key),
        None => {
            refuse_new_key(vault_dir)?;
            store.create()
        }
    }
}

/// Pick the store for this platform. `file_fallback` is for self-tests and headless CI.
pub fn open_store(vault_dir: &Path, file_fallback: bool) -> Result<Box<dyn MasterKeyStore>, String> {
    lock_dir(vault_dir)?;
    #[cfg(windows)]
    {
        if file_fallback {
            warn_file_fallback();
            return Ok(Box::new(FileStore::new(vault_dir.join("master.key"))));
        }
        return Ok(Box::new(DpapiStore::new(vault_dir.join("master.dpapi"))));
    }
    #[cfg(target_os = "linux")]
    {
        if file_fallback {
            warn_file_fallback();
            return Ok(Box::new(FileStore::new(vault_dir.join("master.key"))));
        }
        Ok(Box::new(SecretServiceStore::new()))
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = file_fallback;
        warn_file_fallback();
        Ok(Box::new(FileStore::new(vault_dir.join("master.key"))))
    }
}

/// CLI used by the Linux vault launcher. Prints the master key as base64 on stdout.
pub fn vault_key_main() {
    let mut args = std::env::args().skip(1);
    let mut dir = None;
    let mut file_fallback = file_fallback_enabled(std::env::var("YUME_VAULT_FILE_FALLBACK").ok().as_deref());
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--dir" => dir = args.next().map(PathBuf::from),
            "--file-fallback" => file_fallback = true,
            other => {
                eprintln!("Unknown argument: {other}");
                std::process::exit(2);
            }
        }
    }
    let Some(dir) = dir else {
        eprintln!("Usage: yume-vault-key --dir <vault-dir> [--file-fallback]");
        std::process::exit(2);
    };
    match open_store(&dir, file_fallback).and_then(|store| {
        let name = store.name();
        load_or_create_key(store.as_ref(), &dir).map(|key| (name, key))
    }) {
        Ok((backend, mut key)) => {
            eprintln!("backend={backend}");
            println!("{}", base64_encode(&key));
            key.fill(0);
        }
        Err(err) => {
            eprintln!("{err}");
            std::process::exit(1);
        }
    }
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i];
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] } else { 0 };
        let b2 = if i + 2 < bytes.len() { bytes[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < bytes.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < bytes.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir() -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("yume-vault-test-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn file_store_round_trip() {
        let dir = temp_dir();
        let store = FileStore::new(dir.join("master.key"));
        let first = load_or_create_key(&store, &dir).unwrap();
        let second = load_or_create_key(&store, &dir).unwrap();
        assert_eq!(first, second);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn refuses_new_key_when_grants_exist() {
        let dir = temp_dir();
        fs::write(dir.join("grants.sqlite"), b"existing").unwrap();
        let store = FileStore::new(dir.join("master.key"));
        let err = load_or_create_key(&store, &dir).unwrap_err();
        assert!(err.contains("Refusing to create a new key"));
        assert!(!dir.join("master.key").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn base64_of_zeros() {
        assert_eq!(base64_encode(&[0u8; 32]), "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
    }

    #[test]
    fn file_fallback_requires_exact_one() {
        assert!(!file_fallback_enabled(None));
        assert!(!file_fallback_enabled(Some("")));
        assert!(!file_fallback_enabled(Some("0")));
        assert!(!file_fallback_enabled(Some("false")));
        assert!(!file_fallback_enabled(Some("true")));
        assert!(file_fallback_enabled(Some("1")));
    }

    struct FailingStore;

    impl MasterKeyStore for FailingStore {
        fn name(&self) -> &'static str {
            "failing"
        }
        fn load(&self) -> Result<Option<MasterKey>, String> {
            Err("Secret Service unavailable".into())
        }
        fn create(&self) -> Result<MasterKey, String> {
            panic!("create must not run after a keyring load error");
        }
    }

    #[test]
    fn load_error_never_creates_a_key() {
        let dir = temp_dir();
        let err = load_or_create_key(&FailingStore, &dir).unwrap_err();
        assert!(err.contains("Secret Service unavailable"));
        assert!(!dir.join("master.key").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
