/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

/** `<y-tabs>`: one `<section label="...">` at a time. Runs in the page, see `page.ts`. */
export function defineTabs() {
  const STYLE = `
    :host { display: block; }
    [role=tablist] { display: inline-flex; flex-wrap: wrap; max-width: 100%; margin-bottom: 0.75rem; padding: 3px; border-radius: 8px; background: var(--cloud-line); }
    button { padding: 0.2rem 0.75rem; border: 0; border-radius: 5px; background: none; color: var(--ink-soft); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
    button:hover { color: var(--ink); }
    button[aria-selected=true] { background: var(--cloud-warm); color: var(--ink); box-shadow: 0 2px 0 rgb(13 31 71 / 0.1); }
    button:focus-visible { outline: 2px solid var(--glow); outline-offset: 1px; }
  `;

  class Tabs extends HTMLElement {
    private readonly view = this.attachShadow({ mode: "open" });
    private chosen = 0;

    connectedCallback() {
      this.view.innerHTML = `<style>${STYLE}</style><div role="tablist"></div><slot></slot>`;
      const list = this.view.querySelector("div")!;
      list.onclick = (e) => {
        const at = [...list.children].indexOf(e.target as Element);
        if (at >= 0) this.show(at);
      };
      list.onkeydown = (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        this.show((this.chosen + step + list.children.length) % list.children.length);
        (list.children[this.chosen] as HTMLElement).focus();
      };
      this.update();
      new MutationObserver(() => this.update()).observe(this, { childList: true });
    }

    private get sections() {
      return [...this.querySelectorAll<HTMLElement>(":scope > section")];
    }

    private update() {
      const buttons = this.sections.map((section) => {
        const button = document.createElement("button");
        button.type = "button";
        button.role = "tab";
        button.textContent = section.getAttribute("label");
        section.role = "tabpanel";
        section.ariaLabel = button.textContent;
        return button;
      });
      this.view.querySelector("div")!.replaceChildren(...buttons);
      this.show(this.chosen);
    }

    private show(index: number) {
      this.chosen = index;
      this.sections.forEach((section, i) => (section.hidden = i !== index));
      this.view.querySelectorAll("button").forEach((button, i) => {
        button.ariaSelected = String(i === index);
        button.tabIndex = i === index ? 0 : -1;
      });
    }
  }

  customElements.define("y-tabs", Tabs);
}
