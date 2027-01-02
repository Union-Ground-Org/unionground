// UX-UNIONGROUND-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122 (#9529),
// unit 4a. The organization audit ledger printed raw keys where an admin reads:
// Domain options "data_access", Action options "settings_change", each row's
// second line the table name "organization audit events", and each row ending
// in the raw type and a hex id ("organization · E54DC2"). Filters and rows now
// use words, in English and Spanish; the short reference stays beside the
// type so two records of the same type remain distinguishable.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { AuditLogPanel } from "../src/features/operations/index.js";
import { auditActorIds } from "../src/features/operations/AuditLogPanel.jsx";
import { AUDIT_ACTIONS, AUDIT_DOMAINS, AUDIT_ENTITY_TYPES } from "../src/features/operations/auditEnvelope.js";
import { auditLedgerLabelKeys } from "../src/features/operations/auditEventLabel.js";
import nativeAuditLedgerCopy from "../apps/mobile/src/lib/auditLedgerCopy.json";
import { catalogue } from "../src/lib/i18n.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const ACTOR = "22222222-2222-4222-8222-222222222222";
const ENTITY = "33333333-3333-4333-8333-333333e54dc2";

function panel(lang, events = [], zones = null) {
  return render(
    <LanguageProvider lang={lang}>
      <GroupTimeZonesProvider value={{ zones }}>
        <AuditLogPanel state={events.length ? "ready" : "empty"} events={events} filters={{}} actorNames={{ [ACTOR]: "Rosa Martinez" }} />
      </GroupTimeZonesProvider>
    </LanguageProvider>,
  );
}

const row = {
  id: 1,
  organizationId: ORG,
  domain: "data_access",
  eventType: "analytics.snapshot_read",
  actorUserId: ACTOR,
  entityType: "organization",
  entityId: ENTITY,
  occurredAt: "2026-11-22T21:30:00.000Z",
  source: "organization_audit_events",
};

describe("exports in the organization audit ledger (#15809)", () => {
  it.each([
    ["en", ["Worker directory exported", "Audit log exported", "Analytics export requested", "Survey results exported", "Filtered organization data exported", "Organization data exported"]],
    ["es", ["Se exportó el directorio de trabajadores", "Se exportó el registro de auditoría", "Se pidió una exportación de analítica", "Se exportaron los resultados de una encuesta", "Se exportaron datos filtrados de la organización", "Se exportaron datos de la organización"]],
  ])("names each export in %s", (lang, names) => {
    const stored = [
      ["member_directory_export", "member_directory_csv"], ["audit_ledger_export", "audit_ledger_csv"], ["analytics_export_requested"],
      ["organization_export_completed", "survey"], ["organization_export_completed", "filtered"], ["organization_export_completed", "a kind added later"],
    ];
    const { container } = panel(lang, stored.map(([eventType, exportType], id) => ({
      ...row, id, eventType, action: "export", domain: "exports", metadata: { exportType },
    })));
    const rows = [...container.querySelectorAll(".xus-atext")].map((item) => item.textContent);
    expect(rows).toHaveLength(names.length);
    names.forEach((name, index) => expect(rows[index]).toContain(`· ${name} —`));
  });
});

describe("retention activity in the default organization audit ledger", () => {
  it.each([
    ["en", "Retention policy", "Retention run", "Retention policy saved", "Retention run authorized", "Retention run completed"],
    ["es", "Política de retención", "Ejecución de retención", "Se guardó la política de retención", "Se autorizó la ejecución de retención", "Terminó la ejecución de retención"],
  ])("shows the retention action and record type in %s", (lang, policy, run, saved, authorized, completed) => {
    const examples = [
      ["retention.policy_saved", "retention_policy", saved, policy],
      ["retention.authorized", "retention_run", authorized, run],
      ["retention.completed", "retention_run", completed, run],
    ];
    const { container } = panel(lang, examples.map(([eventType, entityType], id) => ({
      ...row, id, eventType, entityType, domain: "privacy", source: "organization_audit_ledger",
    })));
    const rows = container.querySelectorAll(".xus-atext");
    expect(rows).toHaveLength(examples.length);
    for (const [index, [, , caption, entity]] of examples.entries()) {
      expect(rows[index]).toHaveTextContent(`· ${caption} —`);
      expect(rows[index]).toHaveTextContent(`· ${entity} · E54DC2`);
    }
  });
});

describe("organization audit log timestamps (#9530)", () => {
  it("uses the organization clock when it is available", () => {
    const zones = normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/Los_Angeles" } });
    const { container } = panel("es", [row], zones);
    expect(container.querySelector(".xus-atime")).toHaveTextContent("22 nov 2026, 1:30 p. m. PST");
  });
  it.each([
    ["en", "2026-11-22T21:30:21Z", "Nov 22, 2026, 4:30 PM EST"],
    ["es", "2026-11-22T21:30:21Z", "22 nov 2026, 4:30 p. m. EST"],
    ["en", "2026-08-22T03:30:25Z", "Aug 21, 2026, 11:30 PM EDT"],
    ["es", "2026-08-22T03:30:25Z", "21 ago 2026, 11:30 p. m. EDT"],
  ])("shows the local date, minute and zone in %s for %s", (lang, occurredAt, expected) => {
    const { container } = panel(lang, [{ ...row, occurredAt }]);
    expect(container.querySelector(".xus-atime")).toHaveTextContent(` · ${expected}`);
  });

  it.each([
    ["en", null, "Time unavailable"],
    ["es", "not-a-date", "Hora no disponible"],
  ])("shows the existing unavailable label in %s for %s", (lang, occurredAt, expected) => {
    const { container } = panel(lang, [{ ...row, occurredAt }]);
    expect(container.querySelector(".xus-atime")).toHaveTextContent(` · ${expected}`);
  });
});

describe("organization audit ledger in plain words (#9529 unit 4a)", () => {
  it("bundles only the website audit ledger labels on the phone, without translation drift", () => {
    const expected = Object.fromEntries([...auditLedgerLabelKeys()].map((key) => [key, {
      en: catalogue.en[key],
      es: catalogue.es[key],
    }]));
    expect(nativeAuditLedgerCopy).toStrictEqual(expected);
  });

  it("has a word for every domain, action and record type, in English and Spanish", () => {
    for (const lang of ["en", "es"]) {
      for (const [prefix, list] of [["domainName", AUDIT_DOMAINS], ["actionName", AUDIT_ACTIONS], ["entity", AUDIT_ENTITY_TYPES]]) {
        for (const value of list) {
          const text = catalogue[lang][`operations.audit.${prefix}.${value}`];
          expect(text, `${lang} ${prefix}.${value}`).toBeTruthy();
          expect(text, `${lang} ${prefix}.${value}`).not.toMatch(/_/);
        }
      }
    }
    expect(catalogue.es["operations.audit.domainName.data_access"]).not.toBe(catalogue.en["operations.audit.domainName.data_access"]);
  });

  it("offers domains and actions as words in the filters", () => {
    panel("en");
    const domain = screen.getByRole("combobox", { name: "Domain" });
    expect(within(domain).getByRole("option", { name: "Data access" })).toHaveValue("data_access");
    expect(within(domain).queryByRole("option", { name: "data_access" })).toBeNull();
    const action = screen.getByRole("combobox", { name: "Action" });
    expect(within(action).getByRole("option", { name: "Settings change" })).toHaveValue("settings_change");
    expect(within(action).getByRole("option", { name: "Retry request" })).toHaveValue("retry_requested");
    for (const option of [...within(domain).getAllByRole("option"), ...within(action).getAllByRole("option")]) {
      expect(option.textContent, option.value).not.toMatch(/_/);
    }
  });

  it("shows a row in words, without the table name, keeping a short reference beside the type", () => {
    panel("en", [row]);
    const text = document.querySelector(".xus-atext").textContent;
    expect(text).toMatch(/^Data access · /);
    expect(text).toMatch(/Rosa Martinez · Organization · E54DC2$/);
    expect(text).not.toMatch(/data_access|organization · /);
    const second = document.querySelector(".xus-atime").textContent;
    expect(second).toMatch(/^Organization events · /);
    expect(second).not.toMatch(/organization audit meetings/i);
  });

  it("says the same in Spanish", () => {
    panel("es", [{ ...row, source: "member_admin_audit", entityType: "role_grant" }]);
    const text = document.querySelector(".xus-atext").textContent;
    expect(text).toMatch(new RegExp(`^${catalogue.es["operations.audit.domainName.data_access"]} · `));
    expect(text).toMatch(new RegExp(`${catalogue.es["operations.audit.entity.role_grant"]} · E54DC2$`));
    expect(document.querySelector(".xus-atime").textContent).toMatch(new RegExp(`^${catalogue.es["operations.audit.source.member_admin_audit"]} · `));
    const domain = screen.getByRole("combobox", { name: catalogue.es["operations.audit.domain"] });
    expect(within(domain).getByRole("option", { name: catalogue.es["operations.audit.domainName.data_access"] })).toHaveValue("data_access");
  });

  it.each(["en", "es"])("localizes seeded automation activity in the default ledger in %s", (lang) => {
    const examples = [
      ["automation_definition_created", "Automation definition created", "Se creó la definición de automatización"],
      ["automation_definition_updated", "Automation definition updated", "Se actualizó la definición de automatización"],
      ["automation_definition_submitted", "Automation submitted for review", "Se envió la automatización a revisión"],
      ["automation_definition_approved", "Automation approved", "Se aprobó la automatización"],
      ["automation_definition_changes_requested", "Changes requested for automation", "Se pidieron cambios en la automatización"],
      ["automation_run_completed", "Automation run finished", "Terminó la ejecución de la automatización"],
      ["automation_kill_switch_changed", "Automation master switch changed", "Se cambió el interruptor general de las automatizaciones"],
      ["automation_safety_cap_changed", "Automation safety limit changed", "Se cambió el límite de seguridad de las automatizaciones"],
    ];
    panel(lang, examples.map(([eventType], id) => ({
      ...row, id, domain: "operations", eventType, source: "organization_audit_ledger",
    })));
    for (const [, en, es] of examples) {
      const caption = lang === "en" ? en : es;
      expect(screen.getByText((text) => text.includes(` · ${caption} — `))).toBeInTheDocument();
    }
  });

  it.each([
    ["en", "Automation run"],
    ["es", "Ejecución de automatización"],
  ])("localizes the seeded automation run record type in %s", (lang, type) => {
    const { container } = panel(lang, [{
      ...row, domain: "operations", eventType: "automation_run_completed",
      entityType: "automation_run", source: "organization_audit_ledger",
    }]);
    expect(container.querySelector(".xus-atext")).toHaveTextContent(`· ${type} · E54DC2`);
  });

  it("keeps two records of the same type apart", () => {
    panel("en", [row, { ...row, id: 2, entityId: "33333333-3333-4333-8333-333333d3e38e" }]);
    const [first, second] = [...document.querySelectorAll(".xus-atext")].map((node) => node.textContent);
    expect(first).toMatch(/Organization · E54DC2$/);
    expect(second).toMatch(/Organization · D3E38E$/);
    expect(first).not.toBe(second);
  });

  it.each([
    ["en", "Area unavailable", "Entry details unavailable", "Record type unavailable", "Source unavailable"],
    ["es", "Área no disponible", "Detalles de la entrada no disponibles", "Tipo de registro no disponible", "Fuente no disponible"],
  ])("states which audit fields are unavailable and keeps the separate missing label (%s)", (lang, area, event, entity, source) => {
    const { container } = panel(lang, [
      { ...row, id: 3, domain: "future_domain", eventType: "future.event", entityType: "future_record", entityId: null, source: "future_source" },
      { ...row, id: 4, domain: "", entityType: undefined, entityId: null },
    ]);
    const [unknown, missing] = [...container.querySelectorAll(".xus-atext")].map((node) => node.textContent);
    expect(unknown).toContain(`${area} · ${event} —`);
    expect(unknown).toMatch(new RegExp(` · ${entity}$`));
    expect(container.querySelector(".xus-atime")).toHaveTextContent(source);
    expect(container).not.toHaveTextContent(/future[ ._·]+(domain|Meeting|record|source)/i);
    const notRecorded = catalogue[lang]["operations.audit.notRecorded"];
    expect(missing, lang).toMatch(new RegExp(`^${notRecorded} · `));
    expect(missing, lang).toMatch(new RegExp(` · ${notRecorded}$`));
    expect(missing, lang).not.toMatch(/ · $|^ · |undefined/);
  });

  it.each([
    ["en", "Role granted", "Read (details unavailable)"],
    ["es", "Se concedió un rol", "Lectura (detalles no disponibles)"],
  ])("keeps specific known event labels and still says what action is known (%s)", (lang, granted, read) => {
    panel(lang, [
      { ...row, id: 1, eventType: "role.granted", source: "member_admin_audit" },
      { ...row, id: 2, eventType: "future.event", action: "read" },
    ]);
    for (const label of [granted, read]) {
      expect(screen.getByText((text) => text.includes(`· ${label} —`))).toBeInTheDocument();
    }
  });
});

// Tooling ledger 922: a role or membership row named the record by a short id;
// it now names the member the change is about, as Recent admin activity does.
describe("role and membership rows name the worker they are about", () => {
  const MEMBER = "44444444-4444-4444-8444-44444477aa01";
  const STRANGER = "55555555-5555-4555-8555-5555550bb202";
  const roleRevoked = {
    ...row, id: 10, domain: "membership", action: "revoke", eventType: "role.revoked", entityType: "role_grant",
    entityId: MEMBER, source: "member_admin_audit", metadata: { organizationId: ORG, role: "steward", userId: MEMBER },
  };
  const organizationRoleRevoked = {
    ...row, id: 11, domain: "membership", action: "revoke", eventType: "organization_role_revoked", entityType: "organization",
    entityId: null, metadata: { organizationId: ORG, role: "admin", userId: MEMBER },
  };

  function namedPanel(lang, events) {
    return render(
      <LanguageProvider lang={lang}>
        <GroupTimeZonesProvider value={{ zones: null }}>
          <AuditLogPanel state="ready" events={events} filters={{}} actorNames={{ [ACTOR]: "Rosa Martinez", [MEMBER]: "Dana Ortiz" }} />
        </GroupTimeZonesProvider>
      </LanguageProvider>,
    );
  }

  it.each([
    ["en", "Role removed", "Worker"],
    ["es", "Se retiró un rol", "Trabajador"],
  ])("shows who lost the role in %s", (lang, caption, member) => {
    const { container } = namedPanel(lang, [roleRevoked, organizationRoleRevoked]);
    const rows = [...container.querySelectorAll(".xus-atext")].map((node) => node.textContent);
    expect(rows).toHaveLength(2);
    for (const text of rows) {
      expect(text).toContain(` · ${caption} — `);
      expect(text).toMatch(new RegExp(`Rosa Martinez · ${member} · Dana Ortiz$`));
      expect(text).not.toMatch(/77AA01|organization_role_revoked/);
    }
  });

  it("keeps the short reference for a member the name reader could not name", () => {
    const { container } = namedPanel("en", [{ ...organizationRoleRevoked, metadata: { ...organizationRoleRevoked.metadata, userId: STRANGER } }]);
    expect(container.querySelector(".xus-atext").textContent).toMatch(/· Worker · 0BB202$/);
  });

  it("asks the name reader for the worker as well as the actor", () => {
    expect(auditActorIds([roleRevoked, organizationRoleRevoked, row])).toEqual([ACTOR, MEMBER]);
  });
});
