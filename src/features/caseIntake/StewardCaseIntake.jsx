import { BusyButton } from "../../components/BusyControls.jsx";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useLeaveQuestion } from "../../lib/leaveQuestion.jsx";
import { caseRowLine } from "../../lib/caseRowLine.js";
import { isCaseMemberSearchCapped, labelCaseMemberCandidates, normalizeCaseMemberLabel } from "../../lib/caseMemberLabel.js";
import { dateTimeFormat, localeFor } from "../../lib/i18n.js";
import { isServiceBusyError, rpcErrorTextStrict } from "../../lib/rpcErrorText.js";
import { isConfirmedRefusal } from "../../lib/outbox.js";
import { filedCaseMatch, isConfirmedIntakeRefusal } from "./api.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { CASE_DESCRIPTION_MAX, CaseDetailsFields, caseFieldsFromForm } from "./CaseDetailsFields.jsx";
import { CoordinatorIntakeFollowUp } from "./CoordinatorIntakeFollowUp.jsx";
import { useEvidenceUploadPractice } from "../../lib/evidenceUploadPractice.js";
import { formatUlpDate } from "../../lib/ulpDeadline.js";
import { useCaseIntakeScope } from "./useCaseIntakeScope.js";
import "../../lib/i18n/features/caseIntakeStrings.js";

const trimmed = (value) => typeof value === "string" ? value.trim() : "";
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const EMPTY_SEARCH = { state: "idle", rows: [], capped: false };
const distinctionLabel = (row, t) => row.distinction
  ? ` · ${t(`caseIntake.distinction.${row.distinction}`)}: ${trimmed(row[row.distinction])}` : "";

// Steward caseload additions (findings 22 and 23): open a case under a member's name (the steward becomes
// its steward, so it lands on this caseload), and take an unassigned case of
// a member in scope, including one the member started. `api` carries
// openCaseForMember and searchCaseMembers. Stewards also have
// listUnassignedCases and claimCase; coordinators open without self-assignment.
export function StewardCaseIntake({
  api, scopeKey, prefill, retainedDraft,
  chapterId = api?.caseIntakeScope?.chapterId, organizationId = api?.caseIntakeScope?.organizationId, ...props
}) {
  const scope = useMemo(() => ({ key: retainedDraft ?? scopeKey, chapterId, organizationId }),
    [retainedDraft, scopeKey, chapterId, organizationId]);
  const { generation, isScopeCurrent, retainedDraft: localDraft } = useCaseIntakeScope(scope, { standalone: !retainedDraft, api });
  const [handoff, setHandoff] = useState(() => ({ key: prefill?.key, generation }));
  if (handoff.key !== prefill?.key) setHandoff({ key: prefill?.key, generation });
  return <CaseIntakeForm key={generation} api={api} chapterId={chapterId} organizationId={organizationId} isScopeCurrent={isScopeCurrent}
    draft={retainedDraft ?? localDraft}
    prefill={handoff.generation === generation ? prefill : undefined} {...props} />;
}

function CaseIntakeForm({ api, chapterId, organizationId, assignSelf = true, collapsible = false, prefill, draft,
  postCreate, isScopeCurrent, isDeskScopeCurrent, actorId = null, onOpenCase, onNotice = () => {}, onChanged = () => {}, onCheckCaseList = onChanged }) {
  const { t, lang, shutOffAndLegalThreatEnabled = false } = useLang();
  const uploadPractice = useEvidenceUploadPractice();
  const followUp = assignSelf === false ? postCreate : null;
  const practice = Boolean(followUp && (followUp.practice || uploadPractice));
  const intakeHeading = useId();
  const waitingHeading = useId();
  const { fields, member, query, unconfirmed, busy } = useSyncExternalStore(draft.subscribe, draft.getSnapshot, draft.getSnapshot);
  const [search, setSearch] = useState(EMPTY_SEARCH);
  const [formError, setFormError] = useState("");
  // Receipts and upload retries belong to this mounted form; only drafts and filing locks survive navigation.
  const [receipt, setReceipt] = useState(null);
  const [openReceipt, setOpenReceipt] = useState(null);
  const [waiting, setWaiting] = useState({ state: "loading", rows: [] });
  // A case whose answer got lost and that a read then showed as this Steward's own.
  const [takenCase, setTakenCase] = useState(null);
  const panelRef = useRef(null);
  const formRef = useRef(null);
  const searchTicket = useRef(0);
  const receivedPrefill = useRef(null);
  const [replaceWith, setReplaceWith] = useState(null);
  const [prefillNotice, setPrefillNotice] = useState("");
  const generation = useRef(0);
  const canTakeWaiting = Boolean(api?.listUnassignedCases && api?.claimCase);
  const unconfirmedId = `${intakeHeading}-unconfirmed`;
  const ambiguityId = `${intakeHeading}-ambiguous`;
  const cappedId = `${intakeHeading}-capped`;
  const role = assignSelf ? "steward" : "coordinator";
  const scoped = Boolean(api?.getIntakeDeadlineConfig);
  const candidateRows = labelCaseMemberCandidates(search.rows, (field) => t(`caseIntake.distinction.${field}`));
  const publishInScope = isDeskScopeCurrent ?? isScopeCurrent;
  const intakeCurrent = useCallback(() => isScopeCurrent() && (isDeskScopeCurrent?.() ?? true), [isScopeCurrent, isDeskScopeCurrent]);
  const openBlockedId = search.capped ? cappedId : unconfirmed ? unconfirmedId : undefined;
  const descriptionTooLong = (fields?.description?.length ?? 0) > CASE_DESCRIPTION_MAX;
  const shownPrefillNotice = prefillNotice === "caseIntake.prefillBusy" && !busy
    ? unconfirmed ? "caseIntake.prefillUnconfirmed" : "" : prefillNotice;

  const applyPrefill = useCallback((incoming) => {
    if (!formRef.current || !isScopeCurrent() || !publishInScope()) return;
    setReplaceWith(null);
    const current = draft.getSnapshot();
    if (receipt || current.unconfirmed || current.busy) {
      setPrefillNotice(receipt ? "caseIntake.followUp.finishFirst" : current.unconfirmed ? "caseIntake.prefillUnconfirmed" : "caseIntake.prefillBusy");
      return;
    }
    const { title = "", description = "", deadline = "" } = incoming;
    draft.update({
      fields: title || description || deadline ? { title, description, deadline } : null,
      member: incoming.member?.userId ? incoming.member : null,
      query: "",
    });
    searchTicket.current += 1;
    setSearch(EMPTY_SEARCH);
    setFormError("");
    setOpenReceipt(null);
    setPrefillNotice("");
  }, [draft, isScopeCurrent, publishInScope, receipt]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !prefill?.key || receivedPrefill.current === prefill.key || !isScopeCurrent() || !publishInScope()) return;
    receivedPrefill.current = prefill.key;
    if (collapsible) panel.open = true;
    // Let workspace navigation and the closing request dialog restore focus first.
    requestAnimationFrame(() => {
      if (!panel.isConnected || !isScopeCurrent() || !publishInScope()) return;
      panel.focus({ preventScroll: true });
      panel.scrollIntoView?.({ block: "start" });
    });
    const current = draft.getSnapshot();
    if (receipt || current.unconfirmed || current.busy || !(current.fields || current.member || current.query)) {
      applyPrefill(prefill);
    } else {
      setPrefillNotice("");
      setReplaceWith(prefill);
    }
  }, [applyPrefill, collapsible, draft, isScopeCurrent, prefill, publishInScope, receipt]);

  const discardQuestion = useLeaveQuestion();
  function resetIntake() {
    draft.update({ fields: null, member: null, query: "", unconfirmed: false, openedAt: null });
    if (!isScopeCurrent()) return;
    setReplaceWith(null);
    setPrefillNotice("");
    setFormError("");
    searchTicket.current += 1;
    setSearch(EMPTY_SEARCH);
  }

  const loadWaiting = useCallback(async () => {
    if (!canTakeWaiting) return;
    const ticket = ++generation.current;
    setWaiting((current) => ({ ...current, state: current.rows.length ? current.state : "loading" }));
    try {
      const next = await api.listUnassignedCases();
      if (ticket === generation.current) setWaiting({ state: next.state, rows: next.rows });
    } catch {
      if (ticket === generation.current) setWaiting({ state: "error", rows: [] });
    }
  }, [api, canTakeWaiting]);
  useEffect(() => {
    void loadWaiting();
    return () => { generation.current += 1; };
  }, [loadWaiting]);

  if (!api?.openCaseForMember || !api?.searchCaseMembers) return null;

  async function find(event) {
    event.preventDefault();
    const needle = query.trim();
    if (needle.length < 2 || search.state === "loading" || !publishInScope()) return;
    const ticket = ++searchTicket.current;
    setSearch((current) => ({ ...current, state: "loading", rows: [] }));
    try {
      if (scoped) {
        const result = await api.searchCaseMembers(needle, { role, chapterId });
        if (ticket === searchTicket.current && intakeCurrent()) setSearch({
          state: "ready", rows: result.candidates, capped: result.has_more,
        });
        return;
      }
      const rows = await api.searchCaseMembers(needle);
      if (ticket === searchTicket.current && intakeCurrent()) setSearch({ state: "ready", rows, capped: isCaseMemberSearchCapped(rows) });
    } catch {
      if (ticket === searchTicket.current && isScopeCurrent() && publishInScope()) setSearch((current) => ({ ...current, state: "error", rows: [] }));
    }
  }

  async function open(form, retryUnconfirmed = false) {
    const current = draft.getSnapshot();
    if (receipt || current.busy || search.capped || !isScopeCurrent() || !publishInScope() || current.unconfirmed !== retryUnconfirmed) return;
    setOpenReceipt(null);
    if (!current.member || current.member.ambiguous) {
      setFormError(t(current.member?.ambiguous ? "caseIntake.memberAmbiguous" : "caseIntake.memberRequired"));
      return;
    }
    const values = caseFieldsFromForm(new FormData(form));
    if (values.description.length > CASE_DESCRIPTION_MAX) return;
    setFormError("");
    if (practice) {
      resetIntake();
      setReceipt({ key: "caseIntake.followUp.practiceReceipt", practice: true });
      return;
    }
    // Acquire the desk's lock synchronously so a remounted form cannot file
    // while this call is pending or between its result and React's next paint.
    // The moment is taken before the first send, so a slow answer cannot move
    // the window that a later press matches against.
    draft.update({ busy: "open", openedAt: draft.getSnapshot().openedAt ?? new Date().toISOString() });
    const visible = () => isScopeCurrent() && form.isConnected && !form.closest("[hidden], details:not([open])");
    const unconfirmedResult = () => {
      draft.update({ unconfirmed: true, openedAt: draft.getSnapshot().openedAt ?? new Date().toISOString() });
      if (!visible()) onNotice(t("caseIntake.openUnconfirmed"));
    };
    try {
      let result;
      let found;
      try {
        const sending = { ...values, memberId: current.member.userId, assignSelf,
          ...(scoped ? { expectedChapterId: chapterId, actingRole: role } : {}) };
        if (retryUnconfirmed && typeof api.listMemberCases === "function") {
          try {
            const rows = await withLoadDeadline(() => api.listMemberCases(current.member.userId, chapterId, current.openedAt));
            found = filedCaseMatch(rows, sending, current.openedAt);
          } catch {
            // A failed check must not turn into a second filing.
            if (publishInScope()) unconfirmedResult();
            return;
          }
          if (!isScopeCurrent() || !publishInScope()) return;
          if (found) result = { caseId: found.id, reference: found.reference, chapterId };
        }
        result ??= await api.openCaseForMember(sending);
      } catch (error) {
        if (!publishInScope()) return;
        if (!retryUnconfirmed && isConfirmedIntakeRefusal(error)) draft.update({ openedAt: null });
        if (!retryUnconfirmed && error?.code === "PT409" && error.details === "case_member_ambiguous") {
          draft.update({ member: null });
          if (isScopeCurrent()) { setSearch(EMPTY_SEARCH); setFormError(t("caseIntake.memberAmbiguous")); }
          return;
        }
        if (isConfirmedIntakeRefusal(error)) {
          const message = rpcErrorTextStrict(t, error, t("caseIntake.openFailed"));
          if (isScopeCurrent()) setFormError(message);
          if (!visible()) onNotice(message);
        } else unconfirmedResult();
        return;
      }
      if (!publishInScope()) return;
      const caseId = trimmed(result?.caseId);
      const suppliedReference = trimmed(result?.reference);
      const reference = suppliedReference === caseId || UUID.test(normalizeCaseMemberLabel(suppliedReference)) ? "" : suppliedReference;
      // The earlier call names no chapter in its answer.
      const chapterChecked = scoped && !result?.chapterUnchecked;
      if ((chapterChecked && (!caseId || !chapterId || result?.chapterId !== chapterId)) || (!reference && !caseId)) { unconfirmedResult(); return; }
      resetIntake();
      // A list match confirms the filing, not who is assigned to it.
      const recovered = Boolean(found);
      const key = !reference ? "caseIntake.openedWithoutReference"
        : recovered ? "caseIntake.followUp.receipt"
        : result.assigned ? "caseIntake.opened"
        : assignSelf ? "caseIntake.openedUnassigned" : "caseIntake.openedWithoutSteward";
      if (followUp && caseId) {
        if (isScopeCurrent() && form.isConnected) setReceipt({ key: reference ? "caseIntake.followUp.receipt" : key, reference, caseId,
          memberId: current.member.userId, selectedChapterId: chapterId, organizationId, recovered });
        if (!visible()) onNotice(t(key, { reference }));
      } else if (visible()) setOpenReceipt({ key, reference, recovered });
      else onNotice(t(key, { reference }));
      onChanged();
    } finally {
      if (publishInScope()) draft.update({ busy: "" });
    }
  }

  async function take(row) {
    if (draft.getSnapshot().busy || !isScopeCurrent() || !publishInScope()) return;
    draft.update({ busy: `take-${row.id}` });
    setTakenCase(null);
    try {
      const result = await api.claimCase(row.id);
      if (!publishInScope()) return;
      onNotice(t("caseIntake.taken", { reference: result?.reference ?? row.reference }));
      onChanged();
      if (isScopeCurrent()) await loadWaiting();
    } catch (error) {
      if (!publishInScope()) return;
      // Only an answer that proves a refusal may say that a colleague was first. After
      // any other failure the case may be this Steward's own, so it is read.
      if (isConfirmedRefusal(error) || isServiceBusyError(error)) {
        onNotice(rpcErrorTextStrict(t, error, t("caseIntake.takeFailed")));
      } else {
        const now = actorId && api.readCaseAssignment
          ? await withLoadDeadline(() => api.readCaseAssignment(row.id)).catch(() => null) // swallow-ok: still unknown, and said so below
          : null;
        if (!publishInScope()) return;
        const mine = Boolean(now) && now.stewardUserId === actorId;
        onNotice(mine ? t("caseIntake.taken", { reference: row.reference })
          : now?.stewardUserId ? t("caseIntake.takeFailed") : t("offline.unconfirmed"));
        if (mine && isScopeCurrent()) setTakenCase({ id: row.id, reference: row.reference });
        onChanged();
      }
      if (isScopeCurrent()) await loadWaiting();
    } finally {
      if (publishInScope()) draft.update({ busy: "" });
    }
  }

  const due = (value) => {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? new Date(`${value}T12:00:00`) : null;
    return parsed ? t("caseIntake.due", { date: dateTimeFormat(lang, { month: "short", day: "numeric", year: "numeric" }).format(parsed) }) : t("caseIntake.noDeadline");
  };

  const IntakePanel = collapsible ? "details" : "section";
  const intakeTitle = <span className="cwk-panel__title" id={intakeHeading}>{t("caseIntake.openForMemberTitle")}</span>;
  const intakeNote = !receipt?.recovered && !openReceipt?.recovered &&
    <p className="cwk-panel__note">{t(practice ? "caseIntake.followUp.practiceNote" : assignSelf ? "caseIntake.openForMemberNote" : "caseIntake.openWithoutStewardNote")}</p>;

  return <>
    {discardQuestion.question}
    {canTakeWaiting && <section className="cwk-panel" aria-labelledby={waitingHeading}>
      <div className="cwk-panel__head">
        <div className="cwk-panel__heading">
          <span className="cwk-panel__title" id={waitingHeading}>{t("caseIntake.unassignedTitle")}</span>
          {waiting.state === "ready" && <span className="cwk-count">{waiting.rows.length}</span>}
        </div>
        <p className="cwk-panel__note">{t("caseIntake.unassignedNote")}</p>
      </div>
      {waiting.state === "loading" && <p className="cwk-empty" role="status">{t("app.loading")}</p>}
      {takenCase && <p className="cwk-empty">
        {t("caseIntake.taken", { reference: takenCase.reference })}{" "}
        {onOpenCase && <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => onOpenCase(takenCase.id)}>{t("steward.requestOpenCase", { reference: takenCase.reference })}</button>}
      </p>}
      {waiting.state === "unavailable" && <p className="cwk-empty">{t("caseIntake.unassignedUnavailable")}</p>}
      {waiting.state === "error" && <p className="cwk-empty" role="status">
        {t("caseIntake.unassignedFailed")}{" "}
        <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => void loadWaiting()}>{t("caseIntake.retry")}</button>
      </p>}
      {waiting.state === "ready" && waiting.rows.length === 0 && <p className="cwk-empty">{t("caseIntake.unassignedEmpty")}</p>}
      {waiting.state === "ready" && waiting.rows.length > 0 && <ul className="detail-record__list">
        {waiting.rows.map((row) => {
          // The server fixes this date on its flag's clock and names no clock, so
          // the list gives the estimate without a count or an urgency.
          const ulpDate = shutOffAndLegalThreatEnabled && row.ulpDeadline ? formatUlpDate(row.ulpDeadline, localeFor(lang)) : "";
          return <li key={row.id}>
            <p><strong>{row.reference} · {caseRowLine(row, t)}</strong><br />
              <small>{[t("caseIntake.for", { name: row.memberName || "" }), due(row.deadline)].join(" · ")}</small>
              {ulpDate && <><br /><small>{t("caseIntake.ulpDeadline", { date: ulpDate })}</small></>}
            </p>
            <BusyButton className="cwk-btn cwk-btn--soft" type="button" pending={Boolean(busy)} onClick={() => void take(row)}>
              {busy === `take-${row.id}` ? t("caseIntake.taking") : t("caseIntake.take")}
            </BusyButton>
          </li>;
        })}
      </ul>}
    </section>}

    <IntakePanel ref={panelRef} tabIndex={prefill ? -1 : undefined} className="cwk-panel" aria-labelledby={intakeHeading}>
      {collapsible
        ? <summary className="cwk-panel__head case-intake__summary">{intakeTitle}</summary>
        : <div className="cwk-panel__head"><div className="cwk-panel__heading">{intakeTitle}</div>{intakeNote}</div>}
      {/* One gutter across the card, the member first, then the case in named
          groups; Find sits beside the field it searches. */}
      {collapsible && intakeNote && <div className="case-intake__note">{intakeNote}</div>}
      <div className="case-intake__body">
        {shownPrefillNotice && <p className="cwk-note" role="status">{t(shownPrefillNotice)}</p>}
        {replaceWith && <div className="cwk-note">
          <p role="status">{t("caseIntake.prefillReplaceQuestion")}</p>
          <div className="cwk-actions">
            <button className="cwk-btn cwk-btn--soft" type="button" onClick={() => applyPrefill(replaceWith)}>{t("caseIntake.prefillReplace")}</button>
            <button className="cwk-btn cwk-btn--ghost" type="button" onClick={() => setReplaceWith(null)}>{t("caseIntake.prefillKeep")}</button>
          </div>
        </div>}
        {receipt && followUp ? <CoordinatorIntakeFollowUp receipt={receipt} actions={followUp}
          isScopeCurrent={intakeCurrent} onChanged={onChanged} onDone={() => {
            setReceipt(null);
            setPrefillNotice("");
            panelRef.current?.querySelector("summary")?.focus();
          }} /> : <>
        {member ? <fieldset className="case-intake__group"><legend>{t("caseIntake.groupMember")}</legend>
          <p className="case-intake__chosen">
            <strong>{t("caseIntake.memberChosen", { name: member.fullName })}</strong>{member.chapterName ? ` · ${member.chapterName}` : ""}{distinctionLabel(member, t)}{" "}
            {!unconfirmed && <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => {
              if (publishInScope() && !draft.getSnapshot().busy) draft.update({ member: null });
            }}>{t("caseIntake.memberChange")}</BusyButton>}
          </p>
        </fieldset> : <form className="stack-form" onSubmit={find} onChange={() => setOpenReceipt(null)}>
          <fieldset className="case-intake__group"><legend>{t("caseIntake.groupMember")}</legend>
            <div className="case-intake__search">
              <label>{t("caseIntake.memberSearch")}<input type="search" value={query} minLength={2} maxLength={100} aria-describedby={`${intakeHeading}-search-help`} onChange={(event) => {
                if (publishInScope()) draft.update({ query: event.target.value });
              }} /></label>
              {/* blocked-control: memberSearchHelp below states the two-letter minimum. */}
              <BusyButton className="cwk-btn cwk-btn--ghost" type="submit" pending={search.state === "loading"} disabled={query.trim().length < 2} aria-describedby={`${intakeHeading}-search-help`}>
                {search.state === "loading" ? t("caseIntake.memberSearching") : t("caseIntake.memberSearchButton")}
              </BusyButton>
            </div>
            <small id={`${intakeHeading}-search-help`} className="case-intake__help">{t("caseIntake.memberSearchHelp")}</small>
            {search.state === "error" && <p className="cwk-empty" role="alert">{t("caseIntake.memberSearchFailed")}</p>}
            {search.state === "ready" && search.rows.length === 0 && <p className="cwk-empty" role="status">{t("caseIntake.memberNone")}</p>}
            {search.capped && <p id={cappedId} className="cwk-empty" role="alert">{t("caseIntake.memberSearchCapped")}</p>}
            {!search.capped && candidateRows.some((row) => row.ambiguous) && <p id={ambiguityId} className="cwk-empty" role="alert">{t("caseIntake.memberAmbiguous")}</p>}
            {search.state === "ready" && candidateRows.length > 0 && <ul className="detail-record__list">
              {candidateRows.map((row) => {
                const reasonId = search.capped ? cappedId : row.ambiguous ? ambiguityId : undefined;
                return <li key={row.userId}>
                  {/* blocked-control: the member search alert is linked from each blocked choice */}
                  <button className="cwk-btn cwk-btn--ghost" type="button" disabled={Boolean(reasonId)} aria-describedby={reasonId}
                    onClick={() => { if (!reasonId && publishInScope()) { draft.update({ member: row }); setFormError(""); } }}>
                    {row.label}
                  </button>
                </li>;
              })}
            </ul>}
          </fieldset>
        </form>}
        <form ref={formRef} className="stack-form" onSubmit={(event) => { event.preventDefault(); void open(event.currentTarget); }}
          onReset={(event) => {
            event.preventDefault();
            if (intakeCurrent() && !draft.getSnapshot().busy) resetIntake();
          }}>
          <CaseDetailsFields pending={busy === "open"} grouped values={fields}
            onFieldChange={(name, value) => {
              const current = draft.getSnapshot();
              if (!intakeCurrent() || current.busy === "open") return;
              draft.update({ fields: { ...current.fields, [name]: value } });
              setOpenReceipt(null);
            }} />
          {descriptionTooLong && <p className="case-files__error" role="alert">{t("caseIntake.prefillDescriptionLimit", { limit: CASE_DESCRIPTION_MAX })}</p>}
          {formError && <p className="case-files__error" role="alert">{formError}</p>}
          <div>
            {/* blocked-control: the linked alert explains the capped search or unconfirmed filing */}
            <BusyButton className="cwk-btn cwk-btn--soft" type="submit" pending={Boolean(busy)} disabled={Boolean(openBlockedId)} aria-describedby={openBlockedId}>{busy === "open" ? t("caseIntake.opening") : t("caseIntake.open")}</BusyButton>
            {unconfirmed && <>
              <p className="case-files__error" id={unconfirmedId} role="alert">{t("caseIntake.openUnconfirmed")}</p>
              <div className="cwk-actions">
                <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => { if (publishInScope()) void onCheckCaseList(); }}>{t("caseIntake.checkCaseList")}</BusyButton>
                <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} aria-describedby={unconfirmedId}
                  onClick={(event) => { const form = event.currentTarget.form; if (form.reportValidity()) void open(form, true); }}>{t("caseIntake.openAgainAnyway")}</BusyButton>
                <BusyButton className="cwk-btn cwk-btn--ghost" type="button" pending={Boolean(busy)} onClick={() => {
                  if (!publishInScope() || draft.getSnapshot().busy) return;
                  // Asked once, and still true when the answer comes.
                  discardQuestion.ask([t("cases.leave.newCase")], () => { if (publishInScope() && !draft.getSnapshot().busy) resetIntake(); });
                }}>{t("caseIntake.discardDraft")}</BusyButton>
              </div>
            </>}
            <div className="cwk-note" aria-live="polite" aria-atomic="true">{openReceipt && t(openReceipt.key, { reference: openReceipt.reference })}</div>
          </div>
        </form>
        </>}
      </div>
    </IntakePanel>
  </>;
}
