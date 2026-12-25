import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { renderSVG } from "uqr";
import { StreamingMark } from "@yume/ui";
import { appPairLink, formatPairingCode, type Device, type PairingOffer, type TunnelStatus } from "@yume/protocol";
import { useT } from "../i18n/index.ts";
import { relativeTime } from "../lib/format.ts";
import { call, onDaemonEvent, useApp } from "../state/store.ts";
import { CopyButton } from "./CopyButton.tsx";
import { Modal, Row, Section, SoftButton } from "./Modal.tsx";
import { RemoveButton } from "./RemoveButton.tsx";
import { Segmented } from "./Segmented.tsx";

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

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

type Route = "tailnet" | "tunnel";

/**
 * "Pair a phone": a QR code with the address of this daemon, and the code it opens with. The phone
 * comes through the tailnet, or for the mobile app through a public tunnel the user opens here.
 */
export function PhonePairing({ onClose }: { onClose: () => void }) {
  const t = useT();
  /** An older daemon only pairs browsers, over the tailnet. */
  const forApp = useApp((s) => s.daemon?.devices === true);
  const connected = useApp((s) => s.connection.state === "open");
  const [route, setRoute] = useState<Route>("tailnet");
  const [offer, setOffer] = useState<PairingOffer | null>(null);
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [paired, setPaired] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(true);
  const known = useRef<Set<string> | null>(null);

  const ask = useCallback(() => {
    setAsking(true);
    setError(null);
    call("pairing.start", {})
      .then(
        (next) => {
          setOffer(next);
          setPaired(null);
        },
        (e: unknown) => setError(errorText(e)),
      )
      .finally(() => setAsking(false));
  }, []);
  // Also once the connection is back: a daemon that started again has forgotten the code.
  useEffect(() => {
    if (connected) ask();
  }, [connected, ask]);

  useEffect(() => {
    if (!forApp || !connected) return;
    const show = (list: Device[]) => {
      // One more than before: it used the code on screen.
      const added = known.current && list.find((d) => !known.current!.has(d.id));
      if (added) setPaired(added.name);
      known.current = new Set(list.map((d) => d.id));
      setDevices(list);
    };
    const off = onDaemonEvent((e) => {
      if (e.type === "devices.updated") show(e.devices);
      else if (e.type === "tunnel.updated") setTunnel(e.tunnel);
    });
    Promise.all([call("devices.list", {}), call("tunnel.status", {})]).then(
      ([list, status]) => {
        show(list);
        setTunnel(status);
        // Opened before: it is the way that is used.
        if (status.state === "on") setRoute("tunnel");
      },
      (e: unknown) => setError(errorText(e)),
    );
    return off;
  }, [forApp, connected]);

  const act = (method: "tunnel.start" | "tunnel.stop") => {
    setError(null);
    call(method, {}).then(setTunnel, (e: unknown) => setError(errorText(e)));
  };

  return createPortal(
    <Modal title={t.phone.pair} onClose={onClose} width={440}>
      <div className="space-y-5">
        {forApp && (
          <div className="flex justify-center">
            <Segmented
              label={t.phone.routes.label}
              value={route}
              options={[
                { id: "tailnet", label: t.phone.routes.tailnet },
                { id: "tunnel", label: t.phone.routes.tunnel },
              ]}
              onChange={setRoute}
            />
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-ember-ink">
            {error}
          </p>
        )}
        {paired ? (
          <Again text={t.phone.paired(paired)} asking={asking} onNew={ask} />
        ) : route === "tailnet" ? (
          !offer ? (
            <NoCode asking={asking} onAgain={ask} />
          ) : offer.url ? (
            <Code offer={offer} url={offer.url} link={`${offer.url}/#pair=${offer.code}`} hint={t.phone.scan} asking={asking} onNew={ask} />
          ) : (
            <Setup offer={offer} asking={asking} onAgain={ask} />
          )
        ) : tunnel?.state === "on" && tunnel.url ? (
          <>
            {offer ? (
              <Code offer={offer} url={tunnel.url} link={appPairLink(tunnel.url, offer.code)} hint={t.phone.scanApp} asking={asking} onNew={ask} />
            ) : (
              <NoCode asking={asking} onAgain={ask} />
            )}
            <p className="text-center text-xs text-ink-mute">{t.phone.tunnel.changes}</p>
            <div className="flex justify-center">
              <SoftButton onClick={() => act("tunnel.stop")}>{t.phone.tunnel.stop}</SoftButton>
            </div>
          </>
        ) : (
          tunnel && <Closed tunnel={tunnel} onStart={() => act("tunnel.start")} onStop={() => act("tunnel.stop")} />
        )}
        {devices.length > 0 && <Phones devices={devices} onError={setError} />}
      </div>
    </Modal>,
    document.body,
  );
}

/** While the code comes, as tall as it; or a way to ask again when it did not. */
function NoCode({ asking, onAgain }: { asking: boolean; onAgain: () => void }) {
  const t = useT();
  if (!asking) return <TextButton label={t.common.retry} onClick={onAgain} />;
  return (
    <div className="grid h-92 place-items-center">
      <StreamingMark label={t.common.loading} />
    </div>
  );
}

/** A soft button whose label starts where the text above it does. */
function TextButton({ label, ...button }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <div className="-ml-2.5">
      <SoftButton {...button}>{label}</SoftButton>
    </div>
  );
}

function Again({ text, asking, onNew }: { text: string; asking: boolean; onNew: () => void }) {
  const t = useT();
  return (
    <div role="status" className="flex flex-col items-center gap-3 py-6">
      <p className="text-sm text-ink-soft">{text}</p>
      <SoftButton onClick={onNew} disabled={asking}>
        {t.phone.newCode}
      </SoftButton>
    </div>
  );
}

type CodeProps = { offer: PairingOffer; url: string; link: string; hint: string; asking: boolean; onNew: () => void };

/** `link`: what the QR code holds. The code stays after the "#": a browser never sends that part to the server. */
function Code({ offer, url, link, hint, asking, onNew }: CodeProps) {
  const t = useT();
  const left = useLeft(offer.expiresAt);
  if (left === 0) return <Again text={t.phone.expired} asking={asking} onNew={onNew} />;
  return (
    <div className="flex flex-col items-center text-center">
      <p className="text-sm text-ink-soft">{hint}</p>
      <img src={`data:image/svg+xml,${encodeURIComponent(renderSVG(link, { border: 2 }))}`} alt={t.phone.qr} className="mt-3 size-56 rounded-control bg-white" />
      <p className="mt-4 font-mono text-2xl tracking-widest text-ink">{formatPairingCode(offer.code)}</p>
      <p className="text-xs text-ink-mute tabular-nums">{t.phone.validFor(clock(left))}</p>
      <p className="mt-3 flex max-w-full items-center gap-1 font-mono text-xs text-ink-soft">
        <span className="truncate">{url}</span>
        <CopyButton text={url} label={t.phone.copyAddress} />
      </p>
    </div>
  );
}

function Command({ children }: { children: string }) {
  const t = useT();
  return (
    <p className="flex items-center gap-2 rounded-chip bg-night px-3 py-2 font-mono text-xs text-night-ink">
      <span className="min-w-0 flex-1 break-all">{children}</span>
      <CopyButton text={children} label={t.models.copyCommand} className="text-night-mute hover:bg-white/10! hover:text-white!" />
    </p>
  );
}

/** No address to give yet: what to run on this computer, once. */
function Setup({ offer, asking, onAgain }: { offer: PairingOffer; asking: boolean; onAgain: () => void }) {
  const t = useT();
  // Back from the terminal where it was run.
  useEffect(() => {
    window.addEventListener("focus", onAgain);
    return () => window.removeEventListener("focus", onAgain);
  }, [onAgain]);
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink">{t.phone.problem[offer.problem ?? "not-served"]}</p>
      {offer.problem !== "no-tailscale" && <Command>{`tailscale serve --bg ${offer.port}`}</Command>}
      <TextButton label={asking ? t.settings.checking : t.phone.checkAgain} onClick={onAgain} disabled={asking} />
    </div>
  );
}

/** How to get cloudflared on the computer of the daemon. */
const INSTALL: Record<string, string> = {
  win32: "winget install Cloudflare.cloudflared",
  darwin: "brew install cloudflared",
};
const INSTALL_PAGE = "https://github.com/cloudflare/cloudflared/releases";

/** What a public tunnel is, before it is opened: never by itself. */
function Closed({ tunnel: { state, problem }, onStart, onStop }: { tunnel: TunnelStatus; onStart: () => void; onStop: () => void }) {
  const t = useT();
  const platform = useApp((s) => s.daemon?.platform);
  const note = (tone: string, text: ReactNode) => <p className={`text-sm ${tone}`}>{text}</p>;
  return (
    <div className="space-y-3">
      {note("text-ink-soft", t.phone.tunnel.hint)}
      {problem === "missing" && note("text-ink", t.phone.tunnel.missing)}
      {problem === "missing" && <Command>{INSTALL[platform ?? ""] ?? INSTALL_PAGE}</Command>}
      {problem === "refused" && note("text-ember-ink", t.phone.tunnel.refused)}
      {state === "starting" ? (
        <div role="status" className="flex items-center gap-3">
          <StreamingMark label="" className="shrink-0" />
          <p className="min-w-0 flex-1 text-sm text-ink">{t.phone.tunnel.starting}</p>
          <SoftButton onClick={onStop}>{t.common.cancel}</SoftButton>
        </div>
      ) : (
        <TextButton label={problem ? t.common.retry : t.phone.tunnel.start} onClick={onStart} />
      )}
    </div>
  );
}

/** Phones that hold a key of this daemon: a lost one is shut out here. */
function Phones({ devices, onError }: { devices: Device[]; onError: (error: string) => void }) {
  const t = useT();
  return (
    <Section title={t.phone.phones}>
      {devices.map((d) => (
        <Row key={d.id} label={d.name} hint={d.online ? t.phone.online : t.phone.seen(relativeTime(d.seenAt))}>
          <RemoveButton label={t.phone.remove(d.name)} confirm={t.sidebar.remove} onRemove={() => call("devices.remove", { deviceId: d.id }).catch((e: unknown) => onError(errorText(e)))} />
        </Row>
      ))}
    </Section>
  );
}
