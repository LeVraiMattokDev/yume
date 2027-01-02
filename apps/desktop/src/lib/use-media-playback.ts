import { useEffect, useState } from "react";
import { isTauri } from "./connection.ts";

export function useMediaPlayback(required: boolean) {
  const [supported, setSupported] = useState<boolean>();
  const check = required && isTauri();
  useEffect(() => {
    if (!check) return;
    let cancelled = false;
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke<boolean>("media_playback_supported"))
      .catch(() => false)
      .then((ok) => { if (!cancelled) setSupported(ok); });
    return () => { cancelled = true; };
  }, [check]);
  return check ? supported : true;
}
