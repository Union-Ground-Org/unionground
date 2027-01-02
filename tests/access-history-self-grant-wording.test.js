import { describe, expect, it } from "vitest";
import { normalizeAccessEvent } from "../src/features/accessHistory/event.js";
import { presentAccessHistory } from "../src/features/accessHistory/presenters.js";

// BUG-UG-HOME-AND-TOP-BAR-CALL-OFFICERS-MEMBER-20261006: a role change
// the caller made themselves reads as their own action, not "Renata gave you".
const base = { organizationId: "org", subjectUserId: "me", actorRole: "staff", actorLabel: "Renata", entityType: "role_grant", occurredAt: "2026-10-06T23:00:00Z" };

describe("self role-change wording in access history", () => {
  it("keeps the self flag only when the feed says exactly true", () => {
    expect(normalizeAccessEvent({ ...base, id: "a", action: "granted_role", actorIsSelf: true }).actorIsSelf).toBe(true);
    for (const value of [false, "true", 1, undefined, null]) {
      expect(normalizeAccessEvent({ ...base, id: "b", action: "granted_role", actorIsSelf: value }).actorIsSelf).toBe(false);
    }
  });

  it.each([
    ["en", "You gave yourself a staff role", "You removed a staff role from your own account", "Renata gave you a staff role"],
    ["es", "Te diste un rol de personal", "Te retiraste un rol de personal de tu cuenta", "Renata te dio un rol de personal"],
  ])("words self grants and revocations as the reader's own action in %s", (lang, granted, revoked, staff) => {
    const labels = presentAccessHistory({
      ok: true,
      events: [
        { ...base, id: "g", action: "granted_role", actorIsSelf: true },
        { ...base, id: "r", action: "revoked_role", actorIsSelf: true },
        { ...base, id: "s", action: "granted_role", actorIsSelf: false },
      ],
    }, lang).events.map((event) => event.label);
    expect(labels).toEqual([granted, revoked, staff]);
  });

  // #15796: an entry that says which role, place and region names them.
  it.each([
    ["en", ["Renata gave you the Committee member role in Alder", "You ended your own Admin role in Alder", "Renata gave you North to cover as Regional rep in Alder",
      "Renata took a region that no longer exists from what you cover as Regional rep in Alder", "Renata gave you a staff role"]],
    ["es", ["Renata te dio el rol de Miembro del comité en Alder", "Pusiste fin a tu propio rol de Administrador/a en Alder", "Renata te asignó North como Representante regional en Alder",
      "Renata te quitó una región que ya no existe como Representante regional en Alder", "Renata te dio un rol de personal"]],
  ])("names the role, the place and the region in %s", (lang, labels) => {
    const events = [
      { action: "granted_role", role: "steward", place: "Alder" },
      { action: "revoked_role", role: "admin", place: "Alder", actorIsSelf: true },
      { action: "granted_region", role: "regional_rep", place: "Alder", region: "North" },
      { action: "revoked_region", role: "regional_rep", place: "Alder", region: null },
      { action: "granted_role", role: "a_new_role", place: "Alder" },
    ].map((event, at) => normalizeAccessEvent({ ...base, id: String(at), ...event }));
    expect(presentAccessHistory({ ok: true, events }, lang).events.map((event) => event.label)).toEqual(labels);
  });

  it("does not reword a non-role event even when flagged", () => {
    const [event] = presentAccessHistory({ ok: true, events: [{ ...base, id: "v", action: "viewed_profile", actorIsSelf: true }] }).events;
    expect(event.label).toBe("Renata viewed your profile");
  });
});

// #15912: somebody who opened a case without a role in its union is never called
// staff of it; a name stays a name, and an older database changes nothing.
it.each([
  ["en", "Somebody with access viewed your issue", "Rosa viewed your issue", "staff viewed your issue"],
  ["es", "Una persona con acceso vio tu asunto", "Rosa vio tu asunto", "staff vio tu asunto"],
])("names somebody who only had access to the case (%s)", (lang, nameless, named, before) => {
  const entry = { ...base, action: "viewed_case", entityType: "case", entityId: "case-1", actorRole: "staff" };
  const said = (extra) => presentAccessHistory({ ok: true, events: [normalizeAccessEvent({ ...entry, id: "c", ...extra })] }, lang).events[0].label;
  expect(said({ actorLabel: "staff", byCaseAccess: true })).toBe(nameless);
  expect(said({ actorLabel: "Rosa", byCaseAccess: true })).toBe(named);
  expect(said({ actorLabel: "staff" })).toBe(before);
  expect(normalizeAccessEvent({ ...entry, id: "d", actorLabel: "Rosa", byCaseAccess: "true" }).byCaseAccess).toBe(false);
});
