// The forms part 6 of #15831 names, for a person who is signed in: a workload
// entry and an edit of one, the pay and proof log, the pay tools, app feedback,
// Report a problem and an organization's verification request. A menu press
// keeps what was typed (src/lib/keptDrafts.jsx), for one person, chapter and
// hat, in the page's memory only, and nothing is sent twice.
// tests/visitor-form-leave.test.jsx has the forms without an account.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { demoSurveyReleaseFiles } from "./helpers/demo-survey-release.js";
import { AppFeedbackEntry } from "../src/features/appFeedback/AppFeedbackEntry.jsx";
import { PageExplainer } from "../src/features/pageExplainers/PageExplainer.jsx";
import { ProblemReportProvider } from "../src/features/pageExplainers/ReportProblem.jsx";
import { createMemoryPayCatalog } from "../src/features/pay/index.js";
import { PayAndProofLog } from "../src/features/payProofLog/PayAndProofLog.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildPayActor } from "../src/lib/mi1PayWiring.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { PayToolsView } from "../src/views/PayToolsView.jsx";
import { WorkloadView } from "../src/views/WorkloadView.jsx";

const legal = vi.hoisted(() => ({ files: null }));
vi.mock("../src/lib/legalReleaseLoader.js", () => ({ loadBundledLegalReleaseFiles: () => legal.files }));
vi.mock("../src/lib/exactSessionStorage.js", () => ({ sessionIDFromAccessToken: (value) => value.split(":")[0] }));
vi.mock("../src/features/appFeedback/appFeedbackPublication.js", () => ({ appFeedbackPublished: async () => true }));
vi.mock("../src/features/appFeedback/feedbackTransport.js", () => ({
  postFeedback: async (client, action, args, _files, _origin, isCurrent = () => true, onDispatch = () => {}) => {
    if (!isCurrent()) return { error: { code: "42501", message: "feedback unavailable" }, status: 403 };
    onDispatch();
    const answer = await client.rpc(action, args);
    if (!isCurrent()) throw new Error("Feedback visit changed");
    return answer;
  },
}));

const TEXT = "Something typed at some length";
const settle = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const type = (field, value) => fireEvent.change(field, { target: { value } });
const click = async (name) => { fireEvent.click(await screen.findByRole("button", { name })); await settle(); };
const area = (selector) => waitFor(() => { const field = document.querySelector(selector); expect(field).toBeTruthy(); return field; });
const ORG = "11111111-1111-4111-8111-111111111111";
const member = { id: "member-1", organizationId: ORG, chapterId: "chapter-1" };
const reminders = { available: false };

const definition = { title: "Service report", period: "week", statuses: ["logged"], fields: [{ key: "remarks", label: "Remarks", type: "text", kind: "field", visible: true, required: false, retired: false, unit: "", summary: "none", options: [] }] };
const configuration = { organizationId: ORG, version: 1, definition };
const row = (remarks = "As it was") => ({ id: "entry-1", dateLabel: "Dec 21, 2026", createdAt: "2026-12-21T12:00:00Z", timeZone: "America/New_York", status: "logged", values: { remarks }, configurationSnapshot: { version: 1, organizationId: ORG, definition } });
const Workload = ({ save }) => <WorkloadView data={{ member, workload: { entries: [], reminders } }} onLogWork={save} />;
const Configured = ({ save, extra = {} }) => <WorkloadView data={{ member, workload: { entries: [row(extra.remarks)], reminders, configuration } }} onLogWork={save} />;

const proofEntry = { id: "e1", entryKind: "witness", title: "Night shift", notes: "", recordedAt: "2026-12-14T22:15:00Z", timeZone: "America/New_York", sharedWithSteward: true, sharedAt: "2026-12-14T22:16:00Z", attachedCaseId: null, attachedCase: null, files: [] };
const logClients = new WeakMap();
const logClient = (save) => {
  if (!logClients.has(save)) logClients.set(save, { rpc: async (name, args) => {
    if (name === "list_my_evidence_log_entries") return { data: { enabled: true, timeZone: "America/New_York", entries: [proofEntry], cases: [] }, error: null };
    try { return { data: { ...proofEntry, id: "e2", ...await save(name, args) }, error: null }; } catch (error) { return { data: null, error }; }
  } });
  return logClients.get(save);
};
const Log = ({ save }) => <PayAndProofLog client={logClient(save)} />;

const catalog = createMemoryPayCatalog([
  { kind: "grade", organizationId: ORG, grade: "A", title: "Fixture grade", stepCount: 1 },
  { kind: "step", organizationId: ORG, grade: "A", stepNumber: 1, effectiveOn: "2026-07-01", hourlyRateCents: 2500 },
]);
const payActor = buildPayActor({ userId: "fixture-user", organizationId: ORG, membershipStatus: "active", roles: ["admin"], organizationRoles: ["admin"], selectedHat: "admin", mfaSatisfied: true });
const payApis = new WeakMap();
const payApi = (save) => {
  if (!payApis.has(save)) {
    const publish = async (_actor, values) => { await save(values); return { ok: true }; };
    payApis.set(save, { loadCatalog: async () => ({ ok: true, catalog }), upsertGrade: publish, upsertStep: publish });
  }
  return payApis.get(save);
};
const Pay = ({ save }) => <PayToolsView actor={payActor} api={payApi(save)} />;

const FEEDBACK = { released: true, context: { role: "member", union: "Tamarack Workers", replyName: "Ana Ríos", replyEmail: "ana@example.test" } };
const feedbackClients = new WeakMap();
const feedbackClient = (save) => {
  if (!feedbackClients.has(save)) feedbackClients.set(save, { rpc: async (name, args) => {
    if (name === "get_app_feedback_destination") return { data: "developers", error: null };
    if (name === "get_my_app_feedback_context") return { data: FEEDBACK, error: null };
    if (name === "get_my_app_feedback") return { data: { released: true, rows: [], hasOlder: false }, error: null };
    try { return { data: await save(name, args), error: null }; } catch (error) { if (error.code) return { data: null, error }; throw error; }
  } });
  return feedbackClients.get(save);
};
const Feedback = ({ save }) => <AppFeedbackEntry client={feedbackClient(save)} scope={{ organizationId: ORG, chapterId: "chapter-1", role: "member" }} timeZone="America/New_York" />;

const writer = { session: async () => ({ access_token: "first:rotated" }) };
const captures = new WeakMap();
const capture = (save) => {
  if (!captures.has(save)) captures.set(save, () => ({ rpc: async (name, args) => {
    if (name === "prepare_problem_report") return { data: crypto.randomUUID() };
    try { return { data: await save(name, args), error: null }; } catch (error) { if (error.code) return { data: null, error }; throw error; }
  } }));
  return captures.get(save);
};
const Problem = ({ save, scope, extra = {} }) => <ProblemReportProvider writer={writer} capture={capture(save)} lineage="first" scope={scope} organization={ORG}>
  <PageExplainer pathname={extra.pathname ?? "/m/messages"} hat="member" /></ProblemReportProvider>;

// The question may be asked when the history is not on screen any more.
let editedOn;
const refused = () => Object.assign(new Error("not allowed"), { code: "42501", status: 403 });
const buttons = (selector) => async () => { fireEvent.click(document.querySelector(selector)); await settle(); };
// `receipt`: an answer the form takes for a success. `sends: false`: a form
// that sends nothing, or sends the same words again without harm.
const FORMS = [
  { form: "a workload entry", Page: Workload, name: "workload.leaveEntry", says: (tr) => tr("workload.receipt", { code: "WL-1" }), receipt: { receiptCode: "WL-1", remainingToday: 2 },
    open: () => area("textarea"), press: buttons(".mwl-btn--primary"),
    fill: () => type(document.querySelector('input[type="date"]'), "2026-12-01"),
    also: () => expect(document.querySelector('input[type="date"]')).toHaveValue("2026-12-01") },
  { form: "a workload entry in the organization's own form", Page: Configured, name: "workload.leaveEntry", says: (tr) => tr("workload.config.entrySaved"), receipt: { receiptCode: "WL-1", remainingToday: 2 },
    open: () => area(".workload-configured-form input"), press: buttons('.workload-configured-form button[type="submit"]') },
  { form: "an edit of a workload entry", Page: Configured, name: "workload.config.leaveEdit", vars: () => ({ date: document.querySelector(".mwl-histrow > strong")?.textContent.split(" · ")[0] ?? editedOn }), receipt: { id: "entry-1" }, empty: "As it was",
    open: async (tr) => { await click(tr("workload.tab.history")); editedOn = document.querySelector(".mwl-histrow > strong").textContent.split(" · ")[0]; if (!document.querySelector(".workload-configured-form")) await click(tr("workload.config.edit")); return area(".workload-configured-form input"); },
    press: buttons('.workload-configured-form button[type="submit"]') },
  { form: "a pay and proof entry", Page: Log, name: "payProofLog.leaveEntry", says: (tr) => tr("payProofLog.savedConfirm", { time: "\n" }).split("\n")[0].trim(), receipt: {},
    open: async () => { const kind = await area(".pay-proof-log__form select"); if (kind.value !== "witness") type(kind, "witness"); return area(".pay-proof-log__form textarea"); },
    fill: () => document.querySelectorAll('.pay-proof-log__form input[type="text"]').forEach((input, index) => type(input, `Value ${index}`)),
    also: () => expect(document.querySelector('.pay-proof-log__form input[type="text"]')).toHaveValue("Value 0"),
    press: buttons('.pay-proof-log__form button[type="submit"]') },
  { form: "the title of a case made from a pay and proof entry", Page: Log, name: "payProofLog.leaveNewCase", receipt: {}, empty: "Night shift", sends: false,
    open: async (tr) => { await screen.findByText("Night shift"); if (!document.querySelector(".pay-proof-log__new-case")) await click(tr("payProofLog.openNewCaseToggle")); return area(".pay-proof-log__new-case input"); } },
  { form: "a pay calculation", Page: Pay, name: "pay.leaveCalculator", sends: false,
    open: async (tr) => screen.findByLabelText(tr("pay.grade")), fill: () => type(document.querySelector(".mi1-pay__calculator input"), "37.5"),
    also: () => expect(document.querySelector(".mi1-pay__calculator input")).toHaveValue("37.5") },
  { form: "a pay-scale comparison", Page: Pay, name: "pay.leaveComparison", sends: false,
    open: async (tr) => { await click(tr("pay.compareTab")); return screen.findByLabelText(tr("pay.leftGrade")); } },
  { form: "a grade to publish", Page: Pay, name: "pay.leaveGrade", says: (tr) => tr("pay.gradePublished"), open: async (tr) => { await click(tr("pay.tablesTab")); return screen.findByLabelText(tr("pay.gradeDescription")); },
    fill: () => document.querySelectorAll(".pay-publish-submit")[0].closest("form").querySelectorAll("input[required]").forEach((input) => type(input, "B1")),
    press: async () => { fireEvent.click(document.querySelectorAll(".pay-publish-submit")[0]); await settle(); } },
  { form: "a rate to publish", Page: Pay, name: "pay.leaveStep", says: (tr) => tr("pay.stepPublished"), open: async (tr) => { await click(tr("pay.tablesTab")); return screen.findByLabelText(tr("pay.stepGrade")); },
    fill: () => document.querySelector(".mi1-pay__publisher-form").querySelectorAll("input[required]").forEach((input) => type(input, input.type === "date" ? "2026-12-01" : "2")),
    press: async () => { fireEvent.click(document.querySelectorAll(".pay-publish-submit")[1]); await settle(); } },
  { form: "app feedback", Page: Feedback, name: "appFeedback.leave", says: (tr) => tr("appFeedback.sent"), receipt: { id: "f-1" },
    open: async (tr) => { if (!screen.queryByRole("dialog")) await click(tr("appFeedback.title")); return area(".app-feedback-form textarea"); },
    press: buttons('.app-feedback-form button[type="submit"]') },
  { form: "a problem report", Page: Problem, name: "problemReport.leave", says: (tr) => tr("problemReport.sent", { number: "K7Q-29X" }), receipt: { recorded: true, number: "K7Q-29X" },
    open: async (tr) => { await settle(); if (!document.querySelector(".page-explainer__report")) await click(tr("problemReport.open")); return area(".page-explainer__report-text"); },
    fill: () => fireEvent.click(document.querySelector('input[value="not-saving"]')),
    also: () => expect(document.querySelector('input[value="not-saving"]')).toBeChecked(),
    press: buttons('.page-explainer__report button[type="submit"]') },
];

// This edition publishes no legal release yet; the forms open on a fictional one.
const stamp = JSON.parse(demoSurveyReleaseFiles().stampText);

beforeAll(() => loadLanguage("es"));
beforeEach(() => {
  window.scrollTo = vi.fn();
  const releaseId = stamp.release.migrationId;
  const gatedPaths = [["reports", "collection"], ["report-steps", "collection"], ["report-support", "use"], ["report-processing", "sharing"], ["report-retention", "retention"]]
    .map(([id, kind]) => ({ id: `troubleshooting-problem-${id}`, kind, releaseId }));
  legal.files = { stampText: JSON.stringify({ ...stamp, release: { ...stamp.release, gatedPaths } }), pendingDirectoryPresent: true, pendingTexts: [] };
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ stampJson: legal.files.stampText, liveReleaseIds: [releaseId], verifiedPackReleaseIds: [releaseId] }) })));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); clearDeviceParityState(); localStorage.clear(); window.history.replaceState({}, "", "/"); });

function Site({ Page, shown, scope, lang, save, extra }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{shown ? <Page save={save} extra={extra} scope={scope} /> : <h1>Home</h1>}</KeptDraftsProvider></LanguageProvider>;
}
function site(form, lang, save = vi.fn(async () => form.receipt)) {
  const state = { Page: form.Page, shown: true, scope: "robin", lang, save };
  const view = render(<Site {...state} />);
  const show = async (changes) => { Object.assign(state, changes); view.rerender(<Site {...state} />); await settle(); };
  const tr = (key, vars) => t(lang, key, vars);
  const open = async () => { const field = await form.open(tr); await settle(); return field; };
  return { tr, save, open, show, leave: async () => { await show({ shown: false }); clearDeviceParityState(); }, back: async () => { await show({ shown: true }); return open(); },
    write: async () => { const field = await open(); form.fill?.(); type(field, TEXT); await settle(); return field; } };
}
const reloadAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state]);
const typedNow = () => [...document.querySelectorAll("input, textarea")].map((field) => field.value);

describe.each(["en", "es"].flatMap((lang) => FORMS.map((form) => ({ ...form, lang }))))("$form ($lang)", (form) => {
  const { lang, also, empty = "", receipt, sends = true } = form;

  it("comes back after a menu press, and is named before a change of hat or chapter", async () => {
    const at = site(form, lang);
    await at.open();
    expect(reloadAsks()).toBe(false);
    await at.write();
    expect(allowWorkspaceNavigation("/m/home")).toBe(true);
    await at.leave();
    expect(reloadAsks()).toBe(true);
    expect(stored()).not.toContain(TEXT);
    act(() => { expect(allowWorkspaceNavigation("/m/steward", { scopeChange: true })).toBe(false); });
    expect(screen.getByRole("dialog")).toHaveAccessibleName(at.tr("leave.title", { list: at.tr(form.name, form.vars?.()) }));
    fireEvent.click(screen.getByRole("button", { name: at.tr("confirmAction.cancel") }));
    await settle();
    expect(await at.back()).toHaveValue(TEXT);
    also?.();
  });

  it("is gone for another person, organization, chapter or hat", async () => {
    const at = site(form, lang);
    await at.write();
    await at.leave();
    await at.show({ scope: "casey" });
    expect(reloadAsks()).toBe(false);
    expect(await at.back()).toHaveValue(empty);
    await at.leave();
    await at.show({ scope: "robin" });
    expect(await at.back()).toHaveValue(empty);
  });

  it("is emptied while still on screen when the person, chapter or hat changes", async () => {
    const at = site(form, lang);
    await at.write();
    await at.show({ scope: "casey" });
    expect(typedNow()).not.toContain(TEXT);
    expect(reloadAsks()).toBe(false);
  });

  if (!sends) return;

  it("leaves nothing once it is sent", async () => {
    const at = site(form, lang);
    await at.write();
    await form.press();
    await settle();
    expect(at.save).toHaveBeenCalledOnce();
    expect(reloadAsks()).toBe(false);
    await at.leave();
    expect(reloadAsks()).toBe(false);
  });

  it("is sent once when the person leaves meanwhile, and waits for that answer", async () => {
    const answer = Promise.withResolvers();
    const at = site(form, lang, vi.fn(() => answer.promise));
    await at.write();
    await form.press();
    expect(at.save).toHaveBeenCalledOnce();
    await at.leave();
    expect(await at.back()).toHaveValue(TEXT);
    if (form.Page !== Problem) {
      await form.press();
      expect(at.save).toHaveBeenCalledOnce();
      await act(async () => { answer.resolve(receipt); });
      await settle();
    } else {
      // Leaving ends the wait for a report; the same receipt key goes again.
      await form.press();
      await act(async () => { answer.resolve(receipt); });
      await settle();
      const keys = at.save.mock.calls.map(([, { p_report: report }]) => report.submissionKey);
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
    }
    expect(typedNow()).not.toContain(TEXT);
    expect(reloadAsks()).toBe(false);
    // Said to the person who came back: words that only vanish are sent again.
    if (form.says) expect(document.body).toHaveTextContent(form.says(at.tr));
  });

  if (form.Page !== Problem) it("leaves nothing when it was sent after the person left", async () => {
    const answer = Promise.withResolvers();
    const at = site(form, lang, vi.fn(() => answer.promise));
    await at.write();
    await form.press();
    await at.leave();
    await act(async () => { answer.resolve(receipt); });
    await settle();
    expect(reloadAsks()).toBe(false);
    await at.show({ shown: true });
    expect(typedNow()).not.toContain(TEXT);
    expect(at.save).toHaveBeenCalledOnce();
  });

  it.each([["refused", refused], ["lost", () => new TypeError("Failed to fetch")]])("comes back with the reason when its sending was %s", async (_state, failure) => {
    const answer = Promise.withResolvers();
    answer.promise.catch(() => {});
    const at = site(form, lang, vi.fn(() => answer.promise));
    await at.write();
    await form.press();
    await at.leave();
    await act(async () => { answer.reject(failure()); });
    await settle();
    expect(await at.back()).toHaveValue(TEXT);
    // A first send that was refused was never kept: feedback has nothing to say.
    if (form.Page === Feedback && failure === refused) return;
    expect([...document.querySelectorAll('[role="alert"], .mwl-error, .xus-note--error')].map((alert) => alert.textContent).join("")).not.toBe("");
  });
});

describe("closing asks", () => {
  const of = (name) => FORMS.find(({ form }) => form === name);
  it.each(["en", "es"])("before Cancel drops a problem report, and keeps it on another page for the page it is about (%s)", async (lang) => {
    const at = site(of("a problem report"), lang);
    const field = await at.write();
    await click(at.tr("problemReport.cancel"));
    expect(screen.getByRole("dialog")).toHaveAccessibleName(at.tr("leave.title", { list: at.tr("problemReport.leave") }));
    await click(at.tr("confirmAction.cancel"));
    expect(field).toHaveValue(TEXT);
    await at.show({ extra: { pathname: "/m/cases" } });
    expect(typedNow()).not.toContain(TEXT);
    await at.show({ extra: { pathname: "/m/messages" } });
    expect(await at.open()).toHaveValue(TEXT);
    await click(at.tr("problemReport.cancel"));
    await click(at.tr("leave.discard"));
    expect(document.querySelector(".page-explainer__report")).toBeNull();
    expect(reloadAsks()).toBe(false);
  });

  it.each(["en", "es"])("before Cancel drops an edit of a workload entry, and says when the entry changed meanwhile (%s)", async (lang) => {
    const at = site(of("an edit of a workload entry"), lang);
    await at.write();
    await at.leave();
    await at.show({ extra: { remarks: "Changed on the phone" } });
    expect(await at.back()).toHaveValue(TEXT);
    expect(screen.getByText(at.tr("workload.config.editStale"))).toBeInTheDocument();
    await click(at.tr("workload.config.cancel"));
    expect(screen.getByRole("dialog")).toHaveAccessibleName(at.tr("leave.title", { list: at.tr("workload.config.leaveEdit", { date: editedOn }) }));
    await click(at.tr("leave.discard"));
    expect(document.querySelector(".workload-configured-form")).toBeNull();
    expect(reloadAsks()).toBe(false);
  });
});

it.each([
  ["a timeout", Object.assign(new Error("The request took too long"), { name: "TimeoutError" })],
  ["a gateway error", Object.assign(new Error("Bad gateway"), { status: 502 })],
])("the pay log never says that a save failed after %s, and reads the list again", async (_name, error) => {
  const at = site(FORMS.find((item) => item.form === "a pay and proof entry"), "en", vi.fn(async () => { throw error; }));
  await at.write();
  await buttons('.pay-proof-log__form button[type="submit"]')();
  // #15633: the entry carried a key, so saving it again is safe, and the form says so.
  expect(document.querySelector(".pay-proof-log__form")).toHaveTextContent(at.tr("payProofLog.maybeSaved"));
  expect(document.querySelector(".pay-proof-log__form")).not.toHaveTextContent(at.tr("payProofLog.saveFailed"));
});

it("a case made while the person was away stops asking, and a second begun title stays", async () => {
  const answer = Promise.withResolvers();
  const entries = [proofEntry, { ...proofEntry, id: "e3", title: "Second entry" }];
  const client = { rpc: async (name) => {
    if (name === "list_my_evidence_log_entries") return { data: { enabled: true, timeZone: "America/New_York", entries, cases: [] }, error: null };
    return { data: await answer.promise, error: null };
  } };
  const at = site({ ...FORMS.find((item) => item.name === "payProofLog.leaveNewCase"), Page: () => <PayAndProofLog client={client} /> }, "en");
  await screen.findByText("Second entry");
  const card = (title) => screen.getByRole("heading", { name: title }).closest("article");
  const begin = (title, words) => {
    fireEvent.click(within(card(title)).getByRole("button", { name: at.tr("payProofLog.openNewCaseToggle") }));
    type(card(title).querySelector(".pay-proof-log__new-case input"), words);
  };
  begin("Second entry", "The other case");
  begin("Night shift", TEXT);
  fireEvent.click(within(card("Night shift")).getByRole("button", { name: at.tr("payProofLog.attachNewCaseButton") }));
  await settle();
  await at.leave();
  entries[0] = { ...proofEntry, attachedCaseId: "c1", attachedCase: { id: "c1", reference: "GR-1", title: TEXT } };
  await act(async () => { answer.resolve(entries[0]); });
  await settle();
  expect(reloadAsks()).toBe(true);
  await at.show({ shown: true });
  expect(card("Night shift").querySelector(".pay-proof-log__new-case")).toBeNull();
  fireEvent.click(within(card("Second entry")).getByRole("button", { name: at.tr("payProofLog.openNewCaseToggle") }));
  expect(card("Second entry").querySelector(".pay-proof-log__new-case input")).toHaveValue("The other case");
  type(card("Second entry").querySelector(".pay-proof-log__new-case input"), "");
  expect(reloadAsks()).toBe(false);
});

it.each(["a grade to publish", "a rate to publish"])("%s: words changed after a return stay when the answer to the first ones comes", async (name) => {
  const answer = Promise.withResolvers();
  const form = FORMS.find((item) => item.form === name);
  const at = site(form, "en", vi.fn(() => answer.promise));
  await at.write();
  await form.press();
  await at.leave();
  const field = await at.back();
  type(field, "Changed since");
  await act(async () => { answer.resolve({ id: "saved-1" }); });
  await settle();
  expect(field).toHaveValue("Changed since");
  expect(document.body).toHaveTextContent(form.says(at.tr));
  expect(reloadAsks()).toBe(true);
});

// The server stores nothing for a key it has seen: other words under the old
// key would be answered as normal and lost.
it.each(["app feedback", "a problem report"])("%s goes again under its key, and under a new one once the words are changed", async (name) => {
  const form = FORMS.find((item) => item.form === name);
  const at = site(form, "en", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  await at.write();
  await form.press();
  await at.leave();
  // eslint-disable-next-line no-useless-assignment -- the last assignment documents the step
  let field = await at.back();
  await form.press();
  await at.leave();
  field = await at.back();
  type(field, "Changed after the lost answer");
  await form.press();
  const sent = at.save.mock.calls.map(([, args]) => ({ key: args.p_client_key ?? args.p_report.submissionKey, words: args.p_body ?? args.p_report.description }));
  expect(sent.map(({ words }) => words)).toEqual([TEXT, TEXT, "Changed after the lost answer"]);
  expect(sent[1].key).toBe(sent[0].key);
  expect(sent[2].key).toMatch(/^[\da-f-]{36}$/);
  expect(sent[2].key).not.toBe(sent[0].key);
});

it("a workload entry sent while the member reads another tab is confirmed there, and its receipt waits", async () => {
  const answer = Promise.withResolvers();
  const form = FORMS[0];
  const at = site(form, "en", vi.fn(() => answer.promise));
  await at.write();
  await form.press();
  await click(at.tr("workload.tab.history"));
  await act(async () => { answer.resolve(form.receipt); });
  await settle();
  expect(reloadAsks()).toBe(false);
  await click(at.tr("workload.tab.submit"));
  expect(screen.getByText(at.tr("workload.receipt", { code: "WL-1" }))).toBeInTheDocument();
  expect(await at.open()).toHaveValue("");
});
