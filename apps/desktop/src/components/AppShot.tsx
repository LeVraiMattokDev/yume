import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { applyKeys, APPSHOT_ERROR_EVENT, APPSHOT_EVENT, ATTACH_FILES_EVENT, DEFAULT_KEYS, savedKeys, setKeys, startAppShot, validChord, watchable } from "../lib/appshot.ts";
import { isMac } from "../lib/kbd.ts";
import { Toggle } from "./Modal.tsx";
import { openScreen } from "../state/store.ts";

const COMPOSER = '[class~="@container/composer"]';
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function attach(file: File) {
  window.dispatchEvent(new CustomEvent<File[]>(ATTACH_FILES_EVENT, { detail: [file] }));
}

/**
 * Plays an AppShot: a soft shutter flash, the picture laid on the window like a print, then it
 * flies into the composer and becomes an attachment. Without motion, it goes straight in.
 */
export function AppShotHost() {
  const t = useT();
  const [shot, setShot] = useState<{ file: File; url: string; id: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void startAppShot((message) => setError(message));
    const onShot = (e: Event) => {
      const file = (e as CustomEvent<File>).detail;
      // The composer must be on screen to receive it.
      openScreen(null);
      if (reducedMotion()) {
        // Let the composer mount first when a panel was open.
        requestAnimationFrame(() => attach(file));
        return;
      }
      setShot((prev) => {
        if (prev) attach(prev.file);
        return { file, url: URL.createObjectURL(file), id: Date.now() };
      });
    };
    const onError = (e: Event) => setError((e as CustomEvent<string>).detail);
    window.addEventListener(APPSHOT_EVENT, onShot);
    window.addEventListener(APPSHOT_ERROR_EVENT, onError);
    return () => {
      window.removeEventListener(APPSHOT_EVENT, onShot);
      window.removeEventListener(APPSHOT_ERROR_EVENT, onError);
    };
  }, []);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(timer);
  }, [error]);

  return (
    <>
      {shot && (
        <Flight
          key={shot.id}
          url={shot.url}
          onDone={() => {
            attach(shot.file);
            URL.revokeObjectURL(shot.url);
            setShot(null);
          }}
        />
      )}
      {error && (
        <div role="alert" className="yume-enter fixed bottom-5 left-1/2 z-[95] max-w-md -translate-x-1/2 rounded-control bg-night px-4 py-2.5 text-sm text-night-ink shadow-[var(--shadow-ink-lg)]">
          {t.appshot.failed(error)}
        </div>
      )}
    </>
  );
}

function Flight({ url, onDone }: { url: string; onDone: () => void }) {
  const t = useT();
  const flash = useRef<HTMLDivElement>(null);
  const print = useRef<HTMLImageElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const img = print.current;
    const light = flash.current;
    if (!img || !light) return;
    let cancelled = false;
    const finish = () => !cancelled && done.current();

    light.animate([{ opacity: 0 }, { opacity: 0.85, offset: 0.25 }, { opacity: 0 }], { duration: 320, easing: "ease-out" });

    const fly = () => {
      if (cancelled) return;
      const from = img.getBoundingClientRect();
      const composer = document.querySelector(COMPOSER)?.getBoundingClientRect();
      // Lands as a small print on the composer's top left corner, where attachments show.
      const width = 72;
      const height = (from.height / from.width) * width;
      const to = composer
        ? { x: composer.left + 18, y: composer.top + 12 }
        : { x: window.innerWidth / 2 - width / 2, y: window.innerHeight - height - 40 };
      const dx = to.x - from.left;
      const dy = to.y - from.top;
      const s = width / from.width;
      img
        .animate(
          [
            { transform: "translate(0, 0) scale(1) rotate(0deg)", opacity: 1 },
            { transform: `translate(${dx * 0.55}px, ${dy * 0.35}px) scale(${0.5 + s / 2}) rotate(-4deg)`, opacity: 1, offset: 0.55 },
            { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(0deg)`, opacity: 1, offset: 0.9 },
            { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(0deg)`, opacity: 0 },
          ],
          { duration: 640, easing: "cubic-bezier(0.3, 0.7, 0.2, 1)", fill: "forwards" },
        )
        .finished.then(finish, finish);
    };

    const enter = img.animate(
      [
        { transform: "scale(1.04)", opacity: 0 },
        { transform: "scale(1)", opacity: 1 },
      ],
      { duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" },
    );
    // A moment to see what was taken, then it flies.
    const hold = setTimeout(fly, 240 + 420);
    return () => {
      cancelled = true;
      clearTimeout(hold);
      enter.cancel();
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-[90] grid place-items-center p-[7vmin]" aria-live="polite">
      <span className="sr-only">{t.appshot.taken}</span>
      <div ref={flash} className="absolute inset-0 bg-white opacity-0" />
      <img
        ref={print}
        src={url}
        alt=""
        style={{ transformOrigin: "top left", opacity: 0 }}
        className="max-h-full max-w-full rounded-[14px] border-[6px] border-white object-contain shadow-[var(--shadow-ink-lg)]"
      />
    </div>
  );
}

/** Name of a key as people read it: "Left Shift", "Maj gauche", "F9". */
function keyLabel(code: string, t: ReturnType<typeof useT>): string {
  const mod = /^(Shift|Control|Alt|Meta)(Left|Right)$/.exec(code);
  if (mod) {
    const base = { Shift: t.appshot.shift, Control: "Ctrl", Alt: isMac ? "Option" : "Alt", Meta: isMac ? "Cmd" : "Win" }[mod[1] as "Shift" | "Control" | "Alt" | "Meta"];
    return mod[2] === "Left" ? t.appshot.left(base) : t.appshot.right(base);
  }
  if (code === "Space") return t.appshot.space;
  return code.replace(/^Key|^Digit/, "");
}

/**
 * Settings row: the AppShot chord, a recorder to change it (press the keys together, release to
 * keep them) and a switch. Desktop app only.
 */
export function AppShotSetting() {
  const t = useT();
  const [keys, setKeysState] = useState(savedKeys);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [recording, setRecording] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const lastOn = useRef(keys.length ? keys : DEFAULT_KEYS);

  useEffect(() => {
    void applyKeys(keys).then(setAvailable, () => setAvailable(false));
    // Once: later changes go through `save`.
  }, []);

  const save = (next: string[]) => {
    setKeysState(next);
    if (next.length) lastOn.current = next;
    void setKeys(next).then(setAvailable, () => setAvailable(false));
  };

  useEffect(() => {
    if (!recording) return;
    const held = new Set<string>();
    const combo: string[] = [];
    const onDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape" && !combo.length) return setRecording(false);
      if (!watchable(e.code)) return;
      held.add(e.code);
      if (!combo.includes(e.code)) combo.push(e.code);
    };
    const onUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      held.delete(e.code);
      if (held.size || !combo.length) return;
      // All keys released: the chord is what was held together.
      setRecording(false);
      if (validChord(combo)) {
        setInvalid(false);
        save([...combo]);
      } else setInvalid(true);
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
    };
  }, [recording]);

  const on = keys.length > 0;
  const hint = available === false ? t.appshot.unavailable : invalid ? t.appshot.invalid : t.appshot.hint;
  return (
    <div className="flex min-h-12 items-center gap-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{t.appshot.label}</div>
        <div className={invalid ? "text-xs text-ember" : "text-xs text-ink-mute"}>{hint}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {recording ? (
          <span className="rounded-icon bg-glow/20 px-2 py-0.5 text-xs font-medium text-ink" aria-live="polite">
            {t.appshot.recording}
          </span>
        ) : on ? (
          keys.map((k) => (
            <kbd key={k} className="rounded-icon bg-cloud-line px-1.5 py-0.5 font-sans text-xs font-medium text-ink-soft">
              {keyLabel(k, t)}
            </kbd>
          ))
        ) : (
          <span className="text-xs text-ink-mute">{t.appshot.off}</span>
        )}
        {available !== false && (
          <button
            type="button"
            onClick={() => setRecording((r) => !r)}
            className="h-7 rounded-chip px-2.5 text-xs font-medium text-ink-soft hover:bg-cloud-line hover:text-ink"
          >
            {recording ? t.common.cancel : t.appshot.change}
          </button>
        )}
        <Toggle checked={on} disabled={available === false || recording} onChange={(v) => save(v ? lastOn.current : [])} label={t.appshot.toggle} />
      </div>
    </div>
  );
}
