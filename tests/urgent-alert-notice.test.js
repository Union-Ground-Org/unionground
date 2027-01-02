import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { notificationPresentation } from "../src/lib/notificationBody.js";
import { notificationDestination } from "../src/lib/notificationDestinations.js";

// #15838: the notice of an urgent alert's request opens Member support,
// Emergency rights, on the website and in both phone apps.

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const phoneRows = read("../apps/mobile/src/lib/activityRows.ts");
const phoneSpanish = read("../apps/mobile/src/lib/nativeUiSpanish.json");

// The words a database may hold: as first written, and as this edition writes them.
const STORED = [
  ["A member sent an urgent alert", "Open Member support, then Emergency rights, to see it."],
  ["Un miembro envió una alerta urgente", "Abre Apoyo para miembros y luego Derechos de emergencia para verla."],
  ["A worker sent an urgent alert", "Open Worker support, then Emergency rights, to see it."],
  ["Un trabajador envió una alerta urgente", "Abre Apoyo para trabajadores y luego Derechos de emergencia para verla."],
];
const notice = ([title, body], lang) => notificationPresentation({ copy_key: "steward.request.alert", kind: "cases", title, body }, { lang });

describe("the notice on the website", () => {
  it.each(STORED)("reads in English and Spanish when the database holds %s", (...stored) => {
    expect(notice(stored, "en")).toMatchObject({
      title: "A worker sent an urgent alert",
      body: "Open Worker support, then Emergency rights, to see it.",
    });
    expect(notice(stored, "es")).toMatchObject({
      title: "Un trabajador envió una alerta urgente",
      body: "Abre Apoyo para trabajadores y luego Derechos de emergencia para verla.",
    });
  });

  it("opens Worker support, Emergency rights", () => {
    const item = { copy_key: "steward.request.alert", kind: "cases", organization_id: "union-a" };
    const hat = (worn) => (view) => view === "memberSupport" || view === worn;
    const open = { organizationId: "union-a", allowsView: hat("steward") };
    expect(notificationDestination(item, open)).toEqual({ view: "memberSupport", path: "/m/support/rights" });
    // Under the Member hat, or with another union open, that page is the
    // reader's own checklist without the alert, so the notice stays text.
    expect(notificationDestination(item, { ...open, allowsView: hat("member") })).toBeNull();
    expect(notificationDestination(item, { ...open, allowsView: null })).toBeNull();
    expect(notificationDestination(item, { ...open, organizationId: "union-b" })).toBeNull();
    expect(notificationDestination({ ...item, organization_id: null }, open)).toBeNull();
  });
});

describe("the notice in both phone apps", () => {
  it("knows the stored words in both languages and names the screens as the website does in Spanish", () => {
    expect(phoneRows).toContain("'A worker sent an urgent alert'");
    expect(phoneRows).toContain("'Abre Apoyo para trabajadores y luego Derechos de emergencia para verla.'");
    const spanish = JSON.parse(phoneSpanish);
    expect(spanish["A worker sent an urgent alert"]).toBe("Un trabajador envió una alerta urgente");
    expect(spanish["Open Worker support, then Emergency rights, to see it."])
      .toBe("Abre Apoyo para trabajadores y luego Derechos de emergencia para verla.");
  });
});
