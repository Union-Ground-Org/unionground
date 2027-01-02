// REQ-UG-DORMANT-68-AUDIT-SINKS-SURFACED-20260917
//
// Five audit tables were written by SQL and read by nothing. These tests cover
// the browser half of surfacing them: the panel's source/kind/date controls,
// the row projection into the CR-106 envelope, and the per-source read gate.
// The database half lives in tests/audit-sinks-surfaced-db.test.js.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { migrationFiles } from "./helpers/migration.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import {
  AUDIT_EVENT_TYPES,
  AUDIT_SINK_KINDS,
  AUDIT_SINK_RPCS,
  AUDIT_SOURCE_READER_ROLES,
  AUTOMATION_DEFINITION_REVIEW_PROJECTION,
  CASEWORK_AUDIT_EVENT_PROJECTION,
  COORDINATOR_CASE_AUDIT_PROJECTION,
  MEMBER_CASE_ASSIGNMENT_AUDIT_PROJECTION,
  MEMBER_INVITATION_AUDIT_PROJECTION,
  AUDIT_SINK_SOURCES,
  AUDIT_SOURCES,
  AuditLogPanel,
  auditSinkIsCaseScoped,
  auditSinkRpc,
  auditSourcesForViewer,
  authorizeAuditSinkQuery,
  canReadAuditSource,
  clientMayCallRpc,
  isAuditSinkKind,
  isOperationsRpc,
  projectAuditSinkRow,
  projectAuditSinkRows,
  shapeAuditSinkRequest,
} from "../src/features/operations/index.js";
import { createOperationsApi } from "../src/lib/mi1OperationsWiring.js";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ACTOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CASE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MEMBER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

function session(overrides = {}) {
  return {
    authenticated: true,
    mfaSatisfied: true,
    membershipStatus: "active",
    organizationStatus: "active",
    selectedOrganizationId: ORG_A,
    role: "admin",
    actorKind: "definer",
    ...overrides,
  };
}

function panel(props = {}, lang = "en") {
  return render(
    <LanguageProvider lang={lang}>
      <AuditLogPanel state="ready" events={[]} filters={{}} {...props} />
    </LanguageProvider>,
  );
}

describe("audit sink panel controls", () => {
  it.each([
    ["en", "Kind", { case_updated: "Issue updated", note_added: "Issue note added", contact_logged: "Issue contact logged", outcome_recorded: "Issue outcome recorded" }],
    ["es", "Tipo", { case_updated: "Se actualizó el asunto", note_added: "Se agregó una nota al asunto", contact_logged: "Se registró un contacto del asunto", outcome_recorded: "Se registró el resultado del asunto" }],
  ])("labels Coordinator case changes in rows and filter options in %s", (lang, kindLabel, labels) => {
    const source = "coordinator_case_audit";
    const kinds = AUDIT_SINK_KINDS[source];
    const events = kinds.map((kind, id) => projectAuditSinkRow(source, {
      id, kind, organizationId: ORG_A, entityId: CASE, actorUserId: ACTOR, createdAt: "2026-09-01T08:00:00.000Z",
    }));
    const onFilterChange = vi.fn();
    panel({ events, filters: { source }, onFilterChange }, lang);
    const filter = screen.getByLabelText(kindLabel);
    expect(Object.keys(labels)).toEqual(kinds);
    for (const kind of kinds) {
      const label = labels[kind];
      expect(within(filter).getByRole("option", { name: label })).toHaveValue(kind);
      expect(screen.getByText((text) => text.includes(` · ${label} — `))).toBeInTheDocument();
    }
    fireEvent.change(filter, { target: { value: "note_added" } });
    expect(onFilterChange).toHaveBeenCalledWith({ source, kind: "note_added" });
  });

  it.each([
    ["en", "Kind", ["Invitation created", "Invitation sent", "Invitation delivery failed", "Invitation resent", "Invitation revoked", "Invitation acceptance started", "Invitation accepted", "Invitation expired", "New invitation requested", "New invitation accepted", "Role removed from invitation"]],
    ["es", "Tipo", ["Se creó la invitación", "Se envió la invitación", "No se pudo enviar la invitación", "Se reenvió la invitación", "Se revocó la invitación", "Se inició la aceptación", "Se aceptó la invitación", "Venció la invitación", "Se solicitó una nueva invitación", "Se aceptó una nueva invitación", "Se quitó el rol de la invitación"]],
  ])("shows member invitation kinds and projected event names in %s", (lang, kindLabel, labels) => {
    const source = "member_invitation_audit";
    const kinds = AUDIT_SINK_KINDS[source];
    const events = kinds.map((kind, id) => projectAuditSinkRow(source, {
      id, kind, organizationId: ORG_A, entityId: MEMBER, actorUserId: ACTOR, createdAt: "2026-09-01T08:00:00.000Z",
    }));
    const onFilterChange = vi.fn();
    panel({ events, filters: { source }, onFilterChange }, lang);
    const filter = screen.getByLabelText(kindLabel);
    expect(labels).toHaveLength(kinds.length);
    for (const [index, label] of labels.entries()) {
      expect(within(filter).getByRole("option", { name: label })).toHaveValue(kinds[index]);
      expect(screen.getByText((text) => text.includes(` · ${label} — `))).toBeInTheDocument();
    }
    fireEvent.change(filter, { target: { value: "invite_delivery_failed" } });
    expect(onFilterChange).toHaveBeenCalledWith({ source, kind: "invite_delivery_failed" });
  });

  it.each([
    ["en", "Kind", { submitted: "Submitted", approved: "Approved", changes_requested: "Changes requested" }],
    ["es", "Tipo", { submitted: "Enviado", approved: "Aprobado", changes_requested: "Cambios solicitados" }],
  ])("shows automation review kinds and projected event names in %s", (lang, kindLabel, labels) => {
    const source = "organization_automation_definition_reviews";
    const kinds = AUDIT_SINK_KINDS[source];
    const events = kinds.map((kind, id) => projectAuditSinkRow(source, {
      id, kind, organizationId: ORG_A, entityId: MEMBER, actorUserId: ACTOR, createdAt: "2026-09-01T08:00:00.000Z",
    }));
    const onFilterChange = vi.fn();
    panel({ events, filters: { source }, onFilterChange }, lang);
    const filter = screen.getByLabelText(kindLabel);
    expect(Object.keys(labels).sort()).toEqual([...kinds].sort());
    for (const [kind, label] of Object.entries(labels)) {
      expect(within(filter).getByRole("option", { name: label })).toHaveValue(kind);
      expect(screen.getByText((text) => text.includes(` · ${label} — `))).toBeInTheDocument();
    }
    fireEvent.change(filter, { target: { value: "changes_requested" } });
    expect(onFilterChange).toHaveBeenCalledWith({ source, kind: "changes_requested" });
  });

  it.each([
    ["en", "Kind", { assigned: "Issue assigned", reassigned: "Issue reassigned", unassigned: "Issue assignment removed" }],
    ["es", "Tipo", { assigned: "Se asignó el asunto", reassigned: "Se reasignó el asunto", unassigned: "Se quitó la asignación del asunto" }],
  ])("shows case assignment kinds and projected event names in %s", (lang, kindLabel, labels) => {
    const source = "member_case_assignment_audit";
    const kinds = AUDIT_SINK_KINDS[source];
    const events = kinds.map((kind, id) => projectAuditSinkRow(source, {
      id, kind, organizationId: ORG_A, entityId: CASE, actorUserId: ACTOR, createdAt: "2026-09-01T08:00:00.000Z",
    }));
    const onFilterChange = vi.fn();
    panel({ events, filters: { source }, onFilterChange }, lang);
    const filter = screen.getByLabelText(kindLabel);
    expect(Object.keys(labels).sort()).toEqual([...kinds].sort());
    for (const [kind, label] of Object.entries(labels)) {
      expect(within(filter).getByRole("option", { name: label })).toHaveValue(kind);
      expect(screen.getByText((text) => text.includes(` · ${label} — `))).toBeInTheDocument();
    }
    fireEvent.change(filter, { target: { value: "unassigned" } });
    expect(onFilterChange).toHaveBeenCalledWith({ source, kind: "unassigned" });
  });

  it("offers every previously dormant sink alongside the ledger", () => {
    panel();
    const source = screen.getByLabelText("Source");
    for (const option of AUDIT_SOURCES) {
      expect(source.querySelector(`option[value="${option}"]`), option).not.toBeNull();
    }
    expect(within(source).getAllByRole("option")).toHaveLength(AUDIT_SOURCES.length + 1);
    expect(screen.getByRole("option", { name: "Campaign lead issue changes" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Worker invitations" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Automation definition reviews" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Issue assignments" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Issue work events" })).toBeInTheDocument();
  });

  it.each([
    ["en", "Kind", "Alert acknowledged", "Checklist item changed", "Issue assigned"],
    ["es", "Tipo", "Se confirmó la recepción de la alerta", "Se cambió un elemento de la lista de verificación", "Se asignó el asunto"],
  ])("labels Issue work events in the filter and rows in %s", (lang, kindLabel, alertLabel, checklistLabel, assignmentLabel) => {
    const source = "casework_audit_events";
    const kinds = AUDIT_SINK_KINDS[source];
    const events = kinds.map((kind, id) => projectAuditSinkRow(source, {
      id, kind, organizationId: ORG_A, entityId: CASE, actorUserId: ACTOR, createdAt: "2026-09-01T08:00:00.000Z",
    }));
    const onFilterChange = vi.fn();
    panel({ events, filters: { source }, onFilterChange }, lang);
    const filter = screen.getByLabelText(kindLabel);
    expect(within(filter).getByRole("option", { name: alertLabel })).toHaveValue("alert_acknowledged");
    expect(within(filter).getByRole("option", { name: checklistLabel })).toHaveValue("checklist_item_changed");
    expect(within(filter).getByRole("option", { name: assignmentLabel })).toHaveValue("case_assigned");

    const options = within(filter).getAllByRole("option").slice(1);
    expect(options.map((option) => option.value)).toEqual(kinds);
    for (const option of options) {
      const label = option.textContent;
      expect(label).toBeTruthy();
      expect(label).not.toBe(option.value.replaceAll("_", " "));
      expect(screen.getByText((text) => text.includes(` · ${label} — `))).toBeInTheDocument();
    }
    fireEvent.change(filter, { target: { value: "alert_acknowledged" } });
    expect(onFilterChange).toHaveBeenCalledWith({ source, kind: "alert_acknowledged" });
  });

  it("drops ledger-only filters when a sink is selected and refuses a sink kind on the ledger", () => {
    const onFilterChange = vi.fn();
    panel({ filters: { domain: "casework", action: "update" }, onFilterChange });
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "casework_audit_events" } });
    expect(onFilterChange).toHaveBeenCalledWith({
      source: "casework_audit_events",
      domain: null,
      action: null,
      kind: null,
    });
  });

  it("enables the kind filter only for a sink and lists that sink's kinds", () => {
    const { unmount } = panel();
    expect(screen.getByLabelText("Kind")).toBeDisabled();
    expect(screen.getByLabelText("Domain")).not.toBeDisabled();
    unmount();

    const onFilterChange = vi.fn();
    panel({ filters: { source: "member_invitation_audit" }, onFilterChange });
    const kind = screen.getByLabelText("Kind");
    expect(kind).not.toBeDisabled();
    expect(screen.getByLabelText("Domain")).toBeDisabled();
    for (const option of AUDIT_SINK_KINDS.member_invitation_audit) {
      expect(kind.querySelector(`option[value="${option}"]`), option).not.toBeNull();
    }
    expect(kind.querySelector('option[value="strength_scored"]')).toBeNull();
    fireEvent.change(kind, { target: { value: "invite_revoked" } });
    expect(onFilterChange).toHaveBeenCalledWith({
      source: "member_invitation_audit",
      kind: "invite_revoked",
    });
  });

  // Record 15136: a day starts and ends in the organization's time zone (here
  // the New York fallback before a group's zone is delivered).
  it("turns the date controls into a whole-day bounded range and flags an inverted one", () => {
    const onFilterChange = vi.fn();
    const { unmount } = panel({ filters: { source: "coordinator_case_audit" }, onFilterChange });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-09-01" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({
      source: "coordinator_case_audit",
      sinceDay: "2026-09-01",
      since: "2026-09-01T04:00:00.000Z",
    });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-09-02" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({
      source: "coordinator_case_audit",
      untilDay: "2026-09-02",
      until: "2026-09-03T03:59:59.999Z",
    });
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    panel({
      filters: {
        source: "coordinator_case_audit",
        since: "2026-09-09T00:00:00.000Z",
        until: "2026-09-02T23:59:59.999Z",
      },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("The end date comes before the start date.");
  });

  // Record 15162: a day starts where the database says it does, even where
  // clocks fall back at midnight, and the chosen day stays in the box when the
  // organization's zone arrives after the choice.
  const zoned = (timeZone, props) => render(
    <LanguageProvider lang="en">
      <GroupTimeZonesProvider value={{ zones: { released: true, organization: { timeZone }, chapters: [], units: [] } }}>
        <AuditLogPanel state="ready" events={[]} filters={{}} {...props} />
      </GroupTimeZonesProvider>
    </LanguageProvider>,
  );

  it("starts a day at its first midnight where the clocks fall back at midnight", () => {
    const onFilterChange = vi.fn();
    zoned("America/Havana", { filters: { source: "coordinator_case_audit" }, onFilterChange });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-01" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", sinceDay: "2026-11-01", since: "2026-11-01T04:00:00.000Z" });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-10-31" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", untilDay: "2026-10-31", until: "2026-11-01T03:59:59.999Z" });
  });

  // Record 15172: Apia skipped December 30, 2011 (December 29 at UTC-10 was
  // followed by December 31 at UTC+14), so that day's bounds start where
  // December 31 begins, and the days around it keep their own.
  it("bounds a day the zone skipped by the next day it has, for From and To", () => {
    const shown = vi.fn();
    const { unmount } = zoned("Pacific/Apia", {
      filters: { source: "coordinator_case_audit", sinceDay: "2011-12-30", since: "2011-12-30T10:00:00.000Z" },
      onFilterChange: shown,
    });
    expect(screen.getByLabelText("From")).toHaveValue("2011-12-30");
    for (const [change] of shown.mock.calls) expect(change.since).toBe("2011-12-30T10:00:00.000Z");
    unmount();

    const onFilterChange = vi.fn();
    zoned("Pacific/Apia", { filters: { source: "coordinator_case_audit" }, onFilterChange });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2011-12-30" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", sinceDay: "2011-12-30", since: "2011-12-30T10:00:00.000Z" });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2011-12-29" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", sinceDay: "2011-12-29", since: "2011-12-29T10:00:00.000Z" });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2011-12-29" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", untilDay: "2011-12-29", until: "2011-12-30T09:59:59.999Z" });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2011-12-30" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", untilDay: "2011-12-30", until: "2011-12-30T09:59:59.999Z" });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2011-12-31" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", untilDay: "2011-12-31", until: "2011-12-31T09:59:59.999Z" });
  });

  it("never steps an unreadable date forward into a bound", () => {
    const onFilterChange = vi.fn();
    zoned("Pacific/Apia", { filters: { source: "coordinator_case_audit", sinceDay: "2011-02-30", untilDay: "2011-02-30" }, onFilterChange });
    for (const [change] of onFilterChange.mock.calls) {
      expect(change.since ?? null).toBeNull();
      expect(change.until ?? null).toBeNull();
    }
  });

  it("keeps whole-day bounds across a spring-forward day", () => {
    const onFilterChange = vi.fn();
    zoned("America/New_York", { filters: { source: "coordinator_case_audit" }, onFilterChange });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-03-08" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", sinceDay: "2026-03-08", since: "2026-03-08T05:00:00.000Z" });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-03-08" } });
    expect(onFilterChange).toHaveBeenLastCalledWith({ source: "coordinator_case_audit", untilDay: "2026-03-08", until: "2026-03-09T03:59:59.999Z" });
  });

  it("keeps the chosen day and moves its bounds when the group's zone arrives later", () => {
    const onFilterChange = vi.fn();
    zoned("America/Chicago", {
      filters: { source: "coordinator_case_audit", sinceDay: "2026-09-01", since: "2026-09-01T04:00:00.000Z" },
      onFilterChange,
    });
    expect(screen.getByLabelText("From")).toHaveValue("2026-09-01");
    expect(onFilterChange).toHaveBeenLastCalledWith({
      source: "coordinator_case_audit",
      sinceDay: "2026-09-01",
      since: "2026-09-01T05:00:00.000Z",
      until: undefined,
    });
  });

  it("names the source of each rendered row without printing a translation key", () => {
    panel({
      events: [{
        id: 12,
        organizationId: ORG_A,
        domain: "casework",
        eventType: "case.note_added",
        actorUserId: ACTOR,
        entityType: "case",
        entityId: CASE,
        occurredAt: "2026-09-01T12:00:00.000Z",
        source: "coordinator_case_audit",
      }, {
        id: 13,
        organizationId: ORG_A,
        domain: "membership",
        eventType: "role.granted",
        actorUserId: ACTOR,
        entityType: "role_grant",
        entityId: MEMBER,
        occurredAt: "2026-09-01T11:00:00.000Z",
        source: "member_admin_audit",
      }],
    });
    expect(screen.getByText(/Campaign lead issue changes ·/)).toBeInTheDocument();
    expect(screen.getByText(/Admin activity ·/)).toBeInTheDocument();
    expect(screen.queryByText(/operations\.audit\.source\./)).toBeNull();
  });

  it("renders the new controls in Spanish", () => {
    panel({ filters: { source: "member_case_assignment_audit" } }, "es");
    expect(screen.getByLabelText("Origen")).toBeInTheDocument();
    expect(screen.getByLabelText("Tipo")).toBeInTheDocument();
    expect(screen.getByLabelText("Desde")).toBeInTheDocument();
    expect(screen.getByLabelText("Hasta")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Asignaciones de asuntos" })).toBeInTheDocument();
  });

  it("shows only the sources the caller's role may read", () => {
    panel({ sources: auditSourcesForViewer(session({ role: "coordinator" })) });
    const source = screen.getByLabelText("Source");
    expect(source.querySelector('option[value="casework_audit_events"]')).not.toBeNull();
    expect(source.querySelector('option[value="member_invitation_audit"]')).toBeNull();
    expect(source.querySelector('option[value="organization_audit_ledger"]')).toBeNull();
  });
});

describe("audit sink projection", () => {
  it("projects one row per sink into the CR-106 envelope", () => {
    const rows = {
      coordinator_case_audit: {
        id: 7,
        source: "coordinator_case_audit",
        organizationId: ORG_A,
        chapterId: "wor",
        kind: "note_added",
        caseId: CASE,
        entityId: CASE,
        memberUserId: MEMBER,
        actorUserId: ACTOR,
        createdAt: "2026-09-01T12:00:00.000Z",
      },
      member_invitation_audit: {
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        organizationId: ORG_A,
        chapterId: "wor",
        kind: "invite_revoked",
        entityId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        actorUserId: ACTOR,
        createdAt: "2026-09-01T11:00:00.000Z",
      },
      organization_automation_definition_reviews: {
        id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
        organizationId: ORG_A,
        kind: "changes_requested",
        entityId: "ffffffff-ffff-4fff-8fff-fffffffffff1",
        actorUserId: ACTOR,
        createdAt: "2026-09-01T10:00:00.000Z",
      },
      member_case_assignment_audit: {
        id: 9,
        organizationId: ORG_A,
        chapterId: "wor",
        kind: "reassigned",
        caseId: CASE,
        entityId: CASE,
        memberUserId: MEMBER,
        actorUserId: ACTOR,
        createdAt: "2026-09-01T09:00:00.000Z",
      },
      casework_audit_events: {
        id: 11,
        organizationId: ORG_A,
        chapterId: "wor",
        kind: "alert_acknowledged",
        caseId: CASE,
        entityId: CASE,
        actorUserId: null,
        createdAt: "2026-09-01T08:00:00.000Z",
      },
    };
    const expected = {
      coordinator_case_audit: ["casework", "case.note_added", "create", "case"],
      member_invitation_audit: ["administration", "invitation.revoked", "revoke", "invitation"],
      organization_automation_definition_reviews: [
        "administration", "automation_definition.changes_requested", "update", "automation_definition",
      ],
      member_case_assignment_audit: ["casework", "case.reassigned", "update", "case"],
      casework_audit_events: ["casework", "case.alert_acknowledged", "acknowledge", "case"],
    };
    for (const source of AUDIT_SINK_SOURCES) {
      const event = projectAuditSinkRow(source, rows[source]);
      const [domain, eventType, action, entityType] = expected[source];
      expect(event, source).toMatchObject({ domain, eventType, action, entityType, source });
      expect(Object.isFrozen(event), source).toBe(true);
      expect(Object.keys(event.metadata).sort(), source).toEqual(
        source === "organization_automation_definition_reviews"
          ? ["organizationId"]
          : (auditSinkIsCaseScoped(source) && rows[source].memberUserId
            ? ["chapterId", "organizationId", "userId"]
            : ["chapterId", "organizationId"]),
      );
    }
  });

  it("derives the offered kinds from the projection maps themselves", () => {
    const maps = {
      coordinator_case_audit: COORDINATOR_CASE_AUDIT_PROJECTION,
      member_invitation_audit: MEMBER_INVITATION_AUDIT_PROJECTION,
      organization_automation_definition_reviews: AUTOMATION_DEFINITION_REVIEW_PROJECTION,
      member_case_assignment_audit: MEMBER_CASE_ASSIGNMENT_AUDIT_PROJECTION,
      casework_audit_events: CASEWORK_AUDIT_EVENT_PROJECTION,
    };
    for (const source of AUDIT_SINK_SOURCES) {
      expect(Object.keys(maps[source]), source).toEqual(AUDIT_SINK_KINDS[source]);
      expect(Object.isFrozen(maps[source]), source).toBe(true);
      for (const mapped of Object.values(maps[source])) {
        expect(Object.keys(mapped).sort(), source).toEqual(["action", "domain", "eventType"]);
      }
    }
  });

  it("never lets a source's browser roles exceed the roles its reader admits", () => {
    expect(Object.keys(AUDIT_SOURCE_READER_ROLES).sort()).toEqual([...AUDIT_SOURCES].sort());
    for (const [source, roles] of Object.entries(AUDIT_SOURCE_READER_ROLES)) {
      expect(roles.length, source).toBeGreaterThan(0);
      for (const role of roles) {
        expect(["coordinator", "advisor", "admin", "vp"], `${source}/${role}`).toContain(role);
      }
    }
    expect(AUDIT_SOURCE_READER_ROLES.organization_audit_ledger).toEqual(["admin"]);
    expect(AUDIT_SOURCE_READER_ROLES.member_invitation_audit).toEqual(["admin"]);
  });

  it("covers every kind the database will accept and nothing else", () => {
    expect(Object.keys(AUDIT_SINK_KINDS).sort()).toEqual([...AUDIT_SINK_SOURCES].sort());
    expect(AUDIT_SINK_KINDS.member_case_assignment_audit).toEqual(["assigned", "reassigned", "unassigned"]);
    // 30 since SEC-UG-CASEWORK-DEADLINES-ALERTS-INSERT-MISSING-EVENT-ROW-20260920
    // named deadline creation; 31 since REQ-UG-GRIEVANCE-PROCEDURE-STARTER-
    // TEMPLATE-20261001 audits loading the starter procedure; 32 since
    // REQ-UNIONGROUND-STEWARD-CASE-STEP-DEADLINE-AND-TITLE-CONTROLS-20261006
    // audits a case rename; 35 since REQ-UNIONGROUND-EMPLOYER-INFORMATION-
    // REQUESTS-20261218 (#14674) audits a request logged, answered or withdrawn;
    // 36 since #15840 audits the last move of a case taken back.
    expect(AUDIT_SINK_KINDS.casework_audit_events).toHaveLength(36);
    expect(isAuditSinkKind("casework_audit_events", "pattern_reviewed")).toBe(true);
    expect(isAuditSinkKind("casework_audit_events", "macro_saved")).toBe(true);
    expect(isAuditSinkKind("casework_audit_events", "invite_sent")).toBe(false);
    expect(isAuditSinkKind("not_a_sink", "assigned")).toBe(false);
    // SEC-UG-CASE-CSV-EXPORT-UNAUDITED-UNBOUNDED-20260917: the export
    // receipt is only reviewable if the surfaced sink can filter for it, so the
    // projection, the envelope vocabulary and the RPC's p_kind array all have
    // to name it. The migration carries the third one.
    expect(isAuditSinkKind("casework_audit_events", "cases_exported")).toBe(true);
    expect(CASEWORK_AUDIT_EVENT_PROJECTION.cases_exported)
      .toEqual({ domain: "casework", eventType: "case.cases_exported", action: "export" });
    expect(AUDIT_EVENT_TYPES.casework).toContain("case.cases_exported");
    expect(readFileSync(resolve(process.cwd(), "supabase/migrations/20260918202000_casework_case_export_audit.sql"), "utf8"))
      .toContain("'behavior_addendum_added', 'pattern_reviewed',\n       'cases_exported'");
  });

  it("maps every casework_audit_events CHECK member, so a new CHECK token fails here", () => {
    let latest = [];
    for (const { sql } of migrationFiles()) {
      const named = sql.match(/casework_audit_events_event_type_check check \(event_type in \(([\s\S]*?)\)\)/);
      const inline = sql.match(/create table public\.casework_audit_events \([\s\S]*?event_type text not null check \(event_type in \(([\s\S]*?)\)\)/);
      const body = named?.[1] ?? inline?.[1];
      if (body) latest = [...body.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
    }
    expect(latest.length, "casework_audit_events CHECK workers").toBeGreaterThan(0);
    const projected = Object.keys(CASEWORK_AUDIT_EVENT_PROJECTION);
    for (const kind of latest) {
      expect(projected, `projection missing CHECK member ${kind}`).toContain(kind);
    }
    expect(projectAuditSinkRow("casework_audit_events", {
      id: 21,
      organizationId: ORG_A,
      kind: "macro_saved",
      entityId: CASE,
      actorUserId: ACTOR,
      createdAt: "2026-09-18T12:00:00.000Z",
    })).toMatchObject({
      domain: "casework",
      eventType: "case.macro_saved",
      action: "create",
    });
  });

  it("drops an unknown kind, a foreign organization, and a malformed row", () => {
    const base = {
      id: 1,
      organizationId: ORG_A,
      kind: "note_added",
      entityId: CASE,
      actorUserId: ACTOR,
      createdAt: "2026-09-01T12:00:00.000Z",
    };
    expect(projectAuditSinkRow("coordinator_case_audit", { ...base, kind: "exported" })).toBeNull();
    expect(projectAuditSinkRow("coordinator_case_audit", { ...base, organizationId: "not-a-uuid" })).toBeNull();
    expect(projectAuditSinkRow("not_a_sink", base)).toBeNull();
    expect(projectAuditSinkRow("coordinator_case_audit", null)).toBeNull();
    expect(projectAuditSinkRows("coordinator_case_audit", [base, { ...base, id: 2, organizationId: ORG_B }], ORG_A))
      .toHaveLength(1);
    expect(projectAuditSinkRows("coordinator_case_audit", [base], null)).toEqual([]);
    expect(projectAuditSinkRows("coordinator_case_audit", "rows", ORG_A)).toEqual([]);
  });

  it("keeps a non-uuid actor and an oversized entity link out of the envelope", () => {
    const event = projectAuditSinkRow("casework_audit_events", {
      id: 3,
      organizationId: ORG_A,
      kind: "draft_saved",
      entityId: "x".repeat(129),
      actorUserId: "system",
      createdAt: "2026-09-01T12:00:00.000Z",
    });
    expect(event.actorUserId).toBeNull();
    expect(event.entityId).toBeNull();
  });
});

describe("audit sink read authorization", () => {
  it("gives each source no more reach than its database gate", () => {
    expect(auditSourcesForViewer(session())).toEqual([
      "organization_audit_ledger",
      "coordinator_case_audit",
      "member_invitation_audit",
      "organization_automation_definition_reviews",
      "member_case_assignment_audit",
      "casework_audit_events",
    ]);
    expect(auditSourcesForViewer(session({ role: "coordinator" }))).toEqual([
      "coordinator_case_audit",
      "member_case_assignment_audit",
      "casework_audit_events",
    ]);
    expect(auditSourcesForViewer(session({ role: "member" }))).toEqual([]);
    expect(auditSourcesForViewer(session({ mfaSatisfied: false }))).toEqual([]);
    expect(canReadAuditSource(session({ role: "vp" }), "member_invitation_audit")).toBe(false);
    expect(canReadAuditSource(session({ role: "vp" }), "organization_automation_definition_reviews")).toBe(true);
  });

  it("refuses an unknown source, an unknown kind, a broken range, and a case filter the sink has no case for", () => {
    expect(authorizeAuditSinkQuery(session(), "organization_audit_ledger").reason).toBe("unknown_source");
    expect(authorizeAuditSinkQuery(session(), "casework_audit_events", { kind: "invite_sent" }).reason)
      .toBe("unknown_kind");
    expect(authorizeAuditSinkQuery(session(), "casework_audit_events", {
      since: "2026-09-09T00:00:00.000Z",
      until: "2026-09-02T00:00:00.000Z",
    }).reason).toBe("invalid_date_range");
    expect(authorizeAuditSinkQuery(session(), "casework_audit_events", { since: "yesterday" }).reason)
      .toBe("invalid_date_range");
    expect(authorizeAuditSinkQuery(session(), "member_invitation_audit", { caseId: CASE }).reason)
      .toBe("case_scope_unavailable");
    expect(authorizeAuditSinkQuery(session(), "casework_audit_events", { caseId: "nope" }).reason)
      .toBe("case_scope_unavailable");
    expect(authorizeAuditSinkQuery(session({ role: "member" }), "casework_audit_events").reason)
      .toBe("role_denied");
    expect(authorizeAuditSinkQuery(session({ membershipStatus: "revoked" }), "casework_audit_events").reason)
      .toBe("session_inactive");
    expect(authorizeAuditSinkQuery(session(), "casework_audit_events", {
      kind: "alert_created",
      since: "2026-09-01T00:00:00.000Z",
      until: "2026-09-02T23:59:59.999Z",
      caseId: CASE,
    })).toEqual({ ok: true, organizationId: ORG_A, source: "casework_audit_events" });
  });

  it("shapes a clamped keyset page and never sends a tenant key or a half cursor", () => {
    expect(shapeAuditSinkRequest(session(), "casework_audit_events", {
      limit: 999,
      before: { occurredAt: "2026-09-01T12:00:00.000Z", id: 11 },
      kind: "alert_created",
      since: "2026-09-01T00:00:00.000Z",
      until: "2026-09-02T23:59:59.999Z",
      caseId: CASE,
    })).toEqual({
      p_limit: 200,
      p_before: "2026-09-01T12:00:00.000Z",
      p_before_id: 11,
      p_kind: "alert_created",
      p_since: "2026-09-01T00:00:00.000Z",
      p_until: "2026-09-02T23:59:59.999Z",
      p_case_id: CASE,
      source: "casework_audit_events",
      organizationId: ORG_A,
    });
    const half = shapeAuditSinkRequest(session(), "member_invitation_audit", {
      before: { occurredAt: "2026-09-01T12:00:00.000Z", id: null },
    });
    expect(half.p_before).toBeNull();
    expect(half.p_before_id).toBeNull();
    expect(half.p_limit).toBe(50);
    expect(half).not.toHaveProperty("p_case_id");
  });

  it("registers the five readers as client-callable operations RPCs", () => {
    for (const source of AUDIT_SINK_SOURCES) {
      const rpc = auditSinkRpc(source);
      expect(rpc, source).toBe(AUDIT_SINK_RPCS[source]);
      expect(isOperationsRpc(rpc), rpc).toBe(true);
      expect(clientMayCallRpc(rpc), rpc).toBe(true);
    }
    expect(auditSinkRpc("record_organization_audit_event")).toBeNull();
    expect(clientMayCallRpc("record_organization_audit_event")).toBe(false);
  });
});

describe("audit sink page reads", () => {
  it.each([
    ["reinvite_requested", "invitation.reinvite_requested", "create"],
    ["reinvite_accepted", "invitation.reinvite_accepted", "update"],
    ["invite_role_cleared", "invitation.role_cleared", "update"],
  ])("projects the recorded member invitation kind %s", async (kind, eventType, action) => {
    const api = createOperationsApi({
      rpc: async () => ({ data: [{
        id: 12,
        organizationId: ORG_A,
        kind,
        entityId: CASE,
        actorUserId: ACTOR,
        createdAt: "2026-09-01T08:00:00.000Z",
      }] }),
    });
    await expect(api.listAuditSource(session(), "member_invitation_audit", { kind })).resolves.toMatchObject({
      state: "ready",
      events: [{ domain: "administration", eventType, action, organizationId: ORG_A, entityId: CASE }],
    });
  });

  it("calls the sink reader, projects its rows, and reports another page", async () => {
    const calls = [];
    const api = createOperationsApi({
      rpc: async (name, args) => {
        calls.push([name, args]);
        return { data: [{
          id: 11,
          organizationId: ORG_A,
          chapterId: "wor",
          kind: "alert_created",
          caseId: CASE,
          entityId: CASE,
          actorUserId: ACTOR,
          createdAt: "2026-09-01T08:00:00.000Z",
        }] };
      },
    });
    const page = await api.listAuditSource(session(), "casework_audit_events", { limit: 1, kind: "alert_created" });
    expect(calls).toEqual([["list_casework_audit_events", {
      p_limit: 1,
      p_before: null,
      p_before_id: null,
      p_kind: "alert_created",
      p_since: null,
      p_until: null,
    }]]);
    expect(page.state).toBe("ready");
    expect(page.hasOlder).toBe(true);
    expect(page.events[0]).toMatchObject({
      domain: "casework",
      eventType: "case.alert_created",
      source: "casework_audit_events",
    });
  });

  it("reports an unset reader, a refused role, and a foreign-organization page honestly", async () => {
    const missing = createOperationsApi({
      rpc: async () => ({ error: { code: "PGRST202", message: "Could not find the function" } }),
    });
    expect(await missing.listAuditSource(session(), "member_invitation_audit")).toEqual({
      state: "unset", events: [], hasOlder: false,
    });

    const refused = createOperationsApi({
      rpc: async () => ({ error: { code: "42501", message: "organization admin role required" } }),
    });
    expect(await refused.listAuditSource(session(), "member_invitation_audit")).toMatchObject({
      state: "unauthorized", reason: "authorization_required",
    });

    const foreign = createOperationsApi({
      rpc: async () => ({ data: [{
        id: 1,
        organizationId: ORG_B,
        kind: "invite_sent",
        entityId: CASE,
        createdAt: "2026-09-01T08:00:00.000Z",
      }] }),
    });
    expect(await foreign.listAuditSource(session(), "member_invitation_audit")).toMatchObject({
      state: "empty", events: [],
    });

    const denied = createOperationsApi({ rpc: async () => ({ data: [] }) });
    expect(await denied.listAuditSource(session({ role: "coordinator" }), "member_invitation_audit")).toMatchObject({
      state: "unauthorized", reason: "role_denied",
    });
  });
});
