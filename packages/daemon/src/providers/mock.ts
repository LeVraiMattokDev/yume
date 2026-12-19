import type { ProviderAvailability } from "@yume/protocol";
import { unifiedDiff } from "./tools.ts";
import type { ProviderAdapter, TurnContext } from "./types.ts";

/**
 * Provider de démonstration « Rêve » : simule un agent qui lit, lance une commande, propose une modification
 * et répond en streaming. Sert au développement de l'UI et aux captures, sans appeler de CLI ni toucher aux fichiers.
 * En mode « approbation requise », la modification passe par une carte d'approbation.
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
    capabilities: { resume: true, mcp: false, interactiveApproval: true, images: true },
  };

  async detect(): Promise<ProviderAvailability> {
    return { state: "ready", version: "démo" };
  }

  async runTurn(ctx: TurnContext): Promise<void> {
    const speed = ctx.model === "nuage" ? 12 : 34;
    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (ctx.signal.aborted) return reject(new DOMException("aborted", "AbortError"));
        const t = setTimeout(resolve, ms);
        ctx.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(t);
            reject(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      });

    try {
      ctx.emit({ type: "session", sessionId: ctx.sessionId ?? `reve-${ctx.threadId}` });
      await wait(250);
      ctx.emit({ type: "reasoning.delta", text: "Je regarde d'abord comment le daemon diffuse les événements." });
      await wait(200);

      const file = "packages/daemon/src/server.ts";
      ctx.emit({ type: "tool.start", toolId: `${ctx.turnId}-read`, name: "Read", title: `Lecture · ${file}`, category: "read", input: { file_path: file } });
      await wait(320);
      ctx.emit({ type: "tool.end", toolId: `${ctx.turnId}-read`, output: "(fichier lu, 214 lignes)" });

      const cmd = "pnpm --filter @yume/daemon test";
      ctx.emit({ type: "tool.start", toolId: `${ctx.turnId}-cmd`, name: "Bash", title: `Commande · ${cmd}`, category: "command", input: { command: cmd } });
      await wait(520);
      ctx.emit({
        type: "tool.end",
        toolId: `${ctx.turnId}-cmd`,
        output: [" ✓ test/parsers.test.ts (14 tests) 38ms", " ✓ test/daemon.test.ts (6 tests) 412ms", "", " Test Files  2 passed (2)", "      Tests  20 passed (20)"].join("\n"),
      });

      const target = "packages/daemon/src/turns.ts";
      const before = 'ctx.emit({ type: "text.delta", text });\n';
      const after = 'ctx.emit({ type: "text.delta", text });\nbus.publish({ type: "git.changed", threadId });\n';
      const diff = unifiedDiff(target, before, after);
      const allowed =
        ctx.mode !== "approval-required" ||
        (await ctx.requestApproval({ toolName: "Edit", title: `Modifier ${target}`, input: { file_path: target, diff } })) === "allow";
      const editId = `${ctx.turnId}-edit`;
      ctx.emit({ type: "tool.start", toolId: editId, name: "Edit", title: `Modification · ${target}`, category: "edit", input: { file_path: target }, diff });
      await wait(260);
      ctx.emit({ type: "tool.end", toolId: editId, output: allowed ? "Modification appliquée (simulation)" : "Refusé par l'utilisateur", isError: !allowed });

      for (const chunk of chunkify(reply(ctx.prompt, allowed))) {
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

function reply(prompt: string, allowed: boolean): string {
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
    allowed ? "La modification est en place, les tests passent." : "Je n'ai rien modifié : dis-moi si tu préfères une autre approche.",
  ].join("\n");
}

function* chunkify(text: string) {
  const tokens = text.match(/\s*\S+|\s+/g) ?? [text];
  for (let i = 0; i < tokens.length; i += 2) yield tokens.slice(i, i + 2).join("");
}
