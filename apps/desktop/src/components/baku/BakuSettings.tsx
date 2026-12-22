import { useEffect, useRef, useState } from "react";
import type { Baku, BakuAllowed } from "@yume/protocol";
import { useT } from "../../i18n/index.ts";
import { useBakus } from "../../state/bakus.ts";
import { attempt, call, useApp } from "../../state/store.ts";
import { Row, SoftButton, Toggle } from "../Modal.tsx";
import { RemoveButton } from "../RemoveButton.tsx";
import { JobField, LookFields, TrustField, type BakuTraits } from "./fields.tsx";
import { useBakuNow, useHere } from "./parts.tsx";

/** Typing settles this long before it is saved. */
const SAVE_MS = 600;

const traitsOf = ({ name, look, job, trust }: Baku): BakuTraits => ({ name, look, job, trust });

/** Who the Baku is, saved as it changes, and what its browser remembers. */
export function BakuSettings({ baku }: { baku: Baku }) {
  const t = useT();
  const here = useHere();
  const { state, mood } = useBakuNow(baku);
  const signin = state?.browser === "signin";
  const [traits, setTraits] = useState(() => traitsOf(baku));
  const unsaved = useRef<Partial<BakuTraits>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Changed from elsewhere: what is being typed here stays, the space before the next word too.
  useEffect(
    () =>
      setTraits((x) => {
        const next = { ...traitsOf(baku), ...unsaved.current };
        return x.name.trim() === next.name ? { ...next, name: x.name } : next;
      }),
    [baku],
  );

  const save = () => {
    clearTimeout(timer.current);
    const patch = unsaved.current;
    // A Baku keeps its name while the field is empty.
    if (patch.name !== undefined && !patch.name.trim()) delete patch.name;
    unsaved.current = {};
    if (!Object.keys(patch).length) return;
    const saving = call("bakus.update", { bakuId: baku.id, ...patch }).catch((err: unknown) => {
      unsaved.current = { ...patch, ...unsaved.current };
      throw err;
    });
    attempt(saving);
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => saveRef.current(), []);
  // What a lost connection did not save goes out once it is back.
  const connected = useApp((s) => s.connection.state === "open");
  useEffect(() => {
    if (connected) saveRef.current();
  }, [connected]);

  const change = (patch: Partial<BakuTraits>) => {
    setTraits((x) => ({ ...x, ...patch }));
    unsaved.current = { ...unsaved.current, ...patch };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveRef.current(), SAVE_MS);
  };

  return (
    <div className="yume-scroll h-full overflow-y-auto px-5 py-5">
      <div className="mx-auto max-w-[620px] space-y-6">
        <LookFields traits={traits} onChange={change} mood={mood} />
        <JobField value={traits.job} onChange={(job) => change({ job })} rows={6} />
        <TrustField value={traits.trust} onChange={(trust) => change({ trust })} />
        <Allowed baku={baku} />
        <div className="divide-y divide-cloud-line rounded-bubble bg-cloud-warm px-4 ring-1 ring-cloud-line">
          {here && (
            <>
              <Row label={t.baku.settings.signIn} hint={t.baku.settings.signInHint}>
                <SoftButton onClick={() => attempt(call("bakus.signIn", { bakuId: baku.id, open: !signin }, 60_000))}>{signin ? t.common.close : t.settings.open}</SoftButton>
              </Row>
              <Row label={t.baku.settings.windowed} hint={t.baku.settings.windowedHint}>
                <Toggle label={t.baku.settings.windowed} checked={baku.windowed} onChange={(windowed) => attempt(call("bakus.update", { bakuId: baku.id, windowed }))} />
              </Row>
            </>
          )}
          <Row label={t.baku.settings.forget} hint={t.baku.settings.forgetHint}>
            <RemoveButton label={t.baku.settings.forget} confirm={t.baku.settings.forgetAction} onRemove={() => attempt(call("bakus.forgetSites", { bakuId: baku.id }, 60_000))} />
          </Row>
        </div>
      </div>
    </div>
  );
}

/** The answers "Always here", to take back. */
function Allowed({ baku }: { baku: Baku }) {
  const t = useT();
  const [allowed, setAllowed] = useState<BakuAllowed[]>([]);
  const connected = useApp((s) => s.connection.state === "open");
  // Answering a question may have added one, forgetting the sites removes them all.
  const asking = useApp((s) => s.approvals.filter((a) => a.threadId === baku.threadId).length);
  const neverOpened = useBakus((d) => d.states[baku.id]?.shotAt == null);

  useEffect(() => {
    if (connected) attempt(call("bakus.allowed", { bakuId: baku.id }).then(setAllowed));
  }, [baku.id, connected, asking, neverOpened]);

  if (!allowed.length) return null;
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-ink">{t.baku.allowed.title}</p>
      <div className="divide-y divide-cloud-line rounded-bubble bg-cloud-warm px-4 ring-1 ring-cloud-line">
        {allowed.map(({ kind, site }) => (
          <Row key={`${kind}@${site}`} label={t.baku.allowed[kind]} hint={site}>
            <RemoveButton label={`${t.baku.allowed.remove}, ${site}`} confirm={t.baku.allowed.remove} onRemove={() => attempt(call("bakus.disallow", { bakuId: baku.id, kind, site }).then(setAllowed))} />
          </Row>
        ))}
      </div>
    </div>
  );
}
