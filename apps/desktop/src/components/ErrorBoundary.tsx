import { Component, type ReactNode } from "react";
import { useT } from "../i18n/index.ts";
import { Moon } from "./Moon.tsx";

/** Keeps the rest of the window when a part of it cannot be drawn. Another `place` (another thread) tries again. */
export class ErrorBoundary extends Component<{ place?: string | null; children: ReactNode }, { reason: string | null }> {
  override state = { reason: null as string | null };

  static getDerivedStateFromError(err: unknown) {
    return { reason: err instanceof Error ? err.message : String(err) };
  }

  override componentDidUpdate(before: { place?: string | null }) {
    if (this.state.reason !== null && before.place !== this.props.place) this.setState({ reason: null });
  }

  override render() {
    return this.state.reason === null ? this.props.children : <Broken reason={this.state.reason} />;
  }
}

function Broken({ reason }: { reason: string }) {
  const t = useT();
  return (
    <section role="alert" className="flex h-full flex-col items-center justify-center px-6 pb-[6vh] text-center">
      <Moon size={88} floating />
      <h1 className="mt-6 text-2xl font-light text-white">{t.broken.title}</h1>
      <p className="mt-2 text-sm text-white/80">{t.broken.hint}</p>
      <p className="mt-5 max-h-32 max-w-[520px] overflow-auto rounded-chip bg-night px-3 py-2 font-mono text-xs break-words text-night-ink">{reason}</p>
      <button type="button" onClick={() => location.reload()} className="yume-press mt-5 rounded-chip bg-cloud-warm px-4 py-2 text-sm font-medium text-ink shadow-[var(--shadow-ink)]">
        {t.broken.reload}
      </button>
    </section>
  );
}
