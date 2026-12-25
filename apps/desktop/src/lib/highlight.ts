import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import less from "highlight.js/lib/languages/less";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import plaintext from "highlight.js/lib/languages/plaintext";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { languageOf } from "./languages.ts";

const LANGUAGES = {
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  less,
  lua,
  makefile,
  markdown,
  php,
  plaintext,
  powershell,
  python,
  ruby,
  rust,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml,
};
for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language);
// Other names agents give to a block.
hljs.registerAliases(["shell", "console", "fish"], { languageName: "bash" });
hljs.registerAliases(["vue", "svelte"], { languageName: "xml" });
hljs.registerAliases(["env", "conf"], { languageName: "ini" });
hljs.registerAliases("sass", { languageName: "scss" });
hljs.registerAliases("mdx", { languageName: "markdown" });

/** Past this size the preview stays plain: coloring would make the panel stutter. */
export const MAX_HIGHLIGHT_CHARS = 200_000;

/**
 * Colored HTML for a file's text, or null when it is better shown plain (unknown language, too
 * long). highlight.js escapes the text itself, so the result is safe to insert.
 */
export function highlight(path: string, text: string): string | null {
  const language = languageOf(path);
  if (!language || language === "plaintext" || text.length > MAX_HIGHLIGHT_CHARS || !hljs.getLanguage(language)) return null;
  try {
    return hljs.highlight(text, { language, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}

/**
 * Colored HTML for a fenced code block of a chat message, from its info string ("ts", "python",
 * "sh"), or null when the language is unknown or the block too long. Escaped by highlight.js.
 */
export function highlightCode(language: string | undefined, text: string): string | null {
  const name = language?.trim().toLowerCase();
  if (!name || name === "text" || name === "plaintext" || text.length > MAX_HIGHLIGHT_CHARS || !hljs.getLanguage(name)) return null;
  try {
    return hljs.highlight(text, { language: name, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}
