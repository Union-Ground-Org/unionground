import { resolved, sentAlert, wire } from "./helpers/emergencyResolveFixture";
// Words a member typed and did not save come back over what was saved
// meanwhile, on a phone for example: the member sees both and chooses, and
// neither is saved without a press (#15831, NewerSavedChoice.jsx).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { engagementApi } from "../src/features/engagement/api.js";
import { MemberEngagement } from "../src/features/engagement/MemberEngagement.jsx";
import { EMERGENCY_SCENARIOS } from "../src/features/memberSupport/contract.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { loadLanguage, t } from "../src/lib/i18n.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";

vi.mock("../src/lib/sensitiveContentApi.js", () => ({ sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const FIRST = "Stored first";
const TYPED = "Typed on the website";
const PHONE = "Saved on the phone";
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const type = (field, value) => fireEvent.change(field, { target: { value } });
const reloadAsks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const actor = { userId: "member-1", selectedOrganizationId: "org-1", membershipStatus: "active", selectedHat: "member", organizationRoles: [], mfaSatisfied: true };
const liveClient = { channel: () => ({ on: () => ({ subscribe: () => ({}) }) }), removeChannel() {} };

// The server: what is saved now, and what the page sent.
let saved; let ticked; let sent; let hold; let slow; let status; let reached;
const checklist = (index) => ({ id: sentAlert.id, attemptId: status === "saved" ? null : wire.a, memberUserId: "member-1", scenario: EMERGENCY_SCENARIOS[index].id, status, stewardsNotified: reached, completedSteps: ticked, notes: saved });
const supportClient = { rpc: async (name, args) => {
  if (name === "get_member_support_workspace") await slow?.promise;
  if (name === "get_member_support_workspace") return { data: { state: "ready", organizationId: "org-1", staff: false, supportAccess: { mode: "member", hasCoveringSteward: true },
    accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 }, accommodations: [], emergencyChecklists: [checklist(0)] }, error: null };
  sent.push({ name, ...args });
  await hold;
  if (name === "alert_member_emergency_steward") status = "alerted";
  if (args.p_expected) {
    const { sent: earlier, ...over } = args.p_expected;
    const now = JSON.stringify([saved, ticked]);
    const newerKept = ![over, ...earlier, { notes: args.p_notes, completed_steps: args.p_completed_steps }].some((work) => JSON.stringify([work.notes, work.completed_steps]) === now);
    if (!newerKept) { saved = args.p_notes; ticked = args.p_completed_steps; }
    return { data: { ...sentAlert, stewardsNotified: reached, newerKept }, error: null };
  }
  if (/resolve/.test(name)) { status = "resolved"; return resolved; }
  if (name === "save_member_emergency_checklist" && args.p_scenario === EMERGENCY_SCENARIOS[0].id) {
    saved = args.p_notes;
    ticked = args.p_completed_steps;
  }
  return { data: { id: "check-0", ...(/alert/.test(name) ? { ...sentAlert, stewardsNotified: reached } : {}) }, error: null };
} };
const FORMS = [
  { form: "emergency rights notes", Page: () => <MemberSupportView actor={actor} client={supportClient} />, field: ".member-support-form textarea:not([name])", save: (tr) => screen.getByRole("button", { name: tr("save") }) },
  { form: "survey answers", Page: () => <MemberEngagement client={liveClient} organizationId="org-1" />, field: ".eng-survey textarea", save: (tr) => screen.getByRole("button", { name: tr("engagement.member.saveForLater") }) },
];
FORMS[0].save = () => document.querySelector('.member-support-form button[type="submit"]');

beforeAll(() => loadLanguage("es"));
beforeEach(() => {
  saved = FIRST; ticked = []; sent = []; status = "saved"; reached = 2; hold = undefined; slow = undefined; window.scrollTo = vi.fn();
  const questions = [{ id: "why", type: "paragraph", label: "Tell us more" }, { id: "pick", type: "yes_no", label: "Do you agree?" }];
  vi.spyOn(engagementApi, "loadMember").mockImplementation(async () => ({ surveys: [{ id: "survey-1", title: "Workplace check", cadence: "one_off", session: { answers: { why: saved, pick: "yes" }, status: "in_progress" }, questions }] }));
  vi.spyOn(engagementApi, "saveSurveySession").mockImplementation(async (_client, _id, answers) => { sent.push(answers); await hold; saved = answers.why; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearDeviceParityState(); localStorage.clear(); });

function Site({ Page, shown, lang }) {
  const keeper = useKeeper("robin");
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{shown ? <Page /> : <h1>Home</h1>}</KeptDraftsProvider></LanguageProvider>;
}
function site({ Page, field, save }, lang) {
  const view = render(<Site Page={Page} shown lang={lang} />);
  const tr = (key) => t(lang, key);
  const show = async (shown) => { view.rerender(<Site Page={Page} shown={shown} lang={lang} />); await settle(); };
  const text = () => document.querySelector(field);
  return { tr, text, container: view.container, open: () => waitFor(() => { expect(text()).toBeTruthy(); return text(); }), away: () => show(false), back: () => show(true),
    save: async () => { fireEvent.click(save(tr)); await settle(); }, choice: () => screen.queryByRole("group", { name: tr("newerSaved.title") }),
    choose: async (which) => { fireEvent.click(screen.getByRole("button", { name: tr(`newerSaved.use.${which}`) })); await settle(); } };
}

describe.each(["en", "es"].flatMap((lang) => FORMS.map((form) => ({ ...form, lang }))))("$form ($lang)", (form) => {
  const typedThenSavedElsewhere = async () => {
    const at = site(form, form.lang);
    type(await at.open(), TYPED);
    await at.away();
    saved = PHONE;
    await at.back();
    return at;
  };

  it("shows both texts, in place of a form that could save the old one, and saves neither by itself", async () => {
    const at = await typedThenSavedElsewhere();
    const choice = at.choice();
    expect(within(choice).getByRole("region", { name: at.tr("newerSaved.saved") })).toHaveTextContent(PHONE);
    expect(within(choice).getByRole("region", { name: at.tr("newerSaved.typed") })).toHaveTextContent(TYPED);
    expect(within(choice).getByRole("alert")).toHaveTextContent(at.tr("newerSaved.body"));
    expect(at.text()).toBeNull();
    expect(at.container.querySelector('button[type="submit"]')).toBeNull();
    expect((await axe.run(choice, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] }, rules: { "color-contrast": { enabled: false } } })).violations.map(({ id }) => id)).toEqual([]);
    expect(sent).toEqual([]);
    // Still both there after another menu press.
    await at.away();
    expect(reloadAsks()).toBe(true);
    await at.back();
    expect(at.choice()).toBeInTheDocument();
  });

  it("goes on with what was typed, and saves it only with Save", async () => {
    const at = await typedThenSavedElsewhere();
    await at.choose("typed");
    expect(at.choice()).toBeNull();
    expect(at.text()).toHaveValue(TYPED);
    expect(at.text().closest("form")).toContainElement(document.activeElement);
    expect([sent.length, reloadAsks()]).toEqual([0, true]);
    await at.save();
    expect(saved).toBe(TYPED);
    expect(at.choice()).toBeNull();
    expect(reloadAsks()).toBe(false);
  });

  it("goes on with what is saved, and leaves nothing unsaved", async () => {
    const at = await typedThenSavedElsewhere();
    await at.choose("saved");
    expect(at.text()).toHaveValue(PHONE);
    expect([sent.length, reloadAsks()]).toEqual([0, false]);
    await at.away();
    await at.back();
    expect(at.choice()).toBeNull();
    expect(await at.open()).toHaveValue(PHONE);
  });

  it("asks nothing when only one of them changed, or both say the same", async () => {
    const at = site(form, form.lang);
    await at.open();
    await at.away();
    saved = PHONE;
    await at.back();
    expect([at.choice(), (await at.open()).value]).toEqual([null, PHONE]);
    type(at.text(), TYPED);
    await at.away();
    await at.back();
    expect([at.choice(), at.text().value]).toEqual([null, TYPED]);
    await at.away();
    saved = TYPED;
    await at.back();
    expect([at.choice(), at.text().value, reloadAsks()]).toEqual([null, TYPED, false]);
  });

  it("does not take this page's own save for somebody else's", async () => {
    const at = site(form, form.lang);
    type(await at.open(), TYPED);
    let answer;
    hold = new Promise((resolve) => { answer = resolve; });
    await at.save();
    // The survey takes no typing while it saves.
    const later = form.field.startsWith(".eng") ? TYPED : "Typed later";
    type(at.text(), later);
    await act(async () => { answer(); });
    await settle();
    expect(at.choice()).toBeNull();
    expect(at.text()).toHaveValue(later);
    expect(reloadAsks()).toBe(later !== TYPED);
  });

  it("knows the person's own save whose answer was lost, also once they type on", async () => {
    const at = site(form, form.lang);
    type(await at.open(), TYPED);
    await at.away();
    saved = TYPED;
    await at.back();
    expect([at.choice(), at.text().value, reloadAsks()]).toEqual([null, TYPED, false]);
    type(at.text(), "Typed later");
    await settle();
    expect(at.choice()).toBeNull();
  });

  it("knows the person's own save when they left and were back before its answer", async () => {
    const at = site(form, form.lang);
    type(await at.open(), TYPED);
    const answers = [Promise.withResolvers()];
    hold = answers[0].promise;
    await at.save();
    await at.away();
    await at.back();
    await at.open();
    type(at.text(), "Typed later");
    await act(async () => { answers[0].resolve(); });
    await settle();
    expect([at.choice(), at.text().value]).toEqual([null, "Typed later"]);
    await at.away();
    await at.back();
    expect([at.choice(), at.text().value, saved]).toEqual([null, "Typed later", TYPED]);
    // A text from the phone is still newer than both.
    await at.away();
    saved = PHONE;
    await at.back();
    expect(at.choice()).toBeInTheDocument();
  });

  it("shows the saved words, not the ones before, when the answer comes after the person is back", async () => {
    const at = site(form, form.lang);
    type(await at.open(), TYPED);
    const answer = Promise.withResolvers();
    hold = answer.promise;
    await at.save();
    await at.away();
    await at.back();
    await at.open();
    await act(async () => { answer.resolve(); });
    await settle();
    expect([at.text().value, reloadAsks()]).toEqual([TYPED, false]);
  });

  it("knows the person's own earlier text while the page still reads the save after it", async () => {
    if (form.form !== FORMS[0].form) return;
    const at = site(form, form.lang);
    type(await at.open(), TYPED);
    slow = Promise.withResolvers();
    await at.save();
    expect(saved).toBe(TYPED);
    type(at.text(), "Typed later");
    const situations = document.querySelectorAll(".member-support-choice");
    fireEvent.click(situations[1]);
    await settle();
    fireEvent.click(situations[0]);
    await settle();
    expect(at.choice()).toBeNull();
    expect(at.text()).toHaveValue("Typed later");
    await act(async () => { slow.resolve(); });
    await settle();
    expect(at.choice()).toBeNull();
    expect(at.text()).toHaveValue("Typed later");
  });

  it("asks nothing for a blank at the end", async () => {
    const at = site(form, form.lang);
    type(await at.open(), `${PHONE} `);
    await at.away();
    saved = PHONE;
    await at.back();
    expect([at.choice(), reloadAsks()]).toEqual([null, false]);
  });
});

// The page is read again after every save on it.
it.each(["en", "es"])("rights notes: newer ones read while the member is typing stand beside theirs, and the keyboard goes along (%s)", async (lang) => {
  const at = site(FORMS[0], lang);
  await at.open();
  const other = () => document.querySelectorAll(".member-support-choice")[1];
  fireEvent.click(other());
  await settle();
  hold = new Promise((resolve) => { sent.release = resolve; });
  await at.save();
  fireEvent.click(document.querySelector(".member-support-choice"));
  await settle();
  const field = at.text();
  field.focus();
  type(field, TYPED);
  await act(async () => { saved = PHONE; ticked = [0]; sent.release(); });
  await settle();
  expect(within(at.choice()).getByRole("region", { name: at.tr("newerSaved.saved") })).toHaveTextContent(PHONE);
  expect(within(at.choice()).getByRole("region", { name: at.tr("newerSaved.typed") })).toHaveTextContent(at.tr("newerSaved.empty"));
  expect(document.activeElement).toHaveTextContent(at.tr("newerSaved.title"));
  await at.choose("typed");
  expect(at.text()).toHaveValue(TYPED);
  expect(document.querySelector(".member-support-check input")).not.toBeChecked();
});

// #15918: the member came back to a free button, as if no alert had gone out.
describe.each(["en", "es"])("an alert whose answer comes after another page was opened (%s)", (lang) => {
  const alertButton = () => document.querySelector(".member-support-form .member-support-button--urgent");
  const onItsWay = () => screen.queryByText(t(lang, "altHelpPages.alertOnItsWay"));
  const leftWhileSending = async () => {
    const answer = Promise.withResolvers();
    hold = answer.promise;
    const at = site(FORMS[0], lang);
    await at.open();
    fireEvent.click(alertButton());
    await settle();
    expect(onItsWay()).toBeInTheDocument();
    await at.away();
    return { ...at, answer };
  };

  it("says that it is being sent until the answer comes, and sends no second one", async () => {
    const at = await leftWhileSending();
    await at.back();
    expect(onItsWay()).toHaveAttribute("role", "status");
    expect(alertButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(alertButton());
    await act(async () => { at.answer.resolve(); });
    await settle();
    expect(onItsWay()).toBeNull();
    expect(alertButton()).toHaveAttribute("disabled");
    expect(document.querySelector(".member-support-status")).not.toHaveTextContent(lang === "es" ? "Sin comenzar" : "Not started");
    expect(sent.map(({ name }) => name)).toEqual(["alert_member_emergency_steward"]);
    expect(reloadAsks()).toBe(false);
  });

  it("says on return that it was not sent, and can be pressed again", async () => {
    const at = await leftWhileSending();
    await act(async () => { at.answer.reject(new TypeError("Failed to fetch")); });
    await settle();
    hold = undefined;
    await at.back();
    expect(onItsWay()).toBeNull();
    expect(document.querySelector('.member-support-form [role="alert"]')).toBeTruthy();
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(alertButton());
    await settle();
    expect(sent).toHaveLength(2);
    expect(alertButton()).toHaveAttribute("disabled");
  });

  it("asks nothing and shows nothing once it arrived before the member came back", async () => {
    const at = await leftWhileSending();
    await act(async () => { at.answer.resolve(); });
    await settle();
    expect(reloadAsks()).toBe(false);
    await at.back();
    expect(onItsWay()).toBeNull();
    expect(alertButton()).toHaveAttribute("disabled");
  });
});

// Where the choice (#15831) and an alert on its way (#15918) meet: the member
// left while it was being sent, and something newer was saved on the phone.
describe.each(["en", "es"])("rights notes: an alert still on its way beside two texts (%s)", (lang) => {
  const alertButton = () => document.querySelector(".member-support-form .member-support-button--urgent");
  const saveButton = () => document.querySelector('.member-support-form button[type="submit"]');
  const onItsWay = () => screen.queryByText(t(lang, "altHelpPages.alertOnItsWay"));
  const use = (at, which) => screen.getByRole("button", { name: at.tr(`newerSaved.use.${which}`) });
  const both = (at) => {
    expect(within(at.choice()).getByRole("region", { name: at.tr("newerSaved.saved") })).toHaveTextContent(PHONE);
    expect(within(at.choice()).getByRole("region", { name: at.tr("newerSaved.typed") })).toHaveTextContent(TYPED);
  };
  const send = () => { const answer = Promise.withResolvers(); answer.promise.catch(() => {}); hold = answer.promise; fireEvent.click(alertButton()); return answer; };
  const ends = async (answer, failure) => { await act(async () => { if (failure) answer.reject(new TypeError("Failed to fetch")); else answer.resolve(); }); await settle(); };
  const failed = () => document.querySelector('.member-support-form > [role="alert"]');
  // The alert carries the typed words; the phone saves while it is out.
  const alertThenPhone = async () => {
    const at = site(FORMS[0], lang);
    type(await at.open(), TYPED);
    const answer = send();
    await settle();
    await at.away();
    saved = PHONE;
    await at.back();
    both(at);
    expect(onItsWay()).toBeInTheDocument();
    return { at, answer };
  };
  // Both texts stand already; the alert carries the saved one.
  const choiceThenAlert = async () => {
    const at = site(FORMS[0], lang);
    type(await at.open(), TYPED);
    await at.away();
    saved = PHONE;
    await at.back();
    const answer = send();
    await settle();
    await at.away();
    await at.back();
    both(at);
    expect(onItsWay()).toBeInTheDocument();
    return { at, answer };
  };

  it("shows both, and the choice waits for an alert that carries the typed one", async () => {
    const { at, answer } = await alertThenPhone();
    for (const which of ["saved", "typed"]) {
      expect(use(at, which)).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(use(at, which));
    }
    both(at);
    await ends(answer);
    // The alert arrived after the phone saved. The member still chooses.
    both(at);
    expect([onItsWay(), saved]).toEqual([null, PHONE]);
    expect(alertButton()).toHaveAttribute("disabled");
    expect(reloadAsks()).toBe(true);
    await at.choose("typed");
    expect(at.text()).toHaveValue(TYPED);
    expect(saved).toBe(PHONE);
    expect(sent).toHaveLength(1);
  });

  it("frees the choice when that alert did not go out, and says so", async () => {
    const { at, answer } = await alertThenPhone();
    await ends(answer, true);
    both(at);
    expect([onItsWay(), saved]).toEqual([null, PHONE]);
    expect(failed()).toBeTruthy();
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    await at.choose("saved");
    expect([at.choice(), at.text().value]).toEqual([null, PHONE]);
    expect(sent).toHaveLength(1);
  });

  it("lets the member choose while an alert carries the saved one, and saves only after it", async () => {
    const { at, answer } = await choiceThenAlert();
    await at.choose("typed");
    expect(at.text()).toHaveValue(TYPED);
    expect(saveButton()).toHaveAttribute("aria-disabled", "true");
    await at.save();
    fireEvent.submit(document.querySelector(".member-support-form"));
    expect(sent).toHaveLength(1);
    await ends(answer);
    expect([at.text().value, saved, onItsWay()]).toEqual([TYPED, PHONE, null]);
    expect(reloadAsks()).toBe(true);
    hold = undefined;
    await at.save();
    expect([saved, sent.length, reloadAsks()]).toEqual([TYPED, 2, false]);
  });

  it("keeps both when that alert did not go out, says so, and can be pressed again", async () => {
    const { at, answer } = await choiceThenAlert();
    await ends(answer, true);
    both(at);
    expect(failed()).toBeTruthy();
    hold = undefined;
    fireEvent.click(alertButton());
    await settle();
    expect(sent.map(({ p_notes: notes }) => notes)).toEqual([PHONE, PHONE]);
    expect(alertButton()).toHaveAttribute("disabled");
    both(at);
  });
});

// The page cannot know what was saved since it was read, and reads nothing first
// while a Steward is needed: the alert says what its words were written over (#16060).
describe.each(["en", "es"])("rights notes: an alert over notes saved later, which the page has not read (%s)", (lang) => {
  const alertButton = () => document.querySelector(".member-support-form .member-support-button--urgent");
  const receipt = () => [...document.querySelectorAll('.member-support-form p[aria-live="polite"]')].find((p) => !p.closest(".newer-saved"));
  const kept = t(lang, "altHelpPages.alertKeptNewer");
  const opened = async () => {
    const at = site(FORMS[0], lang);
    await at.open();
    return at;
  };
  const alertNow = async () => { fireEvent.click(alertButton()); await settle(); };

  it("tells the Steward, says why the typed notes were not saved, and shows both texts", async () => {
    const at = await opened();
    type(at.text(), TYPED);
    saved = PHONE; ticked = [1];
    await alertNow();
    expect(sent).toEqual([expect.objectContaining({ name: "alert_member_emergency_steward", p_notes: TYPED, p_completed_steps: [],
      p_expected: { notes: FIRST, completed_steps: [], sent: [] } })]);
    expect(saved).toBe(PHONE);
    expect(alertButton()).toHaveAttribute("disabled");
    expect(receipt()).toHaveTextContent(kept);
    expect(receipt().textContent).not.toBe(kept);
    expect(within(at.choice()).getByRole("region", { name: at.tr("newerSaved.saved") })).toHaveTextContent(PHONE);
    expect(within(at.choice()).getByRole("region", { name: at.tr("newerSaved.typed") })).toHaveTextContent(TYPED);
    expect(reloadAsks()).toBe(true);
    await at.choose("typed");
    await at.save();
    expect([saved, reloadAsks()]).toEqual([TYPED, false]);
  });

  it("shows the newer notes, and says so, when nothing was typed here", async () => {
    const at = await opened();
    saved = PHONE;
    await alertNow();
    expect([saved, at.text().value, at.choice()]).toEqual([PHONE, PHONE, null]);
    expect(receipt()).toHaveTextContent(kept);
    expect(reloadAsks()).toBe(false);
  });

  it("says that nobody was reached and why the notes were not saved, never that they were", async () => {
    reached = 0;
    const at = await opened();
    type(at.text(), TYPED);
    saved = PHONE;
    await alertNow();
    expect(receipt().textContent).toBe(kept);
    const note = document.querySelector('[data-alert-reach="unreached"]');
    expect(note).toBeInTheDocument();
    expect(note.textContent).not.toMatch(/notes are saved|notas están guardadas/);
    expect(alertButton()).toBeEnabled();
  });

  it("saves what was typed when nothing newer is stored, and says nothing more", async () => {
    const at = await opened();
    type(at.text(), TYPED);
    await alertNow();
    expect([saved, at.text().value, at.choice()]).toEqual([TYPED, TYPED, null]);
    expect(receipt()).not.toHaveTextContent(kept);
    expect(receipt()).not.toBeEmptyDOMElement();
    expect(reloadAsks()).toBe(false);
  });

  it("knows its own alert whose answer was lost, also once the member types on", async () => {
    const at = await opened();
    type(at.text(), TYPED);
    const answer = Promise.withResolvers();
    answer.promise.catch(() => {});
    hold = answer.promise;
    fireEvent.click(alertButton());
    await act(async () => { answer.reject(new TypeError("Failed to fetch")); });
    await settle();
    // It had arrived.
    hold = undefined; saved = TYPED;
    type(at.text(), "Typed later");
    await alertNow();
    expect(sent.at(-1).p_expected).toEqual({ notes: FIRST, completed_steps: [], sent: [{ notes: TYPED, completed_steps: [] }] });
    expect([saved, at.choice()]).toEqual(["Typed later", null]);
    expect(receipt()).not.toHaveTextContent(kept);
  });

  it("does not say notes were saved on Check my alert from another tab when newer notes stayed", async () => {
    reached = 0;
    const at = await opened();
    type(at.text(), TYPED);
    saved = PHONE;
    ticked = [1];
    const rpc = supportClient.rpc;
    let first = true;
    vi.spyOn(supportClient, "rpc").mockImplementation(async (name, args) => {
      if (name === "alert_member_emergency_steward" && first) {
        first = false;
        await rpc(name, args);
        throw new TypeError("Failed to fetch");
      }
      return rpc(name, args);
    });
    await alertNow();
    fireEvent.click(document.querySelector(".member-support-tabs > :nth-child(3)"));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: at.tr("altHelpPages.alertCheck") }));
    await settle();
    const notice = document.querySelector(".member-support-notice");
    expect(notice?.textContent ?? "").toContain(kept);
    expect(notice?.textContent ?? "").not.toMatch(/notes are saved|notas están guardadas/);
  });

  it("says newer notes were kept when Check my alert is pressed inside the rights panel", async () => {
    const at = await opened();
    type(at.text(), TYPED);
    saved = PHONE;
    ticked = [1];
    const rpc = supportClient.rpc;
    let first = true;
    vi.spyOn(supportClient, "rpc").mockImplementation(async (name, args) => {
      if (name === "alert_member_emergency_steward" && first) {
        first = false;
        await rpc(name, args);
        throw new TypeError("Failed to fetch");
      }
      return rpc(name, args);
    });
    await alertNow();
    fireEvent.click(screen.getByRole("button", { name: at.tr("altHelpPages.alertCheck") }));
    await settle();
    expect(receipt()).toHaveTextContent(kept);
  });

  it("does not treat this page's own later Save progress as newer from elsewhere on Check my alert", async () => {
    reached = 0; // A fresh reached attempt would settle on Save’s own reload.
    const at = await opened();
    type(at.text(), TYPED);
    const rpc = supportClient.rpc;
    let first = true;
    vi.spyOn(supportClient, "rpc").mockImplementation(async (name, args) => {
      if (name === "alert_member_emergency_steward" && first) {
        first = false;
        await rpc(name, args);
        throw new TypeError("Failed to fetch");
      }
      return rpc(name, args);
    });
    await alertNow();
    type(at.text(), `${TYPED}, saved here`);
    await at.save();
    expect(saved).toBe(`${TYPED}, saved here`);
    fireEvent.click(screen.getByRole("button", { name: at.tr("altHelpPages.alertCheck") }));
    await settle();
    expect(receipt()).not.toHaveTextContent(kept);
  });
});

// Somebody who needs a Steward this minute compares no texts first.
describe.each(["en", "es"])("rights notes: the alert while both texts are shown (%s)", (lang) => {
  const opened = async () => {
    const at = site(FORMS[0], lang);
    type(await at.open(), TYPED);
    await at.away();
    saved = PHONE;
    ticked = [1];
    await at.back();
    expect(at.choice()).toBeInTheDocument();
    return at;
  };
  const alertButton = () => document.querySelector(".member-support-form .member-support-button--urgent");
  const both = (at) => {
    expect(within(at.choice()).getByRole("region", { name: at.tr("newerSaved.saved") })).toHaveTextContent(PHONE);
    expect(within(at.choice()).getByRole("region", { name: at.tr("newerSaved.typed") })).toHaveTextContent(TYPED);
  };

  it("reaches the Steward once with what is saved, and both texts stay", async () => {
    const at = await opened();
    expect(document.querySelector('.member-support-form button[type="submit"]')).toBeNull();
    expect(alertButton().compareDocumentPosition(at.choice()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const answer = Promise.withResolvers();
    hold = answer.promise;
    fireEvent.click(alertButton());
    fireEvent.click(alertButton());
    await act(async () => { answer.resolve(); });
    await settle();
    expect(sent.map(({ name, p_notes: notes, p_completed_steps: steps }) => [name, notes, steps])).toEqual([["alert_member_emergency_steward", PHONE, [1]]]);
    both(at);
    expect(saved).toBe(PHONE);
    // The Steward knows; that the alert is over can be said without choosing too.
    const resolve = [...document.querySelectorAll(".member-support-actions button")].at(-1);
    expect(resolve).not.toBe(alertButton());
    fireEvent.click(resolve);
    await settle();
    expect(sent.map(({ name }) => name)).toEqual(["alert_member_emergency_steward", wire.resolve]);
    both(at);
    // Still both after another menu press, and the typed one is still theirs to save.
    await at.away();
    expect(reloadAsks()).toBe(true);
    await at.back();
    both(at);
    await at.choose("typed");
    expect(at.text()).toHaveValue(TYPED);
    await at.save();
    expect(saved).toBe(TYPED);
  });

  it("works from the keyboard, and says so where the focus is", async () => {
    const at = await opened();
    const button = alertButton();
    expect(button.tabIndex).toBe(0);
    button.focus();
    expect(document.activeElement).toBe(button);
    // Enter and Space press a button: the browser sends this click with no pointer.
    fireEvent.click(document.activeElement, { detail: 0 });
    await settle();
    expect(sent).toHaveLength(1);
    expect(document.activeElement.closest("form")).toBe(document.querySelector(".member-support-form"));
    expect(document.activeElement).not.toBe(document.body);
    both(at);
  });

  it("says when it reached nobody, never that something was saved, and stays pressable", async () => {
    reached = 0;
    const at = await opened();
    fireEvent.click(alertButton());
    await settle();
    const form = document.querySelector(".member-support-form");
    const note = [...form.querySelectorAll("p")].find((p) => p.getAttribute("aria-live") === "polite" && !p.closest(".newer-saved"));
    expect(note).toBeEmptyDOMElement();
    const unreached = form.querySelector('[data-alert-reach="unreached"]');
    expect(unreached).toHaveAttribute("role", "alert");
    expect(unreached.textContent).not.toMatch(/notes are saved|notas están guardadas/);
    expect(alertButton()).not.toHaveAttribute("aria-disabled", "true");
    expect(alertButton()).toBeEnabled();
    both(at);
  });

  const note = () => document.querySelector('[data-alert-reach="unreached"]');
  const saysSaved = /notes are saved|notas están guardadas/;

  it("does not say the notes are saved after the choice either, until they are", async () => {
    reached = 0;
    const at = await opened();
    fireEvent.click(alertButton());
    await settle();
    await at.choose("typed");
    expect([at.text().value, saved]).toEqual([TYPED, PHONE]);
    expect(note()).toBeInTheDocument();
    expect(note().textContent).not.toMatch(saysSaved);
    await at.save();
    expect(saved).toBe(TYPED);
    expect(note().textContent).toMatch(saysSaved);
  });

  it("does not say it below the error card when the page cannot be read again", async () => {
    reached = 0;
    const at = await opened();
    const rpc = supportClient.rpc;
    vi.spyOn(supportClient, "rpc").mockImplementation(async (name, args) => (name === "get_member_support_workspace" && sent.length
      ? { data: null, error: { code: "57014", message: "canceling statement" } } : rpc(name, args)));
    fireEvent.click(alertButton());
    await settle();
    // #16060: the form, both texts and the alert button stay.
    expect(document.querySelector('.member-support-state[data-state="error"]')).not.toBeNull();
    expect(note()).toBeInTheDocument();
    expect(note().textContent).not.toMatch(saysSaved);
    expect(alertButton()).toBeEnabled();
    both(at);
  });

  it("keeps both texts when the alert fails, and can be pressed again", async () => {
    const at = await opened();
    const answer = Promise.withResolvers();
    answer.promise.catch(() => {});
    hold = answer.promise;
    fireEvent.click(alertButton());
    await act(async () => { answer.reject(new TypeError("Failed to fetch")); });
    await settle();
    expect(document.querySelector('.member-support-form > [role="alert"]')).toBeTruthy();
    both(at);
    hold = undefined;
    fireEvent.click(alertButton());
    await settle();
    expect(sent.map(({ p_notes: notes }) => notes)).toEqual([PHONE, PHONE]);
    both(at);
  });
});

it.each(FORMS)("$form: another person never gets words this page saved for the first", async ({ form, Page, field, save }) => {
  function Desk({ who, shown = true }) {
    const keeper = useKeeper(who);
    return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>
      {!shown ? <h1>Home</h1> : form === "survey answers" ? <Page /> : <MemberSupportView actor={{ ...actor, userId: who }} client={supportClient} />}
    </KeptDraftsProvider></LanguageProvider>;
  }
  const view = render(<Desk who="member-1" />);
  const show = async (props) => { view.rerender(<Desk {...props} />); await settle(); };
  const text = () => document.querySelector(field);
  await waitFor(() => expect(text()).toBeTruthy());
  // They leave during the save, are back before its answer, type on, and end
  // with the very words that were saved.
  type(text(), TYPED);
  const answer = Promise.withResolvers();
  hold = answer.promise;
  fireEvent.click(save((key) => t("en", key)));
  await settle();
  await show({ who: "member-1", shown: false });
  await show({ who: "member-1" });
  type(text(), "Typed later");
  await act(async () => { answer.resolve(); });
  await settle();
  type(text(), TYPED);
  await settle();
  // The second person's own page has not been read yet.
  vi.spyOn(engagementApi, "loadMember").mockImplementation(() => new Promise(() => {}));
  await show({ who: "member-2" });
  expect(text()?.value ?? "").not.toBe(TYPED);
});

it("a survey asks nothing when the same boxes were ticked in another order", async () => {
  let many = [];
  engagementApi.loadMember.mockImplementation(async () => ({ surveys: [{ id: "survey-1", title: "Workplace check", cadence: "one_off", session: { answers: { why: FIRST, many }, status: "in_progress" },
    questions: [{ id: "why", type: "paragraph", label: "Tell us more" }, { id: "many", type: "checkbox", label: "Which ones?", options: ["a", "b"] }] }] }));
  const at = site(FORMS[1], "en");
  await at.open();
  for (const name of ["b", "a"]) fireEvent.click(screen.getByRole("checkbox", { name }));
  expect(reloadAsks()).toBe(true);
  await at.away();
  many = ["a", "b"];
  await at.back();
  expect([at.choice(), reloadAsks()]).toEqual([null, false]);
});
