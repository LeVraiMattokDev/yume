import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n/index.ts";
import { applyKeys, APPSHOT_ERROR_EVENT, APPSHOT_EVENT, ATTACH_FILES_EVENT, DEFAULT_KEYS, savedKeys, setKeys, startAppShot, validChord, watchable } from "../lib/appshot.ts";
import { prefersReducedMotion } from "../lib/presence.ts";
import { isMac } from "../lib/kbd.ts";
import { Toggle } from "./Modal.tsx";
import { openScreen } from "../state/store.ts";

/** Attach immediately so the thumbnail can land on the actual preview. */
export function AppShotHost() {
  const t = useT();
  const [shot, setShot] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void startAppShot((message) => setError(message));
    const onShot = (e: Event) => {
      const file = (e as CustomEvent<File>).detail;
      // The composer must be on screen to receive it.
      openScreen(null);
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent<File[]>(ATTACH_FILES_EVENT, { detail: [file] }));
        if (!prefersReducedMotion()) setShot(file);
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
      {shot && <Flight file={shot} onDone={() => setShot(null)} />}
      {error && (
        <div role="alert" className="yume-enter fixed bottom-5 left-1/2 z-[95] max-w-md -translate-x-1/2 rounded-control bg-night px-4 py-2.5 text-sm text-night-ink shadow-[var(--shadow-ink-lg)]">
          {t.appshot.failed(error)}
        </div>
      )}
    </>
  );
}

function Flight({ file, onDone }: { file: File; onDone: () => void }) {
  const t = useT();
  const flash = useRef<HTMLDivElement>(null);
  const print = useRef<HTMLImageElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const img = print.current;
    const light = flash.current;
    if (!img || !light) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const url = URL.createObjectURL(file);
    img.src = url;
    let cancelled = false;
    let flight: Animation | undefined;
    let landing: HTMLElement | undefined;
    const showLanding = () => {
      if (landing) landing.style.opacity = "";
    };
    const finish = () => {
      showLanding();
      if (!cancelled) done.current();
    };
    media.addEventListener("change", finish);
    const shutter = light.animate([{ opacity: 0.34 }, { opacity: 0 }], { duration: 180, easing: "ease-out" });
    const spring = getComputedStyle(img).getPropertyValue("--spring-soft").trim();
    const reveal = img.animate(
      [{ transform: "translateY(12px) scale(0.82)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 230, easing: spring, fill: "forwards" },
    );

    const hold = setTimeout(() => {
      const previews = document.querySelectorAll(`[data-attachment="${CSS.escape(file.name)}"]`);
      landing = previews[previews.length - 1] as HTMLElement | undefined;
      const target = landing?.getBoundingClientRect();
      const from = img.getBoundingClientRect();
      if (!target || !from.width || !from.height) {
        flight = img.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, fill: "forwards" });
      } else {
        landing!.style.opacity = "0";
        const scale = target.width / Math.max(from.width, from.height);
        const dx = target.x + target.width / 2 - from.right + from.width * scale / 2;
        const dy = target.y + target.height / 2 - from.bottom + from.height * scale / 2;
        flight = img.animate(
          [
            { transform: "translate(0, 0) scale(1)", opacity: 1 },
            { transform: `translate(${dx * 0.52}px, ${dy * 0.52 - 18}px) scale(0.56)`, opacity: 1, offset: 0.52 },
            { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0 },
          ],
          { duration: 300, easing: "cubic-bezier(0.38, 0, 0.18, 1)", fill: "forwards" },
        );
      }
      flight.onfinish = finish;
    }, 300);
    return () => {
      cancelled = true;
      showLanding();
      media.removeEventListener("change", finish);
      clearTimeout(hold);
      shutter.cancel();
      reveal.cancel();
      flight?.cancel();
      URL.revokeObjectURL(url);
    };
  }, [file]);

  return (
    <div className="pointer-events-none fixed inset-0 z-[90]" aria-live="polite">
      <span className="sr-only">{t.appshot.taken}</span>
      <div ref={flash} className="absolute inset-0 bg-white opacity-0" />
      <img
        ref={print}
        alt=""
        className="absolute right-6 bottom-6 max-h-[24vh] max-w-[min(30vw,280px)] origin-bottom-right rounded-[14px] border-4 border-white object-contain opacity-0 shadow-[var(--shadow-ink-lg)]"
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
