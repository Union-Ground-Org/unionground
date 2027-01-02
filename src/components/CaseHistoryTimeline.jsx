import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useViewerTimeZone } from "../lib/groupTimeZones.js";
import { formatHistoryTimestamp, formatHistoryValue, historyFieldLabel, isHistoryIdentifierField } from "../lib/caseHistoryValue.js";
import { STEP_NAMES_LOADING, procedureStepNames } from "../lib/caseStepName.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { BusyButton } from "./BusyControls.jsx";
import { catalogue, dateTimeFormat } from "../lib/i18n.js";
import "./CaseHistoryTimeline.css";
import "../lib/i18n/features/caseNotesStrings.js";

const DEADLINE_DECISION_ACTIONS = new Map([
  ["met", "deadline_met"],
  ["waived", "deadline_waived"],
  ["active", "deadline_reopened"],
  ["missed", "deadline_missed"],
  ["approved", "deadline_extension_decided"],
  ["denied", "deadline_extension_decided"],
  // A word about the case itself, not about one of its deadlines.
  ["none_applies", "deadline_none_applies"],
  ["none_applies_withdrawn", "deadline_none_applies_withdrawn"],
]);
const CHECKLIST_CHANGE_LABELS = new Map([
  ["label", "caseHistory.field.label"],
  ["position", "admin.templates.sort"],
  ["required", "forms.required"],
]);

// The database lists every column of a new record, empty ones included. A
// field that was empty and stays empty, or keeps its value, is no change.
const blank = (value) => value == null || value === "";
function changed({ old, new: next } = {}) {
  return !(blank(old) && blank(next)) && old !== next;
}

// What a new record starts with: each filled field that has a name here. The
// event already shows when and by whom, and "no" is the unmarked state.
function startsWith([key, change]) {
  return change.new !== false && key !== "created_at" && key !== "updated_at"
    && Object.hasOwn(catalogue.en, `caseHistory.field.${key}`);
}

// The RPC enforces visibility. This projection also keeps the selected Member
// plane narrow when an account is authorized to wear a staff hat.
function memberHistoryEvent(event) {
  if (event.kind === "note" || event.kind === "transition") return event;
  if (event.kind !== "fields") return null;
  const keys = {
    member_cases: ["deadline"],
    casework_deadlines: ["label", "kind", "due_at", "status"],
    casework_deadline_extensions: ["previous_due_at", "requested_due_at", "status", "decided_at"],
  }[event.details?.table];
  if (!keys) return null;
  const changes = Object.fromEntries(Object.entries(event.details.changes || {}).filter(([key, change]) => keys.includes(key) && changed(change)));
  const opened = event.details.table === "member_cases" && event.details.op === "INSERT";
  return opened || Object.keys(changes).length ? { ...event, details: { ...event.details, changes } } : null;
}

// Who did this, under the caller's own visibility. The RPC resolves a display
// name only for accounts the caller may already see and otherwise sends the
// actor's role on this case; the raw uuid is never a display value, so an
// event with neither simply carries no attribution line.
function HistoryActor({ event }) {
  const { t } = useLang();
  const name = typeof event.actor_name === "string" ? event.actor_name.trim() : "";
  const role = event.actor_role && Object.hasOwn(catalogue.en, `caseHistory.role.${event.actor_role}`) ? t(`caseHistory.role.${event.actor_role}`) : "";
  const who = name || role;
  return who ? <p className="case-history__actor">{t("caseHistory.actor", { name: who })}</p> : null;
}

function noteDateLabel(value, lang) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""))) return "";
  return dateTimeFormat(lang, { year: "numeric", month: "short", day: "numeric" }).format(new Date(`${value}T12:00:00`));
}

function checklistItemSummary({ changes = {}, op }, t) {
  const side = op === "DELETE" ? "old" : "new";
  const title = op === "UPDATE" ? "" : changes.label?.[side];
  // A version reports only changed fields. Inserts and deletes describe the
  // whole item; on an update, an absent completion change tells us nothing.
  const completion = changes.completed_at;
  const state = completion || op === "INSERT" || op === "DELETE"
    ? t(completion?.[side] == null ? "caseHistory.checklist.incomplete" : "caseHistory.checklist.complete")
    : "";
  return [title, state].filter(Boolean).join(" · ");
}

function HistoryDetails({ event, stepNames, timeZone }) {
  const { t, lang } = useLang();
  const details = event.details || {};
  const checklistItem = details.table === "casework_checklist_items";
  const fieldLabel = (key) => {
    const checklistLabel = checklistItem ? CHECKLIST_CHANGE_LABELS.get(key) : undefined;
    return checklistLabel ? t(checklistLabel) : historyFieldLabel(key, t);
  };
  const value = (key, item) => formatHistoryValue(
    checklistItem && key === "position" && Number.isInteger(item) ? item + 1 : item,
    { key, t, lang, stepNames, at: event.at ?? null, timeZone },
  );
  // A dated note names the day it is about.
  if (event.kind === "note") return <><p>{details.body}</p>{noteDateLabel(details.occurredOn, lang) && <p className="case-history__dated">{t("caseNotes.dated", { date: noteDateLabel(details.occurredOn, lang) })}</p>}</>;
  if (event.kind === "transition") return <><p>{value("from_step", details.from_step)} → {value("to_step", details.to_step)}</p><p>{details.outcome == null || details.outcome === "" ? "" : value("outcome", details.outcome)}</p></>;
  if (event.kind === "fields") {
    const recordKey = `caseHistory.table.${details.table}`;
    const operationKey = `caseHistory.operation.${details.op}`;
    const knownChange = Object.hasOwn(catalogue.en, recordKey) && Object.hasOwn(catalogue.en, operationKey);
    const heading = details.op && <p>{knownChange
      ? t("caseHistory.fieldsEvent", { record: t(recordKey), operation: t(operationKey) })
      : t("caseHistory.recordUpdated")}</p>;
    const changes = details.changes || {};
    const summary = checklistItem ? checklistItemSummary({ changes, op: details.op }, t) : "";
    const required = checklistItem && details.op === "INSERT" ? changes.required?.new : undefined;
    const added = details.op === "INSERT" && !checklistItem;
    const entries = Object.entries(changes).filter(([, change]) => changed(change));
    const visibleChanges = entries.filter((entry) => checklistItem
      ? details.op === "UPDATE" && CHECKLIST_CHANGE_LABELS.has(entry[0])
      : !isHistoryIdentifierField(entry[0]) && (!added || startsWith(entry)));
    return <>
      {heading}
      {summary && <p>{summary}</p>}
      {typeof required === "boolean" && <p>{t(required ? "forms.required" : "forms.optional")}</p>}
      {visibleChanges.length > 0 && <dl className="case-history__changes">{visibleChanges.map(([key, change]) => (
        <div key={key}>
          <dt>{fieldLabel(key)}</dt>
          <dd>{!added && <><span>{value(key, change.old)}</span><span className="visually-hidden">{t("caseHistory.to")}</span><span aria-hidden="true"> → </span></>}<strong>{value(key, change.new)}</strong></dd>
        </div>
      ))}</dl>}
      {!summary && !added && visibleChanges.length === 0 && entries.length > 0 && <p>{t("caseHistory.structured")}</p>}
    </>;
  }
  if (event.kind === "assignment") return <p>{t("caseHistory.assignmentChanged")}</p>;
  if (event.kind === "coordinator" && details.action === "case_updated" && Object.hasOwn(details.before || {}, "articles") && Object.hasOwn(details.after || {}, "articles") && details.before.articles !== details.after.articles) return <><p>{t("caseHistory.action.case_updated")}</p>{details.reason && <p>{details.reason}</p>}<dl className="case-history__changes"><div><dt>{fieldLabel("articles")}</dt><dd><span>{value("articles", details.before.articles)}</span><span className="visually-hidden">{t("caseHistory.to")}</span><span aria-hidden="true"> → </span><strong>{value("articles", details.after.articles)}</strong></dd></div></dl></>;
  const action = details.action === "deadline_decided"
    ? DEADLINE_DECISION_ACTIONS.get(details.metadata?.decision) ?? details.action
    : details.action;
  return <>{action && <p>{Object.hasOwn(catalogue.en, `caseHistory.action.${action}`) ? t(`caseHistory.action.${action}`) : t("caseHistory.recordUpdated")}</p>}{details.reason && <p>{details.reason}</p>}</>;
}

// Retain already-authorized rows only through transport/temporary read failures.
// Unknown server refusals, including authorization failures, must clear them.
function transientHistoryFailure(error) {
  if ([401, 403, 404].includes(error?.status)) return false;
  return !error?.code || ["57014", "55P03", "PGRST000", "PGRST001", "PGRST002", "PGRST003"].includes(error.code);
}

// A page that has not read the case's procedure leaves the names of its steps to the history.
// `readAgain` is for Refresh: the names on screen stay while it reads and when it fails.
function useStepNames({ api, caseId, given }) {
  const reads = given === undefined && typeof api?.getCaseProcedure === "function";
  const [read, setRead] = useState(/** @type {{api:unknown,caseId:unknown,names:import("../lib/caseStepName.js").StepNames|null}|null} */ (null));
  const [asked, setAsked] = useState(0);
  const readAgain = useCallback(() => setAsked((count) => count + 1), []);
  useEffect(() => {
    if (!reads) return undefined;
    let live = true;
    Promise.resolve().then(() => api.getCaseProcedure(caseId)).then(
      (procedure) => { if (live) setRead({ api, caseId, names: procedureStepNames(procedure) }); },
      () => { if (live) setRead((last) => (last?.api === api && last.caseId === caseId ? last : { api, caseId, names: null })); },
    );
    return () => { live = false; };
  }, [api, caseId, reads, asked]);
  const names = !reads ? given ?? null : read?.api === api && read.caseId === caseId ? read.names : STEP_NAMES_LOADING;
  return { names, readAgain };
}

// timeZone: the reader's group clock; a member's own case history passes theirs, and without one it is the signed-in reader's.
// onRefreshStepNames: the page that gives `stepNames` reads them again on Refresh.
export function CaseHistoryTimeline({ caseId, api, memberOnly = false, scopeKey = null, refreshKey = null, onFirstPageLoaded = null, timeZone: givenZone = undefined, stepNames: given = undefined, onRefreshStepNames = null }) {
  const { t, lang } = useLang();
  const { names: stepNames, readAgain } = useStepNames({ api, caseId, given });
  const refresh = () => { readAgain(); onRefreshStepNames?.(); void load(); };
  const heading = useId();
  const viewerZone = useViewerTimeZone();
  const timeZone = givenZone ?? viewerZone;
  const generation = useRef(0);
  const activeRequest = useRef(false);
  const scope = useMemo(() => ({ caseId, api, memberOnly, scopeKey }), [caseId, api, memberOnly, scopeKey]);
  const [state, setState] = useState({ scope: null, rows: [], loading: true, error: false, before: null, more: false });
  const load = useCallback(async (before = null) => {
    if (activeRequest.current) return;
    activeRequest.current = true;
    const request = ++generation.current;
    setState((current) => ({ scope, rows: current.scope === scope ? current.rows : [], before, more: current.scope === scope && before ? current.more : false, loading: true, error: false }));
    try {
      const page = await api.loadCaseHistory(caseId, { before });
      if (generation.current !== request) return;
      setState((current) => ({ scope, rows: before ? [...current.rows, ...page.rows] : page.rows, before: page.nextBefore, more: Boolean(page.nextBefore), loading: false, error: false }));
      if (!before) onFirstPageLoaded?.(refreshKey);
    } catch (error) {
      if (generation.current === request) setState((current) => ({ ...current, ...(transientHistoryFailure(error) ? {} : { rows: [], before: null, more: false }), loading: false, error: true }));
    } finally {
      if (generation.current === request) activeRequest.current = false;
    }
  }, [api, caseId, scope, refreshKey, onFirstPageLoaded]);
  useEffect(() => {
    activeRequest.current = false;
    void load();
    return () => { generation.current += 1; activeRequest.current = false; };
  }, [load]);
  const sameScope = state.scope === scope;
  const loading = !sameScope || state.loading;
  const rows = !sameScope ? [] : memberOnly ? state.rows.map(memberHistoryEvent).filter(Boolean) : state.rows;
  return <section className="case-history" aria-labelledby={heading} aria-busy={loading}>
    <div className="case-history__head"><h3 id={heading}>{t("caseHistory.title")}</h3><BusyButton className="dialog-secondary" type="button" pending={loading} onClick={refresh}>{t("caseHistory.refresh")}</BusyButton></div>
    {loading && <p role="status">{t("caseHistory.loading")}</p>}
    {sameScope && state.error && <div role="alert"><p>{t("caseHistory.error")}</p><button className="dialog-secondary" type="button" onClick={() => void load(state.before)}>{t("caseHistory.retry")}</button></div>}
    {!loading && !state.error && rows.length === 0 && <p>{t("caseHistory.empty")}</p>}
    <ol className="case-history__list">{rows.map((event) => {
      const timestamp = formatHistoryTimestamp(event.at, lang, timeZone);
      const kind = Object.hasOwn(catalogue.en, `caseHistory.kind.${event.kind}`) ? event.kind : "audit";
      return <li key={event.event_id}>
      <span className={`case-history__dot case-history__dot--${kind}`} aria-hidden="true" />
      <article><div className="case-history__event-head"><h4>{t(`caseHistory.kind.${kind}`)}</h4><time dateTime={timestamp?.dateTime}>{timestamp?.text || t("operations.audit.timeUnavailable")}</time></div><HistoryActor event={event} /><HistoryDetails timeZone={timeZone} stepNames={stepNames} event={event} /></article>
    </li>;
    })}</ol>
    {sameScope && state.more && !state.error && <BusyButton className="dialog-secondary" type="button" pending={loading} onClick={() => void load(state.before)}>{t("caseHistory.more")}</BusyButton>}
  </section>;
}
