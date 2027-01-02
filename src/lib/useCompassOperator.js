import { useEffect, useState } from "react";

// Tooling ledger 1290 (applied under the owner's window):
// whether the signed-in admin is a Compass platform operator, so the Admin
// rail, palette, site guide and page menu show "Compass governance" only to
// one. It asks the member-callable get_compass_platform_ai once per session
// (its canManage is the server's private.compass_platform_operator check,
// the same one the governance read enforces) and keeps the answer for that
// session, never asking again per page. It is false until the server says
// yes: while the read is pending, or when it fails, the row stays hidden. The
// server's own refusal of the governance page is unchanged.
export function useCompassOperator(client, enabled, sessionKey) {
  const key = enabled && client && sessionKey ? sessionKey : "";
  const [answer, setAnswer] = useState({ key: "", operator: false });
  const asked = answer.key === key;
  useEffect(() => {
    if (!key || asked) return undefined;
    let live = true;
    Promise.resolve().then(() => client.rpc("get_compass_platform_ai")).then(
      (reply) => { if (live) setAnswer({ key, operator: !reply?.error && reply?.data?.canManage === true }); },
      () => { if (live) setAnswer({ key, operator: false }); },
    );
    return () => { live = false; };
  }, [key, asked, client]);
  return Boolean(key) && asked && answer.operator === true;
}
