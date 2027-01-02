import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "@yume/ui";
import type { McpServerInfo, McpTransportConfig } from "@yume/protocol";
import { useT, type Messages } from "../i18n/index.ts";
import { copyText } from "../lib/clipboard.ts";
import { displayPath } from "../lib/paths.ts";
import { freeName, nameFor, parseMcpJson } from "../lib/mcp-import.ts";
import { botEndpoint, maskToken, RECIPES, type Recipe } from "../lib/remote-access.ts";
import { addMcpServer, attempt, call, getState, loadMcpTools, openMcp, removeMcpServer, testMcpServer, updateMcpServer, useApp } from "../state/store.ts";
import { Field, FIELD } from "./Field.tsx";
import { IconCheck, IconChevron, IconClipboard, IconCopy, IconEye, IconPencil, IconPlug, IconPlus } from "./icons.tsx";
import { Modal } from "./Modal.tsx";
import { RemoveButton } from "./RemoveButton.tsx";
import { Segmented } from "./Segmented.tsx";

/** Splits a command line into arguments (single and double quotes respected). */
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
      void copyText(text).then(() => {
        setCopied(key);
        setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
      });
    },
  };
}

/** MCP screen: servers connected by Yume (and injected into agents), and Yume itself as a server. */
export function McpScreen() {
  const t = useT();
  const servers = useApp((s) => s.mcpServers);
  /** The open form: "add", "paste", or the id of the server it edits. */
  const [form, setForm] = useState<string | null>(servers.length === 0 ? "add" : null);
  // Forms report unsaved input: closing the screen then asks first, and no other form takes their place.
  const [dirty, setDirty] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const closed = useRef<string | null>(null);
  const done = () => {
    closed.current = form;
    setForm(null);
    setDirty(false);
  };
  // The button that opened a form takes the focus back.
  useEffect(() => {
    if (!form) list.current?.querySelector<HTMLElement>(`[data-opens="${closed.current}"]`)?.focus({ preventScroll: true });
  }, [form]);

  return (
    <Modal title={t.mcp.title} onClose={() => openMcp(false)} width={880} steady dirty={dirty}>
      <p className="-mt-2 mb-5 text-sm text-ink-soft">{t.mcp.subtitle}</p>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_300px]">
        <div ref={list} className="min-w-0 space-y-3">
          <div className="flex items-center gap-1">
            <h2 className="flex-1 text-sm font-semibold text-ink">{t.mcp.servers}</h2>
            {(servers.length > 0 || form) && form !== "paste" && (
              <TextButton opens="paste" onOpen={setForm} disabled={dirty}>
                <IconClipboard width={16} height={16} />
                {t.mcp.pasteJson}
              </TextButton>
            )}
            {(servers.length > 0 || form) && form !== "add" && (
              <TextButton opens="add" onOpen={setForm} disabled={dirty}>
                <IconPlus width={16} height={16} />
                {t.common.add}
              </TextButton>
            )}
          </div>
          {form === "add" && <ServerForm onDone={done} onDirty={setDirty} />}
          {form === "paste" && <PasteForm onDone={done} onDirty={setDirty} />}
          {servers.length === 0 && !form && (
            <div className="flex flex-col items-center gap-2 rounded-bubble bg-cloud-warm p-6 text-center ring-1 ring-cloud-shade">
              <span className="grid size-10 place-items-center rounded-full bg-sky/10 text-sky-ink" aria-hidden>
                <IconPlug width={18} height={18} />
              </span>
              <p className="text-sm font-medium text-ink">{t.mcp.noServers}</p>
              <p className="max-w-xs text-xs text-ink-mute">{t.mcp.noServersHint}</p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  data-opens="add"
                  onClick={() => setForm("add")}
                  disabled={dirty}
                  className="yume-press flex h-8 items-center gap-1.5 rounded-chip bg-sky px-3 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-50"
                >
                  <IconPlus width={15} height={15} />
                  {t.common.add}
                </button>
                <button
                  type="button"
                  data-opens="paste"
                  onClick={() => setForm("paste")}
                  disabled={dirty}
                  className="yume-press flex h-8 items-center gap-1.5 rounded-chip px-3 text-sm font-medium text-sky-ink ring-1 ring-cloud-shade hover:bg-sky/8 disabled:opacity-50"
                >
                  <IconClipboard width={15} height={15} />
                  {t.mcp.pasteJson}
                </button>
              </div>
            </div>
          )}
          <ul className="space-y-2.5">
            {servers.map((s) => (
              <li key={s.id}>
                {form === s.id ? <ServerForm server={s} onDone={done} onDirty={setDirty} /> : <ServerCard server={s} onEdit={() => setForm(s.id)} locked={dirty} />}
              </li>
            ))}
          </ul>
        </div>
        <YumeServerCard />
        <RemoteAccess />
      </div>
    </Modal>
  );
}

function TextButton({ opens, onOpen, disabled, children }: { opens: string; onOpen: (form: string) => void; disabled: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      data-opens={opens}
      onClick={() => onOpen(opens)}
      disabled={disabled}
      className="yume-press flex h-8 items-center gap-1 rounded-chip px-2 text-sm font-medium text-sky-ink hover:bg-sky/8 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function transportSummary(t: McpTransportConfig) {
  return t.type === "stdio" ? [t.command, ...(t.args ?? [])].join(" ") : t.url;
}

function ServerCard({ server, onEdit, locked }: { server: McpServerInfo; onEdit: () => void; locked: boolean }) {
  const t = useT();
  const tools = useApp((s) => s.mcpTools[server.id]);
  const homeDir = useApp((s) => s.daemon?.homeDir);
  const summary = transportSummary(server.transport)
    .split(" ")
    .map((part) => displayPath(part, homeDir))
    .join(" ");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const state = server.state;

  useEffect(() => {
    if (open && state.status === "connected" && !tools) attempt(loadMcpTools(server.id));
  }, [open, state.status, tools, server.id]);

  async function test() {
    setBusy(true);
    setFailure(null);
    try {
      const s = await testMcpServer(server.id);
      if (s.state.status === "connected") setOpen(true);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-bubble bg-cloud-warm ring-1 ring-cloud-shade">
      <div className="flex items-center gap-3 px-4 py-3 phone:flex-wrap phone:gap-y-1.5">
        <Switch
          checked={server.enabled}
          onChange={(enabled) => void updateMcpServer(server.id, { enabled }).catch((e: unknown) => setFailure(e instanceof Error ? e.message : String(e)))}
          label={t.mcp.enable(server.name)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={cx("truncate text-sm font-medium", server.enabled ? "text-ink" : "text-ink-mute")}>{server.name}</span>
            <span className="shrink-0 rounded-full bg-cloud-line px-1.5 py-px font-mono text-2xs text-ink-mute uppercase">{server.transport.type}</span>
          </div>
          <p className="truncate font-mono text-xs text-ink-mute" title={summary}>
            {summary}
          </p>
        </div>
        {/* On a phone, on a line of their own under the name. */}
        <div className="group/actions flex shrink-0 items-center gap-3 phone:w-full phone:justify-end phone:gap-2 phone:pl-12">
          {/* They leave their place to the question of the last one: the name of the server stays in full. */}
          <div className="contents group-has-[[data-armed]]/actions:hidden">
            <StatusPill server={server} />
            <button
              type="button"
              onClick={() => void test()}
              disabled={busy || !server.enabled}
              className="shrink-0 rounded-chip px-2.5 py-1 text-sm font-medium text-sky-ink hover:bg-sky/8 disabled:opacity-50 phone:ml-auto"
            >
              {busy ? t.mcp.testing : t.mcp.test}
            </button>
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              disabled={state.status !== "connected"}
              className="grid size-7 shrink-0 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink disabled:opacity-40"
              aria-expanded={open}
              aria-label={t.mcp.showTools}
              title={t.mcp.showTools}
            >
              <IconChevron width={16} height={16} className={cx("transition-transform", open && "rotate-180")} />
            </button>
            <button
              type="button"
              data-opens={server.id}
              onClick={onEdit}
              disabled={locked}
              className="grid size-7 shrink-0 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink disabled:opacity-40"
              aria-label={t.mcp.edit(server.name)}
              title={t.mcp.edit(server.name)}
            >
              <IconPencil width={15} height={15} />
            </button>
          </div>
          <RemoveButton label={t.mcp.remove(server.name)} confirm={t.mcp.removeConfirm} onRemove={() => attempt(removeMcpServer(server.id))} />
        </div>
      </div>
      {(failure || state.status === "error") && (
        <p role="alert" className="whitespace-pre-line border-t border-cloud-line px-4 py-2 text-xs text-ember-ink [overflow-wrap:anywhere]">
          {failure ?? (state.status === "error" ? state.error : null)}
        </p>
      )}
      {open && state.status === "connected" && (
        <ul className="yume-scroll max-h-64 space-y-1.5 overflow-y-auto border-t border-cloud-line px-4 py-3">
          {!tools && <li className="text-xs text-ink-mute">{t.common.loading}</li>}
          {tools?.map((tool) => (
            <li key={tool.name} className="text-xs">
              <span className="font-mono font-medium text-ink">{tool.name}</span>
              {tool.description && (
                <span className="text-ink-mute">
                  {t.common.colon}
                  {tool.description.trim().split("\n")[0]}
                </span>
              )}
            </li>
          ))}
          {tools?.length === 0 && <li className="text-xs text-ink-mute">{t.mcp.noTools}</li>}
        </ul>
      )}
    </div>
  );
}

function StatusPill({ server }: { server: McpServerInfo }) {
  const t = useT();
  const s = server.state;
  const [text, className] =
    s.status === "connected"
      ? [t.mcp.toolCount(s.toolCount), "bg-leaf/12 text-leaf-ink"]
      : s.status === "connecting"
        ? [t.common.connecting, "bg-glow/25 text-ink"]
        : s.status === "error"
          ? [t.common.error, "bg-ember/10 text-ember-ink"]
          : [server.enabled ? t.mcp.untested : t.mcp.off, "bg-cloud-line text-ink-mute"];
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

function stdioLine(t: McpTransportConfig) {
  return t.type === "stdio" ? [t.command, ...(t.args ?? [])].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ") : "";
}
const pairs = (rec: Record<string, string> | undefined, sep: string) =>
  Object.entries(rec ?? {})
    .map(([k, v]) => `${k}${sep}${v}`)
    .join("\n");

/** Escape closes the form alone. With something typed, the window asks before dropping it. */
function closeOnEscape(e: KeyboardEvent, close: () => void) {
  if (e.key !== "Escape") return;
  e.preventDefault();
  close();
}

/** Add a server, or edit one (`server` given): labeled fields, the transport as a segmented choice. */
function ServerForm({ server, onDone, onDirty }: { server?: McpServerInfo; onDone: () => void; onDirty: (dirty: boolean) => void }) {
  const t = useT();
  const initial = server?.transport;
  const [type, setType] = useState<"stdio" | "http">(initial?.type ?? "stdio");
  const [name, setName] = useState(server?.name ?? "");
  const [command, setCommand] = useState(initial?.type === "stdio" ? stdioLine(initial) : "");
  const [env, setEnv] = useState(initial?.type === "stdio" ? pairs(initial.env, "=") : "");
  const [url, setUrl] = useState(initial?.type === "http" ? initial.url : "");
  const [headers, setHeaders] = useState(initial?.type === "http" ? pairs(initial.headers, ": ") : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const start = useRef({ type, name, command, env, url, headers });
  const dirty = JSON.stringify({ type, name, command, env, url, headers }) !== JSON.stringify(start.current);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const others = useApp((s) => s.mcpServers).filter((s) => s.id !== server?.id);
  const [cmd, ...args] = splitArgs(command);
  /** Its name when the field stays empty. */
  const given = (transport: McpTransportConfig) => freeName(nameFor(transport), others.map((s) => s.name));
  const suggested = type === "stdio" ? cmd && given({ type, command: cmd, args }) : URL.canParse(url) && given({ type, url });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    let transport: McpTransportConfig;
    if (type === "stdio") {
      if (!cmd) return setError(t.mcp.commandRequired);
      transport = { type: "stdio", command: cmd, args, env: parsePairs(env, /^([^=]+)=(.*)$/) };
      if (initial?.type === "stdio" && initial.cwd) transport.cwd = initial.cwd;
    } else {
      try {
        new URL(url);
      } catch {
        return setError(t.mcp.invalidUrl);
      }
      transport = { type: "http", url, headers: parsePairs(headers, /^([^:]+):(.*)$/) };
    }
    const finalName = name.trim() || given(transport);
    setBusy(true);
    try {
      if (server) {
        await updateMcpServer(server.id, { name: finalName, transport });
      } else {
        await addMcpServer(finalName, transport);
      }
      onDirty(false);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => !dirty && closeOnEscape(e, onDone)}
      className="space-y-3 rounded-bubble bg-cloud-line/50 p-4"
      aria-label={server ? t.mcp.edit(server.name) : t.mcp.addServer}
    >
      <div className="flex items-end gap-2">
        <Field label={t.mcp.name} className="flex-1">
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={suggested || t.mcp.namePlaceholder} className={FIELD} />
        </Field>
        <Segmented
          label={t.mcp.transport}
          value={type}
          options={[
            { id: "stdio", label: t.mcp.command, title: t.mcp.commandHint },
            { id: "http", label: "HTTP", title: t.mcp.httpHint },
          ]}
          onChange={setType}
          className="mb-1"
        />
      </div>
      {type === "stdio" ? (
        <>
          <Field label={t.mcp.command} hint={t.mcp.commandHint}>
            <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx -y @modelcontextprotocol/server-filesystem ~/projects" className={cx(FIELD, "font-mono text-xs")} />
          </Field>
          <Field label={t.mcp.environment} hint={t.mcp.environmentHint}>
            <textarea value={env} onChange={(e) => setEnv(e.target.value)} rows={2} placeholder="KEY=value" className={cx(FIELD, "resize-none font-mono text-xs")} />
          </Field>
        </>
      ) : (
        <>
          <Field label={t.common.url} hint={t.mcp.httpHint}>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/mcp" className={cx(FIELD, "font-mono text-xs")} />
          </Field>
          <Field label={t.mcp.headers} hint={t.mcp.headersHint}>
            <textarea value={headers} onChange={(e) => setHeaders(e.target.value)} rows={2} placeholder="Authorization: Bearer …" className={cx(FIELD, "resize-none font-mono text-xs")} />
          </Field>
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-ember-ink">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            onDirty(false);
            onDone();
          }}
          className="rounded-chip px-3 py-1.5 text-sm text-ink-soft hover:bg-cloud-line"
        >
          {t.common.cancel}
        </button>
        <button type="submit" disabled={busy} className="rounded-chip bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60">
          {server ? t.common.save : t.common.add}
        </button>
      </div>
    </form>
  );
}

/** Paste an `mcpServers` snippet from another app's config: every server in it is added. */
function PasteForm({ onDone, onDirty }: { onDone: () => void; onDirty: (dirty: boolean) => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => onDirty(text.trim() !== ""), [text, onDirty]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    let servers;
    try {
      servers = parseMcpJson(text);
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      return setError(code === "json" ? t.mcp.pasteInvalid : t.mcp.pasteNone);
    }
    setBusy(true);
    try {
      const known = getState().mcpServers;
      for (const { name, transport } of servers) {
        // Pasted again, a config brings its changes.
        const same = known.find((s) => s.name === name);
        await (same ? updateMcpServer(same.id, { enabled: true, transport }) : addMcpServer(name, transport));
      }
      onDirty(false);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => !text.trim() && closeOnEscape(e, onDone)}
      className="space-y-3 rounded-bubble bg-cloud-line/50 p-4"
      aria-label={t.mcp.pasteJson}
    >
      <Field label={t.mcp.pasteJson} hint={t.mcp.pasteHint}>
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          spellCheck={false}
          placeholder={'{\n  "mcpServers": {\n    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "~"] }\n  }\n}'}
          className={cx(FIELD, "resize-y font-mono text-xs")}
        />
      </Field>
      {error && (
        <p role="alert" className="text-xs text-ember-ink">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            onDirty(false);
            onDone();
          }}
          className="rounded-chip px-3 py-1.5 text-sm text-ink-soft hover:bg-cloud-line"
        >
          {t.common.cancel}
        </button>
        <button type="submit" disabled={busy || !text.trim()} className="rounded-chip bg-sky px-3.5 py-1.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] disabled:opacity-60">
          {t.mcp.import}
        </button>
      </div>
    </form>
  );
}

/** Yume seen from outside: an assistant can drive threads through this MCP server. */
function YumeServerCard() {
  const t = useT();
  const daemon = useApp((s) => s.daemon);
  const target = useApp((s) => s.target);
  const [reveal, setReveal] = useState(false);
  const { copied, copy } = useCopy();

  // Public address declared to the daemon, otherwise the WebSocket address as http(s).
  const url = useMemo(() => {
    if (daemon?.publicMcpUrl) return daemon.publicMcpUrl;
    if (!target) return daemon?.mcpUrl ?? "";
    const ws = new URL(target.url);
    return `${ws.protocol === "wss:" ? "https:" : "http:"}//${ws.host}/mcp`;
  }, [target, daemon]);
  const token = target?.token ?? "";
  const masked = maskToken(token);
  const config = (tok: string) => JSON.stringify({ mcpServers: { yume: { type: "http", url, headers: { Authorization: `Bearer ${tok}` } } } }, null, 2);

  return (
    <aside aria-label={t.mcp.yumeServer} className="h-fit space-y-3 rounded-bubble bg-sky p-4 text-white shadow-[var(--shadow-ink)]">
      <h2 className="text-sm font-semibold">{t.mcp.yumeServer}</h2>
      <dl className="space-y-2 text-xs">
        <div>
          <dt className="text-white/85">{t.common.url}</dt>
          <dd className="flex items-center gap-1.5 font-mono">
            <span className="min-w-0 truncate">{url}</span>
            <button type="button" onClick={() => copy("url", url)} className="grid size-7 shrink-0 place-items-center rounded-icon text-white/70 hover:bg-white/12 hover:text-white" aria-label={t.mcp.copyUrl}>
              {copied === "url" ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
            </button>
          </dd>
        </div>
        <div>
          <dt className="text-white/85">{t.common.token}</dt>
          <dd className="flex items-center gap-1.5 font-mono">
            <span className="min-w-0 truncate">{reveal ? token : masked}</span>
            <button type="button" onClick={() => setReveal((v) => !v)} className="grid size-7 shrink-0 place-items-center rounded-icon text-white/70 hover:bg-white/12 hover:text-white" aria-label={reveal ? t.mcp.hideToken : t.mcp.showToken}>
              <IconEye width={14} height={14} />
            </button>
            <button type="button" onClick={() => copy("token", token)} className="grid size-7 shrink-0 place-items-center rounded-icon text-white/70 hover:bg-white/12 hover:text-white" aria-label={t.mcp.copyToken}>
              {copied === "token" ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
            </button>
          </dd>
        </div>
      </dl>
      <button
        type="button"
        onClick={() => copy("config", config(token))}
        className="flex w-full items-center justify-center gap-1.5 rounded-chip bg-white/8 px-3 py-1.5 text-xs font-medium hover:bg-white/16"
      >
        {copied === "config" ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
        {t.mcp.copyConfig}
      </button>
    </aside>
  );
}

const TOOL_GROUPS: { id: keyof Messages["mcp"]["groups"]; tools: string[] }[] = [
  { id: "discover", tools: ["list_projects", "add_project", "list_providers", "list_threads", "get_thread"] },
  { id: "act", tools: ["create_thread", "send_message", "send_queued_now", "remove_queued_message", "update_thread", "interrupt_thread"] },
  { id: "follow", tools: ["wait_for_thread", "read_thread", "get_thread_activity", "get_thread_changes"] },
  { id: "approve", tools: ["list_approvals", "respond_approval", "settle_thread", "reopen_thread"] },
];

/** Remote assistants (Grok Bot, OpenBot or any MCP client): expose Yume, then paste URL and header. */
export function RemoteAccess() {
  const t = useT();
  const [shown, setShown] = useState(false);
  const daemon = useApp((s) => s.daemon);
  const token = useApp((s) => s.target?.token ?? "");
  const [tab, setTab] = useState<Recipe["id"]>("tailscale");
  const { copied, copy } = useCopy();
  const port = daemon?.port || 7420;
  const host = daemon?.hostname || "my-host";
  const recipe = RECIPES.find((r) => r.id === tab) ?? RECIPES[0]!;
  const [tailnetHost, setTailnetHost] = useState<string | null>(null);
  useEffect(() => {
    setTailnetHost(null);
    if (!shown || tab !== "tailscale" || !daemon) return;
    let active = true;
    void call("remote.tailnetHost", {}).then(
      (name) => { if (active) setTailnetHost(name); },
      () => {}, // Older daemons keep the placeholder.
    );
    return () => { active = false; };
  }, [shown, tab, daemon]);

  const guideUrl = recipe.url(port, host, tailnetHost);
  const { url, live } = botEndpoint(recipe, daemon?.publicMcpUrl, port, host, tailnetHost);
  const header = `Authorization: Bearer ${token}`;
  const masked = token ? `Authorization: Bearer ${maskToken(token)}` : "";
  const config = JSON.stringify({ mcpServers: { yume: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);

  return (
    <section aria-label={t.mcp.remoteAccess} className="space-y-4 md:col-span-2">
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-expanded={shown}
        className="yume-item flex w-full items-center gap-2 rounded-chip py-1.5 text-left"
      >
        <IconChevron width={16} height={16} className={cx("shrink-0 text-ink-mute transition-transform", !shown && "-rotate-90")} />
        <span className="shrink-0 text-sm font-semibold text-ink">{t.mcp.remoteAccess}</span>
        <span className="truncate text-xs text-ink-mute">{t.mcp.remoteHint}</span>
      </button>
      {shown && (
        <>
      <div className="rounded-bubble bg-cloud-warm p-5 ring-1 ring-cloud-line">
        <h2 className="text-sm font-semibold text-ink">{t.mcp.bots.title}</h2>
        <p className="text-xs text-ink-mute">{t.mcp.bots.subtitle}</p>
        <div className="mt-4 grid gap-6 md:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-ink">{t.mcp.bots.expose}</h3>
              <Segmented label={t.mcp.method} size="sm" value={tab} options={RECIPES.map((r) => ({ id: r.id, label: r.label }))} onChange={setTab} />
            </div>
            <p className="text-xs text-ink-soft">{t.mcp.bots.hint[recipe.id]}</p>
            <CopyBlock label={recipe.file ?? t.mcp.run} text={recipe.command(port, host)} id="cmd" copied={copied} copy={copy} />
            {recipe.announce && (
              <CopyBlock label={t.mcp.bots.announce} text={`YUME_PUBLIC_URL=${guideUrl.replace(/\/mcp$/, "")}`} id="env" copied={copied} copy={copy} />
            )}
          </div>
          <div className="min-w-0 space-y-3">
            <h3 className="text-xs font-semibold text-ink">{t.mcp.bots.connect}</h3>
            <CopyField label={t.common.url} display={url} value={url} id="bot-url" copied={copied} copy={copy} badge={live ? t.mcp.bots.live : undefined} />
            <CopyField label={t.mcp.bots.header} display={masked} value={header} id="bot-header" copied={copied} copy={copy} />
            <button
              type="button"
              onClick={() => copy("bot-config", config)}
              className="yume-press flex w-full items-center justify-center gap-1.5 rounded-chip bg-sky px-3 py-2 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)]"
            >
              {copied === "bot-config" ? <IconCheck width={16} height={16} /> : <IconCopy width={16} height={16} />}
              {copied === "bot-config" ? t.mcp.bots.copied : t.mcp.copyConfig}
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-bubble bg-cloud-warm p-5 ring-1 ring-cloud-line">
        <h2 className="text-sm font-semibold text-ink">{t.mcp.tools}</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {TOOL_GROUPS.map((g) => (
            <div key={g.id}>
              <h3 className="text-2xs font-semibold tracking-wide text-ink-mute uppercase">{t.mcp.groups[g.id]}</h3>
              <ul className="mt-1.5 space-y-1">
                {g.tools.map((name) => (
                  <li key={name} className="font-mono text-2xs text-ink-soft">
                    {name}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
        </>
      )}
    </section>
  );
}

/** One value to paste into the bot: shown (masked if secret), copied in full. */
function CopyField({
  label,
  display,
  value,
  id,
  copied,
  copy,
  badge,
}: {
  label: string;
  display: string;
  value: string;
  id: string;
  copied: string | null;
  copy: (k: string, t: string) => void;
  badge?: string;
}) {
  const t = useT();
  return (
    <div>
      <p className="mb-1 flex items-center gap-1.5 text-2xs font-medium text-ink-mute">
        {label}
        {badge && <span className="rounded-full bg-leaf/12 px-1.5 text-leaf-ink">{badge}</span>}
      </p>
      <div className="flex items-center gap-2 rounded-chip bg-cloud px-3 py-2 ring-1 ring-cloud-shade">
        <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink" title={display}>
          {display}
        </code>
        <button
          type="button"
          onClick={() => copy(id, value)}
          className="grid size-7 shrink-0 place-items-center rounded-icon text-ink-mute hover:bg-cloud-line hover:text-ink"
          aria-label={t.mcp.copyLabel(label)}
        >
          {copied === id ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
        </button>
      </div>
    </div>
  );
}

function CopyBlock({ label, text, id, copied, copy }: { label: string; text: string; id: string; copied: string | null; copy: (k: string, t: string) => void }) {
  const t = useT();
  return (
    <div>
      <p className="mb-1 text-2xs font-medium text-ink-mute">{label}</p>
      <div className="relative">
        <pre className="rounded-chip bg-night px-3 py-2.5 pr-9 font-mono text-2xs leading-relaxed break-words whitespace-pre-wrap text-night-ink">{text}</pre>
        <button
          type="button"
          onClick={() => copy(id, text)}
          className="absolute top-1 right-1 grid size-7 place-items-center rounded-icon text-night-ink/60 hover:bg-white/10 hover:text-night-ink"
          aria-label={t.mcp.copyLabel(label)}
        >
          {copied === id ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />}
        </button>
      </div>
    </div>
  );
}
