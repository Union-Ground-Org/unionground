// #16618: a settlement, a restriction, a deadline's outcome and the Grievance
// coordinator were saved over what a colleague had set after the page was read,
// without a word; an older page could even lift a restriction that was new.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadCaseworkCase, setCaseworkDeadlineStatus, setCaseworkRestriction } from "../src/lib/caseworkApi.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { saveMayHaveLanded } from "../src/lib/lostReply.js";
import { ASSIGN_LEAVE_UNCHANGED, assignMemberCase } from "../src/lib/memberApi.js";
import { rpcErrorKeyStrict } from "../src/lib/rpcErrorText.js";
import { changedSave, changedSaveDetail, nothingSent } from "../src/lib/versionedRpc.js";

vi.mock("../src/lib/sensitiveContentApi.js", async (original) => ({ ...(await original()), sensitiveContentRpc: async () => ({ data: { reports: [], nextCursor: null }, error: null }) }));

const REASON = "The worker's supervisor is related to a Steward";
const AT = { first: "2026-12-30T19:00:00.123456+00:00", second: "2026-12-30T19:05:00.654321+00:00" };
const missingForm = { data: null, error: { code: "PGRST202", message: "no such function" }, status: 404 };
const newerInDatabase = (details) => ({ data: null, error: { code: "PT409", message: "changed", details }, status: 409 });

// A database with one stored row, and the answers of the save in order.
function database(stored, ...answers) {
  const rpc = vi.fn(async (name) => {
    if (name === "get_case_settlement") return { data: stored, error: null };
    return answers.length ? answers.shift() : { data: stored, error: null };
  });
  const from = vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: stored, error: null }) }) }) }));
  return { rpc, from, auth: { getSession: async () => ({ data: { session: { access_token: "t" } }, error: null }) }, saves: () => rpc.mock.calls.filter(([name]) => name !== "get_case_settlement") };
}

// PostgREST answers for a case its row rules hide: .single() with 406 PGRST116, .maybeSingle()
// with null. Each read of the case takes the next reason; null is a hidden case.
function hidingDatabase(reasons) {
  const left = [...reasons];
  const next = () => {
    const reason = left.length > 1 ? left.shift() : left[0];
    return reason === null ? null : { ...restricted(reason, AT.first), organization_id: "o", chapter_id: "ch", title: "Issue", step: "Intake", status: "active" };
  };
  const from = (table) => {
    const answers = {
      then: (done, failed) => Promise.resolve({ data: [], error: null, status: 200 }).then(done, failed),
      single: async () => { const row = table === "member_cases" ? next() : null; return row ? { data: row, error: null, status: 200 } : { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }, status: 406 }; },
      maybeSingle: async () => ({ data: table === "member_cases" ? next() : null, error: null, status: 200 }),
    };
    const query = new Proxy(answers, { get: (own, name) => (name in own ? own[name] : () => query) });
    return query;
  };
  return { from, rpc: vi.fn(async () => ({ data: null, error: null })), auth: { getSession: async () => ({ data: { session: { access_token: "t", user: { id: "u" } } }, error: null }) } };
}

const restricted = (reason, at) => ({ id: "c", is_restricted: true, restriction_reason: reason, restricted_at: at });
const standard = { id: "c", is_restricted: false, restriction_reason: null, restricted_at: null };
const deadline = (fields = {}) => ({ id: "d", status: "active", due_at: "2027-01-08T22:00:00+00:00", updated_at: AT.first, ...fields });
const settled = (terms, updatedAt) => ({ caseId: "c", settledOn: "2026-12-01", outcomeTypes: ["reinstatement"], backPayCents: null, otherMoneyCents: null, terms, documentId: null, updatedAt });
const people = { stewardId: ASSIGN_LEAVE_UNCHANGED, coordinatorId: "ana", expectedStewardId: "sam", expectedCoordinatorId: null };

// Each save: what is stored, how it is saved from a page that showed `shown`, and
// the version that goes along.
const SAVES = [
  ["lifting a restriction", restricted(REASON, AT.second), (db, shown) => setCaseworkRestriction(db, "c", false, "", shown), restricted("The first reason", AT.first), { p_expected_restricted_at: AT.second }, "case_restriction_changed", "casework_set_restriction"],
  ["restricting an issue", standard, (db, shown) => setCaseworkRestriction(db, "c", true, "Asked for privacy", shown), restricted(REASON, AT.first), { p_expected_restricted_at: null }, "case_restriction_changed", "casework_set_restriction"],
  ["marking a deadline met", deadline({ status: "extended", due_at: "2027-01-22T22:00:00+00:00", updated_at: AT.second }), (db, shown) => setCaseworkDeadlineStatus(db, "d", "met", shown), deadline(), { p_expected_status: "extended", p_expected_due_at: "2027-01-22T22:00:00+00:00" }, "case_deadline_changed", "casework_set_deadline_status"],
];

describe.each(SAVES)("%s", (_what, stored, save, older, version, detail, name) => {
  const answer = name === "save_case_settlement" ? { data: settled("Reinstated.", AT.second), error: null } : { data: stored, error: null };

  it("is not sent over what a colleague set since, and the refusal names nobody", async () => {
    const db = database(stored);
    const refusal = await save(db, older).then(() => null, (error) => error);
    expect(changedSaveDetail(refusal)).toBe(detail);
    expect(db.saves()).toHaveLength(0);
    expect(JSON.stringify({ ...refusal, message: refusal.message })).not.toMatch(/supervisor|warning removed|2027/);
    expect(rpcErrorKeyStrict(refusal, "")).toBe(`rpcError.${detail}`);
  });

  it("names what was compared, as the database wrote it, and leaves nothing undefined", async () => {
    const db = database(stored, answer);
    await save(db, stored);
    expect(db.saves()).toEqual([[name, expect.objectContaining(version)]]);
    // JSON drops an undefined value, and the call then fits the first form, which compares nothing.
    expect(Object.values(db.saves()[0][1])).not.toContain(undefined);
  });

  it("is not sent when the read before it gets no answer, and is no save that may have landed", async () => {
    const lost = new TypeError("Failed to fetch");
    const db = database(stored);
    db.from.mockImplementation(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { throw lost; } }) }) }));
    db.rpc.mockRejectedValue(lost);
    const failure = await save(db, stored).then(() => null, (error) => error);
    expect(failure).toMatchObject({ nothingSent: true });
    expect(saveMayHaveLanded(failure)).toBe(false);
    expect(db.saves()).toHaveLength(0);
  });

  it("is refused by the database when it changes in between, and not sent again", async () => {
    const db = database(stored, newerInDatabase(detail));
    const refusal = await save(db, stored).then(() => null, (error) => error);
    expect(changedSaveDetail(refusal)).toBe(detail);
    expect(db.saves()).toHaveLength(1);
  });

  it("still saves on a database that does not know the version yet", async () => {
    const db = database(stored, missingForm, answer);
    await save(db, stored);
    expect(db.saves()).toHaveLength(2);
    for (const key of Object.keys(version)) expect(db.saves()[1][1]).not.toHaveProperty(key);
  });
});

describe("a deadline Union Ground itself changed", () => {
  const window = (fields) => deadline({ kind: "filing", label: "NJ filing window: Labor retaliation", ...fields });
  const automatic = window({ status: "waived", reminder_at: null, reminder_disposition: "expired" });
  const byAPerson = window({ status: "waived", reminder_at: null, reminder_disposition: null });

  it.each(["active", "extended"])("is marked over the missed the sweep set, from a page that showed it %s", async (status) => {
    for (const outcome of ["met", "waived"]) {
      const db = database(deadline({ status: "missed", updated_at: AT.second }));
      await setCaseworkDeadlineStatus(db, "d", outcome, deadline({ status }));
      expect(db.saves()[0][1]).toEqual({ p_deadline_id: "d", p_status: outcome, p_expected_status: status, p_expected_due_at: "2027-01-08T22:00:00+00:00" });
    }
  });

  it("is refused when it is missed with another date, or open again after it was shown missed", async () => {
    for (const [now, shown] of [[deadline({ status: "missed", due_at: "2027-01-05T22:00:00+00:00" }), deadline()], [deadline(), deadline({ status: "missed" })], [deadline({ status: "missed" }), deadline({ status: "met" })]]) {
      const db = database(now);
      const refusal = await setCaseworkDeadlineStatus(db, "d", "waived", shown).then(() => null, (error) => error);
      expect(changedSaveDetail(refusal)).toBe("case_deadline_changed");
      expect(db.saves()).toHaveLength(0);
    }
  });

  it("keeps its own waiver from becoming a person's decision, unless the page showed it", async () => {
    for (const shown of [window(), { ...automatic, due_at: "2027-01-05T22:00:00+00:00" }]) {
      const db = database(automatic);
      const refusal = await setCaseworkDeadlineStatus(db, "d", "waived", shown).then(() => null, (error) => error);
      expect(changedSaveDetail(refusal)).toBe("case_deadline_changed");
      expect(db.saves()).toHaveLength(0);
    }
    const kept = database(automatic);
    await setCaseworkDeadlineStatus(kept, "d", "waived", automatic);
    expect(kept.saves()[0][1]).toMatchObject({ p_status: "waived", p_expected_status: "waived" });
    // A person waived it meanwhile: the same outcome, which the save itself answers as stored.
    const same = database(byAPerson);
    await setCaseworkDeadlineStatus(same, "d", "waived", window());
    expect(same.saves()).toHaveLength(1);
  });
});

it("goes on when a colleague stored the same words again: nothing the page shows is newer", async () => {
  const db = database(restricted(REASON, AT.second));
  await setCaseworkRestriction(db, "c", false, "", restricted(REASON, AT.first));
  expect(db.saves()[0][1]).toMatchObject({ p_restricted: false, p_expected_restricted_at: AT.second });
});

describe("the campaign lead of an issue", () => {
  it("goes out with the one the form showed, and without it on an older database", async () => {
    const db = database({}, missingForm, { data: {}, error: null });
    await assignMemberCase(db, "c", people);
    expect(db.saves()[0][1]).toMatchObject({ p_coordinator: "ana", p_expected_steward_id: "sam", p_expected_coordinator_id: null });
    expect(db.saves()[1][1]).toEqual({ p_case_id: "c", p_steward: ASSIGN_LEAVE_UNCHANGED, p_coordinator: "ana" });
  });
  it("is not compared when only the committee member changes, nor for several cases at once", async () => {
    const db = database({});
    await assignMemberCase(db, "c", { ...people, stewardId: "eve", coordinatorId: ASSIGN_LEAVE_UNCHANGED });
    await assignMemberCase(db, "c", { stewardId: ASSIGN_LEAVE_UNCHANGED, coordinatorId: "ana" });
    for (const [, args] of db.saves()) expect(args).not.toHaveProperty("p_expected_coordinator_id");
  });
});

const scope = { id: "c", organization_id: "o", chapter_id: "ch", step: "Intake", status: "active" };
const caseWith = (row, deadlines = []) => ({ scope: { ...scope, ...row, id: "c" }, strength: [], deadlines, checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [] });
const WORDS = {
  en: { access: "Access", steps: "Steps", open: "Restrict access to this issue", restrict: "Restrict issue", lift: "Remove restriction", replace: "Save this reason in place of the saved one", met: "Mark met",
    gone: "This issue is no longer available to you. Nothing was saved just now.", unchecked: "We could not check what is saved now, so nothing was sent. Try again.", discard: "Discard changes",
    restriction: /^Somebody else changed who can see this issue, or the saved reason, after you opened it\./, deadline: /^Somebody else changed this deadline after you opened it\./,
    settlement: /^Somebody else changed this settlement after you opened it/, edit: "Record settlement", save: "Save settlement", again: "Try again", above: /stands above/, terms: /^Terms/ },
  es: { access: "Acceso", steps: "Pasos", open: "Restringir el acceso a este asunto", restrict: "Restringir asunto", lift: "Quitar restricción", replace: "Guardar este motivo en lugar del guardado", met: "Marcar cumplido",
    gone: "Este asunto ya no está disponible para ti. No se guardó nada ahora.", unchecked: "No pudimos comprobar lo que está guardado ahora, así que no se envió nada. Inténtalo de nuevo.", discard: "Descartar los cambios",
    restriction: /^Otra persona cambió quién puede ver este asunto, o el motivo guardado, después de que lo abriste\./, deadline: /^Otra persona cambió este plazo después de que lo abriste\./,
    settlement: /^Otra persona cambió este acuerdo después de que lo abriste/, edit: "Registrar acuerdo", save: "Guardar acuerdo", again: "Intentar de nuevo", above: /^.*Arriba está/, terms: /^Términos/ },
};

// Typed words are kept by the app, for every form of a page.
function App({ lang, children }) {
  const keeper = useKeeper("one");
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
function panel(lang, api) {
  const onNotice = vi.fn();
  render(<App lang={lang}><CaseworkOperationsPanel caseId="c" api={api} onNotice={onNotice} onChanged={vi.fn(async () => {})} /></App>);
  return onNotice;
}
const tab = async (name) => fireEvent.click(await screen.findByRole("tab", { name }));

describe.each(["en", "es"])("what the person sees (%s)", (lang) => {
  const w = WORDS[lang];

  it("lifts nothing a colleague set since, shows the new reason, and lifts it on a new press", async () => {
    let now = restricted("The first reason", AT.first);
    const api = {
      loadCaseworkCase: vi.fn(async () => caseWith(now)),
      setCaseRestriction: vi.fn().mockRejectedValueOnce(changedSave("case_restriction_changed")).mockResolvedValue({}),
    };
    const onNotice = panel(lang, api);
    await tab(w.access);
    now = restricted(REASON, AT.second);
    fireEvent.click(await screen.findByRole("button", { name: w.lift }));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(w.restriction)));
    expect(screen.getByText(REASON)).toBeVisible();
    expect(api.setCaseRestriction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: w.lift }));
    await waitFor(() => expect(api.setCaseRestriction).toHaveBeenCalledTimes(2));
    expect(api.setCaseRestriction.mock.calls.map(([, , , shown]) => shown.restriction_reason)).toEqual(["The first reason", REASON]);
  });

  it("keeps a typed reason beside the colleague's, and saves it only on a new press", async () => {
    let now = standard;
    const api = {
      loadCaseworkCase: vi.fn(async () => caseWith(now)),
      setCaseRestriction: vi.fn().mockRejectedValueOnce(changedSave("case_restriction_changed")).mockResolvedValue({}),
    };
    const onNotice = panel(lang, api);
    await tab(w.access);
    fireEvent.click(await screen.findByRole("button", { name: w.open }));
    const submit = await screen.findByRole("button", { name: w.restrict });
    fireEvent.change(submit.closest("form").querySelector("[name=reason]"), { target: { value: "Asked for privacy" } });
    now = restricted(REASON, AT.second);
    fireEvent.click(submit);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(w.restriction)));
    expect(await screen.findByText("Asked for privacy")).toBeVisible();
    expect(screen.getByText(REASON)).toBeVisible();
    expect(api.setCaseRestriction).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: w.replace }));
    await waitFor(() => expect(api.setCaseRestriction).toHaveBeenLastCalledWith("c", true, "Asked for privacy", expect.objectContaining({ restriction_reason: REASON })));
    await waitFor(() => expect(screen.queryByText("Asked for privacy")).toBeNull());
  });

  it("closes no deadline that moved meanwhile, and shows the new date first", async () => {
    let now = { ...deadline(), label: "Appeal", kind: "appeal", extensions: [], casework_deadline_extensions: [] };
    const api = {
      loadCaseworkCase: vi.fn(async () => caseWith(standard, [now])),
      setDeadlineStatus: vi.fn().mockRejectedValueOnce(changedSave("case_deadline_changed")).mockResolvedValue({}),
    };
    const onNotice = panel(lang, api);
    await tab(w.steps);
    const button = await screen.findByRole("button", { name: w.met });
    now = { ...now, status: "extended", due_at: "2027-01-22T22:00:00+00:00", updated_at: AT.second };
    fireEvent.click(button);
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(expect.stringMatching(w.deadline)));
    expect(document.body.textContent).toMatch(/22/);
    fireEvent.click(screen.getByRole("button", { name: w.met }));
    await waitFor(() => expect(api.setDeadlineStatus).toHaveBeenCalledTimes(2));
    expect(api.setDeadlineStatus.mock.calls.map(([, , shown]) => shown.status)).toEqual(["active", "extended"]);
  });

  // The real save and the real reading of the case, from a database whose row rules hide it.
  it.each([
    ["before the press", [REASON, null]],
    ["between the read before the save and the reload", [REASON, "Asked for privacy", null]],
  ])("says only that the case is no longer available when it was hidden %s", async (_when, reasons) => {
    const db = hidingDatabase(reasons);
    const onNotice = panel(lang, { loadCaseworkCase: (id) => loadCaseworkCase(db, id), setCaseRestriction: (...args) => setCaseworkRestriction(db, ...args) });
    await tab(w.access);
    fireEvent.click(await screen.findByRole("button", { name: w.lift }));
    // Neither the reason nor that somebody changed something, and the panel closes.
    await waitFor(() => expect(onNotice.mock.calls).toEqual([[w.gone]]));
    expect(document.body).not.toHaveTextContent(/supervisor|privacy/);
    expect(screen.queryByRole("button", { name: w.lift })).toBeNull();
    expect(db.rpc.mock.calls.map(([name]) => name)).not.toContain("casework_set_restriction");
  });

  it.each([
    ["got no answer", () => new TypeError("Failed to fetch")],
    ["met a busy database", () => Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" })],
    ["took too long", () => Object.assign(new Error("The operation timed out"), { name: "TimeoutError" })],
  ])("says that nothing was sent when the read before the save %s", async (_what, failure) => {
    const api = { loadCaseworkCase: vi.fn(async () => caseWith(restricted(REASON, AT.first))), setCaseRestriction: vi.fn().mockRejectedValue(nothingSent(failure())) };
    const onNotice = panel(lang, api);
    await tab(w.access);
    fireEvent.click(await screen.findByRole("button", { name: w.lift }));
    await waitFor(() => expect(onNotice.mock.calls).toEqual([[w.unchecked]]));
  });

  it("discards no typed reason while its own save is on its way, and still has it when that fails", async () => {
    let now = standard, fail = () => {};
    const api = {
      loadCaseworkCase: vi.fn(async () => caseWith(now)),
      setCaseRestriction: vi.fn().mockRejectedValueOnce(changedSave("case_restriction_changed")).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; })),
    };
    const onNotice = panel(lang, api);
    await tab(w.access);
    fireEvent.click(await screen.findByRole("button", { name: w.open }));
    const submit = await screen.findByRole("button", { name: w.restrict });
    fireEvent.change(submit.closest("form").querySelector("[name=reason]"), { target: { value: "Asked for privacy" } });
    now = restricted(REASON, AT.second);
    fireEvent.click(submit);
    fireEvent.click(await screen.findByRole("button", { name: w.replace }));
    await waitFor(() => expect(api.setCaseRestriction).toHaveBeenCalledTimes(2));
    const discard = screen.getByRole("button", { name: w.discard });
    expect(discard).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(discard);
    fail(new TypeError("Failed to fetch"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Asked for privacy")).toBeVisible();
    await waitFor(() => expect(discard).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(discard);
    await waitFor(() => expect(screen.queryByText("Asked for privacy")).toBeNull());
  });
});
