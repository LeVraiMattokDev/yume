import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/** Preferences and what is not secret. Unreadable: as if there was nothing. */
export async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(`yume.${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown) {
  AsyncStorage.setItem(`yume.${key}`, JSON.stringify(value)).catch(() => {});
}

let saving: Promise<boolean> | undefined;

/** A slow autosave must never replace a newer request id or restore an accepted message. */
export function writeDrafts(snapshot: unknown): Promise<boolean> {
  const write = async () => {
    try {
      await AsyncStorage.setItem("yume.drafts", JSON.stringify(snapshot));
      return true;
    } catch {
      return false;
    }
  };
  const result = saving ? saving.then(write) : write();
  saving = result;
  void result.then(() => {
    if (saving === result) saving = undefined;
  });
  return result;
}

export function forgetJson(key: string) {
  return AsyncStorage.removeItem(`yume.${key}`).catch(() => {});
}

/** Keys live in the keychain (iOS) or behind the keystore (Android), and never leave this phone in a backup. */
const SECURE = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const tokenKey = (computerId: string) => `yume.key.${computerId}`;
/** SecureStore has no web implementation: a preview keeps the key next to the other saved data. */
const nativeSecure = Platform.OS === "ios" || Platform.OS === "android";

export const readToken = (computerId: string) =>
  nativeSecure ? SecureStore.getItemAsync(tokenKey(computerId), SECURE).catch(() => null) : AsyncStorage.getItem(tokenKey(computerId));
export const writeToken = (computerId: string, token: string) =>
  nativeSecure ? SecureStore.setItemAsync(tokenKey(computerId), token, SECURE) : AsyncStorage.setItem(tokenKey(computerId), token);
export const forgetToken = (computerId: string) =>
  nativeSecure ? SecureStore.deleteItemAsync(tokenKey(computerId), SECURE).catch(() => {}) : AsyncStorage.removeItem(tokenKey(computerId)).catch(() => {});
