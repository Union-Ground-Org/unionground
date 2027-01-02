import { useRef, useState } from "react";
import { useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { Dialog } from "../../components/Dialog.jsx";
import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { unionNetworkCopy } from "../unionCatalog/unionNetworkCopy.js";
import { connectionHandshakeOutcome } from "./contract.js";

// request_chapter_connection_handshake names its refusals (42501
// sign-in, two-step, staff or Admin role; 22023 unavailable target, a chapter not
// set up for two-sided requests, an invalid request, or a reused send key);
// say that cause instead of guessing availability for every failure. The
// adapter can also report a request it never dispatched. For anything
// unrecognized, ask the person to check Handshakes before sending again.
function handshakeFailureKey(failure) {
  const message = String(failure?.message ?? "");
  if (message === "connection_service_unavailable") return "requestNotSent";
  if (failure?.code === "42501") {
    if (message === "authentication required") return "requestSignIn";
    if (message === "mfa required") return "requestTwoStep";
    if (message === "select the source chapter before requesting a handshake") return "requestSourceChapter";
    if (["not authorized", "staff role required", "admin role required", "chapter outside organization", "active organization membership required"].includes(message)) return "requestNotAllowed";
  }
  if (failure?.code === "22023") {
    if (message === "target chapter unavailable") return "requestTargetUnavailable";
    if (message === "partner is not onboarded for two-sided requests") return "requestNotOnboarded";
    if (message === "idempotency key already used") return "requestDuplicate";
    if (message === "invalid request") return "requestInvalid";
  }
  return "requestUnconfirmed";
}

export function ConnectionHandshakeDialog({ target, chapterId, adapter, preview, lang, onClose, onSaved }) {
  const tr = unionNetworkCopy(lang);
  const [title, setTitle] = useState("");
  const [purpose, setPurpose] = useState("");
  const [scope, setScope] = useState("no_member_data");
  const [running, setBusy] = useState(false);
  const [failureKey, setFailureKey] = useState(null);
  const pending = useRef(null);
  const inFlight = useRef(false);
  // A request being written stays over a menu press (keptDrafts.jsx), with the
  // key of a send whose answer was lost: sent again, it is the same request.
  const { t } = useLang();
  const kept = useKeptForm(`connection:${chapterId}:${target.id}`, {
    read: () => (title.trim() || purpose.trim() ? { title, purpose, scope, pending: pending.current } : null),
    restore: (value) => { setTitle(value.title); setPurpose(value.purpose); setScope(value.scope); pending.current = value.pending; },
    label: () => t("leave.connection", { name: target.displayName }),
    reset: onClose,
  });
  const busy = running || kept.saving;
  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || kept.saving || !title.trim() || !purpose.trim()) return;
    const fields = { title: title.trim(), purpose: purpose.trim(), dataScope: scope };
    const signature = JSON.stringify([chapterId, target.id, fields]);
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() };
    inFlight.current = true; setBusy(true); setFailureKey(null);
    try {
      const receipt = preview ? null : await kept.save(() => adapter.requestHandshake(chapterId, target.id, fields, pending.current.key));
      const outcome = connectionHandshakeOutcome(receipt);
      kept.forget();
      onSaved(preview ? "requestPreview" : outcome === "declined" ? "requestDeclined" : outcome === "closed" ? "requestClosed" : "requestSent");
    } catch (failure) { setFailureKey(handshakeFailureKey(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <Dialog title={tr("requestTitle")} beforeClose={() => !inFlight.current} closeBlocked={busy} closeOperationKey={target.id} onClose={onClose} leave={kept.leave}>
    <form className="xus-form" onSubmit={submit}>
      <p><strong>{tr("to")}:</strong> {target.displayName}</p>
      <p>{tr("requestHelp")}</p>
      <label className="xus-field">{tr("title")}<BusyInput className="xus-input" required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} pending={busy} /></label>
      <label className="xus-field">{tr("purpose")}<BusyTextarea className="xus-input" required maxLength={4000} value={purpose} onChange={(event) => setPurpose(event.target.value)} pending={busy} /></label>
      <label className="xus-field">{tr("scope")}<BusySelect className="xus-input" value={scope} onChange={(event) => setScope(event.target.value)} pending={busy}>
        {["no_member_data", "docs_only", "aggregate_only"].map((key) => <option key={key} value={key}>{tr(key)}</option>)}
      </BusySelect></label>
      {failureKey && <p role="alert" className="xus-note xus-note--error">{tr(failureKey)}</p>}
      <div className="xus-btnrow"><BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy} disabled={!title.trim() || !purpose.trim()} disabledReason={tr("requestRequired")}>{tr(busy ? "sending" : "send")}</BusyButton>
        <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => kept.leave(onClose)}>{tr("cancel")}</BusyButton></div>
    </form>
  </Dialog>;
}
