import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import {
  dictationAvailable,
  downloading,
  downloadModel,
  listModels,
  Recorder,
  removeModel,
  saveModel,
  savedModel,
  transcribe,
  type DictationModel,
  type ModelInfo,
} from "../lib/dictation.ts";
import { kbd } from "../lib/kbd.ts";
import { Popover } from "./Popover.tsx";
import { Segmented } from "./Segmented.tsx";
import { IconMic, IconStop } from "./icons.tsx";

type Phase = { kind: "idle" } | { kind: "opening" } | { kind: "offer"; megabytes: number } | { kind: "downloading"; fraction: number } | { kind: "listening" } | { kind: "writing" };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Composer microphone: click to talk, click again to insert what was said at the caret. The first
 * time, it offers the model download (it stays on this computer). Escape drops a recording.
 */
export function DictationButton({ onText, onError, disabled, prefer }: { onText: (text: string) => void; onError: (message: string | null) => void; disabled?: boolean; prefer: "up" | "down" }) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  /** The popup with the offer, then the download, which goes on once it is closed. */
  const [asking, setAsking] = useState(false);
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const recorder = useRef<Recorder | null>(null);
  const waiting = useRef(asking);
  waiting.current = asking;

  useEffect(() => {
    if (phase.kind !== "listening") return;
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      void recorder.current?.cancel();
      recorder.current = null;
      setPhase({ kind: "idle" });
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [phase.kind]);

  // A recording never outlives the composer, nor starts after it.
  useEffect(
    () => () => {
      waiting.current = false;
      void recorder.current?.cancel();
    },
    [],
  );

  if (!dictationAvailable()) return null;

  const listen = async () => {
    onError(null);
    // A second click would open another microphone, and nothing would ever close the first.
    setPhase({ kind: "opening" });
    const rec = (recorder.current = new Recorder((l) => setLevel(l)));
    try {
      const model = savedModel();
      const info = (await listModels()).find((m) => m.id === model);
      if (!info?.installed) {
        setAsking(true);
        if (downloading(model)) return await download();
        return setPhase({ kind: "offer", megabytes: info?.megabytes ?? 0 });
      }
      await rec.start();
    } catch (e) {
      setPhase({ kind: "idle" });
      onError(e instanceof DOMException && e.name === "NotAllowedError" ? t.dictation.noMic : t.dictation.failed(errorText(e)));
      return;
    }
    setSeconds(0);
    setPhase({ kind: "listening" });
  };

  const finish = async () => {
    const rec = recorder.current;
    recorder.current = null;
    if (!rec) return;
    setPhase({ kind: "writing" });
    try {
      const text = (await transcribe(await rec.stop(), savedModel())).trim();
      if (text) onText(text);
      else onError(t.dictation.nothing);
    } catch (e) {
      onError(t.dictation.failed(errorText(e)));
    }
    setPhase({ kind: "idle" });
  };

  const download = async () => {
    setPhase({ kind: "downloading", fraction: 0 });
    try {
      await downloadModel(savedModel(), (fraction) => setPhase({ kind: "downloading", fraction }));
      setPhase({ kind: "idle" });
      // The microphone only opens for who still waits for it.
      if (waiting.current) await listen();
    } catch (e) {
      setPhase({ kind: "idle" });
      onError(t.dictation.failed(errorText(e)));
    }
    setAsking(false);
  };

  const click = () => {
    if (phase.kind === "listening") void finish();
    else if (asking) setAsking(false);
    else if (phase.kind === "downloading") setAsking(true);
    else if (phase.kind !== "opening") void listen();
  };

  const listening = phase.kind === "listening";
  const fraction = phase.kind === "downloading" ? phase.fraction : 1;
  const label = listening ? t.dictation.stop : t.dictation.start;
  return (
    <div className="relative flex shrink-0 items-center group-data-[tight~=mic]/bar:hidden">
      <button
        ref={button}
        type="button"
        onClick={click}
        disabled={disabled || phase.kind === "writing"}
        aria-label={label}
        aria-pressed={listening}
        title={listening ? `${label} (${kbd("Esc")}${t.common.colon}${t.common.cancel})` : `${label}. ${t.dictation.hint}`}
        className={cx(
          "yume-press relative grid size-8 shrink-0 place-items-center rounded-chip transition-colors disabled:opacity-60",
          listening ? "bg-ember/12 text-ember-ink" : "text-ink-mute hover:bg-cloud-line hover:text-ink",
        )}
      >
        <span
          aria-hidden
          className="yume-meter absolute inset-0 rounded-chip ring-2 ring-ember/40"
          style={{ opacity: listening ? 1 : 0, transform: `scale(${listening ? 1 + level * 0.25 : 0.8})` }}
        />
        <span className="yume-swap grid place-items-center" aria-hidden>
          <span data-hidden={!listening || undefined}><IconStop width={14} height={14} /></span>
          <span data-hidden={listening || undefined}><IconMic width={18} height={18} className={cx(phase.kind === "writing" && "animate-pulse")} /></span>
        </span>
      </button>
      {(listening || phase.kind === "writing") && (
        <span key={phase.kind} className="yume-unfold ml-1 text-xs whitespace-nowrap text-ink-mute tabular-nums" aria-live="polite">
          {listening ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : t.dictation.writing}
        </span>
      )}
      <Popover anchor={button} open={asking} onClose={() => setAsking(false)} width={288} prefer={prefer} label={t.dictation.label} className="p-3 text-xs">
        {phase.kind === "offer" ? (
          <>
            <p className="text-ink-soft">{t.dictation.needModel(phase.megabytes)}</p>
            <div className="mt-2.5 flex justify-end gap-1.5">
              <button type="button" onClick={() => setAsking(false)} className="h-7 rounded-chip px-2.5 font-medium text-ink-soft hover:bg-cloud-line">
                {t.common.cancel}
              </button>
              <button type="button" onClick={() => void download()} className="yume-press h-7 rounded-chip bg-sky px-2.5 font-medium text-white">
                {t.dictation.download}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-ink-soft">{t.dictation.downloading(Math.round(fraction * 100))}</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-cloud-line" role="progressbar" aria-valuenow={Math.round(fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-sky yume-progress" style={{ transform: `scaleX(${fraction})` }} />
            </div>
          </>
        )}
      </Popover>
    </div>
  );
}

/** Settings row: which model, downloaded or not. */
export function DictationSetting() {
  const t = useT();
  const [model, setModel] = useState<DictationModel>(savedModel);
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => listModels().then(setModels, (e: unknown) => setError(errorText(e)));
  const run = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    }
    setProgress(null);
    await refresh();
  };
  const download = () => {
    setProgress(0);
    return run(() => downloadModel(model, setProgress));
  };

  useEffect(() => {
    void refresh();
    // Started before Settings was closed, or from the microphone.
    if (downloading(model)) void download();
  }, []);
  if (!dictationAvailable()) return null;

  const current = models?.find((m) => m.id === model);
  return (
    <div className="flex min-h-12 items-center gap-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{t.dictation.label}</div>
        <div className={cx("text-xs", error ? "text-ember-ink" : "text-ink-mute")}>
          {error ?? (progress !== null ? t.dictation.downloading(Math.round(progress * 100)) : t.dictation.settingHint)}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Segmented
          label={t.dictation.model}
          value={model}
          options={(["base", "small"] as const).map((id) => {
            const info = models?.find((m) => m.id === id);
            return { id, label: t.dictation[id], title: info ? t.dictation.size(info.megabytes) : undefined };
          })}
          onChange={(id) => {
            setModel(id);
            saveModel(id);
          }}
        />
        {current &&
          (current.installed ? (
            <button type="button" onClick={() => void run(() => removeModel(model))} className="h-7 rounded-chip px-2.5 text-xs font-medium text-ink-soft hover:bg-cloud-line hover:text-ink" title={t.dictation.installed}>
              {t.dictation.remove}
            </button>
          ) : (
            <button
              type="button"
              disabled={progress !== null}
              onClick={() => void download()}
              className="yume-press h-7 rounded-chip bg-sky px-2.5 text-xs font-medium text-white disabled:opacity-60"
            >
              {t.dictation.download} · {t.dictation.size(current.megabytes)}
            </button>
          ))}
      </div>
    </div>
  );
}
