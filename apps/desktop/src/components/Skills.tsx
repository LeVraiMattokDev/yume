import { useEffect, useState } from "react";
import type { RpcParams, RpcResult } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { call } from "../state/store.ts";
import { Row, Section, SoftButton } from "./Modal.tsx";

const targets = { agents: "Codex · Gemini", claude: "Claude Code", gemini: "Gemini CLI" };

export function Skills() {
  const t = useT();
  const [items, list] = useState<RpcResult<"skills.manage">>([]);
  const [target, select] = useState<keyof typeof targets>("agents");
  const [text, change] = useState("");
  const [error, report] = useState("");
  const [busy, lock] = useState(false);
  async function manage(request: RpcParams<"skills.manage">) {
    lock(true);
    report("");
    try {
      list(await call("skills.manage", request));
      if (request.action === "install") change("");
    } catch (e) {
      report(String(e));
    } finally {
      lock(false);
    }
  }
  useEffect(() => { void manage({ action: "list" }); }, []);
  return (
    <Section title="Skills">
      <Row label="SKILL.md" hint={`~/.${target}/skills/`}>
        <select className="rounded-chip bg-cloud-line p-2 text-sm" aria-label={t.settings.agent} value={target}
          onChange={(e) => select(e.target.value as keyof typeof targets)}>
          {Object.entries(targets).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </Row>
      <input className="my-2 w-full text-sm" type="file" accept=".md" onChange={async (e) => {
        const file = e.target.files?.[0];
        if (file && file.size <= 65536) change(await file.text());
        else if (file) report("SKILL.md ≤ 64 KB");
      }} />
      <textarea aria-label="SKILL.md" className="w-full rounded-chip bg-cloud-line p-3 font-mono text-xs" rows={6}
        value={text} onChange={(e) => change(e.target.value)} placeholder={"---\nname: review\ndescription: Review a change\n---\n…"} />
      <SoftButton disabled={busy || !text.trim()} onClick={() => manage({ action: "install", target, text })}>{t.welcome.installSkill}</SoftButton>
      {error && <p role="alert" className="text-sm text-ember">{error}</p>}
      {items.map(({ name, target }) => (
        <Row key={target + "/" + name} label={name} hint={targets[target]}>
          <SoftButton disabled={busy} onClick={() => manage({ action: "remove", target, name })}>{t.welcome.removeSkill}</SoftButton>
        </Row>
      ))}
    </Section>
  );
}
