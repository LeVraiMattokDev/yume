#!/usr/bin/env node
/**
 * Captures d'écran de l'UI (serveur Vite + daemon déjà lancés).
 *   node scripts/screenshots.mjs [dossier-de-sortie]
 * Variables : YUME_UI_URL (défaut http://localhost:1420), CHROMIUM_PATH (défaut /usr/bin/chromium).
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const out = resolve(process.argv[2] ?? "docs/screenshots");
const url = process.env.YUME_UI_URL ?? "http://localhost:1420";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium" });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "fr-FR" });
const page = await context.newPage();
const shot = async (name) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(`${out}/${name}.png`);
};

await page.goto(url);
await page.getByRole("navigation", { name: "Projets et threads" }).waitFor();

// 1. Thread réel (Claude Code) : outils, réflexion, Markdown
await page.getByRole("button", { name: /Lis README\.md/ }).click();
await page.getByText("Lecture").first().waitFor();
await shot("02-thread");

// 2. Sélecteur d'agent et de modèle
await page.getByRole("button", { name: /Claude Code/ }).last().click();
await page.getByRole("listbox", { name: "Agent et modèle" }).waitFor();
await shot("03-selecteur-modele");
await page.keyboard.press("Escape");

// 3. Streaming en direct (provider démo)
await page.getByRole("button", { name: /Prépare le panneau terminal/ }).click();
await page.getByRole("textbox", { name: "Message" }).fill("Et si le daemon redémarre pendant un tour ?");
await page.keyboard.press("Enter");
await page.waitForSelector(".yume-caret-last", { timeout: 15_000, polling: "raf" });
await page.waitForTimeout(150);
await page.screenshot({ path: `${out}/04-streaming.png`, animations: "disabled" });
console.log(`${out}/04-streaming.png`);
await page.locator(".yume-caret-last").waitFor({ state: "detached", timeout: 20_000 });

// 4. Accueil d'un nouveau thread
await page.getByRole("button", { name: /Nouveau thread/ }).click();
await page.getByText("Qu'est-ce qu'on construit ?").waitFor();
await shot("01-accueil");

// 5. Écran de connexion (daemon introuvable)
const offline = await context.newPage();
await offline.route("**/__yume/daemon.json", (r) => r.fulfill({ status: 404, body: "{}" }));
await offline.goto(url);
await offline.getByText("Le daemon Yume ne répond pas").waitFor();
await offline.waitForTimeout(400);
await offline.screenshot({ path: `${out}/05-connexion.png` });
console.log(`${out}/05-connexion.png`);

// 6. Largeur réduite
await page.setViewportSize({ width: 1024, height: 720 });
await page.getByRole("button", { name: /Ajoute un mode nuit/ }).click();
await page.getByText("Et pour les blocs de code ?").first().waitFor();
await shot("06-fenetre-etroite");

await browser.close();
