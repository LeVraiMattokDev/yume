import { useEffect } from "react";
import { PaintedSky } from "@yume/ui";
import { ConnectScreen } from "./components/ConnectScreen.tsx";
import { Moon } from "./components/Moon.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { ThreadView } from "./components/ThreadView.tsx";
import { Welcome } from "./components/Welcome.tsx";
import { boot, getState, interrupt, startNewThread, useApp } from "./state/store.ts";

export function App() {
  const bootState = useApp((s) => s.boot);
  const activeThreadId = useApp((s) => s.activeThreadId);
  const threads = useApp((s) => s.threads);
  const thread = threads.find((t) => t.id === activeThreadId);

  useEffect(() => {
    void boot();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        startNewThread();
      } else if (e.key === "Escape") {
        const s = getState();
        const t = s.threads.find((x) => x.id === s.activeThreadId);
        if (t?.status === "running") void interrupt();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="relative h-full overflow-hidden">
      <PaintedSky className="pointer-events-none absolute inset-0 h-full w-full" mood={thread ? "calm" : "full"} />
      <div className="relative h-full">
        {bootState === "resolving" ? (
          <div className="grid h-full place-items-center">
            <Moon size={72} floating />
          </div>
        ) : bootState === "no-daemon" ? (
          <ConnectScreen />
        ) : (
          <div className="grid h-full grid-cols-[264px_minmax(0,1fr)]">
            <Sidebar />
            <main className="min-h-0 py-3 pr-3">{thread ? <ThreadView key={thread.id} thread={thread} /> : <Welcome />}</main>
          </div>
        )}
      </div>
    </div>
  );
}
