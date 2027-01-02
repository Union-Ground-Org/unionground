// @vitest-environment jsdom
// #16739: the case tools of a Grievance coordinator after an answer was lost. The page never
// says "not saved" of an entry that may be stored, looks before it sends the entry again, and
// says what became of a press right above the button that was pressed.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { earlierNoteKey } from "../src/features/caseNotes/unansweredNote.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { coordinatorOutcomeT } from "../src/lib/i18n/coordinatorOutcome.js";
import { sharedEditText } from "../src/lib/i18n/sharedFormEdit.js";
import { t as words } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { sharedEditKeptText } from "../src/lib/useSharedFormEdit.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 40)); });
const seed = fallbackData.coordinatorDesk, first = seed.cases[0];
const [V0, V1, V2] = ["00", "05", "09"].map((second) => `2026-12-28T12:00:${second}+00:00`);
const ME = "coord";
const LOST = () => new TypeError("Failed to fetch");
const refusal = (more = {}) => new MemberApiError("Issue", { code: "P0002", message: "case not found", ...more });
const form = (kind) => document.querySelector(`.gq-detail form[data-kept$=":coordinator${kind}"]`);
const tools = () => document.querySelector(".gq-detail .gq-write");
const alerts = () => [...tools().querySelectorAll("[role=alert]")].map((node) => node.textContent);
const outcomeRow = (kind, summary, at, recordedBy = ME) => ({ kind, summary, recordedBy, recordedAtValue: at, updatedAtValue: at });

// `db` is what is stored. `eager`: a case that carries its contact log as it was loaded.
async function open(lang, db, { mentions = false, eager = false } = {}) {
  // A closed case is not in the queue: it opens from its own address.
  window.history.replaceState({}, "", `/m/coordinator/cases${db.status === "resolved" ? `?case=${first.id}` : ""}`);
  Object.assign(db, { status: "active", version: V0, deadline: "2027-02-01", articles: "Art. 2", contacts: [], outcome: null, ...db });
  const readContacts = async () => { if (db.noContacts) throw db.noContacts; return db.contacts.map((row) => ({ ...row })); };
  const readOutcome = async () => { await db.outcomeWaits; if (db.noOutcome) throw LOST(); return db.outcome && { ...db.outcome }; };
  const item = (live = !eager) => ({ ...first, subjectUserId: "member-ana", status: db.status, deadline: db.deadline, articles: db.articles, updatedAt: db.version, contacts: [],
    ...(live ? { loadContacts: readContacts } : {}), loadOutcome: () => readOutcome() });
  const api = {
    loadDesk: vi.fn(async () => ({ ...JSON.parse(JSON.stringify(seed)), cases: db.status === "active" ? [item()] : [] })),
    recordAccess: vi.fn(async () => ({ ok: true })),
    loadCoordinatorCase: vi.fn(async () => (db.gone ? null : item(true))),
    readCaseChange: vi.fn(async () => { if (db.noChange) throw db.noChange; return db.away ? null : { status: db.status, deadline: db.deadline, articles: db.articles, updatedAt: db.version }; }),
    updateCase: vi.fn(async () => ({})), addCaseNote: vi.fn(async () => ({})), logCaseContact: vi.fn(async () => ({})), recordCaseOutcome: vi.fn(async () => ({})),
    ...(mentions ? { addCaseNoteWithMentions: vi.fn(async () => ({})), loadMentionCandidates: vi.fn(async () => [{ userId: "u1", fullName: "Ana Ruiz" }]) } : {}),
  };
  const onNotice = vi.fn();
  const actor = { userId: ME, selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
  function Page({ now = lang }) {
    const keeper = useKeeper("coord:org-a:ch-1:coordinator");
    return <LanguageProvider lang={now}><KeptDraftsProvider keeper={keeper} onNotice={onNotice}>
      <CoordinatorView data={{ member: { id: ME, initials: "JP", chapterId: "ch-1", organizationId: "org-a" } }} api={api} accessActor={actor} onNotice={onNotice} />
    </KeptDraftsProvider></LanguageProvider>;
  }
  const { rerender } = render(<Page />);
  if (db.status === "active") fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(item()) }));
  await settle();
  const enter = (kind, values) => { for (const [name, value] of Object.entries(values)) fireEvent.change(form(kind).elements[name], { target: { value } }); };
  const press = async (kind) => {
    const box = form(kind).querySelector("input[type=checkbox]");
    if (box && !box.checked) fireEvent.click(box);
    await act(async () => { fireEvent.submit(form(kind)); });
    await settle();
  };
  return { api, onNotice, enter, press, speak: async (now) => { rerender(<Page now={now} />); await settle(); } };
}
// The line stands in the form that was pressed, before its button, and nowhere else.
function inPlace(kind) {
  const lines = [...tools().querySelectorAll(".gq-write__error, .gq-write__saved")];
  const button = form(kind).querySelector("button[type=submit]");
  return lines.length > 0 && lines.every((line) => form(kind).contains(line) && Boolean(line.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING));
}

describe.each(["en", "es"])("the case tools after a lost answer (%s)", (lang) => {
  const say = (key) => words(lang, key);
  const edit = (key) => sharedEditText(lang, key);
  const outcomeSays = (key) => coordinatorOutcomeT(lang, `coordinatorOutcome.${key}`);
  const notSaved = [say("coordinator.writeFailed"), edit("noCaseChange"), edit("unchecked"), edit("changed"), edit("gone")];
  const neverDenied = () => { for (const line of alerts()) expect(notSaved).not.toContain(line); };
  // #16739: an outcome closes the case, so its lost answer can come back as a new status.
  describe("an outcome without an answer", () => {
    const outcome = { outcome: "settled", summary: "Back pay restored" };
    const changedByOther = (name) => sharedEditKeptText(lang, [name], () => say(name === "status" ? "coordinator.factStatus" : "cases.contractArticles"));

    it("is not called somebody else's change of the status, and a real one still is", async () => {
      const db = {}, s = await open(lang, db);
      s.api.recordCaseOutcome.mockImplementationOnce(async () => { Object.assign(db, { status: "resolved", version: V1, articles: "Art. 9", deadline: "2027-04-01", outcome: outcomeRow("settled", outcome.summary, V1) }); throw LOST(); });
      s.enter("Outcome", outcome); await s.press("Outcome");
      s.enter("Change", { deadline: "2027-03-01", reason: "Corrected" }); await s.press("Change");
      // A colleague's deadline stops this save, so the form says what else is new.
      expect(s.api.updateCase).not.toHaveBeenCalled();
      expect(tools().textContent).not.toContain(changedByOther("status"));
      expect(tools().textContent).toContain(changedByOther("articles"));
    });

    it("leaves Saved to the reopening of the case, also when nobody has to be told", async () => {
      const db = { status: "resolved" }, s = await open(lang, db);
      s.api.recordCaseOutcome.mockImplementationOnce(async () => { throw LOST(); });
      s.enter("Outcome", outcome); await s.press("Outcome");
      s.api.updateCase.mockImplementationOnce(async () => { Object.assign(db, { status: "active", version: V1 }); return { status: "active", told: [] }; });
      s.enter("Change", { status: "active", reason: "Reopened" }); await s.press("Change");
      expect(s.api.updateCase).toHaveBeenCalledTimes(1);
      expect(screen.getByText(say("coordinator.writeSaved"))).toBeInTheDocument();
      expect(alerts()).toContain(outcomeSays("unconfirmed"));
    });
  });

  it("says that a newer change is still open when only the older of two lost ones has landed", async () => {
    const db = {}, s = await open(lang, db);
    s.api.updateCase.mockRejectedValue(LOST());
    s.enter("Change", { deadline: "2027-03-01", reason: "Corrected" }); await s.press("Change");
    s.enter("Change", { status: "pending" }); await s.press("Change");
    expect(s.api.updateCase).toHaveBeenCalledTimes(2);
    Object.assign(db, { deadline: "2027-03-01", version: V1 });
    // The first press shows the older one as saved now, perhaps by the person's own save.
    s.enter("Change", { status: "active" }); await s.press("Change");
    expect(alerts()).toEqual([edit("unclear")]);
    // A press before that could be read changes nothing, and the line stays.
    await s.press("Change");
    expect(alerts()).toEqual([edit("unclear")]);
    const now = performance.now.bind(performance), clock = vi.spyOn(performance, "now").mockImplementation(() => now() + 1001);
    await s.press("Change");
    clock.mockRestore();
    expect(s.api.updateCase).toHaveBeenCalledTimes(2);
    expect(alerts()).toEqual([edit("caseChangeCheckOther")]);
  });

  const CHANGES = [["the deadline", { deadline: "2027-03-01" }],];

  describe.each(CHANGES)("a change of only %s", (_what, values) => {
    const change = { ...values, reason: "Corrected" };
    async function lose(stored) {
      const db = {}, s = await open(lang, db);
      s.api.updateCase.mockImplementationOnce(async () => { if (stored) Object.assign(db, values, { version: V1 }); throw LOST(); });
      s.enter("Change", change); await s.press("Change");
      expect(alerts()).toEqual([edit("caseReplyLost")]);
      expect(form("Change").elements.reason).toHaveValue("Corrected");
      return { ...s, db };
    }

    it("is not called unsaved, and goes out again only after the case was read", async () => {
      const s = await lose(false);
      s.api.readCaseChange.mockClear();
      s.api.updateCase.mockImplementationOnce(async () => { expect(s.api.readCaseChange).toHaveBeenCalled(); return values; });
      await s.press("Change");
      expect(s.api.updateCase).toHaveBeenCalledTimes(2);
      expect(alerts()).toEqual([]);
      expect(within(form("Change")).getByRole("status")).toHaveTextContent(say("coordinator.writeSaved"));
    });

    it("is not sent again when the case shows it already, on every further press", async () => {
      const s = await lose(true);
      for (let press = 0; press < 2; press += 1) {
        await s.press("Change");
        expect(alerts()).toEqual([edit("caseChangeCheck")]);
      }
      expect(s.api.updateCase).toHaveBeenCalledOnce();
      // The next, different change is a change of its own: refused, it was not saved.
      s.api.updateCase.mockRejectedValueOnce(refusal());
      s.enter("Change", { deadline: "2027-04-01" }); await s.press("Change");
      expect(alerts()).toEqual([say("coordinator.writeFailed")]);
    });

    it.each([["cannot be read", { noChange: LOST() }, "caseReplyLost"], ["is out of reach by now", { away: true }, "caseReplyLost"], ["shows a colleague's value", { deadline: "2027-05-05", articles: "Art. 9", version: V2 }, "unclear"]])("is not denied when the case %s", async (_how, now, key) => {
      const s = await lose(false);
      Object.assign(s.db, now);
      await s.press("Change");
      expect(alerts()).toContain(edit(key));
      neverDenied();
      expect(s.api.updateCase).toHaveBeenCalledOnce();
    });

    // The first save lands after the look and before the second one, which is refused for it.
    it.each([["cannot be read again", true, "caseReplyLost"], ["is read again", false, "unclear"]])("is not denied when the second save meets the first one and the case %s", async (_how, fails, key) => {
      const s = await lose(false);
      s.api.updateCase.mockImplementationOnce(async () => {
        Object.assign(s.db, values, { version: V1 }, fails ? { noChange: LOST() } : {});
        throw new MemberApiError("Update coordinator case", { code: "PT409", message: "case changed" });
      });
      await s.press("Change");
      expect(alerts()).toEqual([edit(key)]);
    });

    it("leaves the doubt with the lost change when a different one is refused", async () => {
      const s = await lose(false), [name] = Object.keys(values);
      s.api.updateCase.mockRejectedValueOnce(refusal());
      s.enter("Change", { [name]: name === "deadline" ? "2027-06-01" : "Art. 11" }); await s.press("Change");
      expect(alerts()).toEqual([say("coordinator.writeFailed")]);
    });

    it("keeps the doubt when the next try is refused, and names the reason it was given", async () => {
      const s = await lose(false);
      s.api.updateCase.mockRejectedValueOnce(refusal());
      await s.press("Change");
      expect(alerts()).toEqual([edit("caseReplyLost")]);
      s.api.updateCase.mockRejectedValueOnce(refusal({ code: "57014", message: "canceling statement due to statement timeout" }));
      await s.press("Change");
      expect(alerts()).toEqual([say("error.serviceBusy"), edit("caseReplyLost")]);
    });
  });

  it("has nothing to doubt about a note that is stored already", () => {
    expect(["", null].map((request) => earlierNoteKey(request, refusal()))).toEqual(["", ""]);
  });

  it("keeps the doubt about a lost deadline when it goes out again beside another status and is refused", async () => {
    const s = await open(lang, {});
    s.api.updateCase.mockRejectedValueOnce(LOST()).mockRejectedValueOnce(refusal());
    s.enter("Change", { deadline: "2027-03-01", status: "pending", reason: "Corrected" }); await s.press("Change");
    s.enter("Change", { status: "resolved" }); await s.press("Change");
    expect(s.api.updateCase.mock.calls[1][1]).toMatchObject({ deadline: "2027-03-01", status: "resolved" });
    expect(alerts()).toEqual([edit("caseReplyLost")]);
  });

  // The page itself asks to choose the other status first: that does not forget the lost save.
  it.each([["the case cannot be read", (s, db) => { db.noChange = LOST(); }, 1], ["the next save is refused", (s) => { s.api.updateCase.mockRejectedValueOnce(refusal()); }, 2]])("keeps the doubt about a deadline that was lost with a status when the status is changed back and %s", async (_what, then, sent) => {
    const db = {}, s = await open(lang, db);
    s.api.updateCase.mockRejectedValueOnce(LOST());
    s.enter("Change", { status: "resolved", deadline: "2027-03-01", reason: "Corrected" }); await s.press("Change");
    expect(alerts()).toEqual([edit("caseReplyLost")]);
    s.enter("Change", { status: "active" });
    then(s, db);
    await s.press("Change");
    expect(s.api.updateCase).toHaveBeenCalledTimes(sent);
    expect(alerts()).toEqual([edit("caseReplyLost")]);
  });

  it("keeps the doubt about each of two lost changes", async () => {
    const s = await open(lang, {});
    s.api.updateCase.mockRejectedValueOnce(LOST()).mockRejectedValueOnce(LOST()).mockRejectedValueOnce(refusal()).mockRejectedValueOnce(refusal());
    s.enter("Change", { deadline: "2027-03-01", reason: "Corrected" }); await s.press("Change");
    s.enter("Change", { deadline: "2027-04-01" }); await s.press("Change");
    s.enter("Change", { deadline: "2027-03-01" }); await s.press("Change");
    expect(alerts()).toEqual([edit("caseReplyLost")]);
    // A third date was never sent before: refused, it was not saved.
    s.enter("Change", { deadline: "2027-05-01" }); await s.press("Change");
    expect(s.api.updateCase).toHaveBeenCalledTimes(4);
    expect(alerts()).toEqual([say("coordinator.writeFailed")]);
  });

  it("does not call a confirmed save unanswered when the next one is refused as older", async () => {
    const db = {}, s = await open(lang, db);
    s.api.updateCase.mockImplementationOnce(async (_id, sent) => { Object.assign(db, { deadline: sent.deadline, version: V1 }); return { deadline: sent.deadline }; });
    // The page has not read its own save yet.
    const older = await s.api.loadDesk();
    s.api.loadDesk.mockImplementation(async () => older);
    s.enter("Change", { deadline: "2027-03-01", reason: "Corrected" }); await s.press("Change");
    expect(within(form("Change")).getByRole("status")).toHaveTextContent(say("coordinator.writeSaved"));
    s.api.updateCase.mockImplementationOnce(async () => {
      Object.assign(db, { articles: "Art. 9", version: V2 });
      throw new MemberApiError("Update coordinator case", { code: "PT409", message: "case changed" });
    });
    s.enter("Change", { deadline: "2027-04-01", reason: "Corrected again" }); await s.press("Change");
    expect(alerts()).toContain(edit("changed"));
    expect(alerts()).not.toContain(edit("unclear"));
  });

  it("still says that a first change was not saved when it is refused", async () => {
    const s = await open(lang, {});
    s.api.updateCase.mockRejectedValueOnce(refusal());
    s.enter("Change", { deadline: "2027-03-01", reason: "Corrected" }); await s.press("Change");
    expect(alerts()).toEqual([say("coordinator.writeFailed")]);
  });

  const CONTACT = { with: "management", type: "meeting", direction: "inbound", contactedAt: "2026-12-23T10:00", summary: "Met the manager" };
  const arrive = (s, db) => { const [, sent] = s.api.logCaseContact.mock.calls[0]; db.contacts.push({ id: "k1", ...sent, contactedAtValue: sent.contactedAt }); };
  async function loseContact(how) {
    const db = {}, s = await open(lang, db, how);
    s.api.logCaseContact.mockRejectedValueOnce(LOST());
    s.enter("Contact", CONTACT); await s.press("Contact");
    expect(alerts()).toEqual([say("offline.unconfirmed")]);
    return { ...s, db };
  }

  it.each([["the contact itself is refused", "send"], ["the look for it is refused", "look"]])("does not call a contact unsaved when its first answer was lost and %s", async (_what, where) => {
    const s = await loseContact();
    if (where === "send") s.api.logCaseContact.mockRejectedValueOnce(refusal());
    else s.db.noContacts = refusal({ code: "PGRST303", message: "JWT expired" });
    await s.press("Contact");
    expect(alerts()).toEqual([say("offline.unconfirmed")]);
    expect(form("Contact").elements.summary).toHaveValue("Met the manager");
    // Found later, it is saved, once.
    s.db.noContacts = null;
    arrive(s, s.db);
    const sent = s.api.logCaseContact.mock.calls.length;
    await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledTimes(sent);
    expect(within(form("Contact")).getByRole("status")).toHaveTextContent(say("coordinator.writeSaved"));
  });

  it("says that another contact was not saved when that one is refused", async () => {
    const s = await loseContact();
    s.api.logCaseContact.mockRejectedValueOnce(refusal());
    s.enter("Contact", { summary: "Called the worker" }); await s.press("Contact");
    expect(alerts()).toEqual([say("coordinator.writeFailed")]);
  });

  it("does not doubt another contact that was never sent", async () => {
    const s = await loseContact();
    s.db.noContacts = LOST();
    s.enter("Contact", { summary: "Called the worker" }); await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledOnce();
    expect(alerts()).toEqual([say("coordinator.writeFailed")]);
    // A refused look keeps its own reason.
    s.db.noContacts = refusal({ code: "42501", hint: "shared-demo-practice-only" });
    await s.press("Contact");
    expect(alerts()).toEqual([say("rpcError.sharedDemoPracticeOnly")]);
    s.db.noContacts = null;
    s.api.logCaseContact.mockRejectedValueOnce(refusal());
    await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledTimes(2);
    expect(alerts()).toEqual([say("coordinator.writeFailed")]);
  });

  // The real call says whether it went out without its key; then a second save can store it twice.
  it.each([["", false, false], [" with mentions", true, false], [", sent without its key", false, true], [" with mentions, sent without its key", true, true]])("does not call a note%s unsaved when its first answer was lost and the next try is refused", async (_what, mentions, keyless) => {
    const s = await open(lang, {}, { mentions }), send = mentions ? s.api.addCaseNoteWithMentions : s.api.addCaseNote;
    const lost = say(keyless ? "caseNotes.stewardUnconfirmed" : "caseNotes.stewardSendAgain");
    const write = async (words) => { fireEvent.change(form("Note").querySelector("textarea"), { target: { value: words } }); };
    const press = async () => { await act(async () => { fireEvent.submit(form("Note")); }); await settle(); };
    send.mockRejectedValueOnce(Object.assign(LOST(), { keyless })).mockRejectedValueOnce(Object.assign(refusal(), { keyless: false }))
      .mockRejectedValueOnce(Object.assign(refusal({ code: "42501", message: "practice", hint: "shared-demo-practice-only" }), { keyless: false }));
    await write("Asked for the roster"); await press();
    expect(alerts()).toEqual([lost]);
    await press();
    expect(alerts()).toEqual([lost]);
    await press();
    expect(alerts()).toEqual([say("rpcError.sharedDemoPracticeOnly"), lost]);
    // Other words are a note of their own: refused, it was not saved.
    send.mockRejectedValueOnce(Object.assign(refusal(), { keyless: false }));
    await write("Asked for the schedule"); await press();
    expect(alerts()).toEqual([say(mentions ? "caseMentions.failed" : "coordinator.writeFailed")]);
  });

  describe.each([["plain", false], ["with mentions", true]])("a note %s", (_kind, mentions) => {
    async function start() {
      const s = await open(lang, {}, { mentions }), send = mentions ? s.api.addCaseNoteWithMentions : s.api.addCaseNote;
      const press = async (words) => {
        fireEvent.change(form("Note").querySelector("textarea"), { target: { value: words } });
        await act(async () => { fireEvent.submit(form("Note")); }); await settle();
      };
      return { send, press, keys: () => send.mock.calls.map((sent) => sent.at(-1)) };
    }
    const lost = (keyless) => Object.assign(LOST(), { keyless });

    it("never promises one copy after a try went out without its key", async () => {
      const { send, press } = await start();
      send.mockRejectedValueOnce(lost(true)).mockRejectedValueOnce(lost(false)).mockRejectedValueOnce(lost(false));
      for (let turn = 0; turn < 3; turn += 1) {
        await press("Asked for the roster");
        expect(alerts()).toEqual([say("caseNotes.stewardUnconfirmed")]);
      }
    });

    it.each([["refused", false], ["saved", true]])("goes out under its first key again after other words were %s in between", async (_how, saved) => {
      const { send, press, keys } = await start();
      send.mockRejectedValueOnce(lost(false));
      await press("Asked for the roster");
      if (!saved) send.mockRejectedValueOnce(Object.assign(refusal(), { keyless: false }));
      await press("Asked for the schedule");
      send.mockRejectedValueOnce(Object.assign(refusal(), { keyless: false }));
      await press("Asked for the roster");
      const [first, other, again] = keys();
      expect(first).toBeTruthy();
      expect([other === first, again === first]).toEqual([false, true]);
      // Refused now, but the first try may be stored.
      expect(alerts()).toEqual([say("caseNotes.stewardSendAgain")]);
      // Once it is confirmed, the same words are a new note.
      await press("Asked for the roster"); await press("Asked for the roster");
      expect(keys()[3]).toBe(first);
      expect(keys()[4]).not.toBe(first);
    });

    // An empty box is not kept when the case is left. What it sent still counts.
    it.each([["another note was saved", true], ["its words were taken out", false]])("goes out under its first key after the case was left with an empty box because %s", async (_how, another) => {
      const { send, press, keys } = await start();
      send.mockRejectedValueOnce(lost(false));
      await press("Asked for the roster");
      if (another) await press("Asked for the schedule");
      else fireEvent.change(form("Note").querySelector("textarea"), { target: { value: "" } });
      const row = () => document.querySelector(".case-list__open");
      fireEvent.click(row()); await settle();
      expect(form("Note")).toBeNull();
      fireEvent.click(row()); await settle();
      expect(form("Note").querySelector("textarea")).toHaveValue("");
      await press("Asked for the roster");
      expect(keys().at(-1)).toBe(keys()[0]);
      // Confirmed now: entered once more it is a new note.
      await press("Asked for the roster");
      expect(keys().at(-1)).not.toBe(keys()[0]);
    });
  });

  it("looks for a lost contact in the case as it is now, not in the log it was loaded with", async () => {
    const s = await loseContact({ eager: true });
    arrive(s, s.db);
    await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledOnce();
    expect(alerts()).toEqual([]);
    expect(within(form("Contact")).getByRole("status")).toHaveTextContent(say("coordinator.writeSaved"));
  });

  it.each([["cannot be read", { noContacts: LOST() }], ["is not found", { gone: true }]])("sends no second contact while such a case %s", async (_what, now) => {
    const s = await loseContact({ eager: true });
    Object.assign(s.db, now);
    await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledOnce();
    expect(alerts()).toEqual([say("offline.unconfirmed")]);
    Object.assign(s.db, { noContacts: null, gone: false });
    await s.press("Contact");
    expect(s.api.logCaseContact).toHaveBeenCalledTimes(2);
  });

  it.each([["the same words as the stored outcome", "Paid"], ["other words than the stored outcome", "Paid in full"]])("sends an outcome again that was not stored, with %s", async (_what, summary) => {
    const db = { status: "resolved", outcome: outcomeRow("settled", "Paid", V0, "ada") }, s = await open(lang, db);
    s.api.recordCaseOutcome.mockRejectedValueOnce(LOST());
    s.enter("Outcome", { outcome: "settled", summary }); await s.press("Outcome");
    expect(alerts()).toEqual([outcomeSays("unconfirmed")]);
    s.api.recordCaseOutcome.mockImplementationOnce(async (caseId, sent) => ({ caseId, outcome: sent.outcome, summary: sent.summary }));
    await s.press("Outcome");
    expect(s.api.recordCaseOutcome.mock.calls.map(([, sent]) => [sent.summary, sent.expectedUpdatedAt])).toEqual([[summary, V0], [summary, V0]]);
    expect(alerts()).toEqual([]);
  });

  it("sends an outcome again for a case that was closed without one", async () => {
    const db = { status: "resolved" }, s = await open(lang, db);
    s.api.recordCaseOutcome.mockRejectedValueOnce(LOST());
    s.enter("Outcome", { outcome: "settled", summary: "Paid" }); await s.press("Outcome");
    expect(alerts()).toEqual([outcomeSays("unconfirmed")]);
    s.api.recordCaseOutcome.mockImplementationOnce(async (caseId, sent) => ({ caseId, outcome: sent.outcome, summary: sent.summary }));
    await s.press("Outcome");
    expect(s.api.recordCaseOutcome.mock.calls.map(([, sent]) => [sent.summary, sent.expectedUpdatedAt])).toEqual([["Paid", V0], ["Paid", V0]]);
    expect(alerts()).toEqual([]);
  });

  // The press reads the outcome itself while the case is still loading it, and only that read fails.
  it.each([["an outcome", outcomeRow("denied", "Words of a colleague", V0, "ada")], ["no outcome", null]])("goes by what the case shows when it shows %s before the press's own read fails", async (_what, outcome) => {
    const panel = Promise.withResolvers(), own = Promise.withResolvers();
    const db = { outcome, outcomeWaits: panel.promise }, s = await open(lang, db);
    s.api.recordCaseOutcome.mockImplementation(async (caseId, sent) => ({ caseId, outcome: sent.outcome, summary: sent.summary }));
    db.outcomeWaits = own.promise;
    s.enter("Outcome", { outcome: "settled", summary: "Paid" }); await s.press("Outcome");
    await act(async () => { panel.resolve(); }); await settle();
    await act(async () => { own.reject(LOST()); }); await settle();
    expect(alerts()).toEqual(outcome ? [outcomeSays("found")] : []);
    expect(s.api.recordCaseOutcome).toHaveBeenCalledTimes(outcome ? 0 : 1);
  });

  it("does not call an outcome unsaved when its first answer was lost and the next try is refused", async () => {
    const s = await open(lang, {});
    s.api.recordCaseOutcome.mockRejectedValueOnce(LOST()).mockRejectedValueOnce(refusal());
    s.enter("Outcome", { outcome: "settled", summary: "Paid" }); await s.press("Outcome"); await s.press("Outcome");
    expect(s.api.recordCaseOutcome).toHaveBeenCalledTimes(2);
    expect(alerts()).toEqual([outcomeSays("unconfirmed")]);
  });

  const retry = () => within(screen.getByRole("region", { name: say("caseHistory.field.outcome") })).getByRole("button", { name: say("app.tryAgain") });
  it.each([["an outcome", outcomeRow("denied", "Words of a colleague", V0, "ada")], ["no outcome", null]])("takes the line that it could not check away once the case shows %s", async (_what, outcome) => {
    const db = { noOutcome: true, outcome }, s = await open(lang, db);
    s.enter("Outcome", { outcome: "settled", summary: "Paid" }); await s.press("Outcome");
    expect(alerts()).toEqual([outcomeSays("unchecked")]);
    db.noOutcome = false;
    await act(async () => { fireEvent.click(retry()); }); await settle();
    expect(alerts()).toEqual([]);
    expect(form("Outcome").elements.summary).toHaveValue("Paid");
    expect(s.api.recordCaseOutcome).not.toHaveBeenCalled();
  });

  it.each([["fails", true], ["shows it", false]])("asks to read a found outcome only when it is on screen: the case was read again meanwhile and that read %s", async (_what, fails) => {
    const db = { noOutcome: true, outcome: outcomeRow("denied", "Words of a colleague", V0, "ada") }, s = await open(lang, db);
    const older = Promise.withResolvers();
    Object.assign(db, { noOutcome: false, outcomeWaits: older.promise });
    s.enter("Outcome", { outcome: "settled", summary: "Paid" }); await s.press("Outcome");
    // The desk reads the case again, here for the other language, while the press still waits for its own read.
    Object.assign(db, { outcomeWaits: null, version: V1 });
    const readNow = db.outcome;
    s.api.loadDesk.mockImplementation(async () => ({ ...JSON.parse(JSON.stringify(seed)), cases: [{ ...first, subjectUserId: "member-ana", status: db.status, updatedAt: V1, contacts: [],
      loadContacts: async () => [], loadOutcome: async () => { if (fails) throw LOST(); return { ...readNow }; } }] }));
    const other = lang === "en" ? "es" : "en";
    await s.speak(other);
    expect(s.api.loadDesk).toHaveBeenCalledTimes(2);
    await act(async () => { older.resolve(); }); await settle();
    expect(s.api.recordCaseOutcome).not.toHaveBeenCalled();
    expect(alerts()).toEqual([coordinatorOutcomeT(other, `coordinatorOutcome.${fails ? "unchecked" : "found"}`)]);
    expect(screen.queryAllByText("Words of a colleague").length > 0).toBe(!fails);
  });

  // Seen for the outcome at 320 px: the line stood about 1,400 px above the pressed button.
  describe("says what became of a press above the button that was pressed", () => {
    const ENTRIES = [
      ["Change", "updateCase", { deadline: "2027-03-01", reason: "Corrected" }], ["Note", "addCaseNote", { note: "Asked for the roster" }], ["Contact", "logCaseContact", CONTACT],
    ];
    it.each(ENTRIES)("%s: refused, then saved", async (kind, call, values) => {
      const s = await open(lang, {});
      s.api[call].mockRejectedValueOnce(refusal());
      s.enter(kind, values); await s.press(kind);
      expect(alerts()).toEqual([say("coordinator.writeFailed")]);
      expect(inPlace(kind)).toBe(true);
      await s.press(kind);
      expect(alerts()).toEqual([]);
      expect(form(kind).querySelector(".gq-write__saved")).toHaveTextContent(say("coordinator.writeSaved"));
      expect(inPlace(kind)).toBe(true);
    });

    it("also when nothing was sent: a cleared deadline and a contact without a time", async () => {
      const s = await open(lang, {});
      s.enter("Change", { deadline: "", reason: "Corrected" }); await s.press("Change");
      expect(alerts()).toEqual([say("caseCorrection.deadlineNotCleared")]);
      expect(inPlace("Change")).toBe(true);
      s.enter("Contact", { ...CONTACT, contactedAt: "" }); await s.press("Contact");
      expect(alerts()).toHaveLength(1);
      expect(inPlace("Contact")).toBe(true);
    });

    it("and for a note with mentions right under its form", async () => {
      const s = await open(lang, {}, { mentions: true });
      // An older refusal of another form stays in that form, never beside this "Saved".
      s.api.logCaseContact.mockRejectedValueOnce(refusal());
      s.enter("Contact", CONTACT); await s.press("Contact");
      expect(alerts()).toEqual([say("coordinator.writeFailed")]);
      const note = form("Note"), box = note.querySelector("textarea");
      fireEvent.change(box, { target: { value: "Asked for the roster" } });
      await act(async () => { fireEvent.submit(note); }); await settle();
      expect(s.api.addCaseNoteWithMentions).toHaveBeenCalledOnce();
      const line = tools().querySelector(".gq-write__saved");
      expect(line).toHaveTextContent(say("coordinator.writeSaved"));
      expect(line.closest(".gq-write__form")).toContainElement(form("Note"));
      expect(alerts()).toEqual([say("coordinator.writeFailed")]);
      expect(form("Contact")).toContainElement(tools().querySelector("[role=alert]"));
      expect(form("Contact")).not.toContainElement(line);
    });
  });
});
