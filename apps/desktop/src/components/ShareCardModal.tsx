import { useEffect, useRef, useState } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { copyImage } from "../lib/clipboard.ts";
import {
  CARD_HEIGHT,
  CARD_SCALE,
  CARD_WIDTH,
  downloadCanvasPng,
  renderShareCard,
  shareFilename,
  type ShareCardInput,
} from "../lib/share-card.ts";
import { THEMES, type Theme } from "../lib/themes.ts";
import type { Metric } from "../lib/usage.ts";
import { useApp } from "../state/store.ts";
import { IconCheck, IconCopy, IconDownload } from "./icons.tsx";
import { Modal } from "./Modal.tsx";
import { Segmented } from "./Segmented.tsx";

const FEEDBACK_MS = 1800;

function ChipToggle({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        "yume-press rounded-chip px-2.5 py-1.5 text-xs font-medium transition-colors",
        active
          ? "bg-sky/14 text-sky-ink ring-1 ring-sky/40"
          : "bg-cloud-line/70 text-ink-soft hover:bg-cloud-line hover:text-ink",
      )}
    >
      {label}
    </button>
  );
}

/** Preview, customize and copy/save an X-shareable matte gouache card. */
export function ShareCardModal({ input, onClose }: { input: ShareCardInput; onClose: () => void }) {
  const t = useT();
  const appTheme = useApp((s) => s.theme);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [theme, setTheme] = useState<Theme>(appTheme);
  const [hideBranch, setHideBranch] = useState(false);
  const [hideCost, setHideCost] = useState(false);
  const [hideDetails, setHideDetails] = useState(false);
  const [metric, setMetric] = useState<Metric>(input.kind === "usage" ? input.initialMetric : "cost");
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<"copy" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      if (savedTimer.current) clearTimeout(savedTimer.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const buffer = document.createElement("canvas");
    buffer.width = CARD_WIDTH * CARD_SCALE;
    buffer.height = CARD_HEIGHT * CARD_SCALE;

    const options =
      input.kind === "compare"
        ? { hideBranch, hideCost }
        : input.kind === "usage"
          ? { metric }
          : { hideDetails };

    void renderShareCard(buffer, input, theme, options, t).then(() => {
      if (cancelled) return;
      const target = canvasRef.current;
      const ctx = target?.getContext("2d");
      if (!target || !ctx) return;
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.drawImage(buffer, 0, 0);
    });

    return () => {
      cancelled = true;
    };
  }, [input, theme, hideBranch, hideCost, hideDetails, metric, t]);

  const handleCopy = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setError(null);
    setBusy("copy");
    try {
      await copyImage(canvas);
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), FEEDBACK_MS);
    } catch {
      setError(t.share.copyFailed);
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setError(null);
    setBusy("save");
    try {
      await downloadCanvasPng(canvas, shareFilename(input));
      setSaved(true);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSaved(false), FEEDBACK_MS);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal title={t.share.title} onClose={onClose} width={780}>
      <div className="space-y-4">
        <canvas
          ref={canvasRef}
          width={CARD_WIDTH * CARD_SCALE}
          height={CARD_HEIGHT * CARD_SCALE}
          aria-label={t.share.card}
          className="block aspect-[16/9] w-full rounded-bubble bg-night/10 shadow-[var(--shadow-ink)] ring-1 ring-cloud-shade"
        />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2" role="group" aria-label={t.share.sky}>
            {THEMES.map((item) => {
              const selected = item.id === theme;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={t.themes[item.id]}
                  title={t.themes[item.id]}
                  aria-pressed={selected}
                  onClick={() => setTheme(item.id)}
                  style={{ backgroundColor: item.background }}
                  className={cx(
                    "yume-press size-6 rounded-full shadow-[var(--shadow-ink-sm)] transition-transform",
                    selected
                      ? "ring-2 ring-sky ring-offset-2 ring-offset-cloud"
                      : "ring-1 ring-ink/15 hover:scale-105",
                  )}
                />
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {input.kind === "compare" && (
              <>
                <ChipToggle
                  active={hideBranch}
                  onClick={() => setHideBranch((v) => !v)}
                  label={t.share.hideBranch}
                />
                <ChipToggle
                  active={hideCost}
                  onClick={() => setHideCost((v) => !v)}
                  label={t.share.hideCost}
                />
              </>
            )}
            {input.kind === "usage" && (
              <Segmented<Metric>
                label={t.usage.view}
                value={metric}
                onChange={setMetric}
                options={[
                  { id: "cost", label: t.usage.views.cost },
                  { id: "tokens", label: t.usage.views.tokens },
                ]}
              />
            )}
            {input.kind === "bakus" && (
              <ChipToggle
                active={hideDetails}
                onClick={() => setHideDetails((v) => !v)}
                label={t.share.hideDetails}
              />
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-cloud-line pt-4">
          {error && (
            <p role="alert" className="mr-auto text-xs font-medium text-ember-ink">
              {error}
            </p>
          )}
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleSave()}
            className="yume-press inline-flex items-center gap-1.5 rounded-chip bg-cloud-line/70 px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-cloud-line disabled:opacity-50"
          >
            <span className="yume-swap grid size-4 place-items-center" aria-hidden>
              <IconDownload width={16} height={16} data-hidden={saved || undefined} />
              <IconCheck width={16} height={16} data-hidden={!saved || undefined} className="text-leaf-ink" />
            </span>
            <span>{saved ? t.share.savedPng : t.share.savePng}</span>
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleCopy()}
            className="yume-press inline-flex items-center gap-1.5 rounded-chip bg-sky px-3.5 py-2 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] transition-opacity hover:opacity-95 disabled:opacity-50"
          >
            <span className="yume-swap grid size-4 place-items-center" aria-hidden>
              <IconCopy width={16} height={16} data-hidden={copied || undefined} />
              <IconCheck width={16} height={16} data-hidden={!copied || undefined} />
            </span>
            <span>{copied ? t.share.copiedImage : t.share.copyImage}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
