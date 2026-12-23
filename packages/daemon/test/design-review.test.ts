import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast, parseColor, parseCss } from "../src/design/css.ts";
import { EXAMPLE_NAMES, exampleIndex, readExample, readSkill, SKILL_NAMES, skillIndex } from "../src/design/library.ts";
import { reviewApart } from "../src/design/review-thread.ts";
import { reviewDesign } from "../src/design/review.ts";

const page = (css: string, body = "<p>Hello</p>", script = "") =>
  `<!doctype html><meta name="viewport" content="width=device-width"><style>${css}</style>${body}<script>${script}</script>`;

describe("the design library", () => {
  it("has a text for every skill and a page for every example of the lists", () => {
    for (const name of SKILL_NAMES) {
      expect(readSkill(name).length).toBeGreaterThan(1000);
      expect(skillIndex()).toContain(`- ${name}: `);
    }
    for (const name of EXAMPLE_NAMES) {
      expect(readExample(name)).toMatch(/^<!doctype html>/i);
      expect(exampleIndex()).toContain(`- ${name}: `);
    }
  });
});

describe("reading css", () => {
  it("follows media queries and nesting, and is not fooled by strings and urls", () => {
    const rules = parseCss(`
      /* .no { color: red } */
      @import url("a;b.css");
      a { content: "}"; background: url(data:image/svg+xml;utf8,<svg/>); &:hover { color: #fff } b { top: 0 } }
      @media (min-width: 50rem) { a { color: #000 !important } }`);
    expect(rules.map((r) => [r.selector, r.within, Object.fromEntries(r.props)])).toEqual([
      ["a", [], { content: '"}"', background: "url(data:image/svg+xml;utf8,<svg/>)" }],
      ["a:hover", [], { color: "#fff" }],
      ["a b", [], { top: "0" }],
      ["a", ["@media (min-width: 50rem)"], { color: "#000" }],
    ]);
  });

  it("gives up on rules nested until their selectors fill the memory", () => {
    const doubling = `a{${"&&{".repeat(21)}${"}".repeat(22)}`;
    expect(() => parseCss(doubling)).toThrow("too deep");
    expect(() => parseCss("a{".repeat(100_000))).toThrow("too deep");
    expect(() => parseCss(`${"a".repeat(900)}{${"b{}".repeat(20_000)}}`)).toThrow("too long");
    expect(reviewDesign(page(doubling.repeat(30)))).toEqual([]);
  });

  it("reads colors and gives the WCAG ratio", () => {
    const white = parseColor("white")!;
    expect(parseColor("#fffc")?.a).toBeCloseTo(0.8);
    expect(parseColor("rgb(255 255 255 / 50%)")?.a).toBe(0.5);
    expect(parseColor("color-mix(in srgb, red, blue)")).toBeNull();
    expect(contrast(parseColor("hsl(0 0% 0%)")!, white)).toBeCloseTo(21);
    expect(contrast(parseColor("#767676")!, white)).toBeCloseTo(4.54, 1);
  });
});

describe("remarks on a design", () => {
  it.each(EXAMPLE_NAMES)("has nothing to say on the example %s", (name) => {
    expect(reviewDesign(readExample(name))).toEqual([]);
  });

  it("puts what does not work first on a page like all the others, and stops at ten", () => {
    const remarks = reviewDesign(readFileSync(new URL("./fixtures/slop.html", import.meta.url), "utf8"));
    expect(remarks).toHaveLength(10);
    const expected = [
      "Blocked by the frame: cdn.jsdelivr.net",
      "Pictures that will not load: https://images.unsplash.com",
      "localStorage",
      "Placeholder text left: Lorem ipsum",
      "No viewport",
      "Wider than a phone: `.grid`",
      "Contrast too low: `.eyebrow` 4.4:1, `.card p` 2.4:1",
      "The focus outline is removed",
      "Nothing for prefers-reduced-motion",
      "Inter",
    ];
    expected.forEach((start, i) => expect(remarks[i]).toContain(start));
  });

  it.each([
    ["Purple gradient", page("div { background: linear-gradient(#7c3aed, #6366f1) }")],
    ["Cream paper", page("body { background: #faf7f2 } h1 { font-family: Lora, serif } a { color: #c2613f }")],
    ["Near-black", page("body { background: #0a0a0a } a { color: #b6ff2e }")],
    ["colored apart", page("h1 em { color: #c00 }", "<h1>Made <em>simple</em></h1>")],
    ["tracked capitals", page(".k { text-transform: uppercase; letter-spacing: 1px; font-size: 12px }", '<i class="k">A</i><i class="k">B</i>')],
    ["rounded, shadowed card", page(".c { border-radius: 1rem; box-shadow: 0 1px 9px #0002 }", '<i class="c"></i>'.repeat(3))],
    ["Dots between", page("", "<p>Paris · 3 min</p><p>Rome · 5 min</p>")],
    ["Arrows after", page("", "<a href=#a>One →</a><a href=#b>Two <span>→</span></a>")],
    ["01, 02, 03", page("", "<i>01</i><i>02</i><i>03</i>")],
    ["scroll into view", page("p { opacity: 0; transform: translateY(1rem) }", "<p>a</p>", "new IntersectionObserver(f)")],
    ["sell nothing", page("", "<p>Seamlessly unlock your day</p>")],
    ["Testimonials", page("", "<p>Loved by thousands</p>")],
    ["big statistics", page("", "<b>10k+</b><b>99%</b><b>24/7</b>")],
    ["Emoji", page("", "<b>🚀</b><b>⚡</b><b>✨</b>")],
  ])("sees: %s", (words, html) => {
    expect(reviewDesign(html).join("\n")).toContain(words);
  });

  it.each([
    ["a color whose ground is a picture", page("p { color: #fff; background: url(data:,) } body { background: #fff }")],
    ["a text that may be on a picture", page("body { background: #fff } main { background: url(data:,) } p { color: #eee }")],
    ["a ground given by its name", page("body { background: #fff } main { background: navy } p { color: #eee }")],
    ["a light text that has a dark ground somewhere", page("body { background: #fff } main { background: #123 } p { color: #eee }")],
    ["a variable with a value per theme", page(":root { --c: #eee } .dark { --c: #111 } p { color: var(--c); background: #fff }")],
    ["a wide table that a phone sees otherwise", page("table { width: 900px } @media (max-width: 40rem) { table { width: 100% } }")],
    ["a sheet with a limit", page("main { width: 900px; max-width: 100% }")],
    ["one shout in capitals", page(".k { text-transform: uppercase; letter-spacing: 1px; font-size: 12px }", '<i class="k">Sold out</i>')],
    ["a whole title in one element", page("h1 span { color: #c00 }", "<h1><span>Smoke rises</span></h1>")],
    ["a comment about lorem ipsum", page("", "<!-- lorem ipsum --><p>Real words</p>")],
  ])("is silent on %s", (_, html) => {
    expect(reviewDesign(html)).toEqual([]);
  });
});

describe("reviewing apart from the daemon", () => {
  it("says the same", async () => {
    const slop = readFileSync(new URL("./fixtures/slop.html", import.meta.url), "utf8");
    expect(await reviewApart(slop)).toEqual(reviewDesign(slop));
  });

  it("lets the daemon work meanwhile, and gives up on a page made to take forever", async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    expect(await reviewApart("<!--".repeat(200_000))).toEqual([]);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(50);
  });
});
