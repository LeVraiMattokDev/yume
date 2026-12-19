#!/usr/bin/env node
/**
 * Captures d'écran de l'UI (serveur Vite + daemon de démo déjà lancés, données de `seed:demo`).
 *   node scripts/screenshots.mjs [dossier-de-sortie]
 * Variables : YUME_UI_URL (défaut http://localhost:1420), CHROMIUM_PATH (défaut /usr/bin/chromium).
 * Pour des captures neutres : daemon lancé avec YUME_HOSTNAME=yume-local et un HOME de démo
 * (projet dans ~/projets/yume), voir docs/ARCHITECTURE.md.
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const out = resolve(process.argv[2] ?? "docs/screenshots");
const url = process.env.YUME_UI_URL ?? "http://localhost:1420";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", args: ["--no-sandbox"] });

async function open(theme = "day") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "fr-FR" });
  await context.addInitScript((t) => {
    localStorage.setItem("yume.theme", JSON.stringify(t));
    localStorage.setItem("yume.panels", JSON.stringify({ git: false, terminal: false }));
  }, theme);
  const page = await context.newPage();
  await page.goto(url);
  await page.getByRole("navigation", { name: "Projets et threads" }).waitFor();
  return page;
}

async function shot(page, name, opts = {}) {
  await page.waitForTimeout(opts.settle ?? 500);
  await page.screenshot({ path: `${out}/${name}.png`, animations: opts.animations ?? "allow" });
  console.log(`${out}/${name}.png`);
}

const thread = (page, title) => page.getByRole("navigation").getByRole("button", { name: new RegExp(`^${title}`) }).first().click();
const toolbar = (page, label) => page.getByRole("button", { name: label, exact: true }).click();

// 1. Accueil d'un nouveau thread (choix projet / worktree)
{
  const page = await open();
  await thread(page, "Mode nuit");
  await page.keyboard.press("Control+n");
  await page.getByText("Qu'est-ce qu'on construit ?").waitFor();
  await page.getByRole("radio", { name: "Worktree" }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("Ajoute un panneau de recherche dans les threads");
  await shot(page, "01-accueil");
  await page.context().close();
}

// 2. Thread isolé dans son worktree + panneau Git avec diff
{
  const page = await open();
  await thread(page, "Panneau terminal");
  await toolbar(page, "Modifications git");
  await page.getByRole("list", { name: "Fichiers modifiés" }).getByRole("button", { name: /format\.ts/ }).click();
  await page.locator("table").last().waitFor();
  await shot(page, "02-thread-diff", { settle: 900 });

  // 3. Terminal intégré dans le worktree
  await toolbar(page, "Modifications git");
  await toolbar(page, "Terminal");
  await page.locator(".xterm").waitFor();
  await page.waitForTimeout(900);
  await page.keyboard.type("git status --short\r");
  await page.waitForTimeout(500);
  await page.keyboard.type("git log --oneline --no-decorate -3\r");
  await shot(page, "03-terminal", { settle: 1200 });
  await page.context().close();
}

// 4. Écran MCP (serveurs, outils, Yume comme serveur)
{
  const page = await open();
  await thread(page, "Mode nuit");
  await page.getByRole("button", { name: "Serveurs MCP" }).click();
  await page.getByRole("dialog", { name: "Serveurs MCP" }).waitFor();
  await page.getByRole("button", { name: "Voir les outils" }).first().click();
  await page.getByText("lister_notes").waitFor();
  await shot(page, "04-mcp");
  await page.context().close();
}

// 5. Sélecteur des cinq agents
{
  const page = await open();
  await thread(page, "Reconnexion WebSocket");
  await page.locator("main button[aria-haspopup=dialog]").first().click();
  await page.getByRole("option", { name: /Claude Code/ }).hover();
  await page.getByRole("option", { name: /Opus/ }).waitFor();
  await shot(page, "05-selecteur-agents");
  await page.context().close();
}

// 6. Mode « approbation requise » : la carte attend l'utilisateur
{
  const page = await open();
  await thread(page, "Publier git.changed");
  await page.getByRole("alertdialog").waitFor();
  await shot(page, "06-approbation");
  await page.context().close();
}

// 7. Streaming en direct avec blocs d'activité
{
  const page = await open();
  await thread(page, "Mode nuit");
  await page.getByRole("textbox", { name: "Message" }).fill("Et si le daemon redémarre pendant un tour ?");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".yume-caret-last", { timeout: 15_000, polling: "raf" });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${out}/07-streaming.png`, animations: "disabled" });
  console.log(`${out}/07-streaming.png`);
  await page.locator(".yume-caret-last").waitFor({ state: "detached", timeout: 30_000 });
  await page.context().close();
}

// 8. Thème Crépuscule
{
  const page = await open("dusk");
  await thread(page, "Panneau terminal");
  await toolbar(page, "Modifications git");
  await page.locator("table").last().waitFor();
  await shot(page, "08-crepuscule", { settle: 900 });
  await page.context().close();
}

// 11. Ciel « Lever du soleil » : accueil, le logo garde son disque bleu
{
  const page = await open("sunrise");
  await thread(page, "Mode nuit");
  await page.keyboard.press("Control+n");
  await page.getByText("Qu'est-ce qu'on construit ?").waitFor();
  await shot(page, "11-lever-du-soleil");
  await page.context().close();
}

// 12. Sélecteur de ciel
{
  const page = await open();
  await thread(page, "Reconnexion WebSocket");
  await page.getByRole("button", { name: /^Ciel :/ }).click();
  await page.getByRole("listbox", { name: "Ciel" }).waitFor();
  await page.getByRole("option", { name: /Lever du soleil/ }).hover();
  await shot(page, "12-selecteur-ciel");
  await page.context().close();
}

// 13. Ciel « Coucher de soleil » : carte d'approbation
{
  const page = await open("sunset");
  await thread(page, "Publier git.changed");
  await page.getByRole("alertdialog").waitFor();
  await shot(page, "13-coucher-de-soleil");
  await page.context().close();
}

// 14. Ciel « Brume » : thread et panneau Git
{
  const page = await open("mist");
  await thread(page, "Panneau terminal");
  await toolbar(page, "Modifications git");
  await page.locator("table").last().waitFor();
  await shot(page, "14-brume", { settle: 900 });
  await page.context().close();
}

// 15. File d'attente : messages écrits pendant que le tour attend un accord
{
  const page = await open();
  await thread(page, "Publier git.changed");
  await page.getByRole("alertdialog").waitFor();
  const box = page.getByRole("textbox", { name: "Message" });
  for (const text of ["Ajoute aussi un test pour la reconnexion", "Puis mets à jour le README"]) {
    await box.fill(text);
    await box.press("Enter");
    await page.getByText(text).last().waitFor();
  }
  await box.fill("Et note le changement dans le changelog");
  await shot(page, "15-file-attente");
  // On vide la file pour laisser la démo intacte.
  const remove = page.getByRole("button", { name: /de la file$/ });
  while (await remove.count()) {
    await remove.first().click();
    await page.waitForTimeout(150);
  }
  await page.context().close();
}

// 16. Écran MCP : connexion à distance et outils exposés
{
  const page = await open();
  await thread(page, "Mode nuit");
  await page.getByRole("button", { name: "Serveurs MCP" }).click();
  await page.getByRole("dialog", { name: "Serveurs MCP" }).waitFor();
  await page.getByRole("tab", { name: "Tailscale" }).click();
  await page.getByRole("region", { name: "Connexion à distance" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot(page, "16-mcp-distance");
  await page.context().close();
}

// 9. Écran de connexion (daemon introuvable)
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "fr-FR" });
  const page = await context.newPage();
  await page.route("**/__yume/daemon.json", (r) => r.fulfill({ status: 404, body: "{}" }));
  await page.goto(url);
  await page.getByText("Le daemon Yume ne répond pas").waitFor();
  await shot(page, "09-connexion");
  await context.close();
}

await browser.close();
