import { useEffect, type ReactNode } from "react";
import { cx } from "@yume/ui";
import { useT } from "../i18n/index.ts";
import { useBack } from "../lib/back.ts";
import { checkConnection, showList, useApp, wakeConnection } from "../state/store.ts";
import { IconChevron } from "./icons.tsx";
import { Sidebar } from "./Sidebar.tsx";

/** Back to the threads, on a phone only. */
export function BackButton({ className }: { className?: string }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={showList}
      aria-label={t.phone.back}
      className={cx("yume-press hidden size-10 shrink-0 place-items-center rounded-full phone:grid", className)}
    >
      <IconChevron width={20} height={20} className="rotate-90" />
    </button>
  );
}

/**
 * iOS keeps the page as tall as without its keyboard and pans it, which hides the header: the app
 * follows what is visible instead.
 */
function useVisibleHeight() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement;
    const fit = () => {
      // Zoomed in, what is visible is a part of the page, not its size.
      if (view.scale > 1.01) return;
      const keyboard = window.innerHeight - view.height > 120;
      const comes = keyboard && !root.hasAttribute("data-keyboard");
      root.style.height = `${view.height}px`;
      root.toggleAttribute("data-keyboard", keyboard);
      window.scrollTo(0, 0);
      if (comes) document.activeElement?.scrollIntoView({ block: "nearest" });
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      root.style.height = "";
      root.removeAttribute("data-keyboard");
    };
  }, []);
}

const CHECK_MS = 20_000;

/** A phone suspends the app and its connection: both are checked when it comes back, and now and again since the computer may sleep too. */
function useWake() {
  useEffect(() => {
    const wake = () => document.visibilityState === "visible" && wakeConnection();
    const timer = setInterval(() => document.visibilityState === "visible" && checkConnection(), CHECK_MS);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, []);
}

/**
 * One screen at a time: the list of threads, or what was opened from it.
 * `header`: what is open brings its own back button.
 */
export function PhoneShell({ header, children }: { header: boolean; children: ReactNode }) {
  const list = useApp((s) => s.phoneList);
  useBack(!list, showList);
  useVisibleHeight();
  useWake();

  if (list) {
    return (
      <div className="h-full pt-(--safe-top) pb-(--safe-bottom)">
        <Sidebar />
      </div>
    );
  }
  return (
    <main className="flex h-full min-h-0 flex-col px-1.5 pt-[max(0.375rem,var(--safe-top))] pb-[max(0.375rem,var(--safe-bottom))]">
      {!header && <BackButton className="bg-white/10 text-white" />}
      <div className="min-h-0 flex-1">{children}</div>
    </main>
  );
}
