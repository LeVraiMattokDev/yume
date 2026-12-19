import type { ConnectionTarget } from "./daemon-client.ts";

const STORAGE_KEY = "yume.connection";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

/** Dernière erreur de lancement automatique du daemon (app Tauri), affichée par l'écran de connexion. */
export let lastLaunchError: string | null = null;

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * Trouve le daemon à joindre, par ordre de priorité :
 * 1. Connexion enregistrée par l'utilisateur (daemon distant sur VPS, ou local personnalisé).
 * 2. App Tauri : le shell Rust réutilise le daemon local (~/.yume/daemon.json) ou le lance s'il ne répond pas.
 * 3. Dev navigateur : le serveur Vite sert ce même fichier.
 */
export async function resolveConnection(): Promise<ConnectionTarget | null> {
  const saved = loadSavedConnection();
  if (saved) return saved;

  if (isTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const info = await invoke<ConnectionTarget>("ensure_local_daemon");
      if (info?.url && info.token) return info;
    } catch (err) {
      // Daemon introuvable ou injoignable : l'écran de connexion prend le relais (et affiche pourquoi).
      lastLaunchError = String(err);
    }
    return null;
  }

  try {
    const res = await fetch("/__yume/daemon.json", { cache: "no-store" });
    if (res.ok) {
      const info = (await res.json()) as Partial<ConnectionTarget>;
      if (info.url && info.token) return { url: info.url, token: info.token };
    }
  } catch {
    // pas de serveur de dev
  }
  return null;
}

export function loadSavedConnection(): ConnectionTarget | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ConnectionTarget>;
    return v.url && v.token ? { url: v.url, token: v.token } : null;
  } catch {
    return null;
  }
}

export function saveConnection(target: ConnectionTarget | null) {
  try {
    if (target) localStorage.setItem(STORAGE_KEY, JSON.stringify(target));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // stockage indisponible : la connexion reste valable pour cette session
  }
}
