import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { deadlineDecisions, decideDeadline, subscribeDecisions } from "./deadlineDecisions.js";
import { useLang, useOrganizationTranslator } from "../../lib/LanguageContext.jsx";
import { countKey } from "../../lib/i18n.js";
import { procedureStepLabel } from "../../lib/caseStepName.js";
import { caseDeadlinePhrase } from "../../lib/caseNextDeadline.js";
import {
  attentionSnapshotKey, attentionTrend, normalizeAttention,
  readAttentionSnapshot, readNextActions, writeAttentionSnapshot,
} from "./model.js";
import "./caseSignals.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// REQ-UG-CASE-QUEUE-SIGNALS-AND-NEXT-ACTION-20261001 and
// REQ-UG-STEWARD-ATTENTION-TREND-20261001. Both panels read their own
// SECURITY DEFINER projection through a client captured to the session; the
// server authorizes the hat, scopes cases with the casework access predicate
// and enforces every switch.

function useSessionClient(source, boundedTransport) {
  const direct = source?.client ?? null;
  const factory = typeof source?.createSessionClient === "function" ? source.createSessionClient : null;
  const token = typeof source?.session?.access_token === "string" && source.session.access_token ? source.session.access_token : null;
  return useMemo(() => {
    if (direct) return direct;
    if (!factory || !token) return null;
    try {
      return factory({ access_token: token }, { boundedTransport });
    } catch {
      return null;
    }
  }, [direct, factory, token, boundedTransport]);
}

// Literal RPC names keep the read-RPC drift guard able to see every call.
// readNextActions lives in model.js, so the shell can start it early (#9840).

async function readAttention(client, hat) {
  const { data, error } = await client.rpc("get_steward_attention_queue", { p_selected_hat: hat });
  if (error) throw error;
  return normalizeAttention(data);
}

function useProjection(source, hat, read, boundedTransport = false) {
  const client = useSessionClient(source, boundedTransport);
  const scopeKey = source?.scopeKey ?? "";
  const [state, setState] = useState({ scopeKey, status: client ? "loading" : "idle", result: null });
  const generation = useRef(0);
  const load = useCallback(async () => {
    const mine = ++generation.current;
    if (!client) { setState({ scopeKey, status: "idle", result: null }); return; }
    setState((current) => ({ scopeKey, status: "loading", result: current.scopeKey === scopeKey ? current.result : null }));
    try {
      const result = await read(client, hat);
      if (mine === generation.current) setState({ scopeKey, status: "ready", result });
    } catch {
      if (mine === generation.current) setState({ scopeKey, status: "error", result: null });
    }
  }, [client, hat, read, scopeKey]);
  useEffect(() => { load(); return () => { generation.current += 1; }; }, [load, scopeKey]);
  return { ...(state.scopeKey === scopeKey ? state : { status: client ? "loading" : "idle", result: null }), reload: load, client };
}

// #9840: a source may hand over a read the shell already started for this
// hat (`takeNextActions`, once, for the same visit, account and scope); when
// there is none, or it failed, and on every reload, the panel reads for itself.
export function useNextActions(source, hat) {
  const { revision, pending } = useSyncExternalStore(subscribeDecisions, deadlineDecisions, deadlineDecisions);
  const take = source?.takeNextActions ?? null;
  const read = useCallback(async (client, selectedHat) => {
    // Take only the early result. A miss, failure or timeout must leave the
    // panel's own read its full budget, just like a stale revision does.
    if (take) {
      const early = await withLoadDeadline(take(selectedHat, () => null)).catch(() => null); // swallow-ok: read afresh below
      if (early && (early.revision == null || early.revision === revision)) return early;
    }
    return withLoadDeadline(readNextActions(client, selectedHat));
  }, [take, revision]);
  // A new revision hides the old rows synchronously until its own read
  // succeeds. A failed read offers only a read retry, never a write retry.
  const scopeKey = JSON.stringify([source?.scopeKey, hat, revision]);
  const projection = useProjection({ ...source, scopeKey }, hat, read, true);
  return { ...projection, revision, pending };
}

export function useStewardAttention(source, hat) {
  return useProjection(source, hat, readAttention);
}

function useCopy() {
  return useOrganizationTranslator();
}

function dueText(tr, days) {
  if (!Number.isInteger(days)) return tr("caseSignals.due.none");
  if (days < 0) return tr(Math.abs(days) === 1 ? "caseSignals.due.overdueOne" : "caseSignals.due.overdue", { count: Math.abs(days) });
  if (days === 0) return tr("caseSignals.due.today");
  return tr(days === 1 ? "caseSignals.due.inOne" : "caseSignals.due.inDays", { count: days });
}

// BUG-UG-CASE-DEADLINE-MEMBER-AND-STAFF-READ-DIFFERENT-DATES-20261110:
// a dated item names which deadline it is about (a step deadline with the
// step's label, or the case deadline) and shows its date, in the same words
// the member's My cases card and Home use. An item from a server that does
// not name it yet reads "deadline in 4 days (Nov 14)"
// (BUG-UG-WHAT-TO-DO-NEXT-OVERDUE-ITEMS-SAY-ACT-BEFORE-DEADLINE-20261110).
function namedDeadline(tr, item, lang) {
  if (!item.dueDate || !Number.isInteger(item.days)) return null;
  return caseDeadlinePhrase(tr, { kind: item.dueKind, label: procedureStepLabel(item.dueLabel, tr), days: item.days, dueOn: item.dueDate }, lang, { year: true });
}

export function nextActionTitle(tr, item, lang = "en") {
  const reference = item.reference || tr("caseSignals.caseFallback");
  const deadline = namedDeadline(tr, item, lang);
  switch (item.kind) {
    case "deadline_risk": return deadline
      ? tr("caseSignals.title.deadline_named", { reference, deadline })
      : tr("caseSignals.title.deadline_risk", { reference, due: dueText(tr, item.days) });
    case "missing_owner": return tr("caseSignals.title.missing_owner", { reference });
    case "no_deadline": return tr("caseSignals.title.no_deadline", { reference });
    case "stale_contact": return tr("caseSignals.title.stale_contact", { name: item.memberName || tr("caseSignals.memberFallback") });
    case "missing_evidence": return deadline
      ? tr("caseSignals.title.missing_evidence_named", { reference, deadline })
      : tr("caseSignals.title.missing_evidence", { reference, due: dueText(tr, item.days) });
    case "weak_strength": return tr("caseSignals.title.weak_strength", { reference, score: item.strength ?? 0 });
    default: return reference;
  }
}

export function nextActionReason(tr, item) {
  if (item.kind === "stale_contact") {
    const count = item.openCases ?? 1;
    const cases = tr(countKey("caseSignals.activeCases", count), { count });
    return Number.isInteger(item.lastContactDays)
      ? tr("caseSignals.reason.stale_contact", { days: item.lastContactDays, cases })
      : tr("caseSignals.reason.stale_contact_never", { cases });
  }
  // BUG-UG-WHAT-TO-DO-NEXT-OVERDUE-ITEMS-SAY-ACT-BEFORE-DEADLINE-20261110:
  // an item whose deadline has passed never asks staff to beat it.
  if ((item.kind === "deadline_risk" || item.kind === "missing_evidence") && Number.isInteger(item.days) && item.days < 0) {
    return tr(`caseSignals.reason.${item.kind}_passed`);
  }
  return tr(`caseSignals.reason.${item.kind}`);
}

// `listed` is how many of the server's list are on screen. `first` counts the
// entries ahead of it (open Steward alerts); each is an urgent next
// action, and every one is shown.
function nextActionsSummary(tr, { summary }, listed, first = 0) {
  const total = summary.total + first;
  const urgent = summary.urgent + first;
  const shown = listed + first;
  const urgentLabel = tr(countKey("caseSignals.nextUrgent", urgent), { count: urgent });
  if (shown > 0 && shown < total) {
    return tr(countKey("caseSignals.nextSummaryTop", shown), { shown, total, urgent: urgentLabel });
  }
  return tr(countKey("caseSignals.nextSummary", total), { total, urgent: urgentLabel });
}

// Only a visit can show its own answer. A pending check cannot start a
// write after departure, but an already sent write still invalidates the list.
function useNoDeadline({ client, status, result, revision, pending }, visitScope) {
  const [answer, setAnswer] = useState(null);
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const busy = [...pending.values()].includes(visitScope);
  const say = (item, none) => {
    if (busy || !client || status !== "ready") return;
    return decideDeadline({
      client, item, none, revision, scope: visitScope, visiting: () => live.current,
      report: (state) => setAnswer({ item, state, none }),
    });
  };
  const listed = result?.items.find((row) => row.kind === "no_deadline" && row.caseId === answer?.item.caseId);
  // A failed refresh cannot revoke a confirmed write or authorize another one.
  const ready = status === "ready" && result.enabled;
  const confirmed = answer?.state === "saved" || answer?.state === "undone";
  const said = ready || (confirmed && (status === "loading" || status === "error")) ? answer : null;
  const canUndo = ready && !listed && (said?.state === "saved" || (said?.none === false && ["failed", "unread"].includes(said.state)));
  return { said, say, busy, listed, canUndo };
}

const NEXT_ACTIONS_SHOWN = 25;
const OUTSIDE_ACTIONS_SHOWN = 5;

// Old next-action digest panel (lib/crm/next-action-digest.ts): the ranked
// "what next" list with severity, owner and reason.
// `lead` goes ahead of that list: the Steward's open alerts as rows,
// a notice while they cannot be read, and whether they are known. Until they
// are known the panel never says that nothing needs action or counts urgent.
/** @param {{ caseSignals: any, hat: string, onOpenCase?: any, scope?: string | null, caseUnavailableReason?: any, onReady?: any, lead?: { known: boolean, count: number, notice: any, items: any[] } | null }} props */
export function NextActionsPanel(props) {
  const visitScope = JSON.stringify([props.caseSignals?.scopeKey, props.hat]);
  return <NextActionsVisit key={visitScope} visitScope={visitScope} {...props} />;
}

function NextActionsVisit({ caseSignals, hat, visitScope, onOpenCase = null, scope = null, caseUnavailableReason = null, onReady = null, lead = null }) {
  const tr = useCopy();
  const { t, lang } = useLang();
  const headingId = useId();
  const outsideId = useId();
  const projection = useNextActions(caseSignals, hat);
  const { status, result, reload, pending } = projection;
  const { said, say, busy, listed, canUndo } = useNoDeadline(projection, visitScope);
  const saidRef = useRef(null);
  // The pressed row leaves the list: the words about it take the focus.
  useEffect(() => { if (said && !busy) saidRef.current?.focus(); }, [said, busy]);
  // The open chapter's cases come first; the ones this desk cannot open follow
  // under one heading that says why once, instead of on every row.
  const [limits, setLimits] = useState({ here: NEXT_ACTIONS_SHOWN, outside: OUTSIDE_ACTIONS_SHOWN });
  const newRow = useRef({ group: "", at: -1, node: null });
  useEffect(() => {
    // "Show more" leaves with the last rows; focus goes to the first new one.
    newRow.current.node?.focus();
  }, [limits]);
  useEffect(() => {
    if (status === "ready" && result?.enabled) onReady?.();
  }, [onReady, result?.enabled, status]);
  const off = status === "idle" || (status === "ready" && !result?.enabled);
  const leadItems = lead?.items ?? [];
  if (off && !leadItems.length && !lead?.notice) return null;
  // One list from the first row on: when the case actions arrive, the rows
  // already shown stay in place and keep the reader's focus.
  const items = off || status === "error" ? [] : result?.items ?? [];
  const reasonFor = (item) => (item.caseId ? caseUnavailableReason?.(item.caseId) ?? null : null);
  const grouped = hat === "coordinator";
  const outside = grouped ? items.filter(reasonFor) : [];
  const here = grouped ? items.filter((item) => !reasonFor(item)) : items;
  // Only name the list when the refreshed page supports that claim.
  let message = said?.state;
  if (message === "saved") {
    if (status !== "ready") message = "saveConfirmed";
    else if (listed) message = "review";
  } else if (message === "undone") {
    const shown = listed && (!grouped || here.slice(0, limits.here).includes(listed) || outside.slice(0, limits.outside).includes(listed));
    if (!shown) message = "undoConfirmed";
  }
  const rows = (list, group) => {
    const limit = grouped ? limits[group] : list.length;
    const left = list.length - limit;
    return (
      <>
        <ol className="cs-list" aria-labelledby={group === "outside" ? outsideId : undefined}>
          {group === "here" && leadItems}
          {list.slice(0, limit).map((item, index) => {
            const reason = reasonFor(item);
            return (
              <li key={item.id} className="cs-item" tabIndex={newRow.current.group === group && newRow.current.at === index ? -1 : undefined}
                ref={(node) => { if (node && newRow.current.group === group && newRow.current.at === index) newRow.current.node = node; }}>
                <span className={`cs-severity cs-severity--${item.severity}`}>{tr(`caseSignals.severity.${item.severity}`)}</span>
                <div className="cs-item__copy">
                  <strong>{nextActionTitle(tr, item, lang)}</strong>
                  <small>{nextActionReason(tr, item)}</small>
                  {item.noEvidence ? <small data-testid="next-action-no-evidence">{tr("caseSignals.deadlineNoEvidence")}</small> : null}
                  {item.kind !== "stale_contact" && item.memberName ? <small>{item.memberName}</small> : null}
                  {item.chapterName && <small>{t("caseSignals.caseChapter", { name: item.chapterName })}</small>}
                  {reason && !grouped && <small>{reason}</small>}
                </div>
                {item.kind === "no_deadline" && item.caseId && item.step?.trim() && !reason ? (
                  <button type="button" className="cs-button" aria-disabled={busy || pending.has(item.caseId) || undefined} onClick={() => { void say(item, true); }}
                    aria-label={tr("caseSignals.noDeadline.sayFor", { reference: item.reference || tr("caseSignals.caseFallback") })}>
                    {tr(pending.has(item.caseId) ? "caseSignals.noDeadline.waiting" : "caseSignals.noDeadline.say")}
                  </button>
                ) : null}
                {onOpenCase && item.caseId && !reason ? (
                  <button type="button" className="cs-button" onClick={() => onOpenCase(item.caseId)} aria-label={tr("caseSignals.openCaseFor", { reference: item.reference || tr("caseSignals.caseFallback") })}>
                    {tr("caseSignals.openCase")}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
        {left > 0 && <button type="button" className="cs-button" onClick={() => {
          newRow.current = { group, at: limit, node: null };
          setLimits((current) => ({ ...current, [group]: current[group] + NEXT_ACTIONS_SHOWN }));
        }}>{tr(group === "outside" ? "caseSignals.nextMoreOutside" : "caseSignals.nextMore", { count: left })}</button>}
      </>
    );
  };
  const mayBeEmpty = !off && !busy && !leadItems.length && lead?.known !== false;
  let note = null;
  if (!off && status === "loading" && !result) note = <p className="cs-muted" role="status">{tr("caseSignals.loading")}</p>;
  else if (status === "error") {
    note = (
      <div className="cs-state" role="alert">
        <p>{tr("caseSignals.unavailable")}</p>
        <button type="button" className="cs-button" onClick={reload}>{tr("caseSignals.retry")}</button>
      </div>
    );
  } else if (mayBeEmpty && !items.length) note = <SpokenMessage className="cs-muted">{tr("caseSignals.nextEmpty")}</SpokenMessage>;
  else if (mayBeEmpty && !here.length) note = <p className="cs-muted">{tr("caseSignals.nextEmptyHere")}</p>;
  const body = <>
    {leadItems.length || here.length ? rows(here, "here") : null}
    {note}
    {outside.length > 0 && <>
      <h3 id={outsideId} className="cs-subhead">{tr("caseSignals.nextOutside")}</h3>
      <p className="cs-muted">{reasonFor(outside[0])}</p>
      {rows(outside, "outside")}
    </>}
  </>;
  return (
    <section id="steward-next-actions" className="cwk-panel cs-panel" aria-labelledby={headingId} data-testid="next-actions-panel">
      <div className="cs-head">
        <h2 id={headingId}>{tr("caseSignals.nextTitle")}</h2>
        {/* UX-UG-STAFF-DESK-COUNTS-SAY-WHAT-THEY-COUNT-20261108: the
            server counts every next action but sends only the top page, so
            the summary says how many of them the list shows. */}
        {result?.enabled && lead?.known !== false ? <span className="cs-summary">{nextActionsSummary(tr, result, grouped ? Math.min(here.length, limits.here) + Math.min(outside.length, limits.outside) : items.length, lead?.count)}</span> : null}
      </div>
      {off ? null : <p className="cs-muted">{tr("caseSignals.nextIntro")}</p>}
      {lead?.notice}
      {busy && !said && !off && <p className="cs-muted" role="status">{tr("caseSignals.noDeadline.waiting")}</p>}
      {said && <p className="cs-muted" role="status" tabIndex={-1} ref={saidRef}>
        {tr(`caseSignals.noDeadline.${message}`, { reference: said.item.reference || tr("caseSignals.caseFallback") })}
        {canUndo && <>{" "}<button type="button" className="cs-button" onClick={() => { void say(said.item, false); }}>{tr("caseSignals.noDeadline.undo")}</button></>}
      </p>}
      {/* UX-UG-COORDINATOR-NEXT-ACTIONS-SPAN-THE-ORGANIZATION-WHILE-THE-QUEUE-SHOWS-ONE-CHAPTER-20261124
          (#9794): under an organization-level grant the server reads next
          actions across every chapter, while the page's queue, deadlines and
          funnel read the open chapter, so the panel says which it shows. */}
      {scope === "organization" ? <p className="cs-muted" data-testid="next-actions-scope">{tr("caseSignals.nextScopeOrganization")}</p> : null}
      {body}
    </section>
  );
}

function attentionLine(tr, member) {
  if (member.reasons.includes("deadline_risk") && Number.isInteger(member.days)) {
    return tr("caseSignals.attention.deadlineLine", { due: dueText(tr, member.days), reference: member.reference || tr("caseSignals.caseFallback") });
  }
  return member.openCases > 1 ? tr("caseSignals.attention.openMany", { count: member.openCases }) : tr("caseSignals.attention.openOne");
}

// Old dashboard attention hero + member attention queue
// (app/dashboard/attention/page.tsx). `attention` is the hook result, lifted
// so the caseload can reuse it for badges.
export function AttentionPanel({ attention, snapshot, onOpenCase = null, caseUnavailableReason = null }) {
  const tr = useCopy();
  const headingId = useId();
  const { status, result, reload } = attention;
  if (status === "idle" || (status === "ready" && !result?.enabled)) return null;
  let body;
  if (status === "loading" && !result) body = <p className="cs-muted" role="status">{tr("caseSignals.loading")}</p>;
  else if (status === "error") {
    body = (
      <div className="cs-state" role="alert">
        <p>{tr("caseSignals.attention.unavailable")}</p>
        <button type="button" className="cs-button" onClick={reload}>{tr("caseSignals.retry")}</button>
      </div>
    );
  } else {
    const trend = attentionTrend(snapshot?.previousCount ?? null, result.count, result.dominantReason);
    body = (
      <>
        <p className="cs-hero"><strong>{result.count === 1 ? tr("caseSignals.attention.countOne") : tr("caseSignals.attention.count", { count: result.count })}</strong></p>
        {trend ? (
          <p className="cs-trend" role="status">
            {trend.direction === "same" ? tr("caseSignals.attention.noChange") : tr(trend.direction === "up" ? "caseSignals.attention.up" : "caseSignals.attention.down", { count: trend.magnitude })}
            {trend.reason ? ` ${tr(`caseSignals.attention.reason.${trend.reason}`)}` : ""}
          </p>
        ) : null}
        {result.members.length ? (
          <>
            <div className="cs-chips" role="group" aria-label={tr("caseSignals.attention.breakdown")}>
              <span className="cs-chip">{tr("caseSignals.attention.dueSoon", { count: result.breakdown.dueSoon })}</span>
              <span className="cs-chip">{tr("caseSignals.attention.openOnly", { count: result.breakdown.openWithoutDeadlineRisk })}</span>
            </div>
            <ul className="cs-list">
              {result.members.map((member) => {
                const reason = member.caseId ? caseUnavailableReason?.(member.caseId) : null;
                return (
                  <li key={member.memberId} className="cs-item">
                    <span className={`cs-severity ${member.reasons.includes("deadline_risk") ? "cs-severity--critical" : "cs-severity--medium"}`}>
                      {member.reasons.includes("deadline_risk") ? tr("caseSignals.attention.badgeUrgent") : tr("caseSignals.attention.badgeOpen")}
                    </span>
                    <div className="cs-item__copy">
                      <strong>{member.memberName || tr("caseSignals.memberFallback")}</strong>
                      <small>{tr(member.openCases === 1 ? "caseSignals.attention.metaOne" : "caseSignals.attention.meta", { count: member.openCases })}</small>
                      <small>{attentionLine(tr, member)}</small>
                      {reason && <small>{reason}</small>}
                    </div>
                    {onOpenCase && member.caseId && !reason ? (
                      <button type="button" className="cs-button" onClick={() => onOpenCase(member.caseId)} aria-label={tr("caseSignals.openCaseFor", { reference: member.reference || tr("caseSignals.caseFallback") })}>
                        {tr("caseSignals.openCase")}
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : <p className="cs-muted">{tr("caseSignals.attention.empty")}</p>}
      </>
    );
  }
  return (
    <section id="steward-attention" className="cwk-panel cs-panel" aria-labelledby={headingId} data-testid="attention-panel">
      <div className="cs-head"><h2 id={headingId}>{tr("caseSignals.attention.title")}</h2></div>
      {body}
    </section>
  );
}

// "Since your last visit": read the previous visit's count once per mount,
// then record this visit's count after a successful read.
export function useAttentionVisit(attention, scope, storage = typeof window === "undefined" ? null : window.localStorage) {
  const key = attentionSnapshotKey(scope || {});
  const previous = useMemo(() => readAttentionSnapshot(storage, key), [storage, key]);
  const count = attention.status === "ready" && attention.result?.enabled ? attention.result.count : null;
  useEffect(() => {
    if (Number.isInteger(count)) writeAttentionSnapshot(storage, key, count);
  }, [storage, key, count]);
  return { previousCount: previous?.count ?? null };
}

// Directory badge (old attention member surfaces): one small marker beside a
// caseload row whose member needs attention, when that switch is on.
export function AttentionBadge({ attention, memberId }) {
  const tr = useCopy();
  const result = attention?.status === "ready" ? attention.result : null;
  if (!result?.enabled || !result.memberSurfaces || !memberId) return null;
  const member = result.members.find((entry) => entry.memberId === memberId);
  if (!member) return null;
  const urgent = member.reasons.includes("deadline_risk");
  return (
    <span className={`cs-badge${urgent ? " cs-badge--urgent" : ""}`} data-testid="attention-badge">
      {urgent ? tr("caseSignals.attention.badgeUrgent") : tr("caseSignals.attention.badgeOpen")}
    </span>
  );
}
