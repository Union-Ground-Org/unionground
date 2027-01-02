import { sentAlert, wire } from "./helpers/emergencyResolveFixture";
// The other long forms of a member keep what was typed through a menu press
// (src/lib/keptDrafts.jsx): Member support, the questions to coworkers, the
// weekly question and the surveys. The words belong to one person, chapter and
// hat, never reach the browser's storage, and are not sent twice when the
// member leaves while they are being sent. tests/member-case-drafts.test.jsx
// has the forms of My cases.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { engagementApi } from "../src/features/engagement/api.js";
import { MemberEngagement } from "../src/features/engagement/MemberEngagement.jsx";
import { createQaRpcAdapter } from "../src/features/qa/adapter.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildQaActor } from "../src/lib/mi1QaWiring.js";
import { EMERGENCY_SCENARIOS } from "../src/features/memberSupport/contract.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { MemberQaView } from "../src/views/MemberQaView.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";
import { VoiceView } from "../src/views/VoiceView.jsx";

vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const TEXT = "Something the member wrote at some length";
const settle = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const type = (field, value) => fireEvent.change(field, { target: { value } });
const client = (reads, save) => ({
  rpc: async (name, args) => {
    if (Object.hasOwn(reads, name)) return { data: reads[name], error: null };
    try { return { data: await save(name, args), error: null }; }
    catch (error) { return { data: null, error: { code: error.code || "", message: error.message }, status: error.status }; }
  },
});
const workspace = (extra) => ({
  state: "ready", organizationId: "org-1", staff: false, supportAccess: { mode: "member", hasCoveringSteward: true },
  accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 }, accommodations: [], emergencyChecklists: [], ...extra,
});
const supportActor = { userId: "member-1", selectedOrganizationId: "org-1", membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };
const Support = ({ save, extra }) => <MemberSupportView actor={supportActor} client={client({ get_member_support_workspace: workspace(extra) }, save)} />;
const qaActor = buildQaActor({ userId: "member-1", organizationId: "org-1", chapterId: "chapter-1", mfaSatisfied: true });
const question = (id) => ({ id, title: `Question ${id}`, preview: "A question", body: "A question", status: "open", authoredByMe: true, authorUserId: "member-1", chapterId: "chapter-1", organizationId: "org-1", createdAt: "2026-12-20T12:00:00Z", updatedAt: "2026-12-20T12:00:00Z", replies: [], upvoteCount: 0, replyCount: 0 });
const qaApis = new WeakMap();
const qaApi = (save) => {
  if (!qaApis.has(save)) qaApis.set(save, { ...createQaRpcAdapter(client({}, save)), list: async () => ({ ok: true, value: [question("q1")] }), get: async (id) => ({ ok: true, value: question(id) }) });
  return qaApis.get(save);
};
const Questions = ({ save, lang }) => <MemberQaView lang={lang} actor={qaActor} client={null} api={qaApi(save)} />;
const officerActor = buildQaActor({ userId: "steward-1", organizationId: "org-1", chapterId: "chapter-1", roles: ["steward"], organizationRoles: ["steward"], selectedHat: "steward", mfaSatisfied: true });
const OfficerQuestions = ({ save, lang }) => <MemberQaView lang={lang} actor={officerActor} client={null} api={qaApi(save)} />;
const weekly = [];
const Voice = ({ save }) => <VoiceView onSuggest={save} weeklyQuestions={weekly} onSubmitWeeklyQuestion={save} />;
const liveClient = { channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel() {} };
const Surveys = () => <MemberEngagement client={liveClient} organizationId="org-1" />;
const area = (selector) => waitFor(() => { const field = document.querySelector(selector); expect(field).toBeTruthy(); return field; });

// `sends: false`: saving the same words again changes nothing, or only moves
// them to Compass, so there is no running answer to wait for.
const FORMS = [
  { form: "an accommodation request", Page: Support, name: ["altHelpPages.leaveAccommodation"],
    open: async () => { fireEvent.click(await area('.member-support-tabs > :nth-child(2)')); return area('textarea[name="description"]'); },
    fill: () => type(document.querySelector('select[name="requestType"]'), "schedule"),
    also: () => expect(document.querySelector('select[name="requestType"]')).toHaveValue("schedule") },
  { form: "an HR contact note", Page: Support, name: ["altHelpPages.leaveHr"],
    open: async () => { fireEvent.click(await area('.member-support-tabs > :nth-child(3)')); return area('textarea[name="note"]'); },
    fill: () => { type(document.querySelector('input[name="purpose"]'), "Schedule"); type(document.querySelector('select[name="disposition"]'), "follow_up_due"); type(document.querySelector('input[name="followUpOn"]'), "2027-01-04"); },
    also: () => { expect(document.querySelector('input[name="purpose"]')).toHaveValue("Schedule"); expect(document.querySelector('input[name="followUpOn"]')).toHaveValue("2027-01-04"); } },
  { form: "emergency rights notes", Page: Support, sends: false,
    name: ["altHelpPages.leaveRights", () => ({ situation: document.querySelector('.member-support-choice[aria-pressed="true"] strong').textContent })],
    open: () => area(".member-support-form textarea:not([name])"),
    fill: () => fireEvent.click(document.querySelector(".member-support-check input")),
    also: () => expect(document.querySelector(".member-support-check input")).toBeChecked() },
  { form: "a question to coworkers", Page: Questions, name: ["qaProtection.leaveQuestion"],
    open: async (tr) => { await screen.findByText("Question q1"); const ask = screen.queryByRole("button", { name: tr("qa.askTitle") }); if (ask) fireEvent.click(ask); return area("#qa-body"); },
    fill: () => type(document.getElementById("qa-title"), "When do we meet next?"),
    also: () => expect(document.getElementById("qa-title")).toHaveValue("When do we meet next?") },
  { form: "a reply to a question", Page: Questions, name: ["qaProtection.leaveReply"],
    open: async () => { fireEvent.click((await screen.findByText("Question q1")).closest("button")); return area("#qa-follow-up"); } },
  { form: "the weekly question", Page: Voice, name: ["bevoice.leaveWeekly"],
    open: () => area("#weekly-question-draft"),
    fill: () => document.querySelectorAll(".bevoice-weekly__options input").forEach((input, index) => type(input, `Option ${index + 1}`)),
    also: () => expect([...document.querySelectorAll(".bevoice-weekly__options input")].map((input) => input.value)).toEqual(["Option 1", "Option 2"]) },
  { form: "a suggestion", Page: Voice, sends: false, name: ["bevoice.leaveSuggestion"], open: () => area(".bevoice-composer__input") },
  { form: "survey answers", Page: Surveys, sends: false, name: ["engagement.member.leaveSurvey", () => ({ title: "Workplace check" })], open: () => area(".eng-survey textarea") },
  { form: "an officer's official reply", Page: OfficerQuestions, name: ["qaProtection.leaveReply"],
    open: async () => { fireEvent.click((await screen.findByText("Question q1")).closest("button")); return area("#qa-official-reply"); } },
];
const KEYED = [FORMS[0], FORMS[1], FORMS[3], FORMS[4], FORMS[8]].map((form) => [form.form, form]);

beforeAll(() => loadLanguage("es"));
beforeEach(() => {
  window.scrollTo = vi.fn();
  vi.spyOn(engagementApi, "loadMember").mockImplementation(async () => ({ surveys: [{ id: "survey-1", title: "Workplace check", cadence: "one_off", session: { answers: {}, status: "in_progress" },
    questions: [{ id: "why", type: "paragraph", label: "Tell us more" }] }] }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearDeviceParityState(); localStorage.clear(); window.history.replaceState({}, "", "/"); });

function Site({ Page, shown, scope, lang, save, extra }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{shown ? <Page save={save} extra={extra} lang={lang} /> : <h1>Home</h1>}</KeptDraftsProvider></LanguageProvider>;
}
function site(form, lang, save = vi.fn(async () => ({}))) {
  const state = { Page: form.Page, shown: true, scope: "robin", lang, save };
  const view = render(<Site {...state} />);
  const show = async (changes) => { Object.assign(state, changes); view.rerender(<Site {...state} />); await settle(); };
  const tr = (key, vars) => t(lang, key, vars);
  const open = () => form.open(tr);
  return { tr, save, open, show, leave: async () => { await show({ shown: false }); clearDeviceParityState(); }, back: async () => { await show({ shown: true }); return open(); },
    write: async () => { const field = await open(); form.fill?.(); type(field, TEXT); await settle(); return field; } };
}
const reloadAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state]);
const submit = async (field) => { await act(async () => { fireEvent.submit(field.closest("form")); }); await settle(); };

describe.each(["en", "es"].flatMap((lang) => FORMS.map((form) => ({ ...form, lang }))))("$form ($lang)", (form) => {
  const { lang, name: [label, vars], also, sends = true } = form;

  it("comes back after a menu press, and is named before a change of hat or chapter", async () => {
    const at = site(form, lang);
    expect(reloadAsks()).toBe(false);
    await at.write();
    const name = at.tr("leave.title", { list: at.tr(label, vars?.()) });
    expect(allowWorkspaceNavigation("/m/home")).toBe(true);
    await at.leave();
    expect(reloadAsks()).toBe(true);
    expect(stored()).not.toContain(TEXT);
    act(() => { expect(allowWorkspaceNavigation("/m/steward", { scopeChange: true })).toBe(false); });
    expect(screen.getByRole("dialog")).toHaveAccessibleName(name);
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
    expect(await at.back()).toHaveValue("");
    await at.leave();
    await at.show({ scope: "robin" });
    expect(await at.back()).toHaveValue("");
  });

  it("is emptied while still on screen when the person, chapter or hat changes", async () => {
    const at = site(form, lang);
    await at.write();
    await at.show({ scope: "casey" });
    expect([...document.querySelectorAll("input, textarea")].map((field) => field.value)).not.toContain(TEXT);
    expect(reloadAsks()).toBe(false);
  });

  if (!sends) return;

  it("leaves nothing when it was sent after the member left, and is sent once", async () => {
    const answer = Promise.withResolvers();
    const at = site(form, lang, vi.fn(() => answer.promise));
    await submit(await at.write());
    expect(at.save).toHaveBeenCalledOnce();
    await at.leave();
    await act(async () => { answer.resolve({ id: "saved-1" }); });
    await settle();
    expect(reloadAsks()).toBe(false);
    expect((await at.back())?.value ?? "").toBe("");
    expect(at.save).toHaveBeenCalledOnce();
  });

  it("cannot be sent a second time while its first answer is still out", async () => {
    const answer = Promise.withResolvers();
    const at = site(form, lang, vi.fn(() => answer.promise));
    await submit(await at.write());
    await at.leave();
    const field = await at.back();
    expect(field).toHaveValue(TEXT);
    await submit(field);
    expect(at.save).toHaveBeenCalledOnce();
    await act(async () => { answer.resolve({ id: "saved-1" }); });
    await settle();
    expect(reloadAsks()).toBe(false);
    expect(at.save).toHaveBeenCalledOnce();
  });

  it.each([
    ["refused", () => Object.assign(new Error("not allowed"), { code: "42501", status: 403 })],
    ["lost", () => new TypeError("Failed to fetch")],
  ])("comes back with the reason when its sending was %s", async (_state, failure) => {
    const answer = Promise.withResolvers();
    const at = site(form, lang, vi.fn(() => answer.promise));
    await submit(await at.write());
    await at.leave();
    await act(async () => { answer.reject(failure()); });
    await settle();
    const field = await at.back();
    await settle();
    expect(field).toHaveValue(TEXT);
    expect([...field.closest("form").querySelectorAll('[role="alert"]')].map((alert) => alert.textContent).join("")).not.toBe("");
  });
});

// #15918: the member came back to a free button, as if no alert had gone out.
// The page opens on its first situation, and the alert was for another one.
describe.each(["en", "es"])("an alert to a Steward left while it was being sent (%s)", (lang) => {
  const tr = (key, vars) => t(lang, key, vars);
  const situation = EMERGENCY_SCENARIOS[1];
  const alertButton = () => document.querySelector(".member-support-form .member-support-button--urgent");
  const pressed = () => [...document.querySelectorAll(".member-support-choice")].findIndex((choice) => choice.getAttribute("aria-pressed") === "true");
  const onItsWay = () => screen.queryByText(tr("altHelpPages.alertOnItsWay"));
  const leftWhileSending = async () => {
    const answers = [];
    const save = vi.fn((name) => { const answer = Promise.withResolvers(); answers.push(answer); return name === "alert_member_emergency_steward" ? answer.promise : null; });
    const at = site({ Page: Support, open: () => area(".member-support-form") }, lang, save);
    await at.open();
    fireEvent.click(document.querySelectorAll(".member-support-choice")[1]);
    fireEvent.click(alertButton());
    await settle();
    expect(onItsWay()).toHaveAttribute("role", "status");
    await at.leave();
    return { ...at, answers };
  };
  const arrived = { ...sentAlert, scenario: situation.id };

  it("shows its situation and says so until the answer comes, and sends no second one", async () => {
    const at = await leftWhileSending();
    await at.back();
    expect(pressed()).toBe(1);
    expect(onItsWay()).toHaveAttribute("role", "status");
    expect(alertButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(alertButton());
    // It keeps no other situation waiting, and is still there on return to its own.
    fireEvent.click(document.querySelectorAll(".member-support-choice")[0]);
    await settle();
    expect(onItsWay()).toBeNull();
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(document.querySelectorAll(".member-support-choice")[1]);
    await settle();
    expect(onItsWay()).toHaveAttribute("role", "status");
    expect(alertButton()).toHaveAttribute("aria-disabled", "true");
    await act(async () => { at.answers[0].resolve(arrived); });
    await settle();
    expect(onItsWay()).toBeNull();
    expect(alertButton()).toHaveAttribute("disabled");
    expect(at.save).toHaveBeenCalledOnce();
    expect(reloadAsks()).toBe(false);
  });

  it("says on return that it was not sent, and can be pressed again", async () => {
    const at = await leftWhileSending();
    await act(async () => { at.answers[0].reject(new TypeError("Failed to fetch")); });
    await settle();
    await at.back();
    expect(pressed()).toBe(1);
    expect(onItsWay()).toBeNull();
    expect(document.querySelector('.member-support-form [role="alert"]')).toBeTruthy();
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(alertButton());
    await act(async () => { at.answers[1].resolve(arrived); });
    await settle();
    expect(at.save).toHaveBeenCalledTimes(2);
    expect(alertButton()).toHaveAttribute("disabled");
  });

  it.each([
    ["is still on its way", () => {}],
    ["did not go out", (answer) => answer.reject(new TypeError("Failed to fetch"))],
  ])("keeps the notes typed for the first situation while the alert for another one %s", async (_state, end) => {
    const answer = Promise.withResolvers();
    const at = site(FORMS[2], lang, vi.fn((name) => (name === "alert_member_emergency_steward" ? answer.promise : null)));
    await at.write();
    fireEvent.click(document.querySelectorAll(".member-support-choice")[1]);
    fireEvent.click(alertButton());
    await settle();
    await at.leave();
    await act(async () => { end(answer); });
    await settle();
    await at.back();
    await settle();
    expect(pressed()).toBe(1);
    expect(document.querySelector(".member-support-form textarea:not([name])")).toHaveValue("");
    expect(reloadAsks()).toBe(true);
    fireEvent.click(document.querySelectorAll(".member-support-choice")[0]);
    await settle();
    expect(document.querySelector(".member-support-form textarea:not([name])")).toHaveValue(TEXT);
    FORMS[2].also();
  });

  it("asks nothing and shows nothing once it arrived before the member came back", async () => {
    const at = await leftWhileSending();
    await act(async () => { at.answers[0].resolve(arrived); });
    await settle();
    expect(reloadAsks()).toBe(false);
    await at.back();
    expect(onItsWay()).toBeNull();
    expect(document.querySelector('.member-support-form [role="alert"]')).toBeNull();
  });
});

// #15918: an alert whose answer never comes blocked every situation.
describe.each(["en", "es"])("an alert to a Steward without an answer (%s)", (lang) => {
  const tr = (key, vars) => t(lang, key, vars);
  const alertButton = () => document.querySelector(".member-support-form .member-support-button--urgent");
  const choose = async (index) => { fireEvent.click(document.querySelectorAll(".member-support-choice")[index]); await settle(); };
  const lostWords = () => screen.queryByText(tr("altHelpPages.alertNotConfirmed"));
  const checkIt = () => screen.queryByRole("button", { name: tr("altHelpPages.alertCheck") });
  const wait = async (ms) => { await act(async () => { vi.advanceTimersByTime(ms); }); await settle(); };
  const label = (index) => document.querySelectorAll(".member-support-choice strong")[index].textContent;
  const row = (index, extra) => ({ id: `44444444-4444-4444-8444-44444444444${index}`, attemptId: wire.a, replayed: false, newerKept: false, memberUserId: "member-1", scenario: EMERGENCY_SCENARIOS[index].id, status: "alerted", completedSteps: [], notes: "", stewardsNotified: 1, alertedAt: "2026-12-24T12:00:00Z", ...extra });
  let rows; let readable;
  const opened = async () => {
    rows = []; readable = true;
    const answers = [];
    const calls = vi.fn((name, args) => { const answer = Promise.withResolvers(); answers.push(answer); return answer.promise.then((index) => {
      if (typeof index === "object") { rows = [...rows.filter((item) => item.scenario !== index.scenario), index]; return index; }
      rows = [...rows.filter((item) => item.scenario !== args.p_scenario), row(index)]; return rows.at(-1);
    }); });
    let reads = 0;
    const Page = () => <MemberSupportView actor={supportActor} client={{ rpc: async (name, args) => {
      if (name === "get_member_support_workspace") reads += 1;
      if (name === "get_member_support_workspace") return readable ? { data: workspace({ emergencyChecklists: rows }), error: null } : { data: null, error: { code: "57014", message: "canceling statement" } };
      try { return { data: await calls(name, args), error: null }; } catch (error) { return { data: null, error: { code: error.code || "", message: error.message } }; }
    } }} />;
    const at = site({ Page, open: () => area(".member-support-form") }, lang);
    await at.open();
    return { ...at, answers, reads: () => reads, sent: () => calls.mock.calls.map(([name, args]) => [name, args.p_scenario]), notes: () => document.querySelector(".member-support-form textarea:not([name])") };
  };
  const alert = (index) => ["alert_member_emergency_steward", EMERGENCY_SCENARIOS[index].id];
  beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it("can be sent for another situation at once, and each answer goes to its own", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    fireEvent.click(alertButton());
    await settle();
    expect(document.querySelector('.member-support-form button[type="submit"]')).toHaveAttribute("aria-disabled", "true");
    await choose(1);
    expect(document.querySelector('.member-support-form button[type="submit"]')).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(alertButton());
    await settle();
    expect(at.sent()).toEqual([alert(0), alert(1)]);
    await act(async () => { at.answers[0].resolve(0); });
    await settle();
    // Told where the member is now, with the name of its situation.
    expect(screen.getByText(label(0), { selector: ".member-support-form strong" }).closest("[aria-live]")).toBeTruthy();
    expect(alertButton()).not.toHaveAttribute("disabled");
    await act(async () => { at.answers[1].resolve(1); });
    await settle();
    expect(alertButton()).toHaveAttribute("disabled");
    await choose(0);
    expect(alertButton()).toHaveAttribute("disabled");
    expect(at.sent()).toHaveLength(2);
    expect(reloadAsks()).toBe(false);
  });

  it("says after a while that nothing is confirmed, and can be sent again; one answer is enough", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await wait(14_000);
    expect([lostWords(), checkIt()]).toEqual([null, null]);
    await wait(1_500);
    expect(lostWords()).toHaveAttribute("role", "alert");
    expect(screen.queryByText(tr("altHelpPages.alertOnItsWay"))).toBeNull();
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(alertButton());
    await settle();
    expect(at.sent()).toEqual([alert(0), alert(0)]);
    expect(lostWords()).toBeNull();
    // The first one arrives after all; the second one's failure takes nothing back.
    await act(async () => { at.answers[0].resolve(0); });
    await settle();
    expect(alertButton()).toHaveAttribute("disabled");
    await act(async () => { at.answers[1].reject(new TypeError("Failed to fetch")); });
    await settle();
    expect([lostWords(), checkIt()]).toEqual([null, null]);
    expect(alertButton()).toHaveAttribute("disabled");
    await wait(30_000);
    expect(lostWords()).toBeNull();
  });

  it("is not called lost by the first one's failure while the second one is out", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await wait(15_500);
    fireEvent.click(alertButton());
    await settle();
    await act(async () => { at.answers[0].reject(new TypeError("Failed to fetch")); });
    await settle();
    expect(lostWords()).toBeNull();
    expect(screen.queryByText(tr("altHelpPages.alertOnItsWay"))).toBeInTheDocument();
    expect(alertButton()).toHaveAttribute("aria-disabled", "true");
  });

  it("is told in another situation too, and checked from there", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await choose(1);
    await wait(15_500);
    expect(lostWords().textContent).toContain(label(0));
    rows = [row(0)];
    checkIt().focus();
    fireEvent.click(checkIt());
    await settle();
    expect([lostWords(), checkIt()]).toEqual([null, null]);
    expect(document.activeElement).not.toBe(document.body);
    await choose(0);
    expect(alertButton()).toHaveAttribute("disabled");
    expect(at.sent()).toEqual([alert(0)]);
  });

  it.each([
    ["did not arrive", () => { rows = []; }, "altHelpPages.alertNotArrived"],
    ["is not known, because the page cannot be read", () => { readable = false; }, "altHelpPages.alertNotConfirmed"],
  ])("says when a check finds that it %s, and can be sent again", async (_state, now, words) => {
    const at = await opened();
    fireEvent.click(alertButton());
    await act(async () => { at.answers[0].reject(new TypeError("Failed to fetch")); });
    await settle();
    expect(lostWords()).toHaveAttribute("role", "alert");
    now();
    fireEvent.click(checkIt());
    await settle();
    expect(screen.getByText(tr(words))).toHaveAttribute("role", "alert");
    expect(document.querySelector(".member-support-form")).toBeTruthy();
    readable = true;
    fireEvent.click(alertButton());
    await settle();
    expect(at.sent()).toEqual([alert(0), alert(0)]);
  });

  it("does not take an earlier, resolved alert for the last one", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await wait(15_500);
    fireEvent.click(alertButton());
    await wait(15_500);
    rows = [row(0, { status: "resolved", resolvedAt: "2026-12-24T12:05:00Z" })];
    fireEvent.click(checkIt());
    await settle();
    expect(screen.getByText(tr("altHelpPages.alertEarlierResolved"))).toHaveAttribute("role", "alert");
    expect(alertButton()).not.toHaveAttribute("disabled");
    expect(at.sent()).toHaveLength(2);
  });

  const nobody = (index, at = "2026-12-24T12:00:00Z") => row(index, { stewardsNotified: 0, alertedAt: at });
  const notes = () => [...document.querySelectorAll('[data-alert-reach="unreached"]')];
  const submitButton = () => document.querySelector('.member-support-form button[type="submit"]');
  const sentWords = () => screen.queryByText(tr("altHelpPages.alertOnItsWay"));

  it.each([["its answer", false], ["a check", true]])("that reached nobody is told by name in another situation, after %s", async (_state, check) => {
    const at = await opened();
    const words = at.notes();
    fireEvent.click(alertButton());
    await settle();
    type(words, "Typed after the alert");
    await choose(1);
    if (check) {
      await wait(15_500);
      rows = [nobody(0)];
      fireEvent.click(checkIt());
    } else await act(async () => { at.answers[0].resolve(nobody(0)); });
    await settle();
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toHaveAttribute("role", "alert");
    expect(notes()[0]).toHaveTextContent(label(0));
    // Newer words are not saved, so it does not say that they are.
    expect(notes()[0].textContent).not.toMatch(/notes are saved|notas están guardadas/);
    expect(lostWords()).toBeNull();
    await choose(0);
    expect(notes()).toHaveLength(1);
    expect(at.notes()).toHaveValue("Typed after the alert");
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
  });

  it("can be sent again at once after a check found that it reached nobody, while its answer is still out", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await wait(15_500);
    rows = [nobody(0)];
    fireEvent.click(checkIt());
    await settle();
    expect(notes()[0]).toHaveAttribute("role", "alert");
    expect(sentWords()).toBeNull();
    expect(submitButton()).not.toHaveAttribute("aria-disabled", "true");
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(alertButton());
    await settle();
    expect(at.sent()).toHaveLength(2);
    expect(sentWords()).toBeInTheDocument();
  });

  it("is not silenced by an earlier one that reached nobody", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await wait(15_500);
    fireEvent.click(alertButton());
    await wait(5_000);
    await act(async () => { at.answers[0].resolve(nobody(0)); });
    await settle();
    expect(notes()).toHaveLength(1);
    expect(sentWords()).toBeNull();
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    // The second one has its own clock, and an answer that counts.
    await wait(10_500);
    expect(lostWords()).toHaveAttribute("role", "alert");
    await act(async () => { at.answers[1].resolve(row(0, { attemptId: wire.b, alertedAt: "2026-12-24T12:01:00Z" })); });
    await settle();
    expect([lostWords(), checkIt(), notes().length]).toEqual([null, null, 0]);
    expect(alertButton()).toHaveAttribute("disabled");
  });

  it("is not taken for arrived because an earlier one reached nobody", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await act(async () => { at.answers[0].resolve(nobody(0)); });
    await settle();
    fireEvent.click(alertButton());
    await act(async () => { at.answers[1].reject(new TypeError("Failed to fetch")); });
    await settle();
    fireEvent.click(checkIt());
    await settle();
    expect(screen.getByText(tr("altHelpPages.alertNotArrived"))).toHaveAttribute("role", "alert");
    // Sent once more, and this time it did arrive, again to nobody.
    fireEvent.click(alertButton());
    await act(async () => { at.answers[2].reject(new TypeError("Failed to fetch")); });
    await settle();
    rows = [{ ...nobody(0, "2026-12-24T12:09:00Z"), attemptId: wire.b }];
    fireEvent.click(checkIt());
    await settle();
    expect(screen.queryByText(tr("altHelpPages.alertNotArrived"))).toBeNull();
    expect(notes()).toHaveLength(1);
  });

  it("is not called unconfirmed once another read shows that a Steward was told", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await wait(15_500);
    await choose(1);
    fireEvent.click(alertButton());
    await choose(2);
    await wait(5_000);
    // A save here reads the page again: both alerts are on it.
    rows = [row(0), row(1)];
    fireEvent.click(submitButton());
    await act(async () => { at.answers[2].resolve(row(2, { status: "draft", alertedAt: null, stewardsNotified: null })); });
    await settle();
    await wait(20_000);
    expect([lostWords(), checkIt()]).toEqual([null, null]);
    await choose(1);
    expect([lostWords(), checkIt(), sentWords()]).toEqual([null, null, null]);
    expect(alertButton()).toHaveAttribute("disabled");
    await choose(0);
    expect([lostWords(), checkIt()]).toEqual([null, null]);
    expect(alertButton()).toHaveAttribute("disabled");
    await act(async () => { at.answers[1].reject(new TypeError("Failed to fetch")); });
    await settle();
    expect(lostWords()).toBeNull();
  });

  it("does not wait for a save that never answers, only for Mark resolved of its own situation", async () => {
    const at = await opened();
    type(at.notes(), "Saved first");
    fireEvent.click(submitButton());
    await settle();
    fireEvent.click(alertButton());
    await settle();
    await choose(1);
    fireEvent.click(alertButton());
    await settle();
    expect(at.sent()).toEqual([["save_member_emergency_checklist", EMERGENCY_SCENARIOS[0].id], alert(0), alert(1)]);
    await act(async () => { at.answers[0].resolve(row(0, { status: "draft", alertedAt: null, stewardsNotified: null })); at.answers[1].resolve(nobody(0)); at.answers[2].resolve(1); });
    await settle();
    await choose(0);
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Marcar alerta como resuelta" : "Mark alert resolved" }));
    await settle();
    expect(at.sent().at(-1)[0]).toBe(wire.resolve);
    expect(alertButton()).toHaveAttribute("aria-disabled", "true");
    await choose(2);
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
  });

  const draft = (index) => row(index, { status: "draft", alertedAt: null, stewardsNotified: null });

  it.each([["saved", (answer) => answer.resolve(draft(0))], ["not saved", (answer) => answer.reject(Object.assign(new Error("not allowed"), { code: "42501" }))]])("stays unconfirmed, with its check, when the notes are %s after it", async (_state, end) => {
    const at = await opened();
    fireEvent.click(alertButton());
    await act(async () => { at.answers[0].reject(new TypeError("Failed to fetch")); });
    await settle();
    type(at.notes(), "Typed after the alert");
    fireEvent.click(submitButton());
    await settle();
    expect([lostWords(), checkIt()].map(Boolean)).toEqual([true, true]);
    await act(async () => { end(at.answers[1]); });
    await settle();
    expect(at.sent().at(-1)[0]).toBe("save_member_emergency_checklist");
    expect([lostWords(), checkIt()].map(Boolean)).toEqual([true, true]);
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
  });

  it("stays unconfirmed and can be sent again when an older save answers while it is still out", async () => {
    const at = await opened();
    type(at.notes(), "Saved first");
    fireEvent.click(submitButton());
    await settle();
    fireEvent.click(alertButton());
    await wait(15_500);
    expect(lostWords()).toHaveAttribute("role", "alert");
    await act(async () => { at.answers[0].resolve(draft(0)); });
    await settle();
    expect([lostWords(), checkIt()].map(Boolean)).toEqual([true, true]);
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(alertButton());
    await settle();
    expect(at.sent().slice(1)).toEqual([alert(0), alert(0)]);
  });

  it.each(["another read", "its own answer"])("no longer says that nobody was told once %s shows that a Steward was", async (how) => {
    const at = await opened();
    fireEvent.click(alertButton());
    await wait(15_500);
    fireEvent.click(alertButton());
    await choose(1);
    await act(async () => { at.answers[0].resolve(nobody(0)); });
    await settle();
    expect(notes()).toHaveLength(1);
    const reached = row(0, { attemptId: wire.b, alertedAt: "2026-12-24T12:01:00Z" });
    if (how === "another read") {
      rows = [reached];
      fireEvent.click(submitButton());
      await act(async () => { at.answers[2].resolve(draft(1)); });
      await settle();
      expect(notes()).toHaveLength(0);
    }
    await act(async () => { at.answers[1].resolve(reached); });
    await settle();
    expect(notes()).toHaveLength(0);
    expect(screen.getByText(label(0), { selector: ".member-support-form strong" }).closest("p")).toHaveTextContent(lang === "es" ? "Alerta urgente enviada" : "Urgent committee member alert sent");
    await choose(0);
    expect(alertButton()).toHaveAttribute("disabled");
  });

  it("is not called unconfirmed on return when the page already shows that a Steward was told", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await settle();
    await at.leave();
    rows = [row(0)];
    await at.back();
    expect(alertButton()).toHaveAttribute("disabled");
    await wait(20_000);
    expect([lostWords(), checkIt(), sentWords()]).toEqual([null, null, null]);
    await choose(1);
    expect(lostWords()).toBeNull();
  });

  it("newerKept: two unanswered alerts keep both drafts through a failed check and late replay", async () => {
    const at = await opened();
    const checks = () => screen.queryAllByRole("button", { name: tr("altHelpPages.alertCheck") });
    const drafts = ["Call after the meeting", "Call before the shift"];
    const saved = ["Phone revision one", "Phone revision two"];
    const noSuccess = () => {
      expect(document.body.textContent).not.toMatch(/notes are saved|notas están guardadas|Checklist progress saved|Progreso de la lista guardado|Urgent committee member alert sent|Alerta urgente enviada|Se envió la alerta urgente/);
      expect(at.sent()).toEqual([alert(0), alert(1)]);
    };
    for (const index of [0, 1]) {
      await choose(index);
      type(at.notes(), drafts[index]);
      fireEvent.click(alertButton());
      await settle();
    }
    await at.leave();
    await wait(16_000);
    await at.back();
    await wait(100);
    expect(checks()).toHaveLength(2);
    const reads = at.reads();
    readable = false;
    fireEvent.click(checks()[0]);
    await settle();
    expect(at.reads()).toBe(reads + 1);
    expect(checks()).toHaveLength(2);
    noSuccess();
    readable = true;
    rows = saved.map((text, index) => row(index, {
      attemptId: index ? wire.b : wire.a, notes: text, stewardsNotified: 0,
    }));
    for (const index of [0, 1]) {
      await choose(index);
      // Check the active situation; the other button sits above it.
      fireEvent.click(checks().at(-1));
      await settle();
      expect(at.reads()).toBe(reads + index + 2);
      expect(checks()).toHaveLength(1 - index);
      expect(screen.getByText(lang === "es" ? /no se guardaron con la alerta/ : /were not saved with the alert/)).toBeInTheDocument();
      expect(screen.getByText(saved[index])).toBeInTheDocument();
      expect(screen.getByText(drafts[index])).toBeInTheDocument();
      noSuccess();
    }
    await act(async () => { at.answers[0].resolve({ ...rows[0], replayed: true, newerKept: true }); });
    await settle();
    expect(checks()).toHaveLength(0);
    for (const index of [0, 1]) {
      await choose(index);
      expect(screen.getByText(saved[index])).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Seguir con lo que escribí" : "Go on with what I typed" }));
      await settle();
      expect(at.notes()).toHaveValue(drafts[index]);
      noSuccess();
    }
  });

  it("checks each unanswered situation on return without opening it or sending again", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await choose(1);
    fireEvent.click(alertButton());
    await settle();
    await at.leave();
    await wait(16_000);
    await at.back();
    await wait(100);
    const checks = screen.getAllByRole("button", { name: tr("altHelpPages.alertCheck") });
    expect(checks).toHaveLength(2);
    const reads = at.reads();
    fireEvent.click(checks[0]);
    await settle();
    expect(at.reads()).toBe(reads + 1);
    expect(checkIt()).toBeEnabled();
    expect(at.sent()).toEqual([alert(0), alert(1)]);
    rows = [row(0), row(1, { attemptId: wire.b })];
    fireEvent.click(checkIt());
    await settle();
    expect(at.reads()).toBe(reads + 2);
    expect(checkIt()).toBeNull();
    expect(alertButton()).toBeDisabled();
    await choose(1);
    expect(alertButton()).toBeDisabled();
    expect(at.sent()).toEqual([alert(0), alert(1)]);
  });

  it.each([502, 503, 504])("offers to check an alert after a gateway timeout (%i)", async (status) => {
    const at = site(FORMS[2], lang, async () => { throw Object.assign(new Error("Gateway Timeout"), { status, code: "ERROR" }); });
    await at.open();
    fireEvent.click(alertButton());
    await settle();
    expect(checkIt()).toBeEnabled();
    expect(lostWords()).toHaveAttribute("role", "alert");
  });

  it("is told after a menu press as well, and still asks before a reload", async () => {
    const at = await opened();
    fireEvent.click(alertButton());
    await settle();
    await at.leave();
    await wait(15_500);
    expect(reloadAsks()).toBe(true);
    await at.back();
    await wait(50);
    expect(lostWords()).toHaveAttribute("role", "alert");
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    await act(async () => { at.answers[0].resolve(0); });
    await settle();
    expect(lostWords()).toBeNull();
    expect(alertButton()).toHaveAttribute("disabled");
    expect(reloadAsks()).toBe(false);
  });
});

describe("emergency rights notes", () => {
  const RIGHTS = FORMS[2];
  const choose = (index) => { fireEvent.click(document.querySelectorAll(".member-support-choice")[index]); return settle(); };

  it("stay with their situation when another one is pressed, each named in the question", async () => {
    const at = site(RIGHTS, "en");
    const field = await at.write();
    const [first, second] = [...document.querySelectorAll(".member-support-choice strong")].map((node) => node.textContent);
    await choose(1);
    expect(field).toHaveValue("");
    expect(document.querySelector(".member-support-check input")).not.toBeChecked();
    type(field, "The second situation");
    await choose(0);
    expect(field).toHaveValue(TEXT);
    RIGHTS.also();
    await choose(1);
    expect(field).toHaveValue("The second situation");
    act(() => { allowWorkspaceNavigation("/m/steward", { scopeChange: true }); });
    expect(screen.getByRole("dialog")).toHaveAccessibleName(expect.stringContaining(first));
    expect(screen.getByRole("dialog")).toHaveAccessibleName(expect.stringContaining(second));
  });

  // The same form on a Steward's desk, where it is called Private incident notes.
  it.each(["en", "es"])("of a Steward come back too, and are gone under another hat (%s)", async (lang) => {
    const steward = { ...supportActor, selectedHat: "steward", organizationRoles: ["steward"], roles: ["steward"] };
    const Desk = ({ save }) => <MemberSupportView actor={steward} client={client({ get_member_support_workspace: workspace({ staff: true, viewerUserId: "member-1", supportAccess: { mode: "steward" }, mentorshipDirectory: [], hrTargets: [] }) }, save)} />;
    const at = site({ ...RIGHTS, Page: Desk }, lang);
    const field = await at.write();
    expect(field.closest("label")).toHaveTextContent(lang === "es" ? "Notas privadas del incidente" : "Private incident notes");
    await choose(1);
    expect(field).toHaveValue("");
    await choose(0);
    await at.leave();
    expect(reloadAsks()).toBe(true);
    expect(stored()).not.toContain(TEXT);
    expect(await at.back()).toHaveValue(TEXT);
    await at.leave();
    await at.show({ scope: "robin as Coordinator" });
    expect(reloadAsks()).toBe(false);
    expect(await at.back()).toHaveValue("");
  });

  it("are not taken away when the page reads itself again, and leave nothing once saved", async () => {
    const row = (notes) => ({ emergencyChecklists: [{ id: "check-1", memberUserId: "member-1", scenario: EMERGENCY_SCENARIOS[0].id, status: "saved", completedSteps: [], notes }] });
    const at = site(RIGHTS, "en");
    await at.show({ extra: row("Stored") });
    const field = await at.open();
    expect(field).toHaveValue("Stored");
    expect(reloadAsks()).toBe(false);
    type(field, TEXT);
    await at.show({ extra: row("Stored") });
    expect(field).toHaveValue(TEXT);
    expect(reloadAsks()).toBe(true);
    await at.show({ extra: row(TEXT) });
    expect(reloadAsks()).toBe(false);
    await at.show({ extra: row("Changed on the phone") });
    expect(field).toHaveValue("Changed on the phone");
  });
});

describe("Member support", () => {
  it.each([0, 1].flatMap((index) => ["en", "es"].map((lang) => [FORMS[index].form, lang, FORMS[index]])))("says that %s was sent when the member only looked at another tab meanwhile (%s)", async (_name, lang, form) => {
    const answer = Promise.withResolvers();
    const at = site(form, lang, vi.fn(() => answer.promise));
    await submit(await at.write());
    fireEvent.click(document.querySelector(".member-support-tabs > :nth-child(1)"));
    await settle();
    const field = await at.open();
    expect(field).toHaveValue(TEXT);
    await act(async () => { answer.resolve({ id: "saved-1" }); });
    await settle();
    expect(field).toHaveValue("");
    expect(field.closest("form").querySelector('[aria-live="polite"]').textContent).not.toBe("");
    expect(at.save).toHaveBeenCalledOnce();
  });
});

describe.each([["at once", 0], ["an hour later", 60 * 60_000]])("sent again with the same words after a lost answer, %s", (_when, later) => {
  afterEach(() => { vi.useRealTimers(); });
  it.each(KEYED)("%s goes under the key of the first", async (_form, form) => {
    // The words wait as long as the page is open, so their key does too.
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = site(form, "en", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await submit(await at.write());
    await at.leave();
    vi.setSystemTime(Date.now() + later);
    await submit(await at.back());
    const keys = at.save.mock.calls.map(([, args]) => args.p_idempotency_key);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[\da-f-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
  });
});

// The server stores nothing for a key it has seen: other words under the old
// key would be answered as normal and lost.
describe.each([["after leaving", true], ["on the same page", false]])("words changed after a lost answer (%s)", (_name, leaves) => {
  it.each(KEYED)("%s goes under a key of its own", async (_form, form) => {
    const at = site(form, "en", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    let field = await at.write();
    await submit(field);
    if (leaves) { await at.leave(); field = await at.back(); }
    type(field, "Changed after the lost answer");
    await submit(field);
    const [first, second] = at.save.mock.calls.map(([, args]) => args);
    expect(Object.values(second)).toContain("Changed after the lost answer");
    expect(second.p_idempotency_key).toMatch(/^[\da-f-]{36}$/);
    expect(second.p_idempotency_key).not.toBe(first.p_idempotency_key);
  });
});

it("survey answers leave nothing once they are saved, whatever order the server returns them in", async () => {
  const questions = [{ id: "why", type: "paragraph", label: "Tell us more" }, { id: "a", type: "paragraph", label: "Anything else" }];
  let answers = {};
  engagementApi.loadMember.mockImplementation(async () => ({ surveys: [{ id: "survey-1", title: "Workplace check", cadence: "one_off", session: { answers, status: "in_progress" }, questions }] }));
  vi.spyOn(engagementApi, "saveSurveySession").mockImplementation(async (_client, _id, sent) => { answers = Object.fromEntries(Object.entries(sent).reverse()); });
  const at = site(FORMS[7], "en");
  await at.write();
  type(screen.getByLabelText("Anything else"), "No");
  expect(reloadAsks()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: at.tr("engagement.member.saveForLater") }));
  await settle();
  expect(reloadAsks()).toBe(false);
  expect(screen.getByLabelText("Tell us more")).toHaveValue(TEXT);
});

// The first try had arrived although its answer was lost, and staff were quicker.
describe.each(["en", "es"])("an accommodation request sent again after it had arrived (%s)", (lang) => {
  const words = { en: ["This request had already arrived. Its status now: ", { submitted: null, under_review: "Under review", approved: "Approved by the employer" }],
    es: ["Esta solicitud ya había llegado. Su estado ahora: ", { submitted: null, under_review: "En revisión", approved: "Aprobada por el empleador" }] }[lang];
  it.each(["submitted", "under_review", "approved"].flatMap((status) => [[status, "on the page"], [status, "after leaving"]]))("says %s (%s), and the words go", async (status, where) => {
    const again = Promise.withResolvers();
    const at = site(FORMS[0], lang, vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockImplementation(() => again.promise));
    const field = await at.write();
    await submit(field);
    await submit(field);
    if (where === "after leaving") { await at.leave(); await at.back(); }
    await act(async () => { again.resolve({ id: "request-1", status }); });
    await settle();
    const form = document.querySelector('textarea[name="description"]').closest("form");
    const receipt = form.querySelector('[aria-live="polite"]').textContent;
    if (words[1][status]) expect(receipt).toBe(`${words[0]}${words[1][status]}.`);
    else { expect(receipt).not.toBe(""); expect(receipt).not.toContain(words[0]); }
    expect(document.querySelector('textarea[name="description"]')).toHaveValue("");
    expect(at.save).toHaveBeenCalledTimes(2);
    expect(reloadAsks()).toBe(false);
  });
});

// Back to the list before the answer: the box that would say it is gone.
describe.each(["en", "es"])("a reply whose question the person left (%s)", (lang) => {
  it.each([["an officer's official reply", FORMS[8]], ["a follow-up", FORMS[4]]].flatMap(([name, form]) => [[name, "untouched", form], [name, "read again", form]]))("%s says on the list that it was not sent (list %s)", async (_name, list, form) => {
    const answer = Promise.withResolvers();
    const at = site(form, lang, vi.fn(() => answer.promise));
    await submit(await at.write());
    fireEvent.click(screen.getByRole("button", { name: at.tr("qa.back") }));
    await settle();
    if (list === "read again") { fireEvent.click(document.querySelector('[data-qa-surface="list"] [aria-pressed="false"]')); await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); }); }
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { answer.reject(new TypeError("Failed to fetch")); });
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(at.tr("qa.writeUnconfirmed"));
    expect(await at.open()).toHaveValue(TEXT);
  });

  it("is asked about no longer when the question was archived after the person left the page", async () => {
    const answer = Promise.withResolvers();
    const at = site(FORMS[4], lang, vi.fn(() => answer.promise));
    await at.write();
    fireEvent.click(screen.getByRole("button", { name: at.tr("qaArchive.archive") }));
    fireEvent.click(screen.getByRole("button", { name: at.tr("qaArchive.confirm") }));
    await settle();
    await at.leave();
    expect(reloadAsks()).toBe(true);
    await act(async () => { answer.resolve({ id: "q1", archived: true }); });
    await settle();
    expect(reloadAsks()).toBe(false);
  });

  it("is asked about no longer once the page shows that somebody else removed the question", async () => {
    const at = site(FORMS[4], lang);
    await at.write();
    await at.leave();
    expect(reloadAsks()).toBe(true);
    qaApi(at.save).get = async (id) => ({ ok: true, value: { ...question(id), removedAt: "2026-12-24T12:00:00Z", removalReason: "Names a coworker" } });
    await at.show({ shown: true });
    fireEvent.click((await screen.findByText("Question q1")).closest("button"));
    await settle();
    expect(document.getElementById("qa-follow-up")).toBeNull();
    expect(reloadAsks()).toBe(false);
  });

  it("is asked about no longer once that question is archived", async () => {
    const at = site(FORMS[4], lang, vi.fn(async () => ({ id: "q1", archived: true })));
    await at.write();
    expect(reloadAsks()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: at.tr("qaArchive.archive") }));
    fireEvent.click(screen.getByRole("button", { name: at.tr("qaArchive.confirm") }));
    await settle();
    expect(at.save).toHaveBeenCalledOnce();
    expect(document.getElementById("qa-follow-up")).toBeNull();
    expect(reloadAsks()).toBe(false);
  });
});

// The form is not drawn once the question counts as sent, so nobody could
// empty it: it must not go on asking.
it.each(["en", "es"])("a weekly question that arrived although its answer was lost asks nothing any more (%s)", async (lang) => {
  const Page = ({ save, extra }) => <VoiceView onSuggest={save} weeklyQuestions={extra ?? weekly} onSubmitWeeklyQuestion={save} />;
  const at = site({ ...FORMS[5], Page }, lang, vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  await submit(await at.write());
  expect(reloadAsks()).toBe(true);
  const listed = [{ id: "weekly-1", question: TEXT, options: ["Option 1", "Option 2"], submittedByMe: true, status: "submitted" }];
  await at.show({ extra: listed });
  expect(document.querySelector("#weekly-question-draft")).toBeNull();
  expect(reloadAsks()).toBe(false);
  await at.leave();
  expect(reloadAsks()).toBe(false);
});
