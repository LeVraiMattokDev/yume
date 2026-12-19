import type { ProviderAvailability } from "@yume/protocol";
import type { ProviderAdapter, TurnContext } from "./types.ts";

/**
 * Provider de démonstration « Rêve » : simule un agent qui lit, réfléchit et répond en streaming.
 * Sert au développement de l'UI et aux captures, sans appeler de CLI ni consommer de quota.
 */
export class MockProvider implements ProviderAdapter {
  readonly descriptor = {
    id: "mock",
    label: "Rêve (démo)",
    command: null,
    models: [
      { id: "lune", label: "Lune", hint: "Réponses posées" },
      { id: "nuage", label: "Nuage", hint: "Réponses rapides" },
    ],
    defaultModel: "lune",
  };

  async detect(): Promise<ProviderAvailability> {
    return { state: "ready", version: "démo" };
  }

  async runTurn(ctx: TurnContext): Promise<void> {
    const speed = ctx.model === "nuage" ? 12 : 34;
    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        ctx.signal.addEventListener("abort", () => {
          clearTimeout(t);
          reject(new DOMException("aborted", "AbortError"));
        });
      });

    try {
      ctx.emit({ type: "session", sessionId: ctx.sessionId ?? `reve-${ctx.threadId}` });
      await wait(250);
      const files = ["README.md", "packages/daemon/src/server.ts"];
      for (const [i, file] of files.entries()) {
        const toolId = `${ctx.turnId}-read-${i}`;
        ctx.emit({ type: "tool.start", toolId, name: "Read", title: `Lecture · ${file}`, input: { file_path: file } });
        await wait(320);
        ctx.emit({ type: "tool.end", toolId, output: `(${file} lu, 42 lignes)` });
      }
      for (const chunk of chunkify(reply(ctx.prompt))) {
        ctx.emit({ type: "text.delta", text: chunk });
        await wait(speed + Math.random() * speed);
      }
      ctx.emit({ type: "usage", usage: { inputTokens: 812, outputTokens: 164, durationMs: 2400 } });
    } catch (err) {
      if (ctx.signal.aborted) return;
      throw err;
    }
  }
}

function reply(prompt: string): string {
  const topic = prompt.trim().split(/\s+/).slice(0, 8).join(" ");
  return [
    `Voici comment j'aborderais « ${topic} ».`,
    "",
    "1. **Lire l'existant** : le daemon expose déjà les threads via WebSocket.",
    "2. **Isoler le changement** dans un module dédié, testé à part.",
    "3. **Brancher l'UI** sur l'événement `message.delta` pour garder un rendu fluide.",
    "",
    "```ts",
    'socket.on("message.delta", (e) => appendToMessage(e.messageId, e.text));',
    "```",
    "",
    "Je peux commencer par l'étape 1 si tu veux.",
  ].join("\n");
}

function* chunkify(text: string) {
  const tokens = text.match(/\s*\S+|\s+/g) ?? [text];
  for (let i = 0; i < tokens.length; i += 2) yield tokens.slice(i, i + 2).join("");
}
