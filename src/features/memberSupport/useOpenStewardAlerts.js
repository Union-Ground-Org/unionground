import { useCallback, useEffect, useRef, useState } from "react";
import { featureActorIdentityKey } from "../../lib/featureActorIdentity.js";
import { readOpenStewardAlerts } from "./openStewardAlerts.js";

// The desk was left in the background this long before a return reads again.
const RETURN_READ_MS = 60_000;
const NO_ALERTS = Object.freeze([]);

/**
 * `status` is off (no Steward hat or no client), loading, ready, failed, or
 * refused. Only ready may be read as "no open alerts".
 * @param {{ client?: any, actor?: any, refreshKey?: number } | null} source
 * @param {string | null} visit the desk page that shows alerts; null reads nothing
 */
export function useOpenStewardAlerts(source, visit) {
  const client = source?.client ?? null;
  const actorRef = useRef(source?.actor);
  actorRef.current = source?.actor;
  const actorKey = client && source?.actor?.selectedHat === "steward" ? featureActorIdentityKey(source.actor) : "";
  const [answer, setAnswer] = useState({ actorKey: "", status: "loading", alerts: NO_ALERTS });
  const generation = useRef(0);
  const readAt = useRef(0);
  const read = useCallback(async () => {
    if (!actorKey) return;
    const mine = ++generation.current;
    readAt.current = Date.now();
    setAnswer((current) => ({ actorKey, status: "loading", alerts: current.actorKey === actorKey ? current.alerts : NO_ALERTS }));
    const next = await readOpenStewardAlerts(client, actorRef.current);
    if (mine === generation.current) setAnswer({ actorKey, ...next });
  }, [actorKey, client]);
  const refreshKey = source?.refreshKey ?? 0;
  useEffect(() => {
    if (visit === null) return undefined;
    void read();
    const onReturn = () => {
      if (document.visibilityState === "visible" && Date.now() - readAt.current >= RETURN_READ_MS) void read();
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      generation.current += 1;
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [read, visit, refreshKey]);
  if (!actorKey || visit === null) return { status: "off", alerts: NO_ALERTS, retry: read };
  if (answer.actorKey !== actorKey) return { status: "loading", alerts: NO_ALERTS, retry: read };
  return { status: answer.status, alerts: answer.alerts, retry: read };
}
