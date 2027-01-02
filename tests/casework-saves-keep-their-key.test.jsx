// BUG-UNIONGROUND-CASEWORK-WRITES-SAY-NOT-SAVED-AND-DUPLICATE-ON-RETRY-20261225 (#15900).
// A casework entry whose answer was lost goes out again under its first key, so the
// database stores it once; the page says that nobody can tell yet, never "not saved".
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import * as casework from "../src/lib/caseworkApi.js";
import { endFormDraftSession } from "../src/lib/formDraftSessions.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(() => { cleanup(); endFormDraftSession(); });

const LOST = { data: null, error: { message: "TypeError: Failed to fetch", code: "" }, status: 0 };
const SAVED = { data: { id: "row-1" }, error: null, status: 200 };
const REFUSED = { data: null, error: { message: "case not found", code: "P0002" }, status: 400 };
const unknown = (name, args) => {
  const signature = Object.keys(args).sort().join(", ");
  return { status: 404, data: null, error: { code: "PGRST202",
    message: `Could not find the function public.${name}(${signature}) in the schema cache`,
    details: `Searched for the function public.${name} with parameters ${signature} or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.` } };
};
const scope = { id: "case-1" };
const deadline = (client, label = "File response") => casework.createCaseworkDeadline(client, scope, { kind: "filing", label, dueAt: "2027-01-15T17:00:00Z" });
const WRITES = [
  ["casework_create_deadline", "p_operation_id", (client) => deadline(client)],
  ["create_my_case_reminder", "p_operation_id", (client) => casework.createCaseworkReminder(client, scope, { title: "Call member", remindAt: "2027-01-15T17:00:00Z" })],
  ["casework_create_alert", "p_operation_id", (client) => casework.createCaseworkAlert(client, scope, { kind: "custom", severity: "info", message: "Look at this" })],
  ["casework_log_management_behavior", "p_operation_id", (client) => casework.logCaseworkManagementBehavior(client, "case-1", { displayName: "Pat", occurredAt: "2026-12-01T14:00:00Z", category: "Other", summary: "Refused a witness" })],
  ["casework_add_management_addendum", "p_operation_id", (client) => casework.addCaseworkManagementAddendum(client, "entry-1", "Date confirmed")],
  ["casework_link_cases", "p_operation_id", (client) => casework.linkCaseworkCases(client, "case-1", "case-2", "related matter")],
  ["casework_score_case", "p_idempotency_key", (client) => casework.scoreCaseworkCase(client, "case-1", { facts: 4 })],
  ["casework_request_deadline_extension", "p_idempotency_key", (client) => casework.requestCaseworkDeadlineExtension(client, "deadline-1", "2027-01-20T17:00:00Z", "Need the records")],
];

describe("a casework entry keeps its key until the server answers", () => {
  it.each(WRITES)("%s", async (name, argument, send) => {
    const rpc = vi.fn().mockResolvedValueOnce(LOST).mockResolvedValue(SAVED);
    await expect(send({ rpc })).rejects.toMatchObject({ keyless: false });
    await expect(send({ rpc })).resolves.toEqual({ id: "row-1" });
    // The same entry written once more, after it was saved, is a new entry.
    await send({ rpc });
    expect(rpc.mock.calls.map(([called]) => called)).toEqual([name, name, name]);
    const [lost, again, later] = rpc.mock.calls.map(([, args]) => args[argument]);
    expect(lost).toMatch(/^[0-9a-f-]{36}$/);
    expect(again).toBe(lost);
    expect(later).not.toBe(lost);
  });

  it("does not doubt an entry whose first try without a key was refused", async () => {
    const refused = vi.fn(async (name, args) => (args.p_operation_id ? unknown(name, args) : REFUSED));
    await expect(deadline({ rpc: refused })).rejects.toMatchObject({ code: "P0002", keyless: false });
  });

  // #16739: a busy database stored nothing either. After a lost first try the doubt stays.
  it("does not doubt an entry whose first try without a key met a busy database", async () => {
    const BUSY = { status: 503, data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } };
    let answer = BUSY;
    const rpc = vi.fn(async (name, args) => (args.p_operation_id ? unknown(name, args) : answer));
    await expect(deadline({ rpc }, "First")).rejects.toMatchObject({ code: "57014", keyless: false });
    answer = LOST;
    await expect(deadline({ rpc }, "Second")).rejects.toMatchObject({ keyless: true });
    answer = BUSY;
    await expect(deadline({ rpc }, "Second")).rejects.toMatchObject({ code: "57014", keyless: true });
  });

  it("gives other words and another sign-in a key of their own, and keeps the key over a refusal", async () => {
    const rpc = vi.fn().mockResolvedValue(LOST);
    const key = () => rpc.mock.calls.at(-1)[1].p_operation_id;
    await deadline({ rpc }).catch(() => {});
    const first = key();
    await deadline({ rpc }, "File appeal").catch(() => {});
    expect(key()).not.toBe(first);
    endFormDraftSession();
    await deadline({ rpc }).catch(() => {});
    const second = key();
    expect(second).not.toBe(first);
    rpc.mockResolvedValueOnce(REFUSED);
    await expect(deadline({ rpc })).rejects.toMatchObject({ code: "P0002" });
    await deadline({ rpc }).catch(() => {});
    expect(key()).toBe(second);
  });

  it.each(WRITES.filter(([, argument]) => argument === "p_operation_id"))("%s goes out without a key only to a database that does not know it", async (name, _argument, send) => {
    const rpc = vi.fn(async (_name, args) => (args.p_operation_id ? unknown(name, args) : SAVED));
    await expect(send({ rpc })).resolves.toEqual({ id: "row-1" });
    const [[, keyed], [, plain], ...more] = rpc.mock.calls;
    expect(more).toEqual([]);
    const { p_operation_id: key, ...rest } = keyed;
    expect(key).toBeTruthy();
    expect(plain).toEqual(rest);
    // An answer lost there can hide a saved entry that a second save would double.
    rpc.mockImplementation(async (_name, args) => (args.p_operation_id ? unknown(name, args) : LOST));
    await expect(send({ rpc })).rejects.toMatchObject({ keyless: true });
    // That stays true when the next try is lost before anybody could answer it,
    // and ends once the entry is saved.
    rpc.mockImplementation(async () => LOST);
    await expect(send({ rpc })).rejects.toMatchObject({ keyless: true });
    rpc.mockImplementation(async () => SAVED);
    await send({ rpc });
    rpc.mockImplementation(async () => LOST);
    await expect(send({ rpc })).rejects.toMatchObject({ keyless: false });
  });

  it.each(WRITES)("%s: a refused try in between does not store the entry twice", async (_name, argument, send) => {
    const rows = new Set();
    let answer = LOST;
    const rpc = vi.fn(async (_called, args) => {
      if (answer.status !== 401) rows.add(args[argument]);
      return answer;
    });
    await expect(send({ rpc })).rejects.toMatchObject({ keyless: false });
    answer = { data: null, error: { message: "JWT expired", code: "PGRST303" }, status: 401 };
    await expect(send({ rpc })).rejects.toMatchObject({ code: "PGRST303" });
    answer = SAVED;
    await send({ rpc });
    expect(rows.size).toBe(1);
  });

  // As the database answers: the row of a key it knows, as it is by now.
  const stored = (status) => {
    const rows = new Map();
    const state = { lost: true, rows };
    state.rpc = vi.fn(async (_name, args) => {
      const key = args.p_operation_id ?? args.p_idempotency_key;
      if (!rows.has(key)) rows.set(key, { id: `row-${rows.size + 1}`, status });
      return state.lost ? LOST : { data: { ...rows.get(key) }, error: null, status: 200 };
    });
    return state;
  };
  const send = (name) => WRITES.find(([called]) => called === name)[2];

  it.each([
    ["a waived deadline", "casework_create_deadline", "active", "waived"],
    ["a met deadline", "casework_create_deadline", "active", "met"],
    ["an acknowledged alert", "casework_create_alert", "open", "acknowledged"],
    ["a resolved alert", "casework_create_alert", "open", "resolved"],
    ["a completed reminder", "create_my_case_reminder", "scheduled", "completed"],
    ["a dismissed reminder", "create_my_case_reminder", "scheduled", "dismissed"],
    ["a denied extension", "casework_request_deadline_extension", "requested", "denied"],
  ])("stores a new entry when the one it gets back is %s", async (_what, name, running, finished) => {
    const state = stored(running);
    await expect(send(name)(state)).rejects.toMatchObject({ keyless: false });
    [...state.rows.values()][0].status = finished;
    state.lost = false;
    await expect(send(name)(state)).resolves.toEqual({ id: "row-2", status: running });
    expect(state.rows.size).toBe(2);
  });

  it("enters a finished entry again only under the sign-in that pressed", async () => {
    const state = stored("active");
    await expect(deadline(state)).rejects.toMatchObject({ keyless: false });
    [...state.rows.values()][0].status = "waived";
    state.lost = false;
    const answer = state.rpc.getMockImplementation();
    state.rpc.mockImplementation(async (...sent) => { const row = await answer(...sent); endFormDraftSession(); return row; });
    await expect(deadline(state)).resolves.toEqual({ id: "row-1", status: "waived" });
    expect(state.rows.size).toBe(1);
  });

  it.each([["was saved", false], ["was sent and its answer lost too", true]])("makes a score the newest again when another one %s", async (_what, bothLost) => {
    const rows = [];
    let lost = true;
    const rpc = vi.fn(async (_name, args) => {
      if (!rows.some((row) => row.key === args.p_idempotency_key)) rows.push({ key: args.p_idempotency_key, about: args.p_case_id, facts: args.p_inputs.facts });
      return lost ? LOST : { data: rows.find((row) => row.key === args.p_idempotency_key), error: null, status: 200 };
    });
    const score = (caseId, facts) => casework.scoreCaseworkCase({ rpc }, caseId, { facts });
    await score("case-1", 4).catch(() => {});
    await score("case-2", 4).catch(() => {});
    lost = bothLost;
    await score("case-1", 2).catch(() => {});
    lost = false;
    await expect(score("case-1", 4)).resolves.toMatchObject({ facts: 4 });
    expect(rows.filter((row) => row.about === "case-1").map((row) => row.facts)).toEqual([4, 2, 4]);
    // Another case's score is not over: its lost one is still the same score.
    await score("case-2", 4);
    expect(rows.filter((row) => row.about === "case-2")).toHaveLength(1);
  });

  // Rows as the database stores them: a refused try stores none.
  function scores(answers) {
    const rows = [];
    const rpc = vi.fn(async (_name, args) => {
      const answer = await answers.shift();
      if (answer !== REFUSED && !rows.some((row) => row.key === args.p_idempotency_key)) rows.push({ key: args.p_idempotency_key, facts: args.p_inputs.facts });
      return answer;
    });
    return { rows, score: (facts) => casework.scoreCaseworkCase({ rpc }, "case-1", { facts }).catch(() => {}) };
  }

  it("keeps a lost score's key when the next score was refused, so entering it again stores it once", async () => {
    const { rows, score } = scores([LOST, REFUSED, SAVED]);
    await score(4); await score(2); await score(4);
    expect(rows.map((row) => row.facts)).toEqual([4]);
  });

  it.each([
    ["was lost first and refused only later", [LOST, LOST, REFUSED, SAVED], [4, 2, 2, 4], [4, 2, 4]],
    ["was refused before it was stored", [LOST, REFUSED, SAVED, SAVED], [4, 2, 2, 4], [4, 2, 4]],
  ])("ends a lost score's key when the next score %s", async (_what, answers, sent, stored) => {
    const { rows, score } = scores(answers);
    for (const facts of sent) await score(facts);
    expect(rows.map((row) => row.facts)).toEqual(stored);
  });

  // The same score is sent once more while its first try is still out, and that one is
  // refused: whether it is stored, the first try's own answer says.
  it.each([["stored", SAVED, [4, 2, 4]], ["refused too", REFUSED, [4]]])("lets the try that is still out decide when it is %s", async (_what, answer, stored) => {
    const next = Promise.withResolvers();
    const { rows, score } = scores([LOST, next.promise, REFUSED, SAVED]);
    await score(4);
    const out = score(2);
    await score(2);
    next.resolve(answer);
    await out;
    await score(4);
    expect(rows.map((row) => row.facts)).toEqual(stored);
  });

  it("does not bring a lost score back while the next one is still out", async () => {
    const next = Promise.withResolvers();
    const { rows, score } = scores([LOST, next.promise, SAVED]);
    await score(4);
    const out = score(2);
    await score(4);
    next.resolve(SAVED);
    await out;
    expect(rows.map((row) => row.facts)).toEqual([4, 4, 2]);
  });

  it.each([
    ["a running deadline", "casework_create_deadline", "active"],
    ["a missed deadline, which still counts as open", "casework_create_deadline", "missed"],
    ["an escalated alert", "casework_create_alert", "escalated"],
    ["a snoozed reminder", "create_my_case_reminder", "snoozed"],
    ["a waiting extension", "casework_request_deadline_extension", "requested"],
    ["an approved extension", "casework_request_deadline_extension", "approved"],
  ])("answers with the stored entry when it is %s", async (_what, name, status) => {
    const state = stored(status);
    await expect(send(name)(state)).rejects.toMatchObject({ keyless: false });
    state.lost = false;
    await expect(send(name)(state)).resolves.toEqual({ id: "row-1", status });
    expect(state.rpc).toHaveBeenCalledTimes(2);
  });
});

describe.each(["en", "es"])("what the Issue tools say about a lost answer (%s)", (lang) => {
  const workspace = { scope: { id: "case-1", title: "Issue", step: "Intake", status: "active", is_restricted: false }, strength: [], deadlines: [], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [] };
  async function rename(failure, { leave = false } = {}) {
    const onNotice = vi.fn();
    let fail;
    const answer = new Promise((_resolve, reject) => { fail = () => reject(failure); });
    const api = { loadCaseworkCase: vi.fn(async (id) => ({ ...workspace, scope: { ...workspace.scope, id } })), renameCase: vi.fn(async () => { if (leave) await answer; throw failure; }) };
    const panel = (id) => <LanguageProvider lang={lang}><CaseworkOperationsPanel key={id} caseId={id} api={api} onNotice={onNotice} /></LanguageProvider>;
    const view = render(panel("case-1"));
    const field = await waitFor(() => {
      for (const opener of screen.getAllByRole("button")) if (opener.getAttribute("aria-expanded") === "false") fireEvent.click(opener);
      const input = document.querySelector('form input[name="title"]');
      if (!input) throw new Error("no form yet");
      return input;
    });
    fireEvent.change(field, { target: { value: "Overtime denied" } });
    fireEvent.submit(field.closest("form"));
    if (leave) {
      await waitFor(() => expect(api.renameCase).toHaveBeenCalled());
      await act(async () => view.rerender(panel("case-2")));
      await act(async () => view.rerender(panel("case-1")));
      expect(onNotice).not.toHaveBeenCalled();
      await act(async () => fail());
      expect(onNotice).toHaveBeenCalled();
      return onNotice.mock.calls.at(-1)[0];
    }
    await waitFor(() => expect(onNotice).toHaveBeenCalled());
    expect(field.value).toBe("Overtime denied");
    return onNotice.mock.calls.at(-1)[0];
  }

  it("says to look first also when a later try is refused, unless the refusal says more", async () => {
    const refused = (code, message, keyless) => Object.assign(new Error(message), { code, keyless });
    expect(await rename(refused("PGRST303", "JWT expired", true))).toBe(t(lang, "offline.unconfirmed"));
    cleanup();
    // A busy reply says "try again", which could store it twice.
    expect(await rename(refused("55P03", "canceling statement due to lock timeout", true))).toBe(t(lang, "offline.unconfirmed"));
    cleanup();
    expect(await rename(refused("55P03", "canceling statement due to lock timeout", false))).toBe(t(lang, "error.serviceBusy"));
    cleanup();
    expect(await rename(refused("P0002", "case not found", false))).not.toBe(t(lang, "offline.unconfirmed"));
  });

  it("asks to save again under a key, to look first without one, and says not saved only for a refusal", async () => {
    const lost = (keyless) => Object.assign(new TypeError("Failed to fetch"), { keyless });
    expect(await rename(lost(false))).toBe(t(lang, "casework.tools.sendAgain"));
    cleanup();
    expect(await rename(lost(true))).toBe(t(lang, "offline.unconfirmed"));
    cleanup();
    const refused = await rename(Object.assign(new Error("case not found"), { code: "P0002" }));
    expect([t(lang, "casework.tools.sendAgain"), t(lang, "offline.unconfirmed")]).not.toContain(refused);
  });

  it("says the same when the answer is lost after the person left the case and came back", async () => {
    const lost = (keyless) => Object.assign(new TypeError("Failed to fetch"), { keyless });
    expect(await rename(lost(false), { leave: true })).toBe(t(lang, "casework.tools.sendAgain"));
    cleanup();
    expect(await rename(lost(true), { leave: true })).toBe(t(lang, "offline.unconfirmed"));
  });

  it("says that an extension was already approved, also after leaving the case and coming back", async () => {
    const deadline = { id: "deadline-1", label: "File response", kind: "filing", status: "active", due_at: "2027-01-15T17:00:00Z", time_zone: "America/New_York", extensions: [] };
    for (const [status, leave, expected] of [["approved", false, "casework.tools.extensionAlreadyApproved"], ["approved", true, "casework.tools.extensionAlreadyApproved"], ["approved", "other", "casework.tools.extensionAlreadyApproved"], ["requested", "other", null], ["requested", false, null]]) {
      // "other": the person came back in the other language, and reads the answer in it.
      const now = leave === "other" ? { en: "es", es: "en" }[lang] : lang;
      const onNotice = vi.fn();
      let answer;
      const reply = new Promise((resolve) => { answer = () => resolve({ id: "row-1", status }); });
      const api = { loadCaseworkCase: vi.fn(async (id) => ({ ...workspace, scope: { ...workspace.scope, id, time_zone: "America/New_York" }, deadlines: [deadline] })), requestDeadlineExtension: vi.fn(() => reply) };
      const panel = (id, shown = lang) => <LanguageProvider lang={shown}><CaseworkOperationsPanel key={id} caseId={id} api={api} onNotice={onNotice} /></LanguageProvider>;
      const view = render(panel("case-1"));
      fireEvent.click(await screen.findByRole("tab", { name: t(lang, "casework.workspace.tab.steps") }));
      const form = await waitFor(() => {
        for (const opener of screen.getAllByRole("button")) if (opener.getAttribute("aria-expanded") === "false") fireEvent.click(opener);
        const field = document.querySelector('form input[name="extensionDate"]');
        if (!field) throw new Error("no form yet");
        return field.closest("form");
      });
      fireEvent.change(form.elements.namedItem("extensionDate"), { target: { value: "2027-01-20T12:00" } });
      fireEvent.change(form.elements.namedItem("extensionReason"), { target: { value: "Need the records" } });
      fireEvent.submit(form);
      await waitFor(() => expect(api.requestDeadlineExtension).toHaveBeenCalled());
      if (leave) {
        await act(async () => view.rerender(panel("case-2")));
        await act(async () => view.rerender(panel("case-1", now)));
      }
      await act(async () => answer());
      await waitFor(() => expect(onNotice).toHaveBeenCalled());
      if (expected) expect(onNotice.mock.calls.at(-1)[0]).toBe(t(now, expected));
      else if (leave) expect(onNotice.mock.calls.at(-1)[0]).toBe({ en: "Issue tools updated.", es: "Herramientas del asunto actualizadas." }[now]);
      else expect(onNotice.mock.calls.at(-1)[0]).not.toBe(t(lang, "casework.tools.extensionAlreadyApproved"));
      cleanup();
    }
  });
});
