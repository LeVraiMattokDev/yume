/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

/**
 * Runs inside the pages a Baku visits, in a world of its own: the page can neither see nor change it.
 * Sent as source text, so it may not use anything from outside `pageScript`.
 */

/** What acting on an element does. */
export interface Control {
  role: string;
  label: string;
  /** Clicking it sends its form. */
  submits: boolean;
  /** Takes text: "single", or "multi" where Enter may send (chats) or break the line. */
  editable: "single" | "multi" | null;
  type: string;
  form: FormFacts | null;
}

/** What the daemon needs to know about an element before acting on it. */
export interface Located extends Control {
  /** Centre of the element, in the frame's own viewport. */
  x: number;
  y: number;
  /** What sits on top of the element, when it cannot be reached. */
  coveredBy: string | null;
  disabled: boolean;
  /** Address of the document it is in, which may be a frame of another site. */
  url: string;
  /** Another control in the element, which takes a click at that point. */
  inner: Control | null;
}

export interface FormFacts {
  method: string;
  search: boolean;
  password: boolean;
  card: boolean;
  /** Holds a free text: a comment, a message, a review. */
  text: boolean;
  submitLabel: string;
}

export interface PageText {
  title: string;
  url: string;
  lines: string[];
  /** Label of each control, by its reference. */
  names: Record<string, string>;
  /** Height of the page and position, in screens. */
  screens: number;
  at: number;
}

export interface PageApi {
  read(prefix: string): PageText;
  about(): { title: string; url: string };
  address(): string;
  locate(ref: string): Located | null;
  focused(): Located | null;
  /** The frame that holds the focus, when it is not in this document itself. */
  focusedFrame(): Element | null;
  /** Where a point of a frame is in this document, and what sits on top of it there. */
  outOf(frame: HTMLIFrameElement, x: number, y: number): { x: number; y: number; coveredBy: string | null };
  setValue(ref: string, value: string): string;
  choose(ref: string, option: string): { chosen: string } | { options: string[] } | null;
  selectText(ref: string): void;
  hasText(text: string): boolean;
  quiet(ms: number, max: number): Promise<void>;
  plainText(): string[];
  element(ref: string): Element | null;
}

export function pageScript(): PageApi {
  const refs = new Map<string, WeakRef<Element>>();
  const known = new WeakMap<Element, string>();
  let names: Record<string, string> = {};
  let count = 0;
  let prefix = "";

  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "LINK", "META", "OBJECT", "EMBED", "CANVAS", "VIDEO", "AUDIO"]);
  const CONTROL_ROLES = new Set([
    "button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio",
    "option", "combobox", "textbox", "searchbox", "slider", "spinbutton", "treeitem",
  ]);
  const TEXT_INPUTS = new Set(["text", "search", "email", "url", "tel", "password", "number", ""]);

  const squash = (s: string | null | undefined, max = 120) => {
    const t = (s ?? "").replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
  };

  const refOf = (el: Element) => {
    let ref = known.get(el);
    if (!ref) {
      ref = `${prefix}${++count}`;
      known.set(el, ref);
      refs.set(ref, new WeakRef(el));
    }
    return ref;
  };

  const element = (ref: string) => {
    const el = refs.get(ref)?.deref();
    return el?.isConnected ? el : null;
  };

  const visible = (el: Element) => {
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: false, contentVisibilityAuto: true })) return false;
    const box = el.getBoundingClientRect();
    // Zero sized wrappers often hold visible children; only their own content is hidden when clipped.
    return box.width > 0 || box.height > 0 || el.childElementCount > 0;
  };

  const roleOf = (el: Element): string | null => {
    const role = el.getAttribute("role")?.split(" ")[0]?.toLowerCase() ?? "";
    if (CONTROL_ROLES.has(role)) return role;
    if (el instanceof HTMLAnchorElement) return el.href ? "link" : null;
    if (el instanceof HTMLButtonElement || el.tagName === "SUMMARY") return "button";
    if (el instanceof HTMLSelectElement) return "select";
    if (el instanceof HTMLTextAreaElement) return "textbox";
    if (el instanceof HTMLInputElement) {
      if (el.type === "hidden") return null;
      if (el.type === "checkbox" || el.type === "radio") return el.type;
      if (el.type === "submit" || el.type === "button" || el.type === "reset" || el.type === "image") return "button";
      return el.type === "file" ? "file picker" : "textbox";
    }
    if (el instanceof HTMLElement && el.isContentEditable && !(el.parentElement as HTMLElement | null)?.isContentEditable) return "textbox";
    if (el.hasAttribute("onclick")) return "button";
    return null;
  };

  /** Divs that only a hand cursor gives away as buttons. */
  const looksClickable = (el: Element, style: CSSStyleDeclaration) =>
    style.cursor === "pointer" && (!el.parentElement || getComputedStyle(el.parentElement).cursor !== "pointer") && !el.closest("a[href],button,label,select,summary");

  const labelOf = (el: Element): string => {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const text = squash(by.split(/\s+/).map((id) => (el.getRootNode() as Document | ShadowRoot).getElementById?.(id)?.textContent ?? "").join(" "));
      if (text) return text;
    }
    const aria = squash(el.getAttribute("aria-label"));
    if (aria) return aria;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el instanceof HTMLInputElement && ["submit", "button", "reset"].includes(el.type)) return squash(el.value) || el.type;
      const label = squash([...(el.labels ?? [])].map((l) => l.innerText).join(" "));
      return label || squash(el.getAttribute("placeholder")) || squash(el.title) || squash(el.name);
    }
    const text = squash((el as HTMLElement).innerText ?? el.textContent);
    if (text) return text;
    const image = el.querySelector("img[alt],svg title,[aria-label]");
    return squash(image?.getAttribute("alt") ?? image?.getAttribute("aria-label") ?? image?.textContent) || squash(el.getAttribute("title")) || squash(el.id);
  };

  const valueOf = (el: Element): string | null => {
    if (el instanceof HTMLSelectElement) return squash(el.selectedOptions[0]?.label);
    if (el instanceof HTMLTextAreaElement) return squash(el.value);
    if (el instanceof HTMLInputElement) {
      if (el.type === "password") return el.value ? "(hidden)" : "";
      return TEXT_INPUTS.has(el.type) || ["date", "time", "datetime-local", "month", "week", "color", "range"].includes(el.type) ? squash(el.value) : null;
    }
    return null;
  };

  const flagsOf = (el: Element): string => {
    const flags: string[] = [];
    const aria = (name: string) => el.getAttribute(`aria-${name}`);
    if ((el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio") && el.checked) || aria("checked") === "true") flags.push("checked");
    if (aria("selected") === "true" || (aria("current") && aria("current") !== "false")) flags.push("current");
    if (aria("expanded")) flags.push(aria("expanded") === "true" ? "open" : "closed");
    if (el.matches(":disabled") || aria("disabled") === "true") flags.push("disabled");
    if (aria("invalid") === "true") flags.push("invalid");
    if ((el as HTMLInputElement).required) flags.push("required");
    return flags.length ? ` (${flags.join(", ")})` : "";
  };

  const describe = (el: Element, role: string): string => {
    const label = labelOf(el);
    const value = valueOf(el);
    const ref = refOf(el);
    names[ref] = label;
    let out = `[${ref} ${role}${label ? ` "${label}"` : ""}${value ? ` = "${value}"` : ""}${flagsOf(el)}`;
    if (el instanceof HTMLSelectElement) {
      const options = [...el.options].map((o) => squash(o.label, 40)).filter(Boolean);
      out += `: ${options.slice(0, 12).join(" / ")}${options.length > 12 ? ` / … ${options.length - 12} more` : ""}`;
    }
    if (role === "link") {
      const href = (el as HTMLAnchorElement).href ?? "";
      if (/^https?:/.test(href)) {
        const url = new URL(href);
        const short = url.origin === location.origin ? url.pathname + url.search : url.host + url.pathname;
        out += ` -> ${short.length > 90 ? `${short.slice(0, 89)}…` : short}`;
      }
    }
    return `${out}]`;
  };

  const collect = (withControls: boolean): string[] => {
    const lines: string[] = [];
    let line = "";
    let mark = "";
    const flush = () => {
      const text = line.replace(/\s+/g, " ").trim();
      if (text) lines.push(mark + text);
      line = "";
      mark = "";
    };

    const walk = (node: Node, inControl: boolean) => {
      if (node instanceof Text) {
        if (!inControl) line += node.data;
        return;
      }
      if (!(node instanceof Element) || SKIP.has(node.tagName) || node.getAttribute("aria-hidden") === "true" || !visible(node)) return;
      if (node.tagName === "BR") return flush();
      if (node.tagName === "SVG" || node.tagName === "svg") {
        const title = node.querySelector("title")?.textContent;
        if (title && !inControl) line += ` ${squash(title)} `;
        return;
      }
      if (node instanceof HTMLImageElement) {
        const alt = squash(node.alt);
        if (alt && !inControl) line += ` (image: ${alt}) `;
        return;
      }
      if (node instanceof HTMLIFrameElement) {
        flush();
        return;
      }

      const style = getComputedStyle(node);
      const block = !style.display.startsWith("inline") && style.display !== "contents";
      const cell = node.tagName === "TD" || node.tagName === "TH";
      if (block && !cell) flush();
      if (/^H[1-6]$/.test(node.tagName)) mark = `${"#".repeat(Number(node.tagName[1]))} `;
      else if (node.tagName === "LI" && !line) mark = "- ";
      if (cell && line.trim()) line += " | ";

      const role = roleOf(node) ?? (looksClickable(node, style) && labelOf(node) ? "clickable" : null);
      // The text of a label is already the name of its control.
      let inside = inControl || (withControls && node instanceof HTMLLabelElement && node.control !== null && roleOf(node.control) !== null);
      if (role && withControls) {
        line += ` ${describe(node, role)} `;
        inside = true;
      } else if (role) line += ` ${valueOf(node) ?? ""} `;
      const opaque = node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement;
      if (!opaque) {
        for (const child of node.shadowRoot?.childNodes ?? []) walk(child, inside);
        const children = node instanceof HTMLSlotElement && node.assignedNodes().length ? node.assignedNodes() : node.childNodes;
        // Children given to a slot are read where the slot shows them.
        if (!node.shadowRoot) for (const child of children) walk(child, inside);
      }
      if (block && !cell) flush();
    };
    if (document.body) walk(document.body, false);
    flush();
    return lines;
  };

  const formOf = (el: Element): FormFacts | null => {
    const form = (el as HTMLInputElement).form ?? el.closest("form");
    if (!form) return null;
    const fields = [...form.elements] as HTMLInputElement[];
    const hint = (f: HTMLInputElement) => `${f.autocomplete ?? ""} ${f.name ?? ""} ${f.id ?? ""}`.toLowerCase();
    const submit = fields.find((f) => f.type === "submit" || f.type === "image");
    return {
      method: form.method,
      search: form.matches("[role=search]") || fields.some((f) => f.type === "search" || /^(q|query|search)$/.test(f.name ?? "")),
      password: fields.some((f) => f.type === "password"),
      card: fields.some((f) => /\bcc-|card.?num|cvc|cvv|iban/.test(hint(f))),
      text: fields.some((f) => f.tagName === "TEXTAREA" && f.offsetParent !== null) || form.querySelector("[contenteditable=true]") !== null,
      submitLabel: submit ? labelOf(submit) : "",
    };
  };

  const holds = (el: Element, hit: Element | null) => {
    for (let node: Node | null = hit; node; node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) if (node === el) return true;
    return hit !== null && [...((el as HTMLInputElement).labels ?? [])].some((l) => l.contains(hit));
  };

  /** Topmost element at a point, through open shadow roots. */
  const hitAt = (x: number, y: number) => {
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  };

  const coverAt = (x: number, y: number) => {
    const hit = hitAt(x, y);
    return hit ? `<${hit.tagName.toLowerCase()}> ${squash((hit as HTMLElement).innerText, 80)}`.trim() : "the edge of the page";
  };

  const controlOf = (el: Element): Control => {
    const button = el.closest("button,input[type=submit],input[type=image]") as HTMLButtonElement | null;
    const multi = el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable;
    return {
      role: roleOf(el) ?? "clickable",
      label: labelOf(el),
      submits: Boolean(button?.form && button.type !== "button" && button.type !== "reset"),
      editable: multi ? "multi" : el instanceof HTMLInputElement && (TEXT_INPUTS.has(el.type) || roleOf(el) === "textbox") ? "single" : null,
      type: el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase(),
      form: formOf(el),
    };
  };

  /** The control nearest to what a click hits, when it is not `el` itself. */
  const innerOf = (el: Element, hit: Element | null): Control | null => {
    for (let node: Node | null = hit; node && node !== el; node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) {
      if (node instanceof Element && roleOf(node)) return controlOf(node);
    }
    return null;
  };

  /** A document written in place (srcdoc) belongs to the site that wrote it. */
  const address = () => (/^https?:/.test(location.href) ? location.href : self.origin);

  const facts = (el: Element): Located => {
    // Hidden checkboxes and file inputs are reached through their label.
    const shown = el.getClientRects().length || !(el as HTMLInputElement).labels?.length ? el : (el as HTMLInputElement).labels![0]!;
    shown.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const box = [...shown.getClientRects()].find((r) => r.width > 0 && r.height > 0) ?? shown.getBoundingClientRect();
    const spots = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]].map(([u, v]) => [box.left + box.width * u!, box.top + box.height * v!] as const);
    const free = spots.find(([x, y]) => holds(shown, hitAt(x, y)) || holds(el, hitAt(x, y)));
    const [x, y] = free ?? spots[0]!;
    return {
      ...controlOf(el),
      x,
      y,
      coveredBy: free ? null : coverAt(x, y),
      disabled: el.matches(":disabled") || el.getAttribute("aria-disabled") === "true",
      url: address(),
      inner: free ? innerOf(el, hitAt(x, y)) : null,
    };
  };

  const active = () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };

  /** Sets a value the way the page's own framework notices. */
  const assign = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  return {
    element,
    read(framePrefix) {
      prefix = framePrefix;
      names = {};
      const view = innerHeight || 1;
      return {
        title: document.title,
        url: location.href,
        lines: collect(true),
        names,
        screens: Math.max(1, Math.round((document.documentElement.scrollHeight / view) * 10) / 10),
        at: Math.round((scrollY / view) * 10) / 10,
      };
    },
    plainText: () => collect(false),
    address,
    about: () => ({ title: document.title, url: location.href }),
    locate(ref) {
      const el = element(ref);
      return el && facts(el);
    },
    focused() {
      const el = active();
      return el && el !== document.body ? facts(el) : null;
    },
    focusedFrame() {
      const el = active();
      return el instanceof HTMLIFrameElement ? el : null;
    },
    outOf(frame, x, y) {
      const box = frame.getBoundingClientRect();
      const { paddingLeft, paddingTop } = getComputedStyle(frame);
      const at = { x: box.left + frame.clientLeft + parseFloat(paddingLeft) + x, y: box.top + frame.clientTop + parseFloat(paddingTop) + y };
      return { ...at, coveredBy: holds(frame, hitAt(at.x, at.y)) ? null : coverAt(at.x, at.y) };
    },
    setValue(ref, value) {
      const el = element(ref);
      if (!(el instanceof HTMLInputElement)) return "";
      el.focus();
      assign(el, value);
      return el.value;
    },
    choose(ref, wanted) {
      const el = element(ref);
      if (!(el instanceof HTMLSelectElement)) return null;
      const options = [...el.options].filter((o) => !o.disabled);
      const plain = (s: string) => squash(s, 200).toLowerCase();
      const option =
        options.find((o) => plain(o.label) === plain(wanted) || o.value === wanted) ?? options.find((o) => plain(o.label).includes(plain(wanted)));
      if (!option) return { options: options.map((o) => squash(o.label, 60)) };
      assign(el, option.value);
      return { chosen: squash(option.label) };
    },
    selectText(ref) {
      const el = element(ref) as HTMLElement | null;
      el?.focus();
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
      else if (el) getSelection()?.selectAllChildren(el);
    },
    hasText: (text) => (document.body?.innerText ?? "").toLowerCase().includes(text.toLowerCase()),
    quiet: (ms, max) =>
      new Promise((resolve) => {
        const done = () => {
          observer.disconnect();
          clearTimeout(limit);
          clearTimeout(calm);
          resolve();
        };
        let calm = setTimeout(done, ms);
        const limit = setTimeout(done, max);
        const observer = new MutationObserver(() => {
          clearTimeout(calm);
          calm = setTimeout(done, ms);
        });
        observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      }),
  };
}

/** Defines `globalThis.__yume` in the world it is evaluated in. The first line covers what bundlers add around function names. */
export const PAGE_SCRIPT = `globalThis.__name ??= (f) => f;
globalThis.__yume ??= (${pageScript.toString()})();`;
