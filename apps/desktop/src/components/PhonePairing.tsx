import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { renderSVG } from "uqr";
import { formatPairingCode, type PairingOffer } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { call } from "../state/store.ts";
import { CopyButton } from "./CopyButton.tsx";
import { Modal, SoftButton } from "./Modal.tsx";

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** Time left until `at`, counting down. */
function useLeft(at: number | undefined): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  return Math.max(0, (at ?? 0) - now);
}

/** "Pair a phone": a QR code with the tailnet address of this daemon, and the code it opens with. */
export function PhonePairing({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [offer, setOffer] = useState<PairingOffer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const left = useLeft(offer?.expiresAt);

  const ask = useCallback(() => {
    setError(null);
    call("pairing.start", {}).then(setOffer, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(ask, [ask]);

  return createPortal(
    <Modal title={t.phone.pair} onClose={onClose} width={420}>
      {error && (
        <p role="alert" className="text-sm text-ember-ink">
          {error}
        </p>
      )}
      {offer && (offer.url ? <Code offer={offer} url={offer.url} left={left} onNew={ask} /> : <Setup offer={offer} onAgain={ask} />)}
    </Modal>,
    document.body,
  );
}

function Code({ offer, url, left, onNew }: { offer: PairingOffer; url: string; left: number; onNew: () => void }) {
  const t = useT();
  if (left === 0) {
    return (
      <div className="flex flex-col items-center gap-3 py-6">
        <p className="text-sm text-ink-soft">{t.phone.expired}</p>
        <SoftButton onClick={onNew}>{t.phone.newCode}</SoftButton>
      </div>
    );
  }
  // After the "#": a browser never sends that part to the server.
  const qr = renderSVG(`${url}/#pair=${offer.code}`, { border: 2 });
  return (
    <div className="flex flex-col items-center text-center">
      <p className="text-sm text-ink-soft">{t.phone.scan}</p>
      <img src={`data:image/svg+xml,${encodeURIComponent(qr)}`} alt={t.phone.qr} className="mt-3 size-56 rounded-control bg-white" />
      <p className="mt-4 font-mono text-2xl tracking-widest text-ink">{formatPairingCode(offer.code)}</p>
      <p className="text-xs text-ink-mute tabular-nums">{t.phone.validFor(clock(left))}</p>
      <p className="mt-3 flex max-w-full items-center gap-1 font-mono text-xs text-ink-soft">
        <span className="truncate">{url}</span>
        <CopyButton text={url} label={t.phone.copyAddress} />
      </p>
    </div>
  );
}

/** No address to give yet: what to run on this computer, once. */
function Setup({ offer, onAgain }: { offer: PairingOffer; onAgain: () => void }) {
  const t = useT();
  const command = `tailscale serve --bg ${offer.port}`;
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink">{t.phone.problem[offer.problem ?? "not-served"]}</p>
      {offer.problem !== "no-tailscale" && (
        <p className="flex items-center gap-2 rounded-chip bg-night px-3 py-2 font-mono text-xs text-night-ink">
          <span className="min-w-0 flex-1 break-all">{command}</span>
          <CopyButton text={command} label={t.models.copyCommand} className="text-night-mute hover:bg-white/10! hover:text-white!" />
        </p>
      )}
      <SoftButton onClick={onAgain}>{t.phone.checkAgain}</SoftButton>
    </div>
  );
}
