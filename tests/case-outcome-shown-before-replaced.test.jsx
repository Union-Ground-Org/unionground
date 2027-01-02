// @vitest-environment jsdom
// #16058: an outcome that a colleague recorded is never replaced before this person has
// seen it and confirmed again, also when an earlier press of theirs got no answer. Their
// own outcome, stored by that press, is called saved. The page says who recorded it.
// The stand-in keeps the rule of 20261221067245: another version of the case is refused.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { coordinatorOutcomeT, outcomeAuthorText } from "../src/lib/i18n/coordinatorOutcome.js";
import { t as words } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadCoordinatorCase, loadCoordinatorCases } from "../src/lib/memberApi.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 60)); });
const seed = fallbackData.coordinatorDesk, first = seed.cases[0];
const [V0, V1, V2, V3, V4] = ["00", "05", "09", "14", "21"].map((second) => `2026-12-28T12:00:${second}+00:00`);
const ME = "coord", ADA = "ada";
const form = () => document.querySelector(".gq-write__form--outcome");
const box = () => form().querySelector("input[type=checkbox]");
const alert = () => form().closest(".gq-write").querySelector("[role=alert]")?.textContent;
const row = (kind, summary, recordedBy, at, name) => ({ kind, summary, recordedBy, ...(name ? { recordedByName: name } : {}), recordedAtValue: at, updatedAtValue: at });

// `slow` holds the answer back; `between` is what a colleague does before it arrives.
async function readOutcome(db) {
  db.reads = (db.reads ?? 0) + 1;
  const stored = db.outcome && { ...db.outcome };
  if (db.slow) { await new Promise((done) => setTimeout(done, 80)); db.between?.(); }
  else if (db.unread) throw new TypeError("Failed to fetch");
  return stored;
}

async function open(lang, db, more = {}) {
  window.history.replaceState({}, "", "/m/coordinator/cases");
  const item = () => ({ ...first, subjectUserId: "member-ana", status: db.status, updatedAt: db.version, loadOutcome: () => readOutcome(db) });
  const sent = [];
  const api = {
    loadDesk: vi.fn(async () => ({ ...JSON.parse(JSON.stringify(seed)), cases: db.status === "active" ? [item()] : [] })),
    recordAccess: vi.fn(async () => ({ ok: true })), loadCoordinatorCase: vi.fn(async () => item()),
    readCaseChange: vi.fn(async () => ({ status: db.status, deadline: "", articles: "", updatedAt: db.version })),
    addCaseNote: vi.fn(), logCaseContact: vi.fn(), updateCase: vi.fn(), ...more,
    recordCaseOutcome: vi.fn(async (caseId, fields) => {
      sent.push(fields);
      const press = sent.length === 1 ? db.first : null;
      if (press === "lost before it is stored") throw new TypeError("Failed to fetch");
      if (fields.expectedUpdatedAt !== db.version) throw new MemberApiError("Record coordinator case outcome", { code: "PT409", message: "case changed" });
      const at = sent.length === 1 ? V1 : V4;
      Object.assign(db, { status: "resolved", version: at, outcome: row(fields.outcome, fields.summary, ME, at) });
      if (press === "stored, answer lost") throw new TypeError("Failed to fetch");
      return { caseId, outcome: fields.outcome, summary: fields.summary, told: [] };
    }),
  };
  const onNotice = vi.fn(), actor = { userId: ME, selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
  function Page() {
    const keeper = useKeeper("coord:org-a:ch-1:coordinator");
    return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper} onNotice={onNotice}>
      <CoordinatorView data={{ member: { id: ME, initials: "JP", chapterId: "ch-1", organizationId: "org-a" } }} api={api} accessActor={actor} onNotice={onNotice} />
    </KeptDraftsProvider></LanguageProvider>;
  }
  render(<Page />);
  fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(item()) }));
  await settle();
  const enter = (summary) => { fireEvent.change(form().elements.summary, { target: { value: summary } }); if (!box().checked) fireEvent.click(box()); };
  const press = async () => { await act(async () => { fireEvent.submit(form()); }); await settle(); };
  const openFromNotice = async () => { await act(async () => { onNotice.mock.calls.at(-1)[1].run(); }); await settle(); };
  return { api, sent, onNotice, enter, press, openFromNotice };
}

describe.each(["en", "es"])("an outcome after a press without an answer (%s)", (lang) => {
  const closed = words(lang, "coordinator.closedCaseSaved", { reference: first.reference });
  const refused = coordinatorOutcomeT(lang, "coordinatorOutcome.notSavedThisTime", { reference: first.reference });
  const theirs = (db, status = "resolved", version = V2) => Object.assign(db, { status, version, outcome: row("denied", "Words of a colleague", ADA, V2, "Ada Reyes") });
  // The press without an answer may have been stored and then replaced: the page cannot know, so it never denies it.
  const presses = ["lost before it is stored", "stored, answer lost"];

  it.each(presses.flatMap((first) => [[first, "the same words", "My words"], [first, "corrected words", "My words, corrected"]]))("shows a colleague's outcome before it is replaced (first press %s), with %s", async (press, _what, again) => {
    const db = { status: "active", version: V0, outcome: null, first: press }, s = await open(lang, db);
    s.enter("My words"); await s.press();
    expect(alert()).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
    theirs(db);
    s.enter(again); await s.press();
    // Nothing was sent, nothing is called saved, and the way to the case is offered.
    expect(s.sent).toHaveLength(1);
    expect(db.outcome).toMatchObject({ kind: "denied", recordedBy: ADA });
    expect(s.onNotice.mock.calls.map(([text]) => text)).toEqual([refused]);
    await s.openFromNotice();
    const panel = screen.getByText("Words of a colleague").closest(".gq-panel");
    expect(panel).toHaveTextContent(outcomeAuthorText(lang, { recordedBy: ADA, recordedByName: "Ada Reyes" }, ME));
    expect([form().elements.summary.value, box().checked]).toEqual([again, false]);
    // A new, clear press replaces the one that was shown.
    fireEvent.click(box()); await s.press();
    expect(s.sent.at(-1)).toMatchObject({ summary: again, expectedUpdatedAt: V2 });
    expect(db.outcome).toMatchObject({ summary: again, recordedBy: ME });
  });

  it.each(presses)("shows it also on a case that a colleague closed and opened again, and never denies the earlier press (%s)", async (press) => {
    const db = { status: "active", version: V0, outcome: null, first: press }, s = await open(lang, db);
    s.enter("My words"); await s.press();
    theirs(db, "active", V3);
    s.enter("My words"); await s.press();
    expect(s.sent).toHaveLength(1);
    expect(alert()).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
    expect(screen.queryByText(coordinatorOutcomeT(lang, "coordinatorOutcome.changed"))).toBeNull();
    expect(screen.getByText("Words of a colleague")).toBeInTheDocument();
    expect([form().elements.summary.value, box().checked]).toEqual(["My words", false]);
    fireEvent.click(box()); await s.press();
    expect(s.sent.at(-1)).toMatchObject({ summary: "My words", expectedUpdatedAt: V3 });
  });

  it("asks again while the newer case could not be read, and sends nothing for the older one", async () => {
    const db = { status: "active", version: V0, outcome: null, first: "lost before it is stored" }, s = await open(lang, db);
    s.enter("My words"); await s.press();
    theirs(db, "active", V3);
    s.api.loadDesk.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    s.enter("My words"); await s.press();
    expect(screen.queryByText("Words of a colleague")).toBeNull();
    s.enter("My words"); await s.press();
    expect(s.sent).toHaveLength(1);
    expect(screen.getByText("Words of a colleague")).toBeInTheDocument();
    s.enter("My words"); await s.press();
    expect(s.sent.at(-1)).toMatchObject({ expectedUpdatedAt: V3 });
  });

  const unread = (db = {}) => open(lang, { status: "active", version: V3, outcome: null, unread: true, ...db });
  it("reads the stored outcome on the press when the panel could not, and sends when there is none", async () => {
    const db = { status: "active", version: V3, outcome: null, unread: true }, s = await open(lang, db);
    db.unread = false;
    s.enter("My words"); await s.press();
    expect(s.sent.map(({ summary, expectedUpdatedAt }) => [summary, expectedUpdatedAt])).toEqual([["My words", V3]]);
    expect(s.onNotice.mock.calls[0][0]).toContain(closed);
  });

  it("sends nothing when that read fails too, keeps the words and says that they can try again", async () => {
    const s = await unread();
    for (let press = 0; press < 2; press += 1) {
      s.enter("My words"); await s.press();
      expect(s.sent).toEqual([]);
      expect(alert()).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unchecked"));
      expect(form().elements.summary.value).toBe("My words");
    }
  });

  const answered = () => act(async () => { await new Promise((done) => setTimeout(done, 300)); });
  it("reads once and sends once when the button is pressed again while that read runs", async () => {
    const db = { status: "active", version: V3, outcome: null, unread: true }, s = await open(lang, db);
    Object.assign(db, { unread: false, slow: true, reads: 0 });
    s.enter("My words");
    await act(async () => { fireEvent.submit(form()); fireEvent.submit(form()); });
    await act(async () => { fireEvent.submit(form()); });
    const [reads, during] = [db.reads, s.sent.length];
    await answered();
    expect([reads, during, s.sent.length]).toEqual([1, 0, 1]);
  });

  it("does not replace an outcome that a colleague records between that read and the save", async () => {
    const db = { status: "active", version: V1, outcome: null, unread: true }, s = await open(lang, db);
    Object.assign(db, { unread: false, slow: true, between: () => { db.between = null; theirs(db); } });
    s.enter("My words"); await s.press(); await answered(); await settle();
    // The save names the version the page showed, so the database refuses it.
    expect(s.sent.map(({ expectedUpdatedAt }) => expectedUpdatedAt)).toEqual([V1]);
    expect(db.outcome.recordedBy).toBe(ADA);
    expect(s.onNotice.mock.calls.at(-1)[0]).toBe(refused);
  });

  // Seen at 320 and 1280 px: the line at the top of the case tools stood a whole screen above the button.
  const inPlace = () => { const said = form().querySelector("[role=alert]"), button = form().querySelector("button[type=submit]"); return Boolean(said && said.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING); };
  it.each([["it could not check", { unread: true }, null], ["the answer was lost", { first: "lost before it is stored" }, null], ["the save was refused", {}, "refused"]])("says it in the form, above the pressed button, when %s", async (_what, how, press) => {
    const s = await open(lang, { status: "active", version: V3, outcome: null, ...how });
    if (press) s.api.recordCaseOutcome.mockRejectedValueOnce(new MemberApiError("Record coordinator case outcome", { code: "42501", message: "case unavailable" }));
    s.enter("My words"); await s.press();
    expect(inPlace()).toBe(true);
    expect(form().closest(".gq-write").querySelectorAll("[role=alert]")).toHaveLength(1);
  });

  // Two refusals of the other forms are said before anything is sent.
  it.each([["coordinatorChange", "deadline", "caseCorrection.deadlineNotCleared"], ["coordinatorContact", "contactedAt", null]])("leaves the refusal of another form out of the outcome form after an outcome press (%s)", async (name, field, key) => {
    const s = await open(lang, { status: "active", version: V3, outcome: null, unread: true });
    s.enter("My words"); await s.press();
    expect(inPlace()).toBe(true);
    const tools = form().closest(".gq-write"), other = tools.querySelector(`form[data-kept$=":${name}"]`);
    fireEvent.change(other.elements[field], { target: { value: "" } });
    await act(async () => { fireEvent.submit(other); }); await settle();
    const said = [...tools.querySelectorAll("[role=alert]")];
    expect(said).toHaveLength(1);
    expect(form().contains(said[0])).toBe(false);
    if (key) expect(said[0]).toHaveTextContent(words(lang, key));
    expect(s.sent).toEqual([]);
  });

  it("keeps the outcome's own line in its form when a note with mentions is saved after it, and says that at the top", async () => {
    const s = await open(lang, { status: "active", version: V3, outcome: null }, { addCaseNoteWithMentions: vi.fn(async () => ({})), loadMentionCandidates: vi.fn(async () => [{ userId: "u1", fullName: "Ana Ruiz" }]) });
    s.api.recordCaseOutcome.mockRejectedValueOnce(new MemberApiError("Record coordinator case outcome", { code: "42501", message: "case unavailable" }));
    s.enter("My words"); await s.press();
    const tools = form().closest(".gq-write"), note = tools.querySelector('[data-kept$=":coordinatorNote"]');
    fireEvent.change(note.querySelector("textarea"), { target: { value: "A fictional note" } });
    await act(async () => { fireEvent.submit(note); }); await settle();
    expect(s.api.addCaseNoteWithMentions).toHaveBeenCalledOnce();
    const saved = tools.querySelector(".gq-write__saved");
    expect(saved).toHaveTextContent(words(lang, "coordinator.writeSaved"));
    expect([form().contains(saved), inPlace()]).toEqual([false, true]);
  });

  it("shows an earlier outcome that this read finds, and replaces it only after a new confirmation", async () => {
    const db = theirs({ unread: true }, "active", V3), s = await open(lang, db);
    expect(screen.queryByText("Words of a colleague")).toBeNull();
    db.unread = false;
    s.enter("My words"); await s.press();
    expect(s.sent).toEqual([]);
    expect(alert()).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.found"));
    // In the case, and once more in the form, where the person has just pressed.
    const shown = screen.getAllByText("Words of a colleague").map((node) => node.closest(".gq-panel"));
    expect(shown.map((node) => form().contains(node))).toEqual([false, true]);
    for (const node of shown) expect(node).toHaveTextContent(outcomeAuthorText(lang, { recordedBy: ADA, recordedByName: "Ada Reyes" }, ME));
    expect([form().elements.summary.value, box().checked]).toEqual(["My words", false]);
    // Shown once, it counts as shown, also when the connection goes again.
    db.unread = true;
    fireEvent.click(box()); await s.press();
    expect(s.sent.map(({ expectedUpdatedAt }) => expectedUpdatedAt)).toEqual([V3]);
  });

  it("keeps a colleague's outcome while the opened case could not show it", async () => {
    const db = { status: "active", version: V0, outcome: null, first: "lost before it is stored" }, s = await open(lang, db);
    s.enter("My words"); await s.press();
    theirs(db);
    s.enter("My words"); await s.press();
    db.unread = true;
    await s.openFromNotice();
    fireEvent.click(box()); await s.press();
    expect([s.sent.length, db.outcome.recordedBy, alert()]).toEqual([1, ADA, coordinatorOutcomeT(lang, "coordinatorOutcome.unchecked")]);
    db.unread = false;
    s.enter("My words"); await s.press();
    expect([s.sent.length, alert()]).toEqual([1, coordinatorOutcomeT(lang, "coordinatorOutcome.found")]);
    expect(within(form()).getByText("Words of a colleague")).toBeInTheDocument();
  });

  it("calls the person's own outcome saved when the first press had stored it, and sends nothing twice", async () => {
    const db = { status: "active", version: V0, outcome: null, first: "stored, answer lost" }, s = await open(lang, db);
    s.enter("My words"); await s.press();
    expect(alert()).toBe(coordinatorOutcomeT(lang, "coordinatorOutcome.unconfirmed"));
    if (!box().checked) fireEvent.click(box());
    await s.press();
    expect(s.sent).toHaveLength(1);
    expect(s.onNotice).toHaveBeenCalledOnce();
    expect(s.onNotice.mock.calls[0][0]).toContain(closed);
    await s.openFromNotice();
    expect(form().elements.summary.value).toBe("");
    expect(screen.getByText("My words").closest(".gq-panel")).toHaveTextContent(outcomeAuthorText(lang, { recordedBy: ME }, ME));
  });

  it("replaces the person's own stored outcome with corrected words", async () => {
    const db = { status: "active", version: V0, outcome: null, first: "stored, answer lost" }, s = await open(lang, db);
    s.enter("My words"); await s.press();
    s.enter("My words, corrected"); await s.press();
    expect(s.sent.map(({ summary, expectedUpdatedAt }) => [summary, expectedUpdatedAt])).toEqual([["My words", V0], ["My words, corrected", V1]]);
    expect(db.outcome.summary).toBe("My words, corrected");
  });
});

describe("who recorded an outcome", () => {
  it("names the person, the reader, or the role when the name may not be read, and nobody when no one is stored", () => {
    const text = (outcome) => ["en", "es"].map((lang) => outcomeAuthorText(lang, outcome, ME));
    expect(text({ recordedBy: ADA, recordedByName: "Ada Reyes" })).toEqual(["Recorded by Ada Reyes", "Registrado por Ada Reyes"]);
    expect(text({ recordedBy: ME, recordedByName: "Jo Park" })).toEqual(["Recorded by you", "Registrado por ti"]);
    expect(text({ recordedBy: ADA })).toEqual(["Recorded by another campaign lead", "Registrado por otra persona con el rol de líder de campaña"]);
    expect(text({ recordedBy: null })).toEqual(["", ""]);
    expect(outcomeAuthorText("en", { recordedBy: null }, null)).toBe("");
  });

  // The desk reads one case with its details later, and a page of cases with them at once.
  it.each([["one issue", "Ada Reyes"], ["one issue", null], ["a page of issues", "Ada Reyes"], ["a page of issues", null], ["one issue", null, true], ["a page of issues", null, true]])("reads who recorded it last, and when, for %s (name: %s, read lost: %s)", async (how, name, lost = false) => {
    const caseRow = { id: "c1", user_id: "m1", reference: "G-1", title: "Pay", chapter_id: "ch", organization_id: "org", status: "active", step: "intake", case_type: "Pay", updated_at: V2 };
    const outcome = { case_id: "c1", outcome: "settled", summary: "Paid", recorded_by: ADA, recorded_at: V0, updated_at: V1 };
    const columns = {};
    const client = {
      rpc: async (rpc) => ({ data: rpc === "list_coordinator_cases" ? [caseRow] : [], error: null }),
      from(table) {
        const query = {
          select(list) { columns[table] = list; return query; }, eq: () => query, order: () => query,
          in(_column, ids) {
            if (table === "member_profiles" && ids.includes(ADA) && lost) return Promise.reject(new TypeError("Failed to fetch"));
            if (table === "member_profiles") return Promise.resolve(ids.includes(ADA) ? { data: name ? [{ id: ADA, full_name: name, initials: "AR" }] : [], error: name ? null : { message: "denied" } } : { data: [{ id: "m1", full_name: "Ana Lee", initials: "AL" }], error: null });
            return table === "chapters" ? Promise.resolve({ data: [], error: null }) : query;
          },
          range: async () => ({ data: table === "member_case_outcomes" ? [outcome] : [], error: null }),
          maybeSingle: async () => ({ data: caseRow, error: null }),
          then: (done) => Promise.resolve({ data: [], error: null }).then(done),
        };
        return query;
      },
    };
    const read = how === "one issue" ? await (await loadCoordinatorCase(client, "c1")).loadOutcome() : (await loadCoordinatorCases(client, {})).cases[0].outcome;
    expect(columns.member_case_outcomes).toContain("recorded_by");
    expect(read).toMatchObject({ kind: "settled", summary: "Paid", recordedBy: ADA, updatedAtValue: V1 });
    expect(read.recordedByName || null).toBe(name);
  });

  it("shows the time of the last recording, not of the first", async () => {
    await open("en", { status: "active", version: V2, outcome: { ...row("settled", "Paid", ADA, V1, "Ada Reyes"), recordedAtValue: "2026-11-02T15:00:00+00:00" } });
    const panel = screen.getByText("Paid").closest(".gq-panel");
    expect(within(panel).getByText(/Settled · Recorded by Ada Reyes · Dec 28, 2026/)).toBeInTheDocument();
  });
});
