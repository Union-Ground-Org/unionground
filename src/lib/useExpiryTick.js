import { useEffect, useState } from "react";

const LONGEST_TIMER_MS = 2_147_483_647;

/** Draws the list again at the moment its next invitation stops working, so a
 * page left open says "Expired" then and not only after the next visit. Returns the time the rows are read at.
 * @param {{status?:string,expiresAt?:string|null}[]} invitations */
export function useExpiryTick(invitations) {
  const [now, setNow] = useState(() => Date.now());
  const next = Math.min(...invitations.filter((row) => row.status === "pending")
    .map((row) => Date.parse(row.expiresAt ?? "")).filter((at) => at > now));
  useEffect(() => {
    if (!Number.isFinite(next)) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(next - Date.now(), 0) + 250, LONGEST_TIMER_MS));
    return () => clearTimeout(timer);
  }, [next, now]);
  return now;
}
