import { ClipboardList } from "lucide-react";
import { useEffect } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { t } from "../../lib/i18n.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { useGroupTimeZone } from "../../lib/groupTimeZones.js";
import { addDays, zoneDay, zoneMidnight } from "../../lib/zoneTime.js";
import { AUDIT_ACTIONS, AUDIT_DOMAINS, AUDIT_ENTITY_TYPES, AUDIT_SOURCES, isAuditSinkSource, isAuditSource } from "./auditEnvelope.js";
import { AUDIT_SINK_KINDS, AUTOMATION_DEFINITION_REVIEW_PROJECTION, CASEWORK_AUDIT_EVENT_PROJECTION, COORDINATOR_CASE_AUDIT_PROJECTION, MEMBER_CASE_ASSIGNMENT_AUDIT_PROJECTION, MEMBER_INVITATION_AUDIT_PROJECTION } from "./auditProjection.js";
import { AUDIT_LEDGER_DOMAINS, auditEventTypeLabelKey, auditLedgerEventLabelKey } from "./auditEventLabel.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const LOCALIZED_KIND_PROJECTIONS = new Map([
  ["casework_audit_events", CASEWORK_AUDIT_EVENT_PROJECTION],
  ["coordinator_case_audit", COORDINATOR_CASE_AUDIT_PROJECTION],
  ["member_invitation_audit", MEMBER_INVITATION_AUDIT_PROJECTION],
  ["organization_automation_definition_reviews", AUTOMATION_DEFINITION_REVIEW_PROJECTION],
  ["member_case_assignment_audit", MEMBER_CASE_ASSIGNMENT_AUDIT_PROJECTION],
]);

const LEDGER_SOURCE = "organization_audit_ledger";
function auditRowLabel(event, translate) {
  const label = auditLedgerEventLabelKey(event);
  return label ? translate(label) : eventFallbackLabel(translate, event.action);
}

// A date input carries a calendar day, not an instant. The start of the day is
// inclusive and the end is the last millisecond of it, so a single-day filter
// selects that whole day in the caller's own reading of the timestamp.
// A chosen From or To day starts and ends in the organization's
// time zone, so the ledger and the sink readers cover the local's own days.
// The day's first instant, as the database's
// private.local_day_start reads it, even where clocks fall back at midnight.
// A day the zone never had (Apia skipped December 30, 2011) has
// no first instant, so its bound starts where the next day the zone has
// begins, as nextZoneMidnight passes over it. That covers a skipped From day
// and the day after a To day alike. Every zone change on record skipped at
// most one day. An unreadable date still sends no bound.
function existingDayStart(value, zone) {
  const at = zoneMidnight(value, zone);
  return at ?? (addDays(value, 0) === value ? zoneMidnight(addDays(value, 1), zone) : null);
}

function dayStartIso(value, zone) {
  const at = value ? existingDayStart(value, zone) : null;
  return at ? at.toISOString() : null;
}

function dayEndIso(value, zone) {
  // An unreadable To date (February 30) must not roll over into March.
  const next = value && (addDays(value, 0) === value || zoneMidnight(value, zone)) ? addDays(value, 1) : null;
  const start = next ? dayStartIso(next, zone) : null;
  return start ? new Date(Date.parse(start) - 1).toISOString() : null;
}

function isoToDayInput(value, zone) {
  return typeof value === "string" ? zoneDay(value, zone) ?? "" : "";
}

// The unified ledger reader also returns the two donor sources it merges
// (EXISTING_AUDIT_SOURCES), which are not a selectable source; they are named in
// words too, never by their table name. Anything else stays readable
// rather than printing a missing translation key.
const DONOR_SOURCES = Object.freeze(["member_admin_audit", "organization_audit_events"]);

// The ledger displays some record types outside the shared audit envelope.
const LEDGER_ENTITY_TYPES = [...AUDIT_ENTITY_TYPES, "automation_run", "retention_policy", "retention_run", "knowledge_file"];
function sourceLabel(lang, source) {
  const name = source || LEDGER_SOURCE;
  return isAuditSource(name) || DONOR_SOURCES.includes(name)
    ? t(lang, `operations.audit.source.${name}`)
    : t(lang, "operations.audit.sourceNameUnavailable");
}

function vocabularyLabel(translate, prefix, list, value, unavailableKey) {
  if (typeof value !== "string" || !value.trim()) return translate("operations.audit.notRecorded");
  return list.includes(value) ? translate(`operations.audit.${prefix}.${value}`) : translate(unavailableKey);
}

function shortReference(id) {
  return String(id).split("-").at(-1)?.slice(-6).toUpperCase() || "——";
}

// A scheduled job has no person behind it. Its event carries no actor, and a
// scheduled retention run names the admin whose standing policy enabled it as
// metadata.userId, so the ledger shows the Scheduler acting and that admin only
// as the standing authorization, never as the one who deleted the rows.
// REQ-UG-ADMIN-OVERVIEW-GOALS-AND-ACTIVITY-LOG-20261030: a person
// the administrator's organization knows is named; the short reference stays
// only for someone the name reader could not name.
function personReference(userId, names) {
  const name = names?.[userId];
  return typeof name === "string" && name.trim() ? name.trim() : shortReference(userId);
}

export function actorReference(event, lang, names = {}) {
  const userId = event.actorUserId;
  if (!userId && event.metadata?.mode === "scheduled") {
    const standing = event.metadata.userId;
    return standing
      ? t(lang, "operations.audit.schedulerStanding", { actor: personReference(standing, names) })
      : t(lang, "operations.audit.scheduler");
  }
  if (!userId) return t(lang, "operations.audit.system");
  return `${t(lang, "operations.audit.actor")} · ${personReference(userId, names)}`;
}

// A role or membership change is about one member, carried as metadata.userId.
// Tooling ledger 922: the ledger names that member, as Recent admin activity does.
const MEMBER_SUBJECT_EVENTS = new Set([
  "role.granted", "role.revoked", "membership.granted", "membership.revoked",
  "organization_role_granted", "organization_role_revoked",
  "organization_membership_granted", "organization_membership_revoked",
]);

function memberSubjectId(event) {
  const userId = event?.metadata?.userId;
  return MEMBER_SUBJECT_EVENTS.has(event?.eventType) && typeof userId === "string" && userId ? userId : null;
}

// Every person a ledger page names: its actors, a scheduled run's standing
// admin and the member a role or membership change is about.
export function auditActorIds(events = []) {
  return [...new Set(events.flatMap((event) => [
    event?.actorUserId,
    event?.metadata?.mode === "scheduled" ? event.metadata.userId : null,
    memberSubjectId(event),
  ]).filter((id) => typeof id === "string" && id))];
}

// The record is named by its type in words, with a short reference so two
// records of the same type stay apart.
function entityReference(event, translate, names) {
  const subject = memberSubjectId(event);
  if (subject) return `${translate("operations.audit.entity.member")} · ${personReference(subject, names)}`;
  const type = vocabularyLabel(translate, "entity", LEDGER_ENTITY_TYPES, event.entityType, "operations.audit.recordTypeUnavailable");
  const suffix = event.entityId ? String(event.entityId).split("-").at(-1)?.slice(-6).toUpperCase() : "";
  return suffix ? `${type} · ${suffix}` : type;
}

function eventFallbackLabel(translate, action) {
  if (AUDIT_ACTIONS.includes(action)) {
    return translate("operations.audit.actionDetailsUnavailable", { action: translate(`operations.audit.actionName.${action}`) });
  }
  return translate("operations.audit.entryDetailsUnavailable");
}

function projectedEventLabel(translate, projection) {
  const label = auditEventTypeLabelKey(projection?.eventType);
  return label ? translate(label) : eventFallbackLabel(translate, projection?.action);
}

export function AuditLogPanel({
  pageTitle,
  state = "loading",
  events = [],
  filters = {},
  sources = AUDIT_SOURCES,
  onFilterChange,
  onRetry,
  onLoadOlder,
  hasOlder = false,
  actorNames = {},
}) {
  const { lang, t: translate, regionalFormats } = useLang();
  const organizationTimeZone = useGroupTimeZone();
  const title = t(lang, "operations.audit.title");
  const source = filters.source || LEDGER_SOURCE;
  const sinkSelected = isAuditSinkSource(source);
  const kinds = sinkSelected ? AUDIT_SINK_KINDS[source] : [];
  const kindProjection = LOCALIZED_KIND_PROJECTIONS.get(source);
  const readableSources = sources.length ? sources : AUDIT_SOURCES;
  // The chosen day text is kept with the filters, so the boxes
  // show the day the person chose; the instants follow the organization's
  // zone, and are worked out again when that zone arrives after the choice.
  const sinceDay = filters.sinceDay ?? isoToDayInput(filters.since, organizationTimeZone);
  const untilDay = filters.untilDay ?? isoToDayInput(filters.until, organizationTimeZone);
  useEffect(() => {
    const since = filters.sinceDay ? dayStartIso(filters.sinceDay, organizationTimeZone) : filters.since;
    const until = filters.untilDay ? dayEndIso(filters.untilDay, organizationTimeZone) : filters.until;
    if (since !== filters.since || until !== filters.until) onFilterChange?.({ ...filters, since, until });
  }, [filters, onFilterChange, organizationTimeZone]);
  const rangeInverted = Boolean(sinceDay && untilDay && sinceDay > untilDay);
  // Selecting a different source drops the filters that source cannot honour.
  // Carrying a ledger domain onto a sink reader, or a sink kind onto the
  // ledger, would ask the database for a filter it refuses with 22023.
  const selectSource = (next) => onFilterChange?.({
    ...filters,
    source: next || null,
    domain: next && next !== LEDGER_SOURCE ? null : (filters.domain ?? null),
    action: next && next !== LEDGER_SOURCE ? null : (filters.action ?? null),
    kind: null,
  });
  return (
    <article id="admin-organization-audit" className="plane-card xus-card role-section-target" tabIndex="-1">
      <header className="xus-cardhead">
        <span className="xus-glyph" aria-hidden="true"><ClipboardList size={18} /></span>
        <div className="xus-cardhead__copy">
          <h2 className={pageTitle === title ? "visually-hidden" : "xus-cardttl"}>{title}</h2>
          <p className="xus-cardsub">{t(lang, "operations.audit.sub")}</p>
        </div>
      </header>

      <div className="xus-cardbody">
        <form className="xus-searchrow" aria-label={t(lang, "operations.audit.filtersLegend")} onSubmit={(event) => event.preventDefault()}>
          <label className="xus-field">
            {t(lang, "operations.audit.source")}
            <select
              className="xus-input"
              value={filters.source ?? ""}
              onChange={(event) => selectSource(event.target.value)}
            >
              <option value="">{t(lang, "operations.audit.allSources")}</option>
              {readableSources.map((option) => (
                <option key={option} value={option}>{sourceLabel(lang, option)}</option>
              ))}
            </select>
          </label>
          <label className="xus-field">
            {t(lang, "operations.audit.domain")}
            <select
              className="xus-input"
              disabled={sinkSelected}
              value={filters.domain ?? ""}
              onChange={(event) => onFilterChange?.({ ...filters, domain: event.target.value || null })}
            >
              <option value="">{t(lang, "operations.audit.allDomains")}</option>
              {AUDIT_DOMAINS.map((domain) => (
                  <option key={domain} value={domain}>{translate(`operations.audit.domainName.${domain}`)}</option>
              ))}
            </select>
          </label>
          <label className="xus-field">
            {t(lang, "operations.audit.action")}
            <select
              className="xus-input"
              disabled={sinkSelected}
              value={filters.action ?? ""}
              onChange={(event) => onFilterChange?.({ ...filters, action: event.target.value || null })}
            >
              <option value="">{t(lang, "operations.audit.allActions")}</option>
              {AUDIT_ACTIONS.map((action) => (
                  <option key={action} value={action}>{translate(`operations.audit.actionName.${action}`)}</option>
              ))}
            </select>
          </label>
          <label className="xus-field xus-audit-kind">
            {t(lang, "operations.audit.kind")}
            <select
              className="xus-input"
              disabled={!sinkSelected}
              value={filters.kind ?? ""}
              onChange={(event) => onFilterChange?.({ ...filters, kind: event.target.value || null })}
            >
              <option value="">{t(lang, "operations.audit.allKinds")}</option>
              {kinds.map((kind) => (
                <option key={kind} value={kind}>{projectedEventLabel(translate, kindProjection?.[kind])}</option>
              ))}
            </select>
          </label>
          <label className="xus-field">
            {t(lang, "operations.audit.from")}
            <input
              type="date"
              className="xus-input"
              value={sinceDay}
              onChange={(event) => onFilterChange?.({ ...filters, sinceDay: event.target.value || null, since: dayStartIso(event.target.value, organizationTimeZone) })}
            />
          </label>
          <label className="xus-field">
            {t(lang, "operations.audit.to")}
            <input
              type="date"
              className="xus-input"
              value={untilDay}
              onChange={(event) => onFilterChange?.({ ...filters, untilDay: event.target.value || null, until: dayEndIso(event.target.value, organizationTimeZone) })}
            />
          </label>
        </form>
        {rangeInverted && (
          <p className="xus-note xus-note--error" role="alert">{t(lang, "operations.audit.dateRangeInvalid")}</p>
        )}
      </div>

      {state === "loading" && (
        <div className="xus-cardbody"><p className="xus-note" role="status">{t(lang, "operations.audit.loading")}</p></div>
      )}
      {state === "error" && (
        <div className="xus-cardbody xus-inline">
          <p className="xus-note" role="alert">{t(lang, "operations.audit.error")}</p>
          <button type="button" className="xus-btn" onClick={onRetry}>{t(lang, "operations.audit.retry")}</button>
        </div>
      )}
      {state === "empty" && (
        <div className="xus-cardbody"><SpokenMessage className="xus-note">{t(lang, "operations.audit.empty")}</SpokenMessage></div>
      )}
      {state === "unavailable" && (
        <div className="xus-cardbody"><SpokenMessage className="xus-note">{t(lang, "operations.audit.unavailable")}</SpokenMessage></div>
      )}
      {state === "mfa" && (
        <div className="xus-cardbody xus-inline">
          <p className="xus-note" role="status">{t(lang, "operations.audit.mfa")}</p>
          <button type="button" className="xus-btn" onClick={onRetry}>{t(lang, "operations.audit.retry")}</button>
        </div>
      )}
      {state === "ready" && events.map((event) => (
        <div key={event.id || event.idempotencyKey} className="xus-arow">
          <p className="xus-atext">
            {vocabularyLabel(translate, "domainName", AUDIT_LEDGER_DOMAINS, event.domain, "operations.audit.areaUnavailable")} · {auditRowLabel(event, translate)} — {actorReference(event, lang, actorNames)} · {entityReference(event, translate, actorNames)}
          </p>
          <small className="xus-atime">
            {sourceLabel(lang, event.source)} · {formatGroupMoment(event.occurredAt, lang, organizationTimeZone, regionalFormats) || t(lang, "operations.audit.timeUnavailable")}
          </small>
        </div>
      ))}
      {state === "ready" && hasOlder && (
        <div className="xus-cardbody">
          <button type="button" className="xus-btn" onClick={onLoadOlder}>{t(lang, "operations.audit.older")}</button>
        </div>
      )}
    </article>
  );
}
