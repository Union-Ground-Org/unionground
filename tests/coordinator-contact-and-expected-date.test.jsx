// @vitest-environment jsdom
// #15869 (067259): a Grievance coordinator's contact says with whom it was, under a key of its
// own, and a later deadline goes with the day the page showed.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { sharedEditText } from "../src/lib/i18n/sharedFormEdit.js";
import { t as words } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadCoordinatorCase } from "../src/lib/memberApi.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { formatCalendarDay } from "../src/lib/i18n/zonedDates.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 40)); });
const seed = fallbackData.coordinatorDesk, first = seed.cases[0];
const [V0, V1] = ["2026-12-28T12:00:00+00:00", "2026-12-28T12:00:05+00:00"];
const LOST = () => new TypeError("Failed to fetch");
const form = (kind) => document.querySelector(`.gq-detail form[data-kept$=":coordinator${kind}"]`);
const alerts = () => [...document.querySelectorAll(".gq-detail .gq-write [role=alert]")].map((node) => node.textContent);
const CONTACT = { with: "management", type: "meeting", direction: "inbound", contactedAt: "2026-12-23T10:00", summary: "Met about the schedule" };

// `db` is what is stored; `old` answers its contacts as a database without 067259 does.
async function open(lang, db = {}) {
  window.history.replaceState({}, "", "/m/coordinator/cases");
  Object.assign(db, { version: V0, deadline: "2027-02-01", contacts: [], ...db });
  const item = () => ({ ...first, status: "active", deadline: db.deadline, articles: "", updatedAt: db.version, contacts: [],
    loadContacts: async () => db.contacts.map((row) => ({ ...row, requestKey: db.old ? undefined : row.requestKey ?? null, contactedAtValue: row.contactedAt })) });
  const api = {
    loadDesk: vi.fn(async () => ({ ...JSON.parse(JSON.stringify(seed)), cases: [item()] })),
    loadCoordinatorCase: vi.fn(async () => item()),
    readCaseChange: vi.fn(async () => ({ status: "active", deadline: db.deadline, articles: "", updatedAt: db.version })),
    updateCase: vi.fn(async () => ({})), addCaseNote: vi.fn(async () => ({})), logCaseContact: vi.fn(async () => ({})), recordCaseOutcome: vi.fn(async () => ({})),
  };
  function Page() {
    const keeper = useKeeper("coord:org-a:ch-1:coordinator");
    return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={vi.fn()}>
      <CoordinatorView data={{ member: { id: "coord", initials: "JP", chapterId: "ch-1", organizationId: "org-a" } }} api={api} onNotice={vi.fn()} />
    </KeptDraftsProvider></LanguageProvider>;
  }
  render(<Page />);
  fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(item()) }));
  await settle();
  const enter = (kind, values) => { for (const [name, value] of Object.entries(values)) fireEvent.change(form(kind).elements[name], { target: { value } }); };
  const press = async (kind) => { await act(async () => { fireEvent.submit(form(kind)); }); await settle(); };
  return { api, db, enter, press, sent: () => api.logCaseContact.mock.calls.map(([, fields]) => fields) };
}

describe.each(["en", "es"])("with whom a contact was (%s)", (lang) => {
  const say = (key) => words(lang, key);

  it("asks, with nothing chosen beforehand, and sends the answer under a key", async () => {
    const s = await open(lang);
    const party = within(form("Contact")).getByLabelText(say("coordinator.contactWith"));
    expect(party).toHaveValue("");
    expect(party).toBeRequired();
    expect([...party.options].map((option) => option.value)).toEqual(["", "member", "management", "other"]);
    s.enter("Contact", { ...CONTACT, with: "" }); await s.press("Contact");
    expect(alerts()).toEqual([say("coordinator.contactWithMissing")]);
    expect(s.api.logCaseContact).not.toHaveBeenCalled();
    s.enter("Contact", { with: "management" }); await s.press("Contact");
    expect(s.sent()).toEqual([{ with: "management", type: "meeting", direction: "inbound", summary: "Met about the schedule", contactedAt: expect.any(String), requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    expect(form("Contact").elements.with).toHaveValue("");
  });

  it("does not send an internal contact with the worker, and says why", async () => {
    const s = await open(lang);
    s.enter("Contact", { ...CONTACT, with: "member", direction: "internal" }); await s.press("Contact");
    expect(alerts()).toEqual([say("coordinator.contactInternalWithMember")]);
    expect(s.api.logCaseContact).not.toHaveBeenCalled();
    expect(form("Contact").elements.summary).toHaveValue("Met about the schedule");
    s.enter("Contact", { with: "other" }); await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledOnce();
  });

  it("sends the same contact again under the same key, and a changed one under another", async () => {
    const s = await open(lang);
    s.api.logCaseContact.mockRejectedValue(LOST());
    s.enter("Contact", CONTACT); await s.press("Contact"); await s.press("Contact");
    const keys = () => s.sent().map((one) => one.requestKey);
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).toBe(keys()[0]);
    for (const change of [{ summary: "Met again" }, { contactedAt: "2026-12-23T11:00" }, { with: "other" }]) { s.enter("Contact", change); await s.press("Contact"); }
    expect(new Set(keys()).size).toBe(4);
    // Back to the first words: that contact again, with its own key.
    s.enter("Contact", CONTACT); await s.press("Contact");
    expect(keys().at(-1)).toBe(keys()[0]);
  });

  // Safari 14 to 15.3, Chrome 87 to 91 and Firefox 78 to 94 have no crypto.randomUUID (vite.config.mjs).
  it("sends the contact, and again under its key, in a browser without randomUUID", async () => {
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: (bytes) => real.getRandomValues(bytes) });
    try {
      const s = await open(lang);
      s.api.logCaseContact.mockRejectedValue(LOST());
      s.enter("Contact", CONTACT); await s.press("Contact"); await s.press("Contact");
      const keys = s.sent().map((one) => one.requestKey);
      expect(keys).toEqual([expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/), keys[0]]);
      expect(alerts()).toEqual([say("offline.unconfirmed")]);
    } finally { vi.unstubAllGlobals(); }
    expect(globalThis.crypto).toBe(real);
  });

  it("says that it was practice when the shared demo's database refuses it", async () => {
    const s = await open(lang);
    s.api.logCaseContact.mockRejectedValueOnce(new MemberApiError("Log coordinator case contact", { code: "42501", message: "practice", hint: "shared-demo-practice-only" }));
    s.enter("Contact", CONTACT); await s.press("Contact");
    expect(alerts()).toEqual([say("rpcError.sharedDemoPracticeOnly")]);
    expect(form("Contact").elements.summary).toHaveValue("Met about the schedule");
  });

  it("does not take a contact with somebody else for the one that was lost", async () => {
    const s = await open(lang);
    s.api.logCaseContact.mockImplementationOnce(async (_id, fields) => { s.db.contacts.push({ id: "k1", ...fields }); throw LOST(); });
    s.enter("Contact", CONTACT); await s.press("Contact");
    expect(within(form("Contact")).getByRole("status")).toHaveTextContent(say("coordinator.writeSaved"));
    s.api.logCaseContact.mockImplementationOnce(async () => { throw LOST(); });
    s.enter("Contact", { ...CONTACT, with: "other" }); await s.press("Contact");
    expect(alerts()).toEqual([say("offline.unconfirmed")]);
    await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledTimes(3);
  });

  // As on the phones: the same words can be another entry.
  it.each([["an installed app logged without a key", { requestKey: null }], ["another person logged at the same time", { requestKey: "their-key", recordedBy: "ada" }], ["this person logged before it at the same time", { requestKey: "my-first-key", recordedBy: "coord" }], ["this person logged with somebody else at the same time", { requestKey: "my-first-key", recordedBy: "coord", with: "other" }]])("does not take an entry with the same words that %s for the lost one", async (_what, theirs) => {
    const s = await open(lang);
    s.api.logCaseContact.mockRejectedValue(LOST());
    s.enter("Contact", CONTACT); await s.press("Contact");
    s.db.contacts.push({ id: "k0", ...s.sent()[0], ...theirs });
    await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledTimes(2);
    expect(alerts()).toEqual([say("offline.unconfirmed")]);
    expect(form("Contact").elements.summary).toHaveValue("Met about the schedule");
    // Its own entry, found by its key: saved, and not sent a third time.
    s.db.contacts.push({ id: "k1", ...s.sent()[0] });
    await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledTimes(2);
    expect(within(form("Contact")).getByRole("status")).toHaveTextContent(say("coordinator.writeSaved"));
  });

  it("finds a lost contact in a database that keeps no keys", async () => {
    const s = await open(lang, { old: true });
    s.api.logCaseContact.mockImplementationOnce(async (_id, fields) => { s.db.contacts.push({ id: "k1", ...fields }); throw LOST(); });
    s.enter("Contact", CONTACT); await s.press("Contact");
    expect(within(form("Contact")).getByRole("status")).toHaveTextContent(say("coordinator.writeSaved"));
    expect(s.api.logCaseContact).toHaveBeenCalledOnce();
  });
});

describe.each(["en", "es"])("a later deadline and the day the page showed (%s)", (lang) => {
  const edit = (key, vars) => sharedEditText(lang, key, vars);
  const moved = () => new MemberApiError("Update coordinator case", { code: "PT409", message: "case deadline changed" }, 409);

  it.each([["had a deadline", "2027-02-01"], ["had none", ""]])("shows a colleague's day and keeps the typed words when the case %s", async (_what, before) => {
    const s = await open(lang, { deadline: before });
    s.api.updateCase.mockImplementationOnce(async () => { Object.assign(s.db, { deadline: "2027-02-15", version: V1 }); throw moved(); });
    s.enter("Change", { deadline: "2027-03-01", reason: "Extension agreed" }); await s.press("Change");
    expect(s.api.updateCase.mock.calls).toEqual([[first.id, { deadline: "2027-03-01", reason: "Extension agreed", expectedUpdatedAt: V0, deadlineSeen: before }]]);
    expect(alerts()).toContain(edit("changed"));
    expect(form("Change")).toHaveTextContent(formatCalendarDay("2027-02-15", lang));
    expect(form("Change").elements.deadline).toHaveValue("2027-03-01");
    expect(form("Change").elements.reason).toHaveValue("Extension agreed");
    // Pressed before that could be read, nothing goes out, and the reason stays above the button.
    await s.press("Change");
    expect(s.api.updateCase).toHaveBeenCalledOnce();
    expect(alerts()).toContain(edit("changed"));
    // Seen now: the next press replaces that day.
    const now = performance.now.bind(performance), clock = vi.spyOn(performance, "now").mockImplementation(() => now() + 1001);
    await s.press("Change");
    clock.mockRestore();
    expect(s.api.updateCase).toHaveBeenLastCalledWith(first.id, { deadline: "2027-03-01", reason: "Extension agreed", expectedUpdatedAt: V1, deadlineSeen: "2027-02-15" });
  });

  it("sends nothing when the deadline is not changed, and asks first for an earlier one", async () => {
    const s = await open(lang);
    s.enter("Change", { reason: "Right words" }); await s.press("Change");
    expect(s.api.updateCase.mock.calls).toEqual([]);
    s.enter("Change", { deadline: "2027-01-12", reason: "Typed wrong" }); await s.press("Change");
    expect(s.api.updateCase).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: words(lang, "caseCorrection.earlierConfirm", { to: formatCalendarDay("2027-01-12", lang) }) }));
    await settle();
    expect(s.api.updateCase).toHaveBeenLastCalledWith(first.id, { deadline: "2027-01-12", reason: "Typed wrong", expectedUpdatedAt: V0, deadlineFrom: "2027-02-01" });
  });
});

// The contacts of a case, read with and without the column 067259 brings.
describe("the contact log of an issue", () => {
  const stored = { id: "k1", case_id: "case-1", contact_type: "phone", direction: "outbound", summary: "Called HR", contacted_at: "2026-12-23T15:00:00Z", created_at: "2026-12-23T15:00:00Z" };
  function client(answer) {
    const asked = [];
    const row = { id: "case-1", user_id: "m1", reference: "GR-1", status: "active" };
    const chain = (table) => {
      let columns = "";
      const node = new Proxy(function () {}, { get: (_t, name) => {
        if (name === "then") {
          const rows = Promise.resolve(table === "member_case_contacts" ? (asked.push(columns), answer(columns)) : { data: table === "member_cases" ? row : [], error: null });
          return rows.then.bind(rows);
        }
        return (...args) => { if (name === "select") columns = args[0]; return node; };
      } });
      return node;
    };
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    return { asked, api: { from: chain, rpc, auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } };
  }
  const WITH = "id,case_id,contact_type,direction,summary,contacted_at,created_at,log_operation_id";
  const WITHOUT = "id,case_id,contact_type,direction,summary,contacted_at,created_at";
  const contacts = async (api) => { return (await loadCoordinatorCase(api, "case-1", "en")).loadContacts(); };

  it("asks for the key of each contact", async () => {
    const { api, asked } = client(() => ({ data: [{ ...stored, log_operation_id: "k9" }], error: null }));
    expect((await contacts(api))[0]).toMatchObject({ id: "k1", requestKey: "k9" });
    expect(asked).toEqual([WITH]);
  });

  it("asks again without it where the column is missing, and only then", async () => {
    const old = client((columns) => (columns === WITH ? { data: null, error: { code: "42703", message: "column does not exist" } } : { data: [stored], error: null }));
    const [row] = await contacts(old.api);
    expect(row).toMatchObject({ id: "k1", summary: "Called HR" });
    expect(row.requestKey).toBeUndefined();
    expect(old.asked).toEqual([WITH, WITHOUT]);
    const lost = client(() => ({ data: null, error: { code: "42501", message: "permission denied" } }));
    await expect(contacts(lost.api)).rejects.toBeTruthy();
    expect(lost.asked).toEqual([WITH]);
  });
});
