// The engagement forms on the keeper of typed text (src/lib/keptDrafts.jsx):
// surveys, live polls, pulse questions, weekly notes, notes on a chart and
// collective actions.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { PulseNotes } from "../src/features/pulse/ui/PulseNotes.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { CollectiveActionsView } from "../src/views/CollectiveActionsView.jsx";

const en = (key, values) => t("en", key, values);
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
function App({ scope = "one", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const page = (node, scope) => <App scope={scope}><div key={scope}>{node}</div></App>;
const away = scope => <App scope={scope}><p>Messages</p></App>;
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const ask = () => { act(() => { allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return question(); };
const answer = name => fireEvent.click(within(question()).getByRole("button", { name }));
const type = (node, value) => fireEvent.change(node, { target: { value } });
const press = name => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => { window.history.replaceState({}, "", "/m/campaigns"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const survey = { id: "s1", title: "Break room", status: "draft", privacyMinResponses: 3, coverage: null, questions: [] };
const snapshot = { surveys: [survey], livePolls: [], pulsePrompts: [{ id: "p1", eventKey: "manual", question: "How was the meeting?", options: ["Good", "Bad"], active: true, cooldownHours: 168 }], channels: [], members: [], chapters: [] };
function studio(overrides = {}) {
  const calls = { loadStaff: async () => snapshot, loadLivePollMeetings: async () => ({ events: [{ id: "m1", title: "Member meeting", startsAt: "2027-01-10T18:00:00Z" }], links: [] }), loadAudienceScope: async () => ({}), loadOrganizationSwitches: async () => ({}), loadSurveyAttention: async () => ({}),
    loadSurveyDraft: async id => ({ ...survey, id, description: "", questions: [{ id: "q", type: "paragraph", label: "What is broken?", options: [], required: true }] }), ...overrides };
  for (const [name, work] of Object.entries(calls)) vi.spyOn(engagementApi, name).mockImplementation(work);
  return <StaffEngagement client={{}} session={{}} />;
}
const tab = async name => fireEvent.click(await screen.findByRole("button", { name: en(name) }));
const surveyTitle = () => screen.findByLabelText(en("engagement.title"));

describe("a survey", () => {
  it("comes back open after a menu press and after another tab, and Cancel asks", async () => {
    const node = studio();
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("engagement.newSurvey") }));
    type(await surveyTitle(), "Heat on the third floor");
    rerender(away());
    expect(ask()).toHaveAccessibleName("Discard unsaved changes to “Heat on the third floor”?");
    answer("Cancel");
    rerender(page(node));
    expect(await surveyTitle()).toHaveValue("Heat on the third floor");
    await tab("engagement.livePolls");
    expect(screen.queryByLabelText(en("engagement.title"))).toBeNull();
    await tab("engagement.surveys");
    expect(await surveyTitle()).toHaveValue("Heat on the third floor");
    press(en("engagement.cancel"));
    answer("Discard changes");
    await waitFor(() => expect(screen.queryByLabelText(en("engagement.title"))).toBeNull());
    rerender(away());
    expect(ask()).toBeNull();
  });

  it("is open with its words when the other site view takes the place of this one at once", async () => {
    const node = studio();
    const at = view => <App><div key={view}>{node}</div></App>;
    const { rerender } = render(at("classic"));
    fireEvent.click(await screen.findByRole("button", { name: en("engagement.newSurvey") }));
    type(await surveyTitle(), "Heat on the third floor");
    rerender(at("new"));
    expect(await surveyTitle()).toHaveValue("Heat on the third floor");
  });

  it("that nobody changed is not asked about", async () => {
    const node = studio();
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("engagement.newSurvey") }));
    await surveyTitle();
    rerender(away());
    expect(ask()).toBeNull();
  });

  it("keeps its words while another one is opened, and the page opens at it again", async () => {
    const node = studio();
    const { rerender } = render(page(node));
    fireEvent.click((await screen.findAllByRole("button", { name: en("engagement.edit") }))[0]);
    type(await surveyTitle(), "Break room and lockers");
    fireEvent.click(screen.getByRole("button", { name: en("engagement.newSurvey") }));
    await waitFor(async () => expect(await surveyTitle()).toHaveValue(""));
    expect(question()).toBeNull();
    rerender(away());
    rerender(page(node));
    // The page opens at the survey whose words wait, with its own first version.
    expect(await surveyTitle()).toHaveValue("Break room and lockers");
    expect(screen.getByRole("heading", { name: en("engagement.editSurvey") })).toBeVisible();
  });

  it("closes when the save of an earlier visit ends, and cannot be sent twice before", async () => {
    const sent = later();
    const save = vi.fn(() => sent.promise);
    let surveys = [survey];
    const node = studio({ saveSurveyDraft: save, configureSurvey: async () => ({}), loadStaff: async () => ({ ...snapshot, surveys }) });
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("engagement.newSurvey") }));
    type(await surveyTitle(), "Heat on the third floor");
    type(screen.getByLabelText(en("engagement.prompt")), "Is it too warm?");
    fireEvent.submit((await surveyTitle()).closest("form"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    rerender(away());
    rerender(page(node));
    fireEvent.submit((await surveyTitle()).closest("form"));
    expect(save).toHaveBeenCalledTimes(1);
    surveys = [survey, { ...survey, id: "s2", title: "Heat on the third floor" }];
    await act(async () => { sent.done({ id: "s2" }); });
    await waitFor(() => expect(screen.queryByLabelText(en("engagement.title"))).toBeNull());
    expect(await screen.findByText("Heat on the third floor")).toBeVisible();
    rerender(away());
    expect(ask()).toBeNull();
  });
});

describe("a live poll", () => {
  const poll = () => screen.findByLabelText(en("engagement.question"));
  it("comes back, and updates the poll that was created after the person left", async () => {
    const created = later();
    const saveLivePoll = vi.fn(() => created.promise);
    const node = studio({ saveLivePoll, setLivePollMeeting: async () => { throw new Error("refused"); } });
    const { rerender } = render(page(node));
    await tab("engagement.livePolls");
    press(en("engagement.newPoll"));
    type(await poll(), "Strike fund?");
    type(screen.getByLabelText(en("engagement.optionNumber", { number: 1 })), "Yes");
    type(screen.getByLabelText(en("engagement.optionNumber", { number: 2 })), "No");
    type(await screen.findByLabelText(en("engagement.pollMeeting")), "m1");
    fireEvent.submit((await poll()).closest("form"));
    await waitFor(() => expect(saveLivePoll).toHaveBeenCalledTimes(1));
    rerender(away());
    await act(async () => { created.done({ id: "poll-7" }); });
    rerender(page(node));
    if (!screen.queryByLabelText(en("engagement.question"))) await tab("engagement.livePolls");
    expect(await poll()).toHaveValue("Strike fund?");
    fireEvent.submit((await poll()).closest("form"));
    await waitFor(() => expect(saveLivePoll).toHaveBeenCalledTimes(2));
    expect(saveLivePoll.mock.calls[1][1].id).toBe("poll-7");
  });
});

describe("a pulse question", () => {
  it("being edited comes back open at its own card", async () => {
    const node = studio();
    const { rerender } = render(page(node));
    await tab("engagement.contextual");
    fireEvent.click(await screen.findByRole("button", { name: en("engagement.editPromptName", { question: "How was the meeting?" }) }));
    const box = () => screen.findByLabelText(en("engagement.question"));
    type(await box(), "How was the meeting on Monday?");
    rerender(away());
    expect(ask()).toHaveAccessibleName("Discard unsaved changes to “How was the meeting on Monday?”?");
    answer("Cancel");
    rerender(page(node));
    if (!screen.queryByLabelText(en("engagement.question"))) await tab("engagement.contextual");
    expect(await box()).toHaveValue("How was the meeting on Monday?");
  });
});

describe("a note in the weekly pool", () => {
  it("comes back, and is gone after its decision", async () => {
    const item = { id: "w1", prompt: "Parking?", question: "Parking?", editorialState: "submitted", supportCount: 1 };
    const review = vi.fn(async () => ({}));
    const node = studio({ loadWeeklySelection: async () => ({ items: [item], policy: null }), reviewWeeklyQuestion: review });
    const box = () => screen.findByLabelText(en("engagement.editorialNoteOptional"));
    const { rerender } = render(page(node));
    await tab("engagement.weeklyPool");
    type(await box(), "Ask the city first");
    rerender(away());
    expect(ask()).toHaveAccessibleName("Discard unsaved changes to your notes in the weekly pool?");
    answer("Cancel");
    rerender(page(node));
    if (!screen.queryByLabelText(en("engagement.editorialNoteOptional"))) await tab("engagement.weeklyPool");
    expect(await box()).toHaveValue("Ask the city first");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: en("engagement.reserve") })); });
    expect(review).toHaveBeenCalledWith(expect.anything(), "w1", "reserved", "Ask the city first");
    rerender(away());
    expect(ask()).toBeNull();
  });
});

describe("a note on a chart", () => {
  it("stays with its month, and is gone once it is saved", async () => {
    const month = "2026-11", chart = { id: "c1", owned: true, scope: "personal", figures: {}, title: "Sign-ups" };
    const change = vi.fn(async () => ({}));
    const timeline = { chart, hat: "admin", copy: { scopes: { personal: "Me" }, cancel: "Cancel" }, identity: "x", notes: { live: true, read: () => ({ text: "", shared: false, revision: 4 }), change } };
    const node = at => <PulseNotes timeline={timeline} month={at} />;
    const { rerender } = render(page(node(month)));
    fireEvent.click(screen.getByRole("button", { name: /Add note/ }));
    type(screen.getByRole("textbox"), "New contract ratified");
    rerender(page(node("2026-10")));
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(away());
    expect(ask()).toHaveAccessibleName("Discard unsaved changes to your note for Nov 2026?");
    answer("Cancel");
    rerender(page(node(month)));
    expect(screen.getByRole("textbox")).toHaveValue("New contract ratified");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: en("pulse.savePrivate") })); });
    expect(change).toHaveBeenCalledWith("admin", chart, month, 4, "save", "New contract ratified");
    rerender(away());
    expect(ask()).toBeNull();
  });

  it("typed on while it is saved goes over that save", async () => {
    const month = "2026-11", chart = { id: "c1", owned: true, scope: "personal", figures: {}, title: "Sign-ups" }, sent = later();
    let stored = { text: "", shared: false, revision: 4 };
    const change = vi.fn(async (_hat, _chart, _month, revision, _action, text) => {
      if (change.mock.calls.length === 1) await sent.promise;
      if (revision !== stored.revision) throw new Error("Note changed.");
      stored = { text, shared: false, revision: stored.revision + 1 };
      return stored;
    });
    render(page(<PulseNotes timeline={{ chart, hat: "admin", copy: { scopes: { personal: "Me" }, cancel: "Cancel" }, identity: "x", notes: { live: true, read: () => stored, change } }} month={month} />));
    const save = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: en("pulse.savePrivate") })); });
    fireEvent.click(screen.getByRole("button", { name: /Add note/ }));
    type(screen.getByRole("textbox"), "One");
    await save();
    type(screen.getByRole("textbox"), "One and two");
    await act(async () => { sent.done(); });
    expect(screen.getByRole("textbox")).toHaveValue("One and two");
    await save();
    expect(stored.text).toBe("One and two");
  });
});

describe("a collective action", () => {
  const organizationId = "org";
  const actor = { userId: "m", organizationId, selectedHat: "admin", organizationRoles: ["admin"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true };
  const action = { id: "a1", title: "Community action", summary: "Plan our next gathering", kind: "rally", status: "draft", targetCount: 100, participantCount: 0, viewerCanEdit: true };
  const client = save => ({ rpc: vi.fn(async name => {
    if (name === "get_collective_actions") return { data: { organizationId, actions: [action], manageAllowed: true }, error: null };
    if (name === "get_my_chapter_memberships") return { data: [{ selected: true, organizationId, organizationRoles: ["admin"], chapterRoles: [] }], error: null };
    return save ? save(name) : { data: {}, error: null };
  }) });
  const title = () => screen.findByLabelText("Title");
  it("comes back, and Edit on another one asks before it takes the form", async () => {
    const node = <CollectiveActionsView actor={actor} client={client()} lang="en" />;
    const { rerender } = render(page(node));
    type(await title(), "Walk in together");
    rerender(away());
    expect(ask()).toHaveAccessibleName("Discard unsaved changes to “Walk in together”?");
    answer("Cancel");
    rerender(page(node));
    expect(await title()).toHaveValue("Walk in together");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(await title()).toHaveValue("Walk in together");
    answer("Discard changes");
    expect(await title()).toHaveValue("Community action");
    rerender(away());
    expect(ask()).toBeNull();
  });
});

// Somebody else changed the record while the words waited.
describe("over a newer record", () => {
  const clashes = () => screen.queryAllByText(/^Someone else changed “.* Your version is still here/).map(line => line.textContent);
  const back = (rerender, node) => { rerender(away()); rerender(page(node)); };

  it("a survey keeps the colleague's newer privacy floor and window, and names the title both changed", async () => {
    let stored = { ...survey, description: "", questions: [{ id: "q", type: "paragraph", label: "What is broken?", options: [], required: true }] };
    let row = { ...survey, closesAt: "2027-02-01T17:00:00Z" };
    const save = vi.fn(async (_client, draft) => ({ id: draft.id }));
    const configure = vi.fn(async () => ({}));
    const reading = later();
    let hold = null;
    // The survey is not on the first page of the list any more.
    const node = studio({ loadSurveyDraft: async () => { await hold; return stored; }, saveSurveyDraft: save, configureSurvey: configure, loadStaff: async () => ({ ...snapshot, surveys: hold ? [] : [row] }),
      loadStaffSurveys: async () => ({ surveys: [row], nextCursor: null }) });
    const { rerender } = render(page(node));
    fireEvent.click((await screen.findAllByRole("button", { name: en("engagement.edit") }))[0]);
    type(await surveyTitle(), "Break room and lockers");
    stored = { ...stored, title: "Break room, second floor", privacyMinResponses: 8 };
    row = { ...row, closesAt: "2027-03-01T17:00:00Z" };
    hold = reading.promise;
    back(rerender, node);
    expect(await surveyTitle()).toHaveValue("Break room and lockers");
    // Nothing goes over a survey that was not read again yet.
    const form = (await surveyTitle()).closest("form");
    await act(async () => { fireEvent.submit(form); });
    expect(save).not.toHaveBeenCalled();
    await act(async () => { reading.done(); });
    await waitFor(() => expect(clashes()).toEqual([expect.stringMatching(/It is now “Break room, second floor”/)]));
    await act(async () => { fireEvent.submit(form); });
    expect(save.mock.calls[0][1]).toMatchObject({ id: "s1", title: "Break room and lockers", privacyMinResponses: 8 });
    expect(configure.mock.calls[0][2]).toMatchObject({ closesAt: "2027-03-01T17:00:00Z" });
  });

  it("a pulse question the colleague paused stays paused", async () => {
    let prompt = snapshot.pulsePrompts[0];
    const save = vi.fn(async () => ({}));
    const node = studio({ loadStaff: async () => ({ ...snapshot, pulsePrompts: [prompt] }), savePulsePrompt: save });
    const { rerender } = render(page(node));
    await tab("engagement.contextual");
    fireEvent.click(await screen.findByRole("button", { name: en("engagement.editPromptName", { question: "How was the meeting?" }) }));
    type(await screen.findByLabelText(en("engagement.question")), "How was the last meeting?");
    prompt = { ...prompt, active: false, question: "Was the meeting useful?" };
    back(rerender, node);
    if (!screen.queryByLabelText(en("engagement.question"))) await tab("engagement.contextual");
    expect(await screen.findByLabelText(en("engagement.question"))).toHaveValue("How was the last meeting?");
    expect(clashes()).toEqual([expect.stringMatching(/It is now “Was the meeting useful\?”/)]);
    { const form = screen.getByLabelText(en("engagement.question")).closest("form"); await act(async () => { fireEvent.submit(form); }); }
    expect(save.mock.calls[0][1]).toMatchObject({ question: "How was the last meeting?", active: false });
  });

  it("a collective action the colleague closed stays closed, also from further down the list", async () => {
    const organizationId = "org";
    const actor = { userId: "m", organizationId, selectedHat: "admin", organizationRoles: ["admin"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true };
    let action = { id: "a1", title: "Community action", summary: "Plan our next gathering", kind: "rally", status: "published", targetCount: 100, participantCount: 0, viewerCanEdit: true };
    const other = { ...action, id: "a0", title: "Another action" };
    let moved = false;
    const saved = vi.fn();
    const client = { rpc: vi.fn(async (name, args) => {
      if (name === "get_collective_actions") return { data: { organizationId, actions: moved ? (args.p_offset ? [action] : [other]) : [action], nextOffset: moved && !args.p_offset ? 1 : null, manageAllowed: true }, error: null };
      if (name === "get_my_chapter_memberships") return { data: [{ selected: true, organizationId, organizationRoles: ["admin"], chapterRoles: [] }], error: null };
      saved(name, args);
      return { data: {}, error: null };
    }) };
    const node = <CollectiveActionsView actor={actor} client={client} lang="en" />;
    const title = () => screen.findByLabelText("Title");
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    type(await title(), "Walk in together");
    action = { ...action, status: "closed", title: "Community gathering", participantCount: 12 };
    moved = true;
    back(rerender, node);
    expect(await title()).toHaveValue("Walk in together");
    await waitFor(() => expect(clashes()).toEqual([expect.stringMatching(/^Someone else changed “Title” .* It is now “Community gathering”\./)]));
    { const form = (await title()).closest("form"); await act(async () => { fireEvent.submit(form); }); }
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(JSON.stringify(saved.mock.calls[0][1])).toContain("closed");
    expect(JSON.stringify(saved.mock.calls[0][1])).toContain("Walk in together");
  });
});

// The person comes back before the answer of a save, or stays, and types on.
describe("words typed while a save runs", () => {
  const back = (rerender, node) => { rerender(away()); rerender(page(node)); };
  const box = () => screen.findByLabelText(en("engagement.question"));
  const submit = async field => { const form = (await field()).closest("form"); await act(async () => { fireEvent.submit(form); }); };
  const newSurvey = async () => {
    fireEvent.click(await screen.findByRole("button", { name: en("engagement.newSurvey") }));
    type(await surveyTitle(), "Heat");
    type(screen.getByLabelText(en("engagement.prompt")), "Is it too warm?");
  };
  const newPoll = async () => {
    await tab("engagement.livePolls");
    press(en("engagement.newPoll"));
    type(await box(), "Strike fund?");
    type(screen.getByLabelText(en("engagement.optionNumber", { number: 1 })), "Yes");
    type(screen.getByLabelText(en("engagement.optionNumber", { number: 2 })), "No");
  };
  const newPulse = async () => {
    await tab("engagement.contextual");
    press(en("engagement.newPrompt"));
    type(await box(), "One");
  };
  const kinds = [
    ["a survey", "saveSurveyDraft", newSurvey, surveyTitle, "engagement.surveys"],
    ["a live poll", "saveLivePoll", newPoll, box, "engagement.livePolls"],
    ["a pulse question", "savePulsePrompt", newPulse, box, "engagement.contextual"],
  ];
  for (const [what, call, write, field, tabName] of kinds) for (const left of [true, false]) {
    it(`${what} ${left ? "left and opened again" : "still open"} keeps them, and the next save updates the same record`, async () => {
      const sent = later();
      const save = vi.fn(() => (save.mock.calls.length === 1 ? sent.promise : Promise.resolve({ id: "n1" })));
      const node = studio({ configureSurvey: async () => ({}), [call]: save });
      const { rerender } = render(page(node));
      await write();
      await submit(field);
      expect(save).toHaveBeenCalledTimes(1);
      if (left) {
        back(rerender, node);
        if (!screen.queryByLabelText(en(field === box ? "engagement.question" : "engagement.title"))) await tab(tabName);
      }
      type(await field(), "Longer words than before");
      await act(async () => { sent.done({ id: "n1" }); });
      expect(await field()).toHaveValue("Longer words than before");
      await submit(field);
      expect(save).toHaveBeenCalledTimes(2);
      expect(save.mock.calls[0][1].id).toBeUndefined();
      expect(save.mock.calls[1][1].id).toBe("n1");
      await waitFor(() => expect(screen.queryByDisplayValue("Longer words than before")).toBeNull());
      rerender(away());
      expect(ask()).toBeNull();
    });
  }

  it("a survey stored after another tab was opened closes no poll being written there", async () => {
    const sent = later();
    const node = studio({ configureSurvey: async () => ({}), saveSurveyDraft: () => sent.promise });
    const { rerender } = render(page(node));
    await newSurvey();
    await submit(surveyTitle);
    await newPoll();
    await act(async () => { sent.done({ id: "n1" }); });
    expect(await box()).toHaveValue("Strike fund?");
    rerender(away());
    expect(ask()).toHaveAccessibleName("Discard unsaved changes to “Strike fund?”?");
  });

  it("a new survey whose settings were refused is updated by the next save", async () => {
    const save = vi.fn(async () => ({ id: "s2" }));
    const configure = vi.fn(async () => { throw new Error("refused"); });
    const node = studio({ saveSurveyDraft: save, configureSurvey: configure });
    const { rerender } = render(page(node));
    await newSurvey();
    await submit(surveyTitle);
    expect(configure).toHaveBeenCalledTimes(1);
    back(rerender, node);
    configure.mockResolvedValue({});
    await submit(surveyTitle);
    expect(save.mock.calls[1][1].id).toBe("s2");
  });

  it("a survey published meanwhile says so, and can only be left", async () => {
    let surveys = [survey];
    const save = vi.fn();
    const node = studio({ loadStaff: async () => ({ ...snapshot, surveys }), loadStaffSurveys: async () => ({ surveys: [], nextCursor: null }), saveSurveyDraft: save });
    const { rerender } = render(page(node));
    fireEvent.click((await screen.findAllByRole("button", { name: en("engagement.edit") }))[0]);
    type(await surveyTitle(), "Break room and lockers");
    surveys = [{ ...survey, status: "open" }];
    back(rerender, node);
    expect(await screen.findByText(en("engagement.surveyNotDraft"))).toBeVisible();
    expect(await surveyTitle()).toHaveValue("Break room and lockers");
    expect(screen.queryByRole("button", { name: en("engagement.saveDraft") })).toBeNull();
    await submit(surveyTitle);
    expect(save).not.toHaveBeenCalled();
    press(en("engagement.cancel"));
    answer("Discard changes");
    await waitFor(() => expect(screen.queryByLabelText(en("engagement.title"))).toBeNull());
  });

  it("a note in the weekly pool goes with its decision, and the other one stays", async () => {
    const items = ["w1", "w2"].map(id => ({ id, prompt: id, question: id, editorialState: "submitted", supportCount: 1 }));
    const notes = () => screen.findAllByLabelText(en("engagement.editorialNoteOptional"));
    const open = async () => { if (!screen.queryAllByLabelText(en("engagement.editorialNoteOptional")).length) await tab("engagement.weeklyPool"); return notes(); };
    for (const visit of ["left", "opened again"]) {
      const sent = later();
      const node = studio({ loadWeeklySelection: async () => ({ items, policy: null }), reviewWeeklyQuestion: () => sent.promise });
      const { rerender, unmount } = render(page(node));
      type((await open())[0], "for w1");
      type((await open())[1], "for w2");
      await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: en("engagement.archive") })[0]); });
      rerender(away());
      if (visit === "opened again") { rerender(page(node)); expect((await open())[0]).toHaveValue("for w1"); }
      await act(async () => { sent.done({}); });
      if (visit === "left") rerender(page(node));
      expect((await open()).map(field => field.value), visit).toEqual(["", "for w2"]);
      type((await open())[1], "");
      rerender(away());
      expect(ask(), visit).toBeNull();
      unmount();
    }
  });
});

describe("a collective action and its place in the list", () => {
  const organizationId = "org";
  const actor = { userId: "m", organizationId, selectedHat: "admin", organizationRoles: ["admin"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true };
  const action = { id: "a1", title: "Community action", summary: "Plan our next gathering", kind: "rally", status: "published", targetCount: 100, participantCount: 0, viewerCanEdit: true };
  const other = { ...action, id: "a0", title: "Another action", viewerCanEdit: false };
  const title = () => screen.findByLabelText("Title");
  const view = (list, saving = async () => ({ data: {}, error: null })) => {
    const saves = vi.fn(saving);
    const client = { rpc: vi.fn(async (name, args) => {
      if (name === "get_collective_actions") return list(args);
      if (name === "get_my_chapter_memberships") return { data: [{ selected: true, organizationId, organizationRoles: ["admin"], chapterRoles: [] }], error: null };
      return saves(args);
    }) };
    return { saves, node: <CollectiveActionsView actor={actor} client={client} lang="en" /> };
  };
  const listed = (actions, nextOffset = null) => ({ data: { organizationId, actions, nextOffset, manageAllowed: true }, error: null });
  const submit = async () => { const form = (await title()).closest("form"); await act(async () => { fireEvent.submit(form); }); };

  it("that is new is updated, not made again, when more was typed while it was sent", async () => {
    for (const left of [true, false]) {
      const sent = later();
      let actions = [];
      const { node, saves } = view(async () => listed(actions), () => (saves.mock.calls.length === 1 ? sent.promise : Promise.resolve({ data: { id: "x1" }, error: null })));
      const { rerender, unmount } = render(page(node));
      type(await title(), "Walk in");
      type(screen.getByLabelText("Summary"), "Together at eight");
      await submit();
      if (left) { rerender(away()); rerender(page(node)); }
      type(await title(), "Walk in together");
      actions = [{ ...action, id: "x1", title: "Walk in", summary: "Together at eight", kind: "petition", status: "draft" }];
      await act(async () => { sent.done({ data: { id: "x1" }, error: null }); });
      expect(await title()).toHaveValue("Walk in together");
      await submit();
      expect(saves.mock.calls.map(([args]) => args.p_id), String(left)).toEqual([null, "x1"]);
      expect(saves.mock.calls[1][0].p_title).toBe("Walk in together");
      unmount();
    }
  });

  it("cannot be saved before it was read again, and says why", async () => {
    let moved = false, broken = true;
    const { node, saves } = view(async args => (!moved ? listed([action]) : !args.p_offset ? listed([other], 1) : broken ? { data: null, error: { code: "57014" } } : listed([{ ...action, status: "closed" }])));
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    type(await title(), "Walk in together");
    moved = true;
    rerender(away());
    rerender(page(node));
    expect(await screen.findByText(/^This action could not be read again, so it cannot be saved yet\./)).toBeVisible();
    await submit();
    expect(saves).not.toHaveBeenCalled();
    broken = false;
    await act(async () => { press("Load more actions"); });
    await waitFor(() => expect(screen.queryByText(/^This action could not be read again/)).toBeNull());
    await submit();
    expect(saves.mock.calls[0][0]).toMatchObject({ p_id: "a1", p_title: "Walk in together", p_status: "closed" });
  });

  it("that left the list cannot be saved, and a new one can be started", async () => {
    let actions = [action];
    const { node, saves } = view(async () => listed(actions));
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    type(await title(), "Walk in together");
    actions = [other];
    rerender(away());
    rerender(page(node));
    expect(await screen.findByText(/^This action is no longer on the list, so it cannot be saved\./)).toBeVisible();
    await submit();
    expect(saves).not.toHaveBeenCalled();
    press("Create action");
    answer("Discard changes");
    expect(await title()).toHaveValue("");
    expect(screen.queryByText(/^This action is no longer on the list/)).toBeNull();
    expect(screen.getByRole("button", { name: "Save action" })).toBeEnabled();
  });
});
