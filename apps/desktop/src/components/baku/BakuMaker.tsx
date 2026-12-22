import { useMemo, useState } from "react";
import { cx } from "@yume/ui";
import type { BakuLook, ProviderInfo } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { freeName, TEMPLATES, type TemplateId } from "../../lib/baku.ts";
import { closeMaker, getBakus, openBaku, useBakus } from "../../state/bakus.ts";
import { call, selectedModel, useApp, type Selection } from "../../state/store.ts";
import { EffortPicker } from "../EffortPicker.tsx";
import { Modal } from "../Modal.tsx";
import { ModelPicker } from "../ModelPicker.tsx";
import { BakuFace } from "./BakuFace.tsx";
import { NoBrowser } from "./Den.tsx";
import { Choice, FieldGroup, JobField, LookFields, TrustField, type BakuTraits } from "./fields.tsx";

/** Makes a new Baku: who it is, what it does, and the agent behind it. */
export function BakuMaker({ from }: { from: TemplateId | "blank" }) {
  const t = useT();
  const providers = useApp((s) => s.providers);
  const draft = useApp((s) => s.draft);
  const browser = useBakus((d) => d.browser);
  const [template, setTemplate] = useState<TemplateId | null>(from === "blank" ? null : from);
  const [traits, setTraits] = useState<BakuTraits>(() => ({
    name: freeName((getBakus().bakus ?? []).map((b) => b.name)),
    look: TEMPLATES.find((x) => x.id === from)?.look ?? nextLook(),
    job: from === "blank" ? "" : t.baku.templates[from].job,
    trust: "careful",
  }));
  // Only the agents that call Yume's tools: the others could not use a browser.
  const able = useMemo(() => providers.filter((p) => p.capabilities.mcp), [providers]);
  const [agent, setAgent] = useState<Selection>(() => startingAgent(able, draft));
  const [effort, setEffort] = useState<string | null>(agent.providerId === draft.providerId ? draft.effort : null);
  const efforts = selectedModel(providers, agent)?.efforts;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const change = (patch: Partial<BakuTraits>) => {
    setTouched(true);
    setTraits((x) => ({ ...x, ...patch }));
  };
  const pick = (id: TemplateId, look: BakuLook) => {
    setTemplate(id);
    setTraits((x) => ({ ...x, look, job: t.baku.templates[id].job }));
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const baku = await call("bakus.create", {
        ...traits,
        providerId: agent.providerId,
        model: agent.model,
        effort: effort && efforts?.includes(effort) ? effort : null,
      });
      closeMaker();
      openBaku(baku, "chat");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const name = traits.name.trim();
  return (
    <Modal title={t.baku.create} onClose={closeMaker} dirty={touched && !busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name && !busy) void create();
        }}
        className="space-y-6"
      >
        {!browser && <NoBrowser />}
        <LookFields traits={traits} onChange={change} autoFocus />
        <FieldGroup label={t.baku.fields.startFrom}>
          <ul className="flex flex-wrap gap-1.5">
            {TEMPLATES.map(({ id, look }) => (
              <li key={id}>
                <button
                  type="button"
                  aria-pressed={template === id}
                  onClick={() => pick(id, look)}
                  title={t.baku.templates[id].hint}
                  className={cx(
                    "yume-press flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1.5 text-sm ring-1",
                    template === id ? "bg-sky/10 font-medium text-sky-ink ring-sky/40" : "bg-cloud-warm text-ink-soft ring-cloud-shade hover:bg-cloud-line hover:text-ink",
                  )}
                >
                  <BakuFace look={look} size={24} />
                  {t.baku.templates[id].name}
                </button>
              </li>
            ))}
          </ul>
        </FieldGroup>
        <JobField value={traits.job} onChange={(job) => change({ job })} />
        <TrustField value={traits.trust} onChange={(trust) => change({ trust })} />
        <Choice label={t.baku.fields.agent} hint={t.baku.fields.agentHint}>
          <div className="flex items-center gap-1">
            <ModelPicker providers={able} value={agent} onChange={setAgent} prefer="up" />
            <EffortPicker value={effort} efforts={efforts} onChange={setEffort} prefer="up" />
          </div>
        </Choice>
        {error && (
          <p role="alert" className="text-sm text-ember-ink">
            {error}
          </p>
        )}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy || !name}
            className="yume-press rounded-control bg-sky px-5 py-2.5 text-sm font-medium text-white shadow-[var(--shadow-ink-sm)] hover:-translate-y-px disabled:translate-y-0 disabled:opacity-60"
          >
            {busy ? t.baku.creating : name ? t.baku.createNamed(name) : t.baku.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** A coat no other Baku wears, so that each one is told apart at a glance. */
function nextLook(): BakuLook {
  const worn = (getBakus().bakus ?? []).map((b) => b.look.coat);
  const looks = TEMPLATES.map((x) => x.look);
  return looks.find((l) => !worn.includes(l.coat)) ?? looks[worn.length % looks.length]!;
}

/** The agent of the next thread when it can drive a browser, else the first one that can. */
function startingAgent(able: readonly ProviderInfo[], draft: Selection): Selection {
  const ready = able.filter((p) => p.availability.state === "ready" && p.enabled);
  if (ready.some((p) => p.id === draft.providerId)) return { providerId: draft.providerId, model: draft.model };
  const first = ready[0] ?? able[0];
  return { providerId: first?.id ?? draft.providerId, model: first?.defaultModel ?? null };
}
