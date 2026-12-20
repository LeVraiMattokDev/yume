import "./style.css";
import day from "./assets/skies/day.jpg";
import dusk from "./assets/skies/dusk.jpg";
import mist from "./assets/skies/mist.jpg";
import sunrise from "./assets/skies/sunrise.jpg";
import sunset from "./assets/skies/sunset.jpg";
import { isSky, readSky, SKIES, type Sky, skyInfo, step, writeSky } from "./sky.ts";

/** Same files as the CSS backgrounds in style.css, so both resolve to one cached image. */
const PAINTINGS: Record<Sky, string> = { day, sunrise, sunset, dusk, mist };
const SKY_IDS = SKIES.map((s) => s.id);

const root = document.documentElement;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
})();

// The inline script in index.html already applied the remembered sky; this covers a page where it could not run.
let current: Sky = readSky(storage);
root.dataset.theme = current;
let generation = 0;

/** Pickers, the sky preview and the browser chrome follow the chosen sky. */
function syncControls(sky: Sky) {
  for (const radio of document.querySelectorAll<HTMLElement>("[data-sky-picker] [role=radio]")) {
    const on = radio.dataset.sky === sky;
    radio.setAttribute("aria-checked", String(on));
    radio.tabIndex = on ? 0 : -1;
  }
  for (const shot of document.querySelectorAll<HTMLElement>("[data-sky-shot]")) {
    shot.hidden = shot.dataset.skyShot !== sky;
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", skyInfo(sky).chrome);
}

/**
 * Crossfade: the painting on screen is pinned on the base layer, the theme switches (paper and
 * ink follow through CSS transitions), then the new painting fades in on top once decoded. When it
 * has settled, the base shows the new sky through CSS again and the top layer is dropped.
 */
async function paint(sky: Sky) {
  const sky$ = document.querySelector<HTMLElement>(".sky");
  const base = document.querySelector<HTMLElement>(".sky-base");
  if (!sky$ || !base) return;
  const gen = ++generation;
  if (!base.style.backgroundImage) base.style.backgroundImage = getComputedStyle(base).backgroundImage;
  root.dataset.theme = sky;

  const image = new Image();
  image.src = PAINTINGS[sky];
  // A painting that fails to load leaves the sky's color in place, never an empty window.
  await image.decode().catch(() => {});
  if (gen !== generation) return;

  const layer = document.createElement("div");
  layer.className = "sky-layer";
  layer.style.backgroundImage = `url("${PAINTINGS[sky]}")`;
  sky$.append(layer);
  layer.addEventListener("animationend", () => {
    if (gen !== generation) return;
    base.style.backgroundImage = "";
    for (const old of sky$.querySelectorAll(".sky-layer")) old.remove();
  });
}

function choose(sky: Sky) {
  if (sky === current) return;
  current = sky;
  writeSky(storage, sky);
  syncControls(sky);
  if (reducedMotion.matches) {
    generation++;
    root.dataset.theme = sky;
    const base = document.querySelector<HTMLElement>(".sky-base");
    if (base) base.style.backgroundImage = "";
    for (const old of document.querySelectorAll(".sky-layer")) old.remove();
  } else {
    void paint(sky);
  }
}

/** Radio groups (header swatches, the sky section): click, or arrow keys, Home and End. */
for (const group of document.querySelectorAll<HTMLElement>("[data-sky-picker]")) {
  group.addEventListener("click", (event) => {
    const radio = (event.target as Element).closest<HTMLElement>("[role=radio]");
    if (radio && isSky(radio.dataset.sky)) choose(radio.dataset.sky);
  });
  group.addEventListener("keydown", (event) => {
    const next = step(SKY_IDS, current, event.key);
    if (!next) return;
    event.preventDefault();
    choose(next);
    group.querySelector<HTMLElement>(`[role=radio][data-sky="${next}"]`)?.focus();
  });
}

/** Tab lists over screenshots: automatic activation, arrow keys, Home and End. */
for (const list of document.querySelectorAll<HTMLElement>("[role=tablist]")) {
  const tabs = [...list.querySelectorAll<HTMLElement>("[role=tab]")];
  const select = (tab: HTMLElement) => {
    for (const other of tabs) {
      const on = other === tab;
      other.setAttribute("aria-selected", String(on));
      other.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(other.getAttribute("aria-controls") ?? "");
      if (!panel) continue;
      if (on && panel.hidden) {
        panel.hidden = false;
        panel.classList.remove("panel-in");
        void panel.offsetWidth;
        panel.classList.add("panel-in");
      } else if (!on) {
        panel.hidden = true;
      }
    }
  };
  list.addEventListener("click", (event) => {
    const tab = (event.target as Element).closest<HTMLElement>("[role=tab]");
    if (tab) select(tab);
  });
  list.addEventListener("keydown", (event) => {
    const active = tabs.find((t) => t.getAttribute("aria-selected") === "true");
    const next = active && step(tabs, active, event.key);
    if (!next) return;
    event.preventDefault();
    select(next);
    next.focus();
  });
}

syncControls(current);
