// The organization
// administrator's case types editor, on the Labels page beside the other names
// the organization chooses. It lists every type the session's catalog holds
// (src/lib/caseTypes.js, retired ones included), renames a type's English and
// Spanish names, retires or restores it, and adds a new one with its key.
//
// Every write goes through public.save_organization_case_type, which checks the role and MFA, keeps the key and
// audits the change; the live API (liveOrganizationCaseTypesApi) puts the list
// it answers with into the session, so this card and every picker follow.
// A refused save names its cause and keeps what was typed (visible-control
// honesty contract; standards list "a refused save keeps what was typed").
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ListChecks } from "lucide-react";
import { WorkspaceCardTitle } from "./WorkspacePages.jsx";
import { BusyButton } from "./BusyControls.jsx";
import { OrganizationRoleRefusal } from "./OrganizationRoleRefusal.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { CHAPTER_ONLY_ADMIN_ACCESS } from "../lib/organizationWorkspaceAccess.js";
import { SHUT_OFF_AND_LEGAL_THREAT_CASE_TYPES } from "../lib/caseTypes.js";
import "./field.css";
import { failedSaveKey } from "../lib/lostReply.js";

const LIMIT = 100;
const clean = (value) => String(value ?? "").trim();
const fits = (value) => clean(value).length >= 1 && clean(value).length <= LIMIT;

// "Account shut off" and "Legal threat" are starter keys held behind
// features.cases.shut_off_and_legal_threat: while held the list hides them,
// so adding one is refused as a reserved name, not as a type the
// administrator can see.
function isReservedCaseTypeKey(key) {
  const wanted = clean(key).toLowerCase();
  return SHUT_OFF_AND_LEGAL_THREAT_CASE_TYPES.some((reserved) => reserved.toLowerCase() === wanted);
}

// The server's refusal, in the reader's words. The codes are the ones
// public.save_organization_case_type raises; `key` is the key an add sent.
export function caseTypeFailureKey(error, { key = null } = {}) {
  const code = error?.code ?? null;
  if (code === "23505") return key !== null && isReservedCaseTypeKey(key) ? "admin.caseTypes.errorReserved" : "admin.caseTypes.errorDuplicate";
  if (code === "23514") return "admin.caseTypes.errorLastActive";
  if (code === "P0002") return "admin.caseTypes.errorNotFound";
  if (code === "42501") return "admin.caseTypes.errorNotAllowed";
  if (code === "22023") {
    // Only the key and the two names are the person's to fix; any other
    // 22023 (an unknown action) is a plain failure, never "enter both names".
    const message = String(error?.message ?? "");
    if (/\blabels\b/u.test(message)) return "admin.caseTypes.errorLabels";
    if (/\bkey\b/u.test(message)) return "admin.caseTypes.errorKey";
  }
  return failedSaveKey(error, "admin.caseTypes.errorFailed");
}

export function AdminCaseTypesCard({ chapterScoped = false, api, onNotice }) {
  const { t, caseTypes, caseTypesUnavailable = false } = useLang();
  const cardId = useId();
  const catalog = useMemo(() => (Array.isArray(caseTypes) ? caseTypes : null), [caseTypes]);
  const [drafts, setDrafts] = useState({});
  const [fresh, setFresh] = useState({ key: "", labelEn: "", labelEs: "" });
  const [busy, setBusy] = useState(false);
  // { scope: a type key or "add", key: the message key }
  const [failure, setFailure] = useState(null);
  const lock = useRef(new Set());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  // A row's draft follows the saved names until the administrator types.
  const draftFor = (row) => drafts[row.key] ?? { labelEn: row.labelEn, labelEs: row.labelEs };
  const activeCount = catalog ? catalog.filter((row) => row.active).length : 0;
  const keyTaken = catalog ? catalog.some((row) => row.key.toLowerCase() === clean(fresh.key).toLowerCase()) : false;
  const keyReserved = !keyTaken && isReservedCaseTypeKey(fresh.key);

  function write(scope, action, key, labelEn, labelEs, noticeKey, after) {
    return runBusyWrite(lock, "case-types", async () => {
      if (busy) return;
      setBusy(true);
      setFailure(null);
      try {
        const result = await api.saveOrganizationCaseType(action, key, labelEn, labelEs);
        if (!mounted.current || !result || typeof result !== "object") return;
        after?.();
        onNotice?.(t(noticeKey));
      } catch (error) {
        if (mounted.current) setFailure({ scope, key: caseTypeFailureKey(error, { key: action === "add" ? key : null }) });
      } finally {
        if (mounted.current) setBusy(false);
      }
    });
  }

  const header = <header className="xus-cardhead">
    <span className="xus-glyph" aria-hidden="true"><ListChecks size={18} /></span>
    <div className="xus-cardhead__copy"><WorkspaceCardTitle outline className="xus-cardttl">{t("admin.caseTypes.title")}</WorkspaceCardTitle><p className="xus-cardsub">{t("admin.caseTypes.sub")}</p></div>
  </header>;

  if (chapterScoped) {
    return <article id="admin-case-types" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
      {header}<div className="xus-cardbody"><OrganizationRoleRefusal pageKey="admin.caseTypes.title" access={CHAPTER_ONLY_ADMIN_ACCESS} compact /></div>
    </article>;
  }

  const failureFor = (scope) => failure?.scope === scope
    ? <p className="xus-note xus-note--error" role="alert">{t(failure.key)}</p> : null;

  const row = (item) => {
    const draft = draftFor(item);
    const namesValid = fits(draft.labelEn) && fits(draft.labelEs);
    const namesChanged = clean(draft.labelEn) !== item.labelEn || clean(draft.labelEs) !== item.labelEs;
    const lastActive = item.active && activeCount <= 1;
    const setDraft = (field) => (event) => setDrafts((current) => ({ ...current, [item.key]: { ...draftFor(item), [field]: event.target.value } }));
    return <li className="xus-label-row" key={item.key} data-case-type-key={item.key}>
      <div>
        <p className="xus-note">{t("admin.caseTypes.key", { key: item.key })} · {t(item.active ? "admin.caseTypes.active" : "admin.caseTypes.retired")}</p>
        <label className="xus-field"><span>{t("admin.caseTypes.labelEn")}</span>
          <input className="xus-input" maxLength={LIMIT} value={draft.labelEn} aria-label={t("admin.caseTypes.labelEnFor", { key: item.key })} onChange={setDraft("labelEn")} /></label>
        <label className="xus-field"><span>{t("admin.caseTypes.labelEs")}</span>
          <input className="xus-input" maxLength={LIMIT} value={draft.labelEs} lang="es" aria-label={t("admin.caseTypes.labelEsFor", { key: item.key })} onChange={setDraft("labelEs")} /></label>
        {failureFor(item.key)}
        <div className="xus-btnrow">
          {/* Offered once a name is edited, so an unchanged list is not a
              column of blocked buttons. */}
          {namesChanged && <BusyButton className="xus-btn xus-btn--go" type="button" pending={busy} disabled={!namesValid}
            disabledReason={!namesValid ? t("admin.caseTypes.namesRequired") : null}
            aria-label={t("admin.caseTypes.saveNamesFor", { key: item.key })}
            onClick={() => write(item.key, "relabel", item.key, clean(draft.labelEn), clean(draft.labelEs), "admin.caseTypes.saved",
              () => setDrafts((current) => { const next = { ...current }; delete next[item.key]; return next; }))}>{t("admin.caseTypes.saveNames")}</BusyButton>}
          {item.active
            ? <BusyButton className="xus-btn" type="button" pending={busy} disabled={lastActive} disabledReason={lastActive ? t("admin.caseTypes.lastActive") : null}
              aria-label={t("admin.caseTypes.retireFor", { key: item.key })}
              onClick={() => write(item.key, "retire", item.key, null, null, "admin.caseTypes.retiredNotice")}>{t("admin.caseTypes.retire")}</BusyButton>
            : <BusyButton className="xus-btn" type="button" pending={busy} aria-label={t("admin.caseTypes.restoreFor", { key: item.key })}
              onClick={() => write(item.key, "restore", item.key, null, null, "admin.caseTypes.restoredNotice")}>{t("admin.caseTypes.restore")}</BusyButton>}
        </div>
      </div>
    </li>;
  };

  const keyValid = fits(fresh.key);
  const freshNamesValid = fits(fresh.labelEn) && fits(fresh.labelEs);
  const addReason = !keyValid ? t("admin.caseTypes.keyRequired") : keyTaken ? t("admin.caseTypes.keyTaken")
    : keyReserved ? t("admin.caseTypes.keyReserved") : !freshNamesValid ? t("admin.caseTypes.namesRequired") : null;
  const setFresh1 = (field) => (event) => setFresh((current) => ({ ...current, [field]: event.target.value }));

  return <article id="admin-case-types" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
    {header}
    {!catalog ? <div className="xus-cardbody"><p className="xus-note" role={caseTypesUnavailable ? "alert" : undefined}>{t("admin.caseTypes.unavailable")}</p></div>
      : <div className="xus-cardbody xus-form">
        <p className="xus-note">{t("admin.caseTypes.keyRule")}</p>
        <h3 className="xus-etitle">{t("admin.caseTypes.listTitle")}</h3>
        <ul className="xus-list" aria-label={t("admin.caseTypes.listTitle")}>{catalog.map(row)}</ul>
        <h3 className="xus-etitle">{t("admin.caseTypes.addTitle")}</h3>
        <label className="xus-field"><span>{t("admin.caseTypes.newKey")}</span>
          <input className="xus-input" maxLength={LIMIT} value={fresh.key} aria-describedby={`${cardId}-key-help`} onChange={setFresh1("key")} /></label>
        <small className="xus-note" id={`${cardId}-key-help`}>{t("admin.caseTypes.newKeyHelp")}</small>
        <label className="xus-field"><span>{t("admin.caseTypes.labelEn")}</span>
          <input className="xus-input" maxLength={LIMIT} value={fresh.labelEn} onChange={setFresh1("labelEn")} /></label>
        <label className="xus-field"><span>{t("admin.caseTypes.labelEs")}</span>
          <input className="xus-input" maxLength={LIMIT} value={fresh.labelEs} lang="es" onChange={setFresh1("labelEs")} /></label>
        {failureFor("add")}
        <BusyButton className="xus-btn xus-btn--go" type="button" pending={busy} disabled={Boolean(addReason)} disabledReason={addReason}
          onClick={() => write("add", "add", clean(fresh.key), clean(fresh.labelEn), clean(fresh.labelEs), "admin.caseTypes.added",
            () => setFresh({ key: "", labelEn: "", labelEs: "" }))}>{t("admin.caseTypes.add")}</BusyButton>
      </div>}
  </article>;
}
