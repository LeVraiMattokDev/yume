import { useSyncExternalStore } from "react";
import { en, type Messages } from "./en.ts";

/**
 * Interface languages. English is the source: every other file implements the `Messages` type,
 * so a missing or extra key fails the typecheck. To add a language: copy `fr.ts`, translate,
 * then add one line to LOCALES and LOADERS.
 */
export const LOCALES = [
  { id: "en", label: "English" },
  { id: "fr", label: "Français" },
  { id: "de", label: "Deutsch" },
  { id: "es", label: "Español" },
] as const satisfies readonly { id: string; label: string }[];

export type Locale = (typeof LOCALES)[number]["id"];
export type { Messages };

const LOADERS: Record<Exclude<Locale, "en">, () => Promise<Messages>> = {
  fr: () => import("./fr.ts").then((m) => m.fr),
  de: () => import("./de.ts").then((m) => m.de),
  es: () => import("./es.ts").then((m) => m.es),
};

const loaded = new Map<Locale, Messages>([["en", en]]);
const pending = new Map<Locale, Promise<void>>();

const STORAGE_KEY = "yume.locale";
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const notify = () => {
  for (const l of listeners) l();
};

function isLocale(value: unknown): value is Locale {
  return LOCALES.some((l) => l.id === value);
}

function readLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isLocale(stored) ? stored : "en";
  } catch {
    return "en";
  }
}

let current: Locale = readLocale();
applyDocumentLang(current);

function applyDocumentLang(locale: Locale) {
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

const getLocaleSnapshot = () => current;
const getMessagesSnapshot = (): Messages => loaded.get(current) ?? en;

export function getLocale(): Locale {
  return current;
}

/** Ensures the messages for `locale` are loaded into memory. */
export function ensureLocale(locale: Locale = current): Promise<void> {
  if (loaded.has(locale)) return Promise.resolve();
  const existing = pending.get(locale);
  if (existing) return existing;
  const task = LOADERS[locale as Exclude<Locale, "en">]()
    .then((messages) => {
      loaded.set(locale, messages);
      if (locale === current) notify();
    })
    .finally(() => {
      pending.delete(locale);
    });
  pending.set(locale, task);
  return task;
}

export function setLocale(locale: Locale): Promise<void> {
  if (locale === current) return ensureLocale(locale);
  current = locale;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // storage unavailable: language not remembered
  }
  applyDocumentLang(locale);
  if (loaded.has(locale)) {
    notify();
    return Promise.resolve();
  }
  return ensureLocale(locale).catch(() => {});
}

/** Messages of the current language, outside React (store actions, formatters). */
export function getT(): Messages {
  return loaded.get(current) ?? en;
}

/** Current language; re-renders the component when it changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocaleSnapshot);
}

/** Messages of the current language: `const t = useT(); t.sidebar.newThread`. */
export function useT(): Messages {
  return useSyncExternalStore(subscribe, getMessagesSnapshot);
}
