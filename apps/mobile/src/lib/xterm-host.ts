/**
 * `@xterm/headless` only knows Node, by the title of the process, and browsers, by a user agent
 * that React Native does not have: without either it fails to load.
 */
const host = globalThis as { process?: { title?: string } };
host.process ??= {};
host.process.title ??= "yume";
