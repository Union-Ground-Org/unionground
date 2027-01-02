// @vitest-environment node
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { normalizeMemberSupportWorkspace, supportCopyAction, supportCopyPdf } from "../src/features/memberSupport/index.js";

const actor = { userId: "self", selectedOrganizationId: "org", selectedHat: "member", membershipStatus: "active" };
const now = new Date("2026-09-02T02:00:00Z");
const contact = {
  id: "1", memberUserId: "self", memberLabel: "Ana Díaz", channel: "phone", writtenByMe: true,
  purpose: "Vacación", disposition: "follow_up_due", note: "Un día", followUpOn: "2026-09-02", occurredAt: "2026-08-20T14:00:00Z",
};
const checklist = {
  id: "2", scenario: "unsafe_work", memberUserId: "self", notes: "Línea (uno)\nSegunda", updatedAt: "2026-08-21T18:00:00Z",
};
function workspace(overrides = {}, reader = actor) {
  return normalizeMemberSupportWorkspace({
    memberCopyAvailable: true, state: "ready", memberUserId: "self", organizationId: "org", staff: false,
    organizationName: "Tamarack", memberDisplayName: "Ana Díaz", supportAccess: { mode: "member" },
    emergencyChecklists: [checklist], hrContacts: [contact], ...overrides,
  }, reader);
}
function render(model, kind, lang = "en") {
  return supportCopyPdf(model, actor, kind, lang, "America/Los_Angeles", null, now);
}

// Read the actual page streams, excluding metadata and the cross-reference table.
async function pages(bytes) {
  const pdf = await PDFDocument.load(await bytes);
  return pdf.getPages().map((page) => Buffer.from(page.node.Contents().getContents()).toString("latin1"));
}

describe("Member support PDF scope", () => {
  it.each([
    { memberCopyAvailable: undefined }, { memberCopyAvailable: "true" }, { staff: true }, { state: "error" },
    { organizationId: "elsewhere" }, { memberUserId: null }, { memberUserId: "other" }, { memberDisplayName: "" },
    { organizationName: null }, { supportAccess: { mode: "steward" } }, { hrContacts: null },
  ])("never exports a missing or mismatched capability: %j", async (overrides) => {
    const model = workspace(overrides);
    expect(supportCopyAction(model, actor, "hr", "en")).toBeNull();
    await expect(render(model, "rights")).rejects.toThrow();
  });

  it("rejects a held staff hat, a missing hat or a different viewer even with member data", async () => {
    for (const change of [{ selectedHat: "steward" }, { selectedHat: undefined }, { userId: null }, { userId: "other" }]) {
      const reader = { ...actor, ...change };
      expect(supportCopyAction(workspace({}, reader), reader, "rights", "en")).toBeNull();
      await expect(supportCopyPdf(workspace(), reader, "hr", "en")).rejects.toThrow();
    }
  });

  it("includes only dates and fields of proven self-authored contacts, ordered stably by instant", async () => {
    const model = workspace({ hrContacts: [
      contact, { ...contact, id: "next", purpose: "Empate", note: "", followUpOn: null },
      { ...contact, id: "first", occurredAt: "2026-08-20T15:00:00+02:00", purpose: "Primero" },
      ...[false, null, undefined, "true", 1].map((writtenByMe, i) => ({
        ...contact, id: String(i + 10), occurredAt: "2020-01-01T00:00:00Z", purpose: "Hidden", writtenByMe,
      })),
      { ...contact, memberUserId: "other", note: "Other" }, { ...contact, memberUserId: null, note: "Missing" },
    ] });
    const [page] = await pages(render(model, "hr", "es"));
    expect(page).toContain("Mis contactos con Recursos Humanos");
    expect(page).toContain("Creado por Ana Díaz el 1 sept 2026 a las 7:00 p. m. PDT");
    expect(page).toMatch(/Primero[\s\S]+Vacación[\s\S]+Empate/u);
    expect(page).toContain("Teléfono");
    expect(page).toContain("Seguimiento pendiente");
    expect(page).toContain("Un día");
    expect(page).toContain("Fecha de seguimiento: 2 sept 2026");
    expect(page).not.toMatch(/Hidden|2020|Other|Missing|Línea|self|alert/u);
    expect(model.hrContacts[0].purpose).toBe("Vacación");
  });

  it("repeats maker, zone and page numbers and wraps long notes without dropping text", async () => {
    const model = workspace({ emergencyChecklists: [
      { ...checklist, notes: "Private", memberUserId: null },
      { ...checklist, notes: "Wrong", memberUserId: "other" },
      { ...checklist, notes: "   " },
      { ...checklist, status: "alerted", alertedAt: "2023-01-01", notes: checklist.notes + "\n" + "W".repeat(3950) + "雪" },
      { ...checklist, id: "3", scenario: "disciplinary_meeting", notes: "First", updatedAt: "2026-08-20T12:00:00Z" },
    ] });
    const result = await pages(render(model, "rights"));
    expect(result.length).toBeGreaterThan(1);
    result.forEach((page, i) => {
      expect(page).toContain("Tamarack");
      expect(page).toContain("My emergency notes");
      expect(page).toContain("Made by Ana Díaz on Sep 1, 2026 at 7:00 PM PDT");
      expect(page).toContain(`Page ${i + 1}/${result.length}`);
      expect(page).not.toMatch(/Private|Wrong|2023|Vacación|alerted/u);
    });
    const text = result.join("");
    expect(text).toMatch(/First[\s\S]+Checklist updated[\s\S]+Línea[\s\S]+Segunda/u);
    expect(text.match(/W{2,}/gu).join("")).toHaveLength(3950);
    expect(text).toContain("/ActualText");
    expect(text).toContain("[U+96EA]");
    expect((await pages(render(model, "rights", "es")))[0]).toContain("Lista actualizada");
  });

  it("distinguishes empty from a bad date and never offers a partial file", async () => {
    const model = workspace({ emergencyChecklists: [{ ...checklist, notes: " " }] });
    expect(supportCopyAction(model, actor, "rights", "en").reason).toBe("You have no saved notes to copy.");
    await expect(render(model, "rights")).rejects.toThrow();
    await expect(render(workspace({ hrContacts: [contact, { ...contact, occurredAt: null }] }), "hr")).rejects.toThrow();
    const unknown = workspace();
    unknown.hrContacts[0].disposition = "unknown";
    await expect(render(unknown, "hr")).rejects.toThrow("Unknown copy field");
    expect(supportCopyAction(model, actor, "mentorship", "en")).toBeNull();
  });
});
