import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { ensureLocale, getLocale } from "./i18n/index.ts";
import { isServedApp } from "./lib/served-app.ts";
import "./app.css";

// Keeps the app's files on the phone, so it opens at once and says why when the computer is away.
if (isServedApp()) void navigator.serviceWorker?.register("/sw.js").catch(() => {});

const mount = () => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
};

// Load non-English messages before the first paint so there is no flash of English.
if (getLocale() !== "en") {
  void ensureLocale().catch(() => {}).finally(mount);
} else {
  mount();
}
