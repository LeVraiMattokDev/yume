import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { McpServer, type ServerContext } from "@modelcontextprotocol/server";
import { ROUTINE_MIN_MINUTES, routineTrigger, type Baku, type Thread, type ToolCategory } from "@yume/protocol";
import { nanoid } from "nanoid";
import { z } from "zod";
import { isAgentFile } from "../providers/edits.ts";
import type { TurnRunner } from "../turns.ts";
import { describeTrigger } from "./brief.ts";
import { BrowserError, hostOf, type BakuBrowser } from "./browser.ts";
import { clicksWith, CONSEQUENCES, consequenceOf, consequenceOfAnswer, mustAsk, worst, type Consequence } from "./gate.ts";
import { parseKeys, SHIFT } from "./keys.ts";
import type { Located } from "./page-script.ts";
import type { BakuService } from "./service.ts";

export interface BakuToolDeps {
  bakus: BakuService;
  turns: TurnRunner;
  dataDir: string;
  version: string;
  /** See `ProviderAdapter.toolSeconds`. */
  toolSeconds?: number;
}

/** Page text given at once: enough for most pages, the rest comes in parts. */
const PART = 14_000;
/** What an action answers with when it led to another page. */
const ARRIVAL = 6_000;
const CHANGES = 3_000;
/** The user has this long to answer; the Baku then goes on as if they had said no. */
const ANSWER_MS = 60 * 60_000;
const ASK_BAKU_MS = 10 * 60_000;
const MAX_WAIT_S = 60;
const MAX_FILE = 400_000;

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type Answer = { content: Content[]; isError?: boolean };
const text = (value: string): Answer => ({ content: [{ type: "text", text: value }] });

/** The call a turn still waits for, when its agent cannot wait that long. */
const unfinished = new WeakMap<object, Promise<Answer>>();

/** Cuts at the end of a line. */
function part(lines: string[], from: number, max: number): { body: string; next: number | null } {
  let size = 0;
  let i = from;
  for (; i < lines.length; i++) {
    size += lines[i]!.length + 1;
    if (size > max && i > from) break;
  }
  return { body: lines.slice(from, i).join("\n"), next: i < lines.length ? i : null };
}

const ref = z
  .string()
  .regex(/^\[?[a-z]*\d+\]?$/)
  .transform((r) => r.replace(/[[\]]/g, ""))
  .describe('Reference of a control, as read: "12" for [12 button "Send"]');

const consequence = z
  .enum(CONSEQUENCES)
  .optional()
  .describe(
    "Required when this has an effect outside the browser: buy (spends money or commits to), send (message, form, application), publish (post, comment, review, follow), delete (or cancel), sign (accept terms, a contract). Leave out for plain navigation, search, filters, adding to a cart",
  );

const ACT: Record<Consequence, string> = { buy: "Buy", send: "Send", publish: "Publish", delete: "Delete", sign: "Accept" };

/** The MCP server a Baku's agent sees instead of the one that drives Yume's threads. */
export function createBakuMcpServer(deps: BakuToolDeps, baku: Baku, thread: Thread): McpServer {
  const { bakus, turns } = deps;
  const server = new McpServer({ name: "yume", version: deps.version }, { instructions: `The browser, memory and routines of ${baku.name}.` });
  // Each request gets its own server: what a stopped turn asked for never goes on in the next one.
  const turn = turns.current(baku.threadId);
  const turnId = turn?.turnId;
  const act = <T>(work: (browser: BakuBrowser) => Promise<T>, restore = true) => bakus.act(baku.id, turnId, work, restore);

  const refusal = (err: unknown): Answer => ({ ...text(err instanceof Error ? err.message : String(err)), isError: true });
  /** Aborted when the agent leaves before the answer. */
  let call: AbortSignal | undefined;

  /** Answers before the agent gives up. A call that takes longer goes on, and `keep_waiting` has its answer. */
  const inTime = async (answer: Promise<Answer>): Promise<Answer> => {
    if (!deps.toolSeconds || !turn) return answer;
    unfinished.set(turn, answer);
    const given = await Promise.race([answer, new Promise<null>((r) => setTimeout(r, deps.toolSeconds! * 1000, null).unref())]);
    if (given && !call?.aborted) unfinished.delete(turn);
    return given ?? text("Not done yet: the user may have to answer first. Call keep_waiting until it is, and nothing else meanwhile.");
  };

  /** Registers a tool; what it refuses is an answer for the Baku, not a failure of the server. */
  const tool = <S extends z.ZodObject>(name: string, description: string, inputSchema: S, run: (args: z.output<S>) => Promise<Answer>) => {
    server.registerTool(name, { description, inputSchema }, (async (args: z.output<S>, ctx: ServerContext) => {
      if (turn && unfinished.has(turn)) return refusal("Your last call is not done yet: call keep_waiting first.");
      call = ctx.mcpReq.signal;
      return inTime(run(args).catch(refusal));
    }) as never);
  };

  /** What another Baku asks for is not what the user asked for, whatever they let this one do. */
  const forAnother = turn?.origin?.by === "baku";

  /** Asks the user, with a card in the conversation. `scope`: what "always allow" covers; absent, each time is asked again. */
  const askUser = async (title: string, input: Record<string, unknown>, scope?: string) => {
    if (!turns.goesOn(baku.threadId, turnId)) throw new BrowserError("Stopped");
    const toolName = `baku:${scope && !forAnother ? scope : nanoid(8)}`;
    // An agent that gave up would ask again: the answer to this card must not count then.
    return (await turns.requestApproval(baku.threadId, { toolName, title, input, expiresInMs: ANSWER_MS }, deps.toolSeconds ? undefined : call)) === "allow";
  };

  /** The site an action is for: the one of the frame it is in, when the page holds others. */
  const site = (browser: BakuBrowser, url = browser.url) => hostOf(/^https?:/.test(url) ? url : browser.url);

  const trust = forAnother ? "careful" : baku.trust;

  /**
   * Asks before an action with consequences. Money is asked every time. The user may take a while, use
   * the browser meanwhile, and the page may move on: `target` must still be what they said yes to.
   */
  const allowed = async (browser: BakuBrowser, what: Consequence | null, label: string, target: () => Promise<string> | string, url?: string) => {
    if (!mustAsk(trust, what)) return;
    const before = await target();
    const where = site(browser, url);
    const ok = await askUser(`${ACT[what!]} · ${label || where}`, { kind: what, site: where, page: browser.url }, what === "buy" ? undefined : `${what}@${where}`);
    if (!ok) throw new BrowserError("The user did not allow this. Do not try it another way: go on without it, or say what is left to do.");
    // They may have taken the mouse to have a look before answering.
    await bakus.waitForHands(baku.id, turnId);
    if ((await target()) !== before) throw new BrowserError("The page changed while the user was answering. Read it again.");
  };

  /** What Enter or Space would act on. */
  const underKeys = async (browser: BakuBrowser) => {
    const el = await browser.focused();
    return `${browser.url} ${el?.url} ${el?.role} ${el?.label}`;
  };

  const notices = (browser: BakuBrowser) => browser.takeNotices().map((n) => `(${n})`);

  const wholePage = async (browser: BakuBrowser, from: number, max: number) => {
    const { page } = await browser.read();
    const { body, next } = part(page.lines, from, max);
    const position = page.screens > 1.2 ? `, ${page.screens} screens tall, now at ${page.at}` : "";
    return [
      `${page.title || "(no title)"}\n${page.url}${position}`,
      ...notices(browser),
      "",
      body || "(nothing to read here yet)",
      ...(next === null ? [] : [`(more: read with from=${next}, ${page.lines.length} lines in all)`]),
    ].join("\n");
  };

  /** What an action led to: the new page, or the lines that changed on this one. */
  const outcome = async (browser: BakuBrowser, before: string, done: string) => {
    if (browser.dialog) return text([done, ...notices(browser), `The page is asking: "${browser.dialog.message}". Answer it with dialog.`].join("\n"));
    if (browser.url !== before) return text(`${done}\n\n${await wholePage(browser, 0, ARRIVAL)}`);
    const { fresh } = await browser.read();
    const { body, next } = part(fresh, 0, CHANGES);
    const changes = fresh.length ? `Now on the page:\n${body}${next === null ? "" : "\n(and more: read)"}` : "Nothing changed in the text of the page.";
    return text([done, ...notices(browser), "", changes].join("\n"));
  };

  const named = (el: Located) => (el.label ? `${el.role} "${el.label}"` : el.role);

  const reach = async (browser: BakuBrowser, target: string) => {
    const el = await browser.locate(target);
    if (el.disabled) throw new BrowserError(`[${target}] ${named(el)} is disabled.`);
    if (el.coveredBy) throw new BrowserError(`[${target}] ${named(el)} is behind ${el.coveredBy}. Close what covers it first.`);
    return el;
  };

  /* Browser */

  tool("open", "Opens an address in the browser and reads the page.", z.object({ url: z.string().min(1).max(4096), newTab: z.boolean().default(false) }), async ({ url, newTab }) => {
    const address = withScheme(url.trim());
    if (!address) throw new BrowserError("Only http and https addresses.");
    return act(async (b) => {
      await (newTab ? b.newTab(address) : b.goto(address));
      return text(await wholePage(b, 0, PART));
    }, false);
  });

  tool(
    "read",
    "Reads the current page as text, with its controls and their references.",
    z.object({ from: z.number().int().min(0).default(0).describe("Line to start at, to go on with a long page") }),
    async ({ from }) => act(async (b) => text(await wholePage(b, from, PART))),
  );

  tool("click", "Clicks a control.", z.object({ ref, consequence, double: z.boolean().default(false) }), async ({ ref: target, consequence: declared, double }) =>
    act(async (b) => {
      let el = await reach(b, target);
      const nested = consequenceOf(el.inner, undefined);
      await allowed(b, worst([consequenceOf(el, declared), nested]), nested ? el.inner!.label : el.label, async () => {
        el = await reach(b, target);
        return `${el.url} ${el.label} ${el.inner?.label}`;
      }, el.url);
      const before = b.url;
      await b.click(el, double ? 2 : 1);
      return outcome(b, before, `Clicked ${named(el)}`);
    }),
  );

  tool(
    "type",
    "Replaces the text of a field. With enter, presses Enter after it.",
    z.object({ ref, text: z.string().max(50_000), enter: z.boolean().default(false), consequence }),
    async ({ ref: target, text: value, enter, consequence: declared }) =>
      act(async (b) => {
        const el = await reach(b, target);
        if (el.type === "password") throw new BrowserError("Passwords are the user's to type: call hand_over.");
        const before = b.url;
        if (el.editable) await b.write(target, value);
        else if ((await b.setValue(target, value)) !== value) throw new BrowserError(`[${target}] ${named(el)} did not take "${value}".`);
        if (!enter) return outcome(b, before, `Typed in ${named(el)}`);
        // The page may have moved the focus: Enter goes where it is now.
        const at = await b.focused();
        const clicks = at !== null && clicksWith(at, "Enter");
        await allowed(b, worst([consequenceOf(el, declared, true), consequenceOf(at, undefined, !clicks)]), (clicks && at.label) || el.form?.submitLabel || el.label, () => underKeys(b), at?.url);
        await b.press(parseKeys("Enter")!);
        return outcome(b, before, `Typed in ${named(el)} and pressed Enter`);
      }),
  );

  tool("select", "Chooses an option of a list by its text.", z.object({ ref, option: z.string().min(1).max(500) }), async ({ ref: target, option }) =>
    act(async (b) => {
      const el = await b.locate(target);
      const before = b.url;
      const picked = await b.choose(target, option);
      if (!picked) throw new BrowserError(`[${target}] ${named(el)} is not a list: click it, then click the option.`);
      if ("options" in picked) throw new BrowserError(`No such option. There are: ${picked.options.join(" / ")}`);
      await b.settle();
      return outcome(b, before, `Chose "${picked.chosen}" in ${named(el)}`);
    }),
  );

  tool("press", 'Presses a key or a shortcut in the field that has the focus: "Enter", "Escape", "ArrowDown", "ctrl+a".', z.object({ keys: z.string().min(1).max(40), consequence }), async ({ keys, consequence: declared }) =>
    act(async (b) => {
      const stroke = parseKeys(keys);
      if (!stroke) throw new BrowserError(`Unknown key: ${keys}`);
      const el = await b.focused();
      // On a button, Enter and Space are a click. In a text of several lines, Shift+Enter only breaks the line.
      const clicks = el !== null && clicksWith(el, stroke.key);
      const enters = stroke.key === "Enter" && !(el?.editable === "multi" && stroke.modifiers === SHIFT);
      const what = clicks || enters ? consequenceOf(el, declared, !clicks) : (declared ?? null);
      await allowed(b, what, (clicks ? el.label : el?.form?.submitLabel || el?.label) || keys, () => underKeys(b), el?.url);
      const before = b.url;
      await b.press(stroke);
      return outcome(b, before, `Pressed ${keys}`);
    }),
  );

  tool(
    "scroll",
    "Scrolls the page, for content that only loads when it comes into view. No need to scroll to read or click.",
    z.object({ screens: z.number().min(-20).max(20).default(1).describe("Down when positive") }),
    async ({ screens }) =>
      act(async (b) => {
        const before = b.url;
        await b.scroll(screens);
        return outcome(b, before, `Scrolled ${screens < 0 ? "up" : "down"}`);
      }),
  );

  tool("hover", "Moves the mouse over a control, to open a menu or a tooltip.", z.object({ ref }), async ({ ref: target }) =>
    act(async (b) => {
      const el = await reach(b, target);
      const before = b.url;
      await b.hover(el);
      return outcome(b, before, `Over ${named(el)}`);
    }),
  );

  tool("go", "Goes back, forward, or loads the page again.", z.object({ where: z.enum(["back", "forward", "reload"]) }), async ({ where }) =>
    act(async (b) => {
      await b.move(where);
      return text(await wholePage(b, 0, ARRIVAL));
    }),
  );

  tool(
    "wait",
    "Waits for a text to appear on the page, or simply for some time.",
    z.object({ text: z.string().max(500).optional(), seconds: z.number().min(1).max(MAX_WAIT_S).default(15) }),
    async ({ text: wanted, seconds }) =>
      act(async (b) => {
        const before = b.url;
        const deadline = Date.now() + seconds * 1000;
        while (Date.now() < deadline) {
          if (wanted && (await b.hasText(wanted))) return outcome(b, before, `"${wanted}" is there`);
          await new Promise((r) => setTimeout(r, 400));
          if (!turns.goesOn(baku.threadId, turnId)) throw new BrowserError("Stopped");
        }
        return outcome(b, before, wanted ? `"${wanted}" did not appear in ${seconds} s` : `Waited ${seconds} s`);
      }),
  );

  tool("screenshot", "Takes a picture of the visible part of the page. Costs more than read: for layouts, pictures, charts.", z.object({}), async () =>
    act(async (b) => ({ content: [{ type: "image", data: await b.screenshot(), mimeType: "image/jpeg" }] })),
  );

  tool(
    "tabs",
    "Lists the open tabs, shows one or closes one.",
    z.object({ action: z.enum(["list", "show", "close"]).default("list"), tab: z.number().int().min(1).optional().describe("Number of the tab in the list") }),
    async ({ action, tab }) =>
      act(async (b) => {
        const target = tab ? b.list()[tab - 1] : undefined;
        if (action !== "list") {
          if (!target) throw new BrowserError("Give the number of a tab in the list.");
          await (action === "show" ? b.show(target.id) : b.closeTab(target.id));
        }
        return text(b.list().map((t, i) => `${i + 1}. ${t.title || "(no title)"} ${t.url}${t.id === b.activeTab ? " (in front)" : ""}`).join("\n"));
      }),
  );

  tool("dialog", "Answers the question a page asks in a box of the browser (confirm, prompt).", z.object({ accept: z.boolean(), text: z.string().max(2000).optional(), consequence }), async ({ accept, text: answer, consequence: declared }) =>
    act(async (b) => {
      const question = b.dialog?.message ?? "";
      if (accept) await allowed(b, consequenceOfAnswer(question, declared), question, () => b.dialog?.message ?? "");
      const before = b.url;
      await b.answerDialog(accept, answer);
      return outcome(b, before, accept ? "Said yes" : "Said no");
    }),
  );

  tool(
    "upload",
    "Gives a file to a file picker: the one with this reference, or without one the picker a click just opened.",
    z.object({ ref: ref.optional(), files: z.array(z.string().min(1).max(1024)).min(1).max(10).describe("Files of your working folder, or attached by the user") }),
    async ({ ref: target, files }) =>
      act(async (b) => {
        const paths = files.map((f) => ownFile(f));
        const names = files.map((f) => basename(f)).join(", ");
        const before = b.url;
        if (trust === "careful") {
          const address = await b.addressOf(target ?? null);
          const where = site(b, address);
          if (!(await askUser(`Upload · ${names}`, { kind: "upload", site: where, page: before }, `upload@${where}`))) throw new BrowserError("The user did not allow this upload.");
          await bakus.waitForHands(baku.id, turnId);
          if (b.url !== before || (await b.addressOf(target ?? null)) !== address) throw new BrowserError("The page changed while the user was answering. Read it again.");
        }
        await b.upload(target ?? null, paths);
        return outcome(b, before, `Gave ${names}`);
      }),
  );

  /** A web page must not be able to talk a Baku into uploading the rest of the disk. */
  const ownFile = (path: string) => {
    const roots = [bakus.filesDir(baku.id), join(deps.dataDir, "attachments", baku.threadId)].filter(existsSync).map((r) => realpathSync(r));
    const full = resolve(bakus.filesDir(baku.id), path);
    if (!existsSync(full) || !statSync(full).isFile()) throw new BrowserError(`File not found: ${path}`);
    const real = realpathSync(full);
    if (!roots.some((root) => isInside(root, real))) throw new BrowserError(`${path} is outside your working folder. Ask the user to attach it.`);
    return real;
  };

  /* Files: Codex goes without a terminal here, which is also how it reads */

  if (thread.providerId === "codex") {
    const home = bakus.filesDir(baku.id);
    tool("list_files", "Lists the files of your working folder.", z.object({}), async () => {
      const files = readdirSync(home, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
      const lines = files.slice(0, 500).map((f) => {
        const path = join(f.parentPath, f.name);
        return `${relative(home, path).replaceAll("\\", "/")} (${statSync(path).size} bytes)`;
      });
      return text(lines.join("\n") || "Empty");
    });
    tool("read_file", "Reads a text file of your working folder, or attached by the user.", z.object({ path: z.string().min(1).max(1024) }), async ({ path }) => {
      const data = readFileSync(ownFile(path));
      if (data.includes(0)) throw new BrowserError("This is not a text file.");
      return text(data.length > MAX_FILE ? `${data.subarray(0, MAX_FILE).toString("utf8")}\n(cut: ${data.length} bytes in all)` : data.toString("utf8"));
    });
    tool("write_file", "Writes a text file in your working folder, in place of the one with this name.", z.object({ path: z.string().min(1).max(1024), content: z.string().max(2_000_000) }), async ({ path, content }) => {
      const full = resolve(home, path);
      if (!isInside(home, full)) throw new BrowserError(`${path} is outside your working folder.`);
      if (isAgentFile(home, full)) throw new BrowserError(`${path} is not yours to write. Use another name, or remember to keep a fact.`);
      mkdirSync(dirname(full), { recursive: true });
      // A link in the folder could still lead out of it.
      if (!isInside(realpathSync(home), join(realpathSync(dirname(full)), "x")) || (existsSync(full) && !isInside(realpathSync(home), realpathSync(full)))) {
        throw new BrowserError(`${path} is outside your working folder.`);
      }
      writeFileSync(full, content);
      return text(`Wrote ${path}`);
    });
  }

  tool(
    "hand_over",
    "Gives the mouse and the keyboard to the user for something only they can do in your browser: sign in, a code, a captcha, a payment. Waits until they are done.",
    z.object({ reason: z.string().min(1).max(300).describe("What to do, in the user's language, in one short sentence") }),
    async ({ reason }) => {
      // The page they need is on the screen before they come.
      const where = await act(async (b) => ({ site: site(b), page: b.url }));
      const done = await askUser(`Your turn · ${reason}`, { kind: "hand_over", ...where });
      bakus.handBack(baku.id);
      if (!done) return text("The user did not do it. Go on without it, or say what is missing.");
      return act(async (b) => text(`The user is done.\n\n${await wholePage(b, 0, ARRIVAL)}`));
    },
  );

  /* Memory */

  tool("remember", "Keeps a fact for all your future conversations. The user can read it and change it.", z.object({ note: z.string().trim().min(1).max(2000), replaces: z.string().optional().describe("Id of the note it corrects") }), async ({ note, replaces }) => {
    const known = replaces !== undefined && bakus.notes(baku.id).some((n) => n.id === replaces);
    return text(`Kept as ${bakus.saveNote(baku.id, note, known ? replaces : undefined).id}`);
  });

  tool("forget", "Deletes a note of your memory.", z.object({ id: z.string() }), async ({ id }) => {
    bakus.deleteNote(baku.id, id);
    return text("Forgotten");
  });

  /* Routines */

  tool("list_routines", "Your routines, and the current date and time.", z.object({}), async () => {
    const at = (ms: number | null) => (ms ? new Date(ms).toLocaleString("en-GB", { dateStyle: "full", timeStyle: "short" }) : "never");
    const list = bakus.routines(baku.id).map((r) => `[${r.id}] ${r.title}: ${describeTrigger(r.trigger)}, ${r.enabled ? `next ${at(r.nextAt)}` : "paused"}, last ${at(r.lastAt)}${r.lastOutcome ? ` (${r.lastOutcome})` : ""}\n  ${r.prompt}`);
    return text([`It is ${at(Date.now())}.`, ...(list.length ? list : ["No routine yet."])].join("\n"));
  });

  tool(
    "save_routine",
    "Creates a routine, or changes the one with this id. The user confirms it.",
    z.object({
      id: z.string().optional(),
      title: z.string().trim().min(1).max(80).describe("A few words, in the user's language"),
      prompt: z.string().trim().min(1).max(8000).describe("What to do when it runs, written for you, complete on its own"),
      trigger: routineTrigger.describe(
        `every (minutes, ${ROUTINE_MIN_MINUTES} at least), daily (time "08:30" local, days 0 to 6 from Sunday, or null for all), once (at, in ms since the epoch) or watch (url and minutes: wakes you only when the text of the page changes)`,
      ),
      enabled: z.boolean().default(true),
    }),
    async ({ id, ...routine }) => {
      // A routine outlives the conversation: one that a web page talked a Baku into would too.
      if (!(await askUser(`Routine · ${routine.title}`, { kind: "routine", when: describeTrigger(routine.trigger), trigger: routine.trigger, prompt: routine.prompt }))) {
        return text("The user did not want this routine.");
      }
      const saved = bakus.saveRoutine(baku.id, routine, id);
      return text(`Saved as ${saved.id}: ${describeTrigger(saved.trigger)}`);
    },
  );

  tool("delete_routine", "Deletes one of your routines.", z.object({ id: z.string() }), async ({ id }) => {
    bakus.deleteRoutine(baku.id, id);
    return text("Deleted");
  });

  /* Others */

  tool("ask_baku", "Asks another Baku of the user and waits for its answer. Without a name, lists them with their jobs.", z.object({ name: z.string().max(40).optional(), message: z.string().max(20_000).optional() }), async ({ name, message }) => {
    if (!name || !message) {
      const others = bakus.list().bakus.filter((b) => b.id !== baku.id);
      return text(others.length ? others.map((b) => `${b.name}: ${b.job.split("\n")[0] || "(no job yet)"}`).join("\n") : "You are the only one.");
    }
    return text(await bakus.ask(baku, name, message, ASK_BAKU_MS));
  });

  if (deps.toolSeconds) {
    server.registerTool("keep_waiting", { description: "Goes on waiting for a call that was not done yet, and gives its answer.", inputSchema: z.object({}) }, (async (_: unknown, ctx: ServerContext) => {
      const answer = turn && unfinished.get(turn);
      call = ctx.mcpReq.signal;
      return answer ? inTime(answer) : text("Nothing is waiting.");
    }) as never);
  }

  return server;
}

const isInside = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
};

/** "example.com", "localhost:3000/x" and full addresses; null for anything that is not a web page. */
export function withScheme(address: string): string | null {
  if (/^https?:\/\/./i.test(address)) return address;
  // A port looks like a scheme: "localhost:3000" against "javascript:...".
  if (/^[a-z][a-z0-9+.-]*:/i.test(address) && !/^[^/:]+:\d+(\/|$)/.test(address)) return null;
  return `${/^(localhost|127\.|\[::1\])/i.test(address) ? "http" : "https"}://${address}`;
}

type Args = Record<string, unknown>;
const host = (v: unknown) => (typeof v === "string" ? hostOf(withScheme(v) ?? v) : "");

/** Title of a Baku's tool call, "Verb · target" like the others. `label`: what a reference points to. */
export function describeBakuTool(name: string, args: Args, label: (ref: string) => string): { title: string; category: ToolCategory } | null {
  const target = typeof args.ref === "string" ? label(args.ref.replace(/[[\]]/g, "")) : "";
  const web = (verb: string, what = "") => ({ title: what ? `${verb} · ${what}` : verb, category: "web" as const });
  switch (name) {
    case "open":
      return web("Open", host(args.url));
    case "read":
      return web("Look at the page");
    case "click":
      return web("Click", target);
    case "type":
      return web("Type", target);
    case "select":
      return web("Choose", String(args.option ?? ""));
    case "press":
      return web("Press", String(args.keys ?? ""));
    case "scroll":
      return web("Scroll");
    case "hover":
      return web("Point at", target);
    case "go":
      return web({ back: "Go back", forward: "Go forward" }[String(args.where)] ?? "Reload");
    case "wait":
    case "keep_waiting":
      return web("Wait", typeof args.text === "string" ? args.text : "");
    case "screenshot":
      return web("Take a picture");
    case "tabs":
      return web("Tabs");
    case "dialog":
      return web("Answer the page");
    case "upload":
      return web("Upload", Array.isArray(args.files) ? args.files.map((f) => basename(String(f))).join(", ") : "");
    case "hand_over":
      return web("Your turn", String(args.reason ?? ""));
    case "list_files":
      return { title: "List", category: "search" };
    case "read_file":
      return { title: `Read · ${String(args.path ?? "")}`, category: "read" };
    case "write_file":
      return { title: `Write · ${String(args.path ?? "")}`, category: "edit" };
    case "remember":
      return { title: `Remember · ${String(args.note ?? "")}`, category: "other" };
    case "forget":
      return { title: "Forget", category: "other" };
    case "list_routines":
      return { title: "Routines", category: "other" };
    case "save_routine":
      return { title: `Routine · ${String(args.title ?? "")}`, category: "other" };
    case "delete_routine":
      return { title: "Delete a routine", category: "other" };
    case "ask_baku":
      return { title: args.name ? `Ask · ${String(args.name)}` : "Ask", category: "agent" };
    default:
      return null;
  }
}
