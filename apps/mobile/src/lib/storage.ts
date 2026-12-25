import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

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

/** Keys live in the keychain (iOS) or behind the keystore (Android), and never leave this phone in a backup. */
const SECURE = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const tokenKey = (computerId: string) => `yume.key.${computerId}`;

export const readToken = (computerId: string) => SecureStore.getItemAsync(tokenKey(computerId), SECURE).catch(() => null);
export const writeToken = (computerId: string, token: string) => SecureStore.setItemAsync(tokenKey(computerId), token, SECURE);
export const forgetToken = (computerId: string) => SecureStore.deleteItemAsync(tokenKey(computerId), SECURE).catch(() => {});
