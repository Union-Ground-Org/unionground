// @vitest-environment jsdom
// #16618: after a case is closed or reopened the page says who was told, from the
// server's own answer, and never says it on a database that cannot answer. A save from
// an older version of the case is refused: the newer one is shown and nothing typed is lost.
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseBulkActions } from "../src/components/CaseBulkActions.jsx";
import { applyCaseworkMacro, bulkUpdateCaseworkCases, loadCaseworkMacroState } from "../src/lib/caseworkApi.js";
import { bulkClosingNoticeText, closingNotToldText, closingNoticeText } from "../src/lib/closingNoticeText.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { coordinatorOutcomeT } from "../src/lib/i18n/coordinatorOutcome.js";
import { closingMacroText } from "../src/lib/i18n/closingMacro.js";
import { sharedEditText } from "../src/lib/i18n/sharedFormEdit.js";
import { t as words } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { coordinatorRecordCaseOutcome, coordinatorUpdateCase } from "../src/lib/memberApi.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { followNotice, isOneCaseNotice, notificationDestination, withNoticeCase } from "../src/lib/notificationDestinations.js";
import { caseIsNewer, sendWithVersion } from "../src/lib/versionedRpc.js";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { caseListOpenerName } from "./helpers/case-list-opener.js";

afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });
const TOLD = /Told in Union Ground|Recibieron un aviso/;
const one = (member, steward) => [{ caseId: "c1", change: "closed", member, steward }];
const missing = { data: null, error: { code: "PGRST202", message: "Could not find the function" }, status: 404 };
const newer = (label, message = "case changed") => new MemberApiError(label, { code: "PT409", message });

describe("who was told, in words", () => {
  it.each([
    ["told", "told", "Told in Union Ground: the worker and the committee member.", "Recibieron un aviso en Union Ground: trabajador y miembro del comité."],
    ["told", "self", "Told in Union Ground: the worker.", "Recibieron un aviso en Union Ground: trabajador."],
    ["told", "none", "Told in Union Ground: the worker. No committee member is assigned to this issue.", "Recibieron un aviso en Union Ground: trabajador. Este asunto no tiene miembro del comité."],
    ["not_told", "told", "Told in Union Ground: the committee member. Not told: the worker. Tell them yourself.", "Recibieron un aviso en Union Ground: miembro del comité. No recibieron aviso: trabajador. Avísales tú."],
    ["told", null, "Told in Union Ground: the worker.", "Recibieron un aviso en Union Ground: trabajador."],
    ["told", "member", "Told in Union Ground: the worker.", "Recibieron un aviso en Union Ground: trabajador."],
  ])("member %s, Steward %s", (member, steward, en, es) => {
    expect([closingNoticeText("en", one(member, steward)), closingNoticeText("es", one(member, steward))]).toEqual([en, es]);
  });

  it("never says that anybody was told when the server did not answer it", () => {
    for (const lang of ["en", "es"]) for (const answer of [null, undefined]) {
      for (const text of [closingNoticeText(lang, answer), bulkClosingNoticeText(lang, answer)]) { expect(text).not.toBe(""); expect(text).not.toMatch(TOLD); }
    }
    expect(closingNoticeText("en", [])).toBe("");
  });

  it("names for several cases what is left to do by hand", () => {
    const told = [...one("told", "told"), { caseId: "c2", member: "not_told", steward: "none" }];
    expect(bulkClosingNoticeText("en", told)).toBe("Told in Union Ground about these issues, except where a line below says otherwise: the workers and the committee members.");
    expect([closingNotToldText("en", told[0]), closingNotToldText("en", told[1])]).toEqual(["", "Not told: the worker. Tell them yourself. No committee member is assigned to this issue."]);
  });
});

describe("a save names the version the page showed", () => {
  it("falls back to the first form only when the database does not know the second", async () => {
    const seen = { p_expected_updated_at: "v1" };
    for (const [answers, calls] of [[[{ data: 1, error: null }], 1], [[missing, { data: 1, error: null }], 2], [[{ data: null, error: { message: "" }, status: 404 }, { data: 1, error: null }], 2],
      [[{ data: null, error: { code: "PT409", message: "case changed" } }], 1], [[{ data: null, error: { message: "gateway" }, status: 504 }], 1]]) {
      const send = vi.fn(async () => answers.shift());
      await sendWithVersion(send, { p_case_id: "c" }, seen);
      expect(send).toHaveBeenCalledTimes(calls);
      expect(send).toHaveBeenNthCalledWith(1, { p_case_id: "c", ...seen });
      if (calls === 2) expect(send).toHaveBeenLastCalledWith({ p_case_id: "c" });
    }
    const lost = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(sendWithVersion(lost, {}, seen)).rejects.toThrow("Failed to fetch");
    expect(lost).toHaveBeenCalledOnce();
  });

  it("sends every field the second form asks for, and the first form as before", async () => {
    const rpc = vi.fn(async () => ({ data: { ok: true }, error: null }));
    await coordinatorUpdateCase({ rpc }, "c", { status: "resolved", reason: "r", expectedUpdatedAt: "v1" });
    expect(rpc).toHaveBeenLastCalledWith("coordinator_update_case", { p_case_id: "c", p_expected_updated_at: "v1", p_status: "resolved", p_step: null, p_deadline: "-infinity", p_reason: "r", p_articles: null });
    await coordinatorUpdateCase({ rpc }, "c", { status: "resolved", reason: "r" });
    expect(rpc).toHaveBeenLastCalledWith("coordinator_update_case", { p_case_id: "c", p_step: null, p_status: "resolved", p_reason: "r" });
    await coordinatorRecordCaseOutcome({ rpc }, "c", { outcome: "settled", summary: "s", expectedUpdatedAt: "v1" });
    expect(rpc).toHaveBeenLastCalledWith("coordinator_record_case_outcome", { p_case_id: "c", p_expected_updated_at: "v1", p_outcome: "settled", p_summary: "s" });
  });

  it("answers `told` for several cases only when the server did", async () => {
    const told = one("told", "told");
    const rpc = vi.fn().mockResolvedValueOnce({ data: { count: 1, told }, error: null }).mockResolvedValueOnce(missing).mockResolvedValueOnce({ data: 1, error: null });
    await expect(bulkUpdateCaseworkCases({ rpc }, ["c1"], "active", { status: "resolved", versions: { c1: "v1" } })).resolves.toEqual({ count: 1, told });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_expected_versions: { c1: "v1" } });
    await expect(bulkUpdateCaseworkCases({ rpc }, ["c1"], "active", { status: "resolved" })).resolves.toEqual({ count: 1, told: null });
    expect(rpc.mock.calls[2][1]).not.toHaveProperty("p_expected_versions");
  });

  it("runs a macro for the state its question was read in, where the database has one", async () => {
    const rpc = vi.fn().mockResolvedValueOnce(missing).mockResolvedValueOnce({ data: "s1", error: null }).mockResolvedValue({ data: {}, error: null });
    await expect(loadCaseworkMacroState({ rpc }, "m1", ["c1"])).resolves.toBeNull();
    await expect(loadCaseworkMacroState({ rpc }, "m1", ["c1"])).resolves.toBe("s1");
    await applyCaseworkMacro({ rpc }, "m1", ["c1"], "k1", "s1");
    expect(rpc).toHaveBeenLastCalledWith("casework_apply_macro", { p_macro_id: "m1", p_case_ids: ["c1"], p_idempotency_key: "k1", p_expected_state: "s1" });
    expect([caseIsNewer(newer("Apply case macro", "macro cases changed")), caseIsNewer(newer("x", "case status changed")), caseIsNewer(new Error("case changed"))]).toEqual([true, false, false]);
  });
});

const ROWS = [
  { id: "c1", reference: "GR-1", title: "Schedule", step: "Step 1", status: "active", updatedAt: "v1" },
  { id: "c2", reference: "GR-2", title: "Overtime", step: "Step 2", status: "active", updatedAt: "v2" },
];
const CLOSE = { id: "m1", name: "Close as settled", active: true, actions: [{ kind: "set_status", status: "resolved" }] };
function Desk({ api, lang }) {
  const [selection, setSelection] = useState(["c1", "c2"]);
  return <LanguageProvider lang={lang}><CaseBulkActions rows={ROWS} selection={selection} onSelectionChange={setSelection} api={api} onDone={async () => {}} t={(key, vars) => words(lang, key, vars)} /></LanguageProvider>;
}
const several = [{ caseId: "c1", change: "closed", member: "told", steward: "told" }, { caseId: "c2", change: "closed", member: "told", steward: "not_told" }];

describe.each(["en", "es"])("several cases at once (%s)", (lang) => {
  const setStatus = async (api) => {
    render(<Desk api={api} lang={lang} />);
    fireEvent.click(screen.getByRole("button", { name: words(lang, "caseBulk.setStatus") }));
    const form = document.querySelector(".case-bulk__form");
    fireEvent.change(form.querySelector("select"), { target: { value: "resolved" } });
    await act(async () => { fireEvent.submit(form); });
  };

  it("says after Set status who was told and which Steward was not", async () => {
    const api = { bulkUpdateCases: vi.fn(async () => ({ count: 2, told: several })) };
    await setStatus(api);
    expect(api.bulkUpdateCases).toHaveBeenCalledExactlyOnceWith(["c1", "c2"], "active", { status: "resolved", versions: { c1: "v1", c2: "v2" } });
    const results = document.querySelector(".case-bulk__results");
    expect(results).toHaveTextContent(bulkClosingNoticeText(lang, several));
    expect([...results.querySelectorAll("li")].map((node) => node.textContent)).toEqual([expect.stringMatching(/GR-2.*(Not told: the committee member|No recibieron aviso: miembro del comité)/)]);
  });

  it("does not claim a notice on today's database", async () => {
    await setStatus({ bulkUpdateCases: vi.fn(async () => ({ count: 2, told: null })) });
    expect(document.querySelector(".case-bulk__results")).toHaveTextContent(bulkClosingNoticeText(lang, null));
    expect(document.querySelector(".case-bulk__results").textContent).not.toMatch(TOLD);
  });

  const macroApi = (more) => ({
    listMacros: vi.fn(async () => [CLOSE]), loadMacroState: vi.fn(async () => "s1"),
    loadCaseClosingFacts: vi.fn(async () => ROWS.map(({ id, reference, status }) => ({ id, reference, status, deadlines: [] }))),
    applyMacro: vi.fn(async () => ({ macroId: "m1", caseCount: 2, actionsApplied: 2, actionsSkipped: 0, told: several })), ...more,
  });
  const runMacro = async (api) => {
    render(<Desk api={api} lang={lang} />);
    fireEvent.click(screen.getByRole("button", { name: words(lang, "caseBulk.macros") }));
    fireEvent.click(await screen.findByRole("button", { name: /Close as settled/ }));
    const dialog = await screen.findByRole("dialog");
    const confirm = await waitFor(() => { const button = within(dialog).getByRole("button", { name: lang === "en" ? /Run and close 2 issues/ : /Aplicar y cerrar 2 asuntos/ }); expect(button).toBeEnabled(); return button; });
    await act(async () => { fireEvent.click(confirm); });
    return dialog;
  };

  it("says after a closing macro who was told, and not after a repeated press", async () => {
    const api = macroApi();
    await runMacro(api);
    await waitFor(() => expect(api.applyMacro).toHaveBeenCalledExactlyOnceWith("m1", ["c1", "c2"], expect.any(String), "s1"));
    expect(await screen.findByText(bulkClosingNoticeText(lang, several))).toBeInTheDocument();
    cleanup();
    await runMacro(macroApi({ applyMacro: vi.fn(async () => ({ macroId: "m1", caseCount: 2, actionsApplied: 0, actionsSkipped: 2, told: [] })) }));
    expect(await screen.findByText(bulkClosingNoticeText(lang, null))).toBeInTheDocument();
  });

  it("shows the newer facts when the server found a change after the last look", async () => {
    const api = macroApi({ applyMacro: vi.fn().mockRejectedValue(newer("Apply case macro", "macro cases changed")) });
    const dialog = await runMacro(api);
    expect(await within(dialog).findByText(closingMacroText(lang, "changed"))).toHaveFocus();
    expect(api.applyMacro).toHaveBeenCalledOnce();
    expect(api.loadCaseClosingFacts).toHaveBeenCalledTimes(3);
    expect(dialog.textContent).not.toMatch(TOLD);
  });
});

const seed = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
const [first] = seed.cases;
const actor = { userId: "coordinator-jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" };
async function openCase(lang, extra, around = (view) => view) {
  window.history.replaceState({}, "", "/m/coordinator/cases");
  const row = { ...first, subjectUserId: "member-ana", status: "active", updatedAt: "2026-12-28T12:00:00.000001+00:00" };
  const store = { row };
  const api = {
    loadDesk: vi.fn(async () => ({ ...JSON.parse(JSON.stringify(seed)), cases: [{ ...store.row }] })), recordAccess: vi.fn(async () => ({ ok: true })),
    readCaseChange: vi.fn(async () => ({ status: store.row.status, deadline: store.row.deadline ?? "", articles: store.row.articles ?? "", updatedAt: store.row.updatedAt })),
    addCaseNote: vi.fn(), logCaseContact: vi.fn(), updateCase: vi.fn(), recordCaseOutcome: vi.fn(), ...extra,
  };
  const onNotice = vi.fn();
  const { unmount } = render(<LanguageProvider lang={lang}>{around(<CoordinatorView data={{ member: { id: actor.userId, initials: "JP", chapterId: "ch-1", organizationId: "org-a" } }} api={api} accessActor={actor} onNotice={onNotice} caseIntakeScope={{ generation: 1, isScopeCurrent: () => true, retainedDraft: null }} />)}</LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(row) }));
  await waitFor(() => expect(document.querySelector(".gq-write__form--outcome")).not.toBeNull());
  const change = () => document.querySelector('form[data-kept$=":coordinatorChange"]'), outcome = () => document.querySelector(".gq-write__form--outcome");
  const set = (field, value) => fireEvent.change(field, { target: { value } });
  const submit = (form) => act(async () => { fireEvent.submit(form); });
  return { api, onNotice, store, change, outcome, set, submit, unmount };
}

describe.each(["en", "es"])("one case on the coordinator's desk (%s)", (lang) => {
  const told = one("told", "not_told");

  it("closes for the version it showed and says who was told", async () => {
    const s = await openCase(lang, { updateCase: vi.fn(async () => ({ status: "resolved", told })) });
    s.set(s.change().elements.status, "resolved"); s.set(s.change().elements.reason, "Settled");
    await s.submit(s.change());
    await waitFor(() => expect(s.onNotice).toHaveBeenCalledWith(expect.stringContaining(closingNoticeText(lang, told)), ...(s.onNotice.mock.calls[0] ?? []).slice(1)));
    expect(s.api.updateCase).toHaveBeenCalledExactlyOnceWith(first.id, { status: "resolved", reason: "Settled", expectedUpdatedAt: s.store.row.updatedAt });
  });

  // #16739: the notice stays when the desk is left, and its button did nothing then.
  it("opens the closed case by its address once the desk was left, and in the desk while it is there", async () => {
    const navigate = vi.fn();
    const loadCoordinatorCase = vi.fn(async () => null);
    const s = await openCase(lang, { loadCoordinatorCase, updateCase: vi.fn(async () => ({ status: "resolved", told })) },
      (view) => <WorkspacePages view="coordinator" hat="coordinator" location="/m/coordinator/cases" navigate={navigate}>{view}</WorkspacePages>);
    s.set(s.change().elements.status, "resolved"); s.set(s.change().elements.reason, "Settled");
    await s.submit(s.change());
    await waitFor(() => expect(s.onNotice).toHaveBeenCalled());
    const button = s.onNotice.mock.calls[0][1];
    expect(button.label).toBe(words(lang, "coordinator.openClosedCase", { reference: first.reference }));
    const reads = loadCoordinatorCase.mock.calls.length;
    await act(async () => { await button.run(); });
    expect(loadCoordinatorCase).toHaveBeenCalledTimes(reads + 1);
    expect(navigate).not.toHaveBeenCalled();
    s.unmount();
    await act(async () => { await button.run(); });
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate.mock.calls[0]).toContain(`/m/coordinator/cases?case=${first.id}`);
  });

  it("keeps the reason and shows the newer version when a colleague saved between the look and the press", async () => {
    let s;
    const updateCase = vi.fn(async () => { s.store.row = { ...s.store.row, articles: "Article 40", updatedAt: "2026-12-28T12:00:01+00:00" }; throw newer("Update coordinator issue"); });
    s = await openCase(lang, { updateCase });
    s.set(s.change().elements.status, "resolved"); s.set(s.change().elements.reason, "Settled");
    await s.submit(s.change());
    expect(await screen.findByText(sharedEditText(lang, "changed"))).toBeInTheDocument();
    expect([s.change().elements.status.value, s.change().elements.reason.value]).toEqual(["resolved", "Settled"]);
    expect(s.onNotice).not.toHaveBeenCalled();
    updateCase.mockResolvedValue({ status: "resolved", told });
    // The newer version was on screen long enough to be read (#15869).
    const now = performance.now.bind(performance), clock = vi.spyOn(performance, "now").mockImplementation(() => now() + 5000);
    await s.submit(s.change());
    clock.mockRestore();
    await waitFor(() => expect(updateCase).toHaveBeenLastCalledWith(first.id, { status: "resolved", reason: "Settled", expectedUpdatedAt: "2026-12-28T12:00:01+00:00" }));
  });

  it("keeps an outcome that was written for an older version, asks for the confirmation again and then saves it once", async () => {
    let s;
    const recordCaseOutcome = vi.fn(async () => { s.store.row = { ...s.store.row, updatedAt: "2026-12-28T12:00:02+00:00" }; throw newer("Record coordinator case outcome"); });
    s = await openCase(lang, { recordCaseOutcome });
    const box = () => s.outcome().querySelector("input[type=checkbox]");
    s.set(s.outcome().elements.summary, "Back pay restored"); fireEvent.click(box());
    await s.submit(s.outcome());
    expect(await screen.findByText(coordinatorOutcomeT(lang, "coordinatorOutcome.changed"))).toBeInTheDocument();
    expect([s.outcome().elements.summary.value, box().checked]).toEqual(["Back pay restored", false]);
    recordCaseOutcome.mockImplementation(async (caseId, sent) => ({ caseId, outcome: sent.outcome, summary: sent.summary, told }));
    fireEvent.click(box());
    await s.submit(s.outcome());
    await waitFor(() => expect(s.onNotice).toHaveBeenCalledWith(expect.stringContaining(closingNoticeText(lang, told)), ...s.onNotice.mock.calls[0].slice(1)));
    expect(recordCaseOutcome.mock.calls.map(([, sent]) => sent.expectedUpdatedAt)).toEqual(["2026-12-28T12:00:00.000001+00:00", "2026-12-28T12:00:02+00:00"]);
  });

  // #16058: the first press is stored after the page's second look, so the server refuses
  // the second one. The page must not say then that nothing was saved, or name somebody else.
  const lost = () => new TypeError("Failed to fetch");
  it.each([
    ["status", (s) => { s.set(s.change().elements.status, "resolved"); }, { status: "resolved" }],
  ])("does not deny the person's own %s change that got no answer", async (_what, enter, stored) => {
    let s, presses = 0;
    const updateCase = vi.fn(async () => {
      presses += 1;
      if (presses === 1) throw lost();
      s.store.row = { ...s.store.row, ...stored, updatedAt: "2026-12-28T12:00:03+00:00" };
      throw newer("Update coordinator issue");
    });
    s = await openCase(lang, { updateCase });
    enter(s); s.set(s.change().elements.reason, "Settled");
    await s.submit(s.change());
    await s.submit(s.change());
    expect(updateCase).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(sharedEditText(lang, "unclear"))).toBeInTheDocument();
    expect(screen.queryByText(sharedEditText(lang, "changed"))).toBeNull();
  });

  // The first press closes the case: it leaves the list, and the form with its words goes too.
  it.each([
    ["still open", "active", "unconfirmed"], ["closed, and gone from the list", "resolved", null],
    ["closed, and gone only after every timer of this press has run", "resolved", null, true],
  ])("does not deny the person's own outcome that got no answer: %s", async (_what, status, key, timersFirst = false) => {
    let s, presses = 0;
    const recordCaseOutcome = vi.fn(async () => {
      presses += 1;
      if (presses === 1) throw lost();
      s.store.row = { ...s.store.row, status, updatedAt: "2026-12-28T12:00:03+00:00" };
      throw newer("Record coordinator case outcome");
    });
    s = await openCase(lang, { recordCaseOutcome, loadCoordinatorCase: vi.fn(async () => ({ ...s.store.row, loadOutcome: async () => null })) });
    const box = () => s.outcome().querySelector("input[type=checkbox]");
    s.set(s.outcome().elements.summary, "Back pay restored"); fireEvent.click(box());
    await s.submit(s.outcome());
    if (!box().checked) fireEvent.click(box());
    // On a busy device the page is drawn later than a timer without a delay runs.
    const later = globalThis.setTimeout;
    if (timersFirst) vi.spyOn(globalThis, "setTimeout").mockImplementation((run, delay, ...rest) => { if (delay) return later(run, delay, ...rest); run(...rest); return 0; });
    try { await s.submit(s.outcome()); } finally { if (timersFirst) globalThis.setTimeout.mockRestore(); }
    expect(recordCaseOutcome).toHaveBeenCalledTimes(2);
    if (key) {
      expect(await screen.findByText(coordinatorOutcomeT(lang, `coordinatorOutcome.${key}`))).toBeInTheDocument();
      expect(s.outcome().elements.summary.value).toBe("Back pay restored");
      expect(s.onNotice).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(s.onNotice).toHaveBeenCalledExactlyOnceWith(coordinatorOutcomeT(lang, "coordinatorOutcome.notSavedThisTime", { reference: first.reference }),
        { label: words(lang, "coordinator.openClosedCase", { reference: first.reference }), run: expect.any(Function) }, { failure: true, ofRole: true }));
      expect(s.outcome()).toBeNull();
    }
    expect(screen.queryByText(coordinatorOutcomeT(lang, "coordinatorOutcome.changed"))).toBeNull();
  });
});

describe("a closing notice opens its issue", () => {
  const id = "11111111-2222-4333-8444-555555555555", caseId = "99999999-2222-4333-8444-555555555555";
  const notice = (copy_key) => ({ id, kind: "cases", copy_key });

  it("goes to the worker's or the committee member's list, and from there to the case the server names", async () => {
    expect(notificationDestination(notice("case.member.closed"))).toEqual({ view: "cases", path: "/m/cases" });
    expect(notificationDestination(notice("case.steward.reopened"))).toEqual({ view: "steward", path: "/m/steward/caseload" });
    expect(notificationDestination(notice("case.steward.closed"), { allowsView: (view) => view === "cases" })).toBeNull();
    const rpc = vi.fn(async () => ({ data: { caseId, part: "steward" }, error: null }));
    await expect(withNoticeCase({ rpc }, notice("case.steward.closed"), { view: "steward", path: "/m/steward/caseload" })).resolves.toEqual({ view: "steward", path: `/m/steward/caseload?case=${caseId}` });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("open_case_notice", { p_notification_id: id });
  });

  // #16739: a Steward whose open chapter does not list the case.

  // The notice stays in the list of the person after they open another union, where they may be a Steward too.
  it.each([["one issue", ""], ["several issues", ".several"]])("opens nothing for %s of union A while union B is open", async (_, many) => {
    for (const what of ["closed", "reopened"]) for (const place of ["other_chapter", "unlisted"]) {
      const item = { ...notice(`case.steward.${what}${many}.${place}`), organization_id: null };
      for (const organizationId of ["union-a", "union-b"]) expect(notificationDestination(item, { chapterId: "chapter", organizationId, allowsView: () => true })).toBeNull();
      const rpc = vi.fn(async () => ({ data: { caseId, part: "steward" }, error: null })), list = { view: "steward", path: "/m/steward/caseload" };
      await expect(withNoticeCase({ rpc }, item, list)).resolves.toBe(list);
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it("stays on the list for several cases, a lost access, a refusal and a database that cannot say it", async () => {
    const destination = { view: "cases", path: "/m/cases" };
    for (const answer of [{ data: null, error: null }, missing, { data: { caseId: "x" }, error: null }]) await expect(withNoticeCase({ rpc: async () => answer }, notice("case.resolved"), destination)).resolves.toBe(destination);
    await expect(withNoticeCase({ rpc: async () => { throw new TypeError("Failed to fetch"); } }, notice("case.resolved"), destination)).resolves.toBe(destination);
    const rpc = vi.fn();
    await expect(withNoticeCase({ rpc }, notice("case.member.closed.several"), destination)).resolves.toBe(destination);
    expect(rpc).not.toHaveBeenCalled();
  });

  describe("goes on from the list to the issue", () => {
    const item = notice("case.member.closed"), destination = { view: "cases", path: "/m/cases" };
    const go = (address) => window.history.replaceState({}, "", address);
    // The list is open at `address`; `meanwhile` happens while the server is asked.
    async function follow({ address = "/m/cases", meanwhile = () => {} } = {}) {
      go(address);
      let moves = 0;
      const open = vi.fn();
      const rpc = vi.fn(async () => { meanwhile(() => { moves += 1; }); return { data: { caseId, part: "member" }, error: null }; });
      await followNotice({ client: { rpc }, item, destination, revision: () => String(moves), open });
      return { open, rpc };
    }

    it.each(["/m/cases", "/m/cases?shell=alt"])("from %s", async (address) => {
      const { open } = await follow({ address });
      expect(open).toHaveBeenCalledExactlyOnceWith({ view: "cases", path: `/m/cases?case=${caseId}` });
    });

    it.each([
      ["another page", () => go("/m/messages")],
      ["another issue", () => go("/m/cases?case=another")],
      ["a way out and back to the same address, or another sign-in", (move) => move()],
    ])("but not after %s", async (_what, meanwhile) => {
      expect((await follow({ meanwhile })).open).not.toHaveBeenCalled();
    });

    it("and asks nothing while a question about unsaved work holds the move", async () => {
      const { open, rpc } = await follow({ address: "/m/messages" });
      expect(rpc).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    });
  });
});
