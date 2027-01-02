import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { Chip } from "../../components/Chip.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { usePersonTimeZone } from "../../lib/groupTimeZones.js";
import { useKeptAgain, useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import { statusTone } from "../../lib/statusTone.js";
import { UNSET_GROUP_TIME_ZONE, formatZoneInstant, isTimeZone } from "../../lib/zoneTime.js";
import { DATA_SCOPES, NOTE_MAX, PURPOSE_MAX, TITLE_MAX } from "./api.js";
import "../../lib/i18n/features/agreementRequestsStrings.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// On the President's handshake page: the chapter's
// requests to start an agreement with another local, their state and the
// Admin's note, and a form to send a new one to the Admin. On the Admin's
// chapter handshake page: the same list with Approve and Decline (a note is
// required to decline). The server decides who sees and does what; nothing
// reaches the other local until an Admin approves.

const STATUSES = new Set(["pending", "approved", "declined"]);

const SUBMIT_REFUSALS = new Map([
  ["president role required", "agreementRequests.refusedRole"],
  ["partner is not onboarded for two-sided requests", "agreementRequests.refusedPartner"],
  ["invalid request", "agreementRequests.refusedFields"],
  ["idempotency key already used", "agreementRequests.refusedFields"],
]);
const DECIDE_REFUSALS = new Map([
  ["admin role required", "agreementRequests.refusedAdmin"],
  // The send an approval makes, on a database before.
  ["staff role required", "agreementRequests.refusedAdmin"],
  ["request already decided", "agreementRequests.alreadyDecided"],
  ["request not found", "agreementRequests.notFound"],
  ["invalid decision", "agreementRequests.declineNeedsNote"],
  ["partner is not onboarded for two-sided requests", "agreementRequests.refusedPartner"],
]);

export function refusalKey(error, table) {
  const practice = sharedDemoPracticeRefusalKey(error);
  if (practice) return practice;
  const message = String(error?.message ?? "").replace(/^[^:]+: /u, "");
  return table.get(message) ?? null;
}

const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
const blankDraft = () => ({ partnerOrgId: "", title: "", purpose: "", dataScope: "docs_only" });

export function AgreementRequestsPanel({ api, mode = "president" }) {
  const { t, lang } = useLang();
  const personZone = usePersonTimeZone();
  const zone = isTimeZone(personZone) ? personZone : UNSET_GROUP_TIME_ZONE;
  const [state, setState] = useState({ status: "loading", canRequest: false, canDecide: false, requests: [], chapterId: null, limit: null });
  const [partners, setPartners] = useState({ status: "idle", rows: [] });
  const [draft, setDraft] = useState(blankDraft);
  const [running, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const submitKey = useRef(newKey());
  // A menu press keeps the request with its key: one whose answer was lost may
  // have been sent already (src/lib/keptDrafts.jsx).
  const { forget, save, saving } = useKeptForm(`agreementRequest.${mode}`, {
    read: () => (draft.title.trim() || draft.purpose.trim() ? { draft, key: submitKey.current } : null),
    restore: (kept) => { submitKey.current = kept.key; setDraft(kept.draft); },
    label: (kept) => (kept.draft.title.trim() ? t("leave.quoted", { text: kept.draft.title.trim() }) : t("leave.agreementRequest")),
    reset: () => { submitKey.current = newKey(); setDraft(blankDraft()); setOutcome(null); },
  });
  useKeptAgain("agreementRequest.", () => load());
  const submitting = running || saving;
  const busyWriteRef = useRef(new Set());
  const live = useRef(true);
  const ids = { title: useId(), partner: useId(), name: useId(), purpose: useId(), scope: useId() };

  const load = useCallback(async () => {
    if (!api?.list) return;
    setState((current) => ({ ...current, status: "loading" }));
    try {
      const result = await api.list();
      if (live.current) setState({ status: "ready", ...result });
    } catch {
      if (live.current) setState((current) => ({ ...current, status: "failed" }));
    }
  }, [api]);

  useEffect(() => {
    live.current = true;
    void load();
    return () => { live.current = false; };
  }, [load]);

  // The form stays while the list is read again after a send: taking it away
  // dropped focus to the top of the page and hid "sent" for a moment.
  const canRequest = state.canRequest && Boolean(api?.submit);
  useEffect(() => {
    if (!canRequest || !api?.partners || partners.status !== "idle") return;
    setPartners({ status: "loading", rows: [] });
    api.partners(state.chapterId).then((rows) => { if (live.current) setPartners({ status: "ready", rows }); },
      () => { if (live.current) setPartners({ status: "failed", rows: [] }); });
  }, [api, canRequest, partners.status, state.chapterId]);

  if (!api?.list) return null;
  // Nothing to show a reader who may neither request nor decide.
  if (state.status === "ready" && !state.canRequest && !state.canDecide) return null;

  const edit = (field) => (event) => {
    const value = event.target.value;
    setDraft((current) => ({ ...current, [field]: value }));
    submitKey.current = newKey();
    setOutcome(null);
  };
  const submit = (event) => {
    event?.preventDefault?.();
    return runBusyWrite(busyWriteRef, "submit", () => submitNow());
  };
  async function submitNow() {
    if (submitting) return;
    if (!draft.partnerOrgId || !draft.title.trim() || !draft.purpose.trim()) {
      setOutcome({ tone: "error", key: "agreementRequests.required" });
      return;
    }
    setSubmitting(true);
    setOutcome(null);
    try {
      const sent = submitKey.current;
      await save(() => api.submit({ ...draft, idempotencyKey: sent }));
      forget((kept) => kept.key === sent);
      if (!live.current) return;
      setDraft(blankDraft());
      submitKey.current = newKey();
      setOutcome({ tone: "status", key: "agreementRequests.submitted" });
      await load();
    } catch (error) {
      // A failed send keeps what was typed and its request key, so Try again
      // sends the same request and the server answers with it if it landed.
      if (live.current) setOutcome({ tone: "error", key: refusalKey(error, SUBMIT_REFUSALS) ?? "agreementRequests.submitFailed" });
    } finally {
      if (live.current) setSubmitting(false);
    }
  }

  const when = (value) => formatZoneInstant(value, lang, zone) ?? "";
  return (
    <section className="agreement-requests" aria-labelledby={ids.title}>
      <h3 id={ids.title}>{t("agreementRequests.title")}</h3>
      <p className="cwk-note">{t(mode === "admin" ? "agreementRequests.adminSub" : "agreementRequests.presidentSub")}</p>
      {state.status === "loading" && state.requests.length === 0 && <p role="status">{t("agreementRequests.loading")}</p>}
      {state.status === "failed" && <div>
        <p role="alert">{t("agreementRequests.loadFailed")}</p>
        <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void load()}>{t("agreementRequests.retry")}</button>
      </div>}
      {state.status === "ready" && state.requests.length === 0 && <p>{t("agreementRequests.empty")}</p>}
      {state.limit && state.requests.length >= state.limit && <p className="cwk-note">{t("agreementRequests.listLimit", { max: state.limit })}</p>}
      {state.requests.length > 0 && <ol className="agreement-requests__list">
        {state.requests.map((row) => (
          <AgreementRequestRow key={row.id} row={row} when={when} canDecide={state.canDecide && Boolean(api.decide)} api={api} onDecided={load} />
        ))}
      </ol>}
      {canRequest && <form className="stack-form" onSubmit={submit} noValidate>
        <h4>{t("agreementRequests.formTitle")}</h4>
        <label htmlFor={ids.partner}>{t("agreementRequests.partner")}</label>
        <BusySelect id={ids.partner} value={draft.partnerOrgId} onChange={edit("partnerOrgId")} pending={submitting}>
          <option value="">{t("agreementRequests.choosePartner")}</option>
          {partners.rows.map((org) => <option key={org.id} value={org.id}>{[org.name, [org.city, org.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}</option>)}
        </BusySelect>
        {partners.status === "ready" && partners.rows.length === 0 && <p className="cwk-note">{t("agreementRequests.noPartners")}</p>}
        {partners.status === "failed" && <div>
          <p role="alert">{t("agreementRequests.partnersFailed")}</p>
          <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => setPartners({ status: "idle", rows: [] })}>{t("agreementRequests.retry")}</button>
        </div>}
        <label htmlFor={ids.name}>{t("agreementRequests.requestTitle")}</label>
        <BusyInput id={ids.name} value={draft.title} onChange={edit("title")} maxLength={TITLE_MAX} aria-describedby={`${ids.name}-limit`} pending={submitting} />
        <p id={`${ids.name}-limit`} className="cwk-note">{t("agreementRequests.limit", { max: TITLE_MAX })}</p>
        <label htmlFor={ids.purpose}>{t("agreementRequests.purpose")}</label>
        <BusyTextarea id={ids.purpose} value={draft.purpose} onChange={edit("purpose")} maxLength={PURPOSE_MAX} rows={4} aria-describedby={`${ids.purpose}-limit`} pending={submitting} />
        <p id={`${ids.purpose}-limit`} className="cwk-note">{t("agreementRequests.limit", { max: PURPOSE_MAX })}</p>
        <label htmlFor={ids.scope}>{t("agreementRequests.dataScope")}</label>
        <BusySelect id={ids.scope} value={draft.dataScope} onChange={edit("dataScope")} pending={submitting}>
          {DATA_SCOPES.map((scope) => <option key={scope} value={scope}>{t(`hub.dataScope.${scope}`)}</option>)}
        </BusySelect>
        <BusyButton type="submit" className="cwk-btn cwk-btn--soft" pending={submitting}>{submitting ? t("agreementRequests.submitting") : t("agreementRequests.submit")}</BusyButton>
        {outcome && <SpokenMessage urgent={outcome.tone === "error"}>{t(outcome.key)}</SpokenMessage>}
      </form>}
    </section>
  );
}

function AgreementRequestRow({ row, when, canDecide, api, onDecided }) {
  const { t } = useLang();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const busyWriteRef = useRef(new Set());
  const noteId = useId();
  const titleRef = useRef(null);
  // A decided request loses its buttons, so focus goes to its title.
  useEffect(() => {
    if (row.status !== "pending" && outcome && document.activeElement === document.body) titleRef.current?.focus();
  }, [row.status, outcome]);
  const decide = (decision) => runBusyWrite(busyWriteRef, "decide", () => decideNow(decision));
  async function decideNow(decision) {
    if (busy) return;
    if (decision === "decline" && !note.trim()) { setOutcome({ tone: "error", key: "agreementRequests.declineNeedsNote" }); return; }
    setBusy(true);
    setOutcome(null);
    try {
      await api.decide(row.id, decision, note);
      setOutcome({ tone: "status", key: decision === "approve" ? "agreementRequests.approved" : "agreementRequests.declined" });
      await onDecided();
    } catch (error) {
      const key = refusalKey(error, DECIDE_REFUSALS);
      setOutcome({ tone: "error", key: key ?? "agreementRequests.decideFailed" });
      if (key === "agreementRequests.alreadyDecided" || key === "agreementRequests.notFound") await onDecided();
    } finally {
      setBusy(false);
    }
  }
  const requested = row.byYou
    ? t("agreementRequests.requestedByYou", { date: when(row.requestedAt) })
    : t("agreementRequests.requestedBy", { name: row.requestedByName || t("agreementRequests.formerPerson"), date: when(row.requestedAt) });
  return (
    <li>
      <p ref={titleRef} tabIndex="-1">
        <strong>{row.title}</strong>{" · "}{row.partnerName}{" "}
        <Chip tone={statusTone(row.status)}>{t(`agreementRequests.status.${STATUSES.has(row.status) ? row.status : "pending"}`)}</Chip>
      </p>
      <p className="cwk-note">{requested}</p>
      <p>{row.purpose}</p>
      {row.decidedAt && <p className="cwk-note">{row.decidedByName
        ? t("agreementRequests.decidedBy", { name: row.decidedByName, date: when(row.decidedAt) })
        : t("agreementRequests.decidedByFormer", { date: when(row.decidedAt) })}</p>}
      {row.decisionNote && <p><strong>{t("agreementRequests.note")}</strong>{": "}{row.decisionNote}</p>}
      {canDecide && row.status === "pending" && <div className="stack-form">
        <label htmlFor={noteId}>{t("agreementRequests.decisionNote")}</label>
        <BusyTextarea id={noteId} value={note} onChange={(event) => { setNote(event.target.value); setOutcome(null); }} maxLength={NOTE_MAX} rows={2} aria-describedby={`${noteId}-help`} pending={busy} />
        <p id={`${noteId}-help`} className="cwk-note">{t("agreementRequests.decisionNoteHelp", { max: NOTE_MAX })}</p>
        <div className="detail-record__actions">
          <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={busy} onClick={() => void decide("approve")}>{busy ? t("agreementRequests.deciding") : t("agreementRequests.approve")}</BusyButton>
          <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => void decide("decline")}>{t("agreementRequests.decline")}</BusyButton>
        </div>
      </div>}
      {outcome && <SpokenMessage urgent={outcome.tone === "error"}>{t(outcome.key)}</SpokenMessage>}
    </li>
  );
}
