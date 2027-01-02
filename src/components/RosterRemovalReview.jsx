import { useEffect, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { useRequestGeneration } from "../lib/useRequestGeneration.js";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { ConfirmActionDialog } from "./ConfirmActionDialog.jsx";
import { Button } from "./Button.jsx";

function complete(state, userId, fullName, role, organizationId) {
  const named = (value) => typeof value === "string" && value.trim().length > 0;
  return state?.organizationId === organizationId && named(organizationId) && named(state.organizationName)
    && state.userId === userId && named(fullName) && state.fullName === fullName && state.role === role
    && /^[a-f0-9]{64}$/.test(state.fingerprint)
    && Array.isArray(state.units) && Array.isArray(state.groups)
    && state.units.every(u => named(u.chapterId) && named(u.chapterName) && named(u.unitId) && named(u.unitName)
      && (u.legacy === false || (u.legacy === true && Array.isArray(u.legacyUnits)
        && u.legacyUnits.some(unit => unit.id === u.unitId) && u.legacyUnits.every(unit => named(unit.name)))))
    && state.groups.every(g => named(g.name) && named(g.groupId) && typeof g.assigned === "boolean");
}

function refusal(err, writing) {
  if (err?.details === "roster:preview_again") return "admin.roster.changed";
  if (err?.details === "roster:no_grant") return "admin.roster.noGrant";
  if (err?.code === "42501") return sharedDemoPracticeRefusalKey(err) ?? "admin.roster.denied";
  if (err?.code === "PGRST202" || err?.code === "42883") return "admin.roster.paused";
  return writing ? "admin.roster.unconfirmed" : "admin.roster.unavailable";
}

export function RosterRemovalReview({ person, role, label, name, organizationId, api, busy, onClose, onApply }) {
  const { t } = useLang();
  const { userId, fullName } = person;
  const requests = useRequestGeneration(api);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const { review, error } = result?.source === requests ? result : {};
  const sending = useRef(false);
  useEffect(() => {
    const ticket = requests.begin();
    async function read() {
      try {
        const state = await withLoadDeadline(() => api.previewRosterRemoval(userId, role));
        if (!ticket.isCurrent()) return;
        if (!complete(state, userId, fullName, role, organizationId)) throw new Error("Incomplete review");
        setResult({ source: requests, review: state });
      } catch (err) {
        if (ticket.isCurrent()) setResult({ source: requests, error: refusal(err, false) });
      }
    }
    void read();
    return requests.invalidate;
  }, [api, userId, fullName, role, organizationId, requests, attempt]);

  async function confirm() {
    if (!review || busy || sending.current) return;
    sending.current = true;
    const ticket = requests.capture();
    try {
      const applied = await onApply(review.fingerprint);
      if (ticket.isCurrent() && applied) onClose();
    } catch (err) {
      if (!ticket.isCurrent()) return;
      setResult({ source: requests, error: refusal(err, true) });
    } finally { sending.current = false; }
  }

  const effects = review ? [t("admin.roster.access", { role: label, organization: review.organizationName })] : [];
  return <ConfirmActionDialog destructive busy={busy} closePending={busy}
    title={t("admin.removeRoleConfirm", { role: label, name })}
    affected={name} effects={effects}
    undo={review && t(role === "steward" ? "admin.roster.permanent" : "admin.roster.reassign")}
    confirmLabel={t("admin.removeRoleGo", { role: label })}
    confirmDisabled={!review} confirmHint={!review ? t("admin.roster.reviewRequired") : null}
    onConfirm={confirm} onClose={onClose}>
    {!review && !error && <p role="status">{t("admin.roster.loading")}</p>}
    {error && <>
      <p role="alert">{t(error)}</p>
      <Button type="button" onClick={() => { setResult(null); setAttempt(i => i + 1); }}>{t("admin.roster.retry")}</Button>
    </>}
    {review && <ul className="confirm-action__effects">
      {review.units.map(u => <li key={u.chapterId}>{u.chapterName} · {u.legacy
        ? t("admin.roster.legacy", { units: u.legacyUnits.map(unit => unit.name).join(", ") })
        : u.unitName}</li>)}
      {review.groups.map(g => <li key={g.groupId}>{t(g.assigned ? "admin.roster.assignment" : "admin.roster.inherited",
        { group: [g.parentName, g.name].filter(Boolean).join(" / ") })}</li>)}
      {!review.units.length && !review.groups.length && <li>{t("admin.roster.none")}</li>}
    </ul>}
  </ConfirmActionDialog>;
}
