import { useEffect, useMemo, useState, type FormEvent } from "react";
import { cx } from "@yume/ui";
import type { McpServerInfo, McpTransportConfig } from "@yume/protocol";
import { displayPath } from "../lib/paths.ts";
import { addMcpServer, loadMcpTools, openMcp, removeMcpServer, testMcpServer, updateMcpServer, useApp } from "../state/store.ts";
import { IconCheck, IconChevron, IconClose, IconCopy, IconEye, IconPlug, IconPlus, IconTrash } from "./icons.tsx";

/** Découpe une ligne de commande en arguments (guillemets simples ou doubles respectés). */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
}

function parsePairs(text: string, sep: RegExp): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = sep.exec(line.trim());
    if (m?.[1]) out[m[1].trim()] = (m[2] ?? "").trim();
  }
  return Object.keys(out).length ? out : undefined;
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  return {
    copied,
    copy: (key: string, text: string) => {
      void navigator.clipboard?.writeText(text).then(() => {
        setCopied(key);
        setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
      });
    },
  };
}

/** Écran MCP : serveurs connectés par Yume (et injectés dans les agents), et Yume lui-même comme serveur. */
export function McpScreen() {
  const servers = useApp((s) => s.mcpServers);
  const [adding, setAdding] = useState(servers.length === 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && openMcp(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-[rgb(9_24_61/0.35)] p-6" onMouseDown={(e) => e.target === e.currentTarget && openMcp(false)}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Serveurs MCP"
        className="yume-pop flex max-h-full w-full max-w-[880px] flex-col overflow-hidden rounded-[var(--radius-panel)] bg-cloud shadow-[var(--shadow-ink-lg)]"
      >
        <header className="flex items-center gap-3 border-b border-cloud-line px-7 pt-5 pb-4">
          <span className="grid size-9 place-items-center rounded-xl bg-sky text-white shadow-[var(--shadow-ink-sm)]">
            <IconPlug />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-medium text-ink">Serveurs MCP</h1>
            <p className="text-xs text-ink-mute">Connectés par le daemon, testés ici, transmis aux agents qui savent les recevoir.</p>
          </div>
          <button type="button" onClick={() => openMcp(false)} className="rounded-lg p-1.5 text-ink-mute hover:bg-cloud-line hover:text-ink" aria-label="Fermer">
            <IconClose />
          </button>
        </header>

        <div className="yume-scroll grid min-h-0 flex-1 gap-6 overflow-y-auto px-7 py-6 md:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Mes serveurs</h2>
              {!adding && (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="flex items-center gap-1 rounded-[var(--radius-chip)] px-2 py-1 text-sm font-medium text-sky-ink hover:bg-sky/8"
                >
                  <IconPlus width={16} height={16} />
                  Ajouter
                </button>
              )}
            </div>
            {adding && <AddServerForm onDone={() => setAdding(false)} />}
            {servers.length === 0 && !adding && <p className="text-sm text-ink-mute">Aucun serveur pour l'instant.</p>}
            <ul className="space-y-2.5">
              {servers.map((s) => (
                <li key={s.id}>
                  <ServerCard server={s} />
                </li>
              ))}
            </ul>
            <p className="pt-1 text-xs leading-relaxed text-ink-mute">
              Les serveurs activés sont injectés à chaque tour dans tous les agents : Claude Code, Codex (app-server), et Gemini CLI, Cursor,
              Antigravity via ACP. Sans ACP, Cursor et Antigravity lisent leur propre configuration (
              <code className="font-mono">.cursor/mcp.json</code>, <code className="font-mono">agy mcp add</code>).
            </p>
          </div>
          <YumeServerCard />
          <RemoteAccess />
        </div>
      </section>
    </div>
  );
}

function transportSummary(t: McpTransportConfig) {
  return t.type === "stdio" ? [t.command, ...(t.args ?? [])].join(" ") : t.url;
}

function ServerCard({ server }: { server: McpServerInfo }) {
  const tools = useApp((s) => s.mcpTools[server.id]);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const summary = transportSummary(server.transport)
    .split(" ")
    .map((part) => displayPath(part, homeDir))
    .join(" ");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const state = server.state;

  useEffect(() => {
    if (open && state.status === "connected" && !tools) void loadMcpTools(server.id);
  }, [open, state.status, tools, server.id]);

  async function test() {
    setBusy(true);
    try {
      const s = await testMcpServer(server.id);
      if (s.state.status === "connected") setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cx("rounded-[var(--radius-control)] bg-cloud-warm ring-1 ring-cloud-shade", !server.enabled && "opacity-75")}>
      <div className="flex items-center gap-3 px-4 py-3">
        <Switch checked={server.enabled} onChange={(enabled) => void updateMcpServer(server.id, { enabled })} label={`Activer ${server.name}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium text-ink">{server.name}</span>
            <span className="shrink-0 rounded-full bg-cloud-line px-1.5 py-px font-mono text-2xs text-ink-mute uppercase">{server.transport.type}</span>
          </div>
          <p className="truncate font-mono text-xs text-ink-mute" title={summary}>
            {summary}
          </p>
        </div>
        <StatusPill server={server} />
        <button
          type="button"
          onClick={() => void test()}
          disabled={busy || !server.enabled}
          className="shrink-0 rounded-[var(--radius-chip)] px-2.5 py-1 text-sm font-medium text-sky-ink hover:bg-sky/8 disabled:opacity-50"
        >
          {busy ? "Test…" : "Tester"}
        </button>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          disabled={state.status !== "connected"}
          className="shrink-0 rounded-md p-1 text-ink-mute hover:bg-cloud-line hover:text-ink disabled:opacity-40"
          aria-expanded={open}
          aria-label="Voir les outils"
        >
          <IconChevron width={16} height={16} className={cx("transition-transform", open && "rotate-180")} />
        </button>
        <button
          type="button"
          onClick={() => confirm(`Retirer le serveur « ${server.name} » ?`) && void removeMcpServer(server.id)}
          className="shrink-0 rounded-md p-1 text-ink-mute hover:bg-ember/10 hover:text-ember"
          aria-label={`Retirer ${server.name}`}
        >
          <IconTrash width={16} height={16} />
        </button>
      </div>
      {state.status === "error" && <p className="border-t border-cloud-line px-4 py-2 text-xs text-ember">{state.error}</p>}
      {open && state.status === "connected" && (
        <ul className="space-y-1.5 border-t border-cloud-line px-4 py-3">
          {!tools && <li className="text-xs text-ink-mute">Chargement des outils…</li>}
          {tools?.map((t) => (
            <li key={t.name} className="text-xs">
              <span className="font-mono font-medium text-ink">{t.name}</span>
              {t.description && <span className="text-ink-mute"> — {t.description.split("\n")[0]}</span>}
            </li>
          ))}
          {tools?.length === 0 && <li className="text-xs text-ink-mute">Ce serveur n'expose aucun outil.</li>}
        </ul>
      )}
    </div>
  );
}

function StatusPill({ server }: { server: McpServerInfo }) {
  const s = server.state;
  const [text, className] =
    s.status === "connected"
      ? [`${s.toolCount} outil${s.toolCount > 1 ? "s" : ""}`, "bg-leaf/12 text-leaf"]
      : s.status === "connecting"
        ? ["Connexion…", "bg-glow/25 text-ink"]
        : s.status === "error"
          ? ["Erreur", "bg-ember/10 text-ember"]
          : [server.enabled ? "Non testé" : "Désactivé", "bg-cloud-line text-ink-mute"];
  return <span className={cx("shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium", className)}>{text}</span>;
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-sky" : "bg-cloud-shade")}
    >
      <span className={cx("absolute top-0.5 size-4 rounded-full bg-white shadow-[var(--shadow-ink-sm)] transition-[left]", checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

function AddServerForm({ onDone }: { onDone: () => void }) {
  const [type, setType] = useState<"stdio" | "http">("stdio");
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [env, setEnv] = useState("");
  const [url, setUrl] = useState("");
  const [headers, setHeaders] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    let transport: McpTransportConfig;
    if (type === "stdio") {
      const [cmd, ...args] = splitArgs(command);
      if (!cmd) return setError("Indique la commande à lancer.");
      transport = { type: "stdio", command: cmd, args, env: parsePairs(env, /^([^=]+)=(.*)$/) };
    } else {
      try {
        new URL(url);
      } catch {
        return setError("Adresse invalide.");
      }
      transport = { type: "http", url, headers: parsePairs(headers, /^([^:]+):(.*)$/) };
    }
    setBusy(true);
    try {
      const server = await addMcpServer(name.trim() || (type === "stdio" ? (transport as { command: string }).command : new URL(url).hostname), transport);
      void testMcpServer(server.id).catch(() => {});
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const field = "w-full rounded-[var(--radius-chip)] bg-cloud-warm px-3 py-2 text-sm text-ink ring-1 ring-cloud-shade outline-none placeholder:text-ink-mute focus:ring-2 focus:ring-sky/50";
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-[var(--radius-control)] bg-cloud-line/50 p-4">
      <div className="flex gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom (ex. github)" className={field} aria-label="Nom du serveur" />
        <div role="radiogroup" aria-label="Transport" className="flex shrink-0 rounded-[var(--radius-chip)] bg-cloud-line p-0.5">
          {(["stdio", "http"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={type === t}
              onClick={() => setType(t)}
              className={cx("rounded-md px-3 py-1 text-xs font-medium", type === t ? "bg-cloud-warm text-ink shadow-[var(--shadow-ink-sm)]" : "text-ink-mute")}
            >
              {t === "stdio" ? "Commande" : "HTTP"}
            </button>
          ))}
        </div>
      </div>
      {type === "stdio" ? (
        <>
          <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx -y @modelcontextprotocol/server-filesystem ~/projets" className={cx(field, "font-mono text-xs")} aria-label="Commande" />
          <textarea value={env} onChange={(e) => setEnv(e.target.value)} rows={2} placeholder={"Variables d'environnement, une par ligne\nGITHUB_TOKEN=…"} className={cx(field, "resize-none font-mono text-xs")} aria-label="Variables d'environnement" />
        </>
      ) : (
        <>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://exemple.dev/mcp" className={cx(field, "font-mono text-xs")} aria-label="Adresse" />
          <textarea value={headers} onChange={(e) => setHeaders(e.target.value)} rows={2} placeholder={"En-têtes, un par ligne\nAuthorization: Bearer …"} className={cx(field, "resize-none font-mono text-xs")} aria-label="En-têtes HTTP" />
        </>
      )}
      {error && <p className="text-xs text-ember">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-[var(--radius-chip)] px-3 py-1.5 text-sm text-ink-soft hover:bg-cloud-line">
          Annuler
        </button>
        <button type="submit" disabled={busy} className="rounded-[var(--radius-chip)] bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60">
          Ajouter et tester
        </button>
      </div>
    </form>
  );
}

/** Yume vu de l'extérieur : un assistant peut piloter les threads via ce serveur MCP. */
function YumeServerCard() {
  const daemon = useApp((s) => s.daemon);
  const target = useApp((s) => s.target);
  const [reveal, setReveal] = useState(false);
  const { copied, copy } = useCopy();

  // Adresse publique déclarée au daemon, sinon celle du WebSocket en http(s).
  const url = useMemo(() => {
    if (daemon?.publicMcpUrl) return daemon.publicMcpUrl;
    if (!target) return daemon?.mcpUrl ?? "";
    const ws = new URL(target.url);
    return `${ws.protocol === "wss:" ? "https:" : "http:"}//${ws.host}/mcp`;
  }, [target, daemon]);
  const token = target?.token ?? "";
  const masked = token ? `${token.slice(0, 4)}${"•".repeat(12)}${token.slice(-4)}` : "";
  const snippet = JSON.stringify({ mcpServers: { yume: { type: "http", url, headers: { Authorization: `Bearer ${reveal ? token : "<jeton>"}` } } } }, null, 2);

  return (
    <aside className="h-fit space-y-3 rounded-[var(--radius-control)] bg-sky p-4 text-white shadow-[var(--shadow-ink)]">
      <h2 className="text-sm font-semibold">Yume comme serveur MCP</h2>
      <p className="text-xs leading-relaxed text-white/80">
        Un assistant distant pilote Yume comme toi : il lance des threads, leur écrit, suit les tours, répond aux approbations et clôture.
      </p>
      <dl className="space-y-2 text-xs">
        <div>
          <dt className="text-white/65">Adresse</dt>
          <dd className="flex items-center gap-1.5 font-mono">
            <span className="min-w-0 truncate">{url}</span>
            <button type="button" onClick={() => copy("url", url)} className="shrink-0 rounded p-0.5 text-white/70 hover:text-white" aria-label="Copier l'adresse">
              {copied === "url" ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
            </button>
          </dd>
        </div>
        <div>
          <dt className="text-white/65">Jeton (en-tête Authorization: Bearer)</dt>
          <dd className="flex items-center gap-1.5 font-mono">
            <span className="min-w-0 truncate">{reveal ? token : masked}</span>
            <button type="button" onClick={() => setReveal((v) => !v)} className="shrink-0 rounded p-0.5 text-white/70 hover:text-white" aria-label={reveal ? "Masquer le jeton" : "Afficher le jeton"}>
              <IconEye width={14} height={14} />
            </button>
            <button type="button" onClick={() => copy("token", token)} className="shrink-0 rounded p-0.5 text-white/70 hover:text-white" aria-label="Copier le jeton">
              {copied === "token" ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
            </button>
          </dd>
        </div>
      </dl>
      <div className="relative">
        <pre className="rounded-[var(--radius-chip)] bg-night px-3 py-2.5 pr-8 font-mono text-2xs leading-relaxed break-all whitespace-pre-wrap text-night-ink">{snippet}</pre>
        <button
          type="button"
          onClick={() => copy("snippet", JSON.stringify({ mcpServers: { yume: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2))}
          className="absolute top-1.5 right-1.5 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white"
          aria-label="Copier la configuration"
          title="Copier la configuration (jeton compris)"
        >
          {copied === "snippet" ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
        </button>
      </div>
      <p className="text-2xs leading-relaxed text-white/65">
        {TOOL_COUNT} outils, détaillés plus bas. Le jeton donne un accès complet : ne le partage qu'avec des assistants de confiance.
      </p>
    </aside>
  );
}

const TOOL_GROUPS: { title: string; tools: string[] }[] = [
  { title: "Découvrir", tools: ["list_projects", "add_project", "list_providers", "list_threads", "get_thread"] },
  { title: "Lancer et écrire", tools: ["create_thread", "send_message", "send_queued_now", "remove_queued_message", "update_thread", "interrupt_thread"] },
  { title: "Suivre", tools: ["wait_for_thread", "read_thread", "get_thread_activity", "get_thread_changes"] },
  { title: "Approuver et clore", tools: ["list_approvals", "respond_approval", "settle_thread", "reopen_thread"] },
];
const TOOL_COUNT = TOOL_GROUPS.reduce((n, g) => n + g.tools.length, 0);

type Recipe = { id: string; label: string; intro: string; command: (port: number, host: string) => string; url: (port: number, host: string) => string; note?: string };

const RECIPES: Recipe[] = [
  {
    id: "ssh",
    label: "Tunnel SSH",
    intro: "Le plus sûr : rien n'est exposé. À lancer sur la machine de l'assistant, qui parle ensuite à son propre localhost.",
    command: (port, host) => `ssh -N -L ${port}:127.0.0.1:${port} moi@${host}`,
    url: (port) => `http://127.0.0.1:${port}/mcp`,
  },
  {
    id: "tailscale",
    label: "Tailscale",
    intro: "Pour un assistant de ton réseau Tailscale : HTTPS automatique, visible seulement dans ton tailnet.",
    command: (port) => `tailscale serve --bg ${port}`,
    url: (_port, host) => `https://${host}.<tailnet>.ts.net/mcp`,
  },
  {
    id: "cloudflare",
    label: "Cloudflare",
    intro: "Tunnel éphémère joignable depuis Internet, sans ouvrir de port. Pratique pour un bot hébergé ailleurs.",
    command: (port) => `cloudflared tunnel --url http://127.0.0.1:${port}`,
    url: () => "https://<nom-aléatoire>.trycloudflare.com/mcp",
    note: "Adresse publique : le jeton est la seule protection. Pour durer, préfère un tunnel nommé derrière Cloudflare Access.",
  },
  {
    id: "caddy",
    label: "Reverse proxy",
    intro: "Sur un serveur avec un nom de domaine : Caddy obtient le certificat et relaie le flux (SSE compris).",
    command: (port) => `yume.exemple.fr {\n  reverse_proxy 127.0.0.1:${port}\n}`,
    url: () => "https://yume.exemple.fr/mcp",
  },
];

/** Recettes prêtes à copier pour joindre le serveur MCP de Yume depuis une autre machine. */
function RemoteAccess() {
  const daemon = useApp((s) => s.daemon);
  const [tab, setTab] = useState("ssh");
  const { copied, copy } = useCopy();
  const port = daemon?.port || 7420;
  const host = daemon?.hostname || "ma-machine";
  const recipe = RECIPES.find((r) => r.id === tab) ?? RECIPES[0]!;
  const command = recipe.command(port, host);
  const publicUrl = recipe.url(port, host);
  const base = publicUrl.replace(/\/mcp$/, "");

  return (
    <section aria-label="Connexion à distance" className="space-y-4 md:col-span-2">
      <div className="rounded-[var(--radius-control)] bg-cloud-warm p-5 ring-1 ring-cloud-line">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">Connexion à distance</h2>
          <p className="text-xs text-ink-mute">
            {daemon?.publicMcpUrl ? (
              <>
                Adresse publique déclarée : <code className="font-mono text-ink-soft">{daemon.publicMcpUrl}</code>
              </>
            ) : (
              <>Le daemon écoute sur 127.0.0.1:{port}. Choisis un passage :</>
            )}
          </p>
        </div>
        <div role="tablist" aria-label="Méthode de connexion" className="mt-3 flex flex-wrap gap-1">
          {RECIPES.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              aria-selected={tab === r.id}
              onClick={() => setTab(r.id)}
              className={cx(
                "rounded-[var(--radius-chip)] px-3 py-1.5 text-xs font-medium transition-colors",
                tab === r.id ? "bg-sky text-white shadow-[var(--shadow-ink-sm)]" : "text-ink-soft hover:bg-cloud-line",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs leading-relaxed text-ink-soft">{recipe.intro}</p>
            <CopyBlock label="1. Ouvrir le passage" text={command} id="cmd" copied={copied} copy={copy} />
            {recipe.note && <p className="text-2xs leading-relaxed text-ember">{recipe.note}</p>}
          </div>
          <div className="space-y-2">
            <p className="text-xs leading-relaxed text-ink-soft">
              Puis donne l'adresse <code className="font-mono text-ink">{publicUrl}</code> et le jeton à l'assistant. Pour qu'elle s'affiche ici et
              dans ses réponses, relance le daemon avec :
            </p>
            <CopyBlock label="2. Déclarer l'adresse" text={`export YUME_PUBLIC_URL=${base}\npnpm --filter @yume/daemon start`} id="env" copied={copied} copy={copy} />
          </div>
        </div>
      </div>

      <div className="rounded-[var(--radius-control)] bg-cloud-warm p-5 ring-1 ring-cloud-line">
        <h2 className="text-sm font-semibold text-ink">Outils exposés</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {TOOL_GROUPS.map((g) => (
            <div key={g.title}>
              <h3 className="text-2xs font-semibold tracking-wide text-ink-mute uppercase">{g.title}</h3>
              <ul className="mt-1.5 space-y-1">
                {g.tools.map((t) => (
                  <li key={t} className="font-mono text-2xs text-ink-soft">
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-3 text-2xs leading-relaxed text-ink-mute">
          Les attentes (<code className="font-mono">wait</code>) s'arrêtent à 90 s par défaut pour passer les proxys : l'assistant rappelle{" "}
          <code className="font-mono">wait_for_thread</code> tant que le tour continue. Lectures paginées par curseur.
        </p>
      </div>
    </section>
  );
}

function CopyBlock({ label, text, id, copied, copy }: { label: string; text: string; id: string; copied: string | null; copy: (k: string, t: string) => void }) {
  return (
    <div>
      <p className="mb-1 text-2xs font-medium text-ink-mute">{label}</p>
      <div className="relative">
        <pre className="rounded-[var(--radius-chip)] bg-night px-3 py-2.5 pr-9 font-mono text-2xs leading-relaxed whitespace-pre-wrap text-night-ink">{text}</pre>
        <button
          type="button"
          onClick={() => copy(id, text)}
          className="absolute top-1.5 right-1.5 rounded p-1 text-night-ink/60 hover:bg-white/10 hover:text-night-ink"
          aria-label={`Copier : ${label}`}
        >
          {copied === id ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
        </button>
      </div>
    </div>
  );
}
