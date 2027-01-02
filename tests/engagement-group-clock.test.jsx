// REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122 (#9446): survey, live poll and
// weekly question times are typed, saved and read back on the clock of the
// chapter or organization they belong to, never the browser's.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { t } from "../src/lib/i18n.js";

const chapters = [{ id: "west", name: "West" }, { id: "nepal", name: "Nepal" }];
const released = { ready: true, zones: {
  released: true, organization: { timeZone: "Europe/Berlin" }, units: [], personTimeZone: "Asia/Tokyo",
  chapters: [{ chapterId: "west", timeZone: "America/Los_Angeles" }, { chapterId: "nepal", timeZone: "Asia/Kathmandu" }],
} };
const newYork = { ready: true, zones: { ...released.zones, chapters: [{ chapterId: "west", timeZone: "America/New_York" }] } };
const held = { ready: true, zones: { released: false } };
const unread = { ...released, ready: false };
const langs = ["en", "es"];
const later = () => { let done; const promise = new Promise((resolve) => { done = resolve; }); return { promise, done }; };
const client = {};

const row = (fields = {}) => ({
  id: "s1", title: "Shift survey", status: "open", cadence: "one_off", privacyMinResponses: 3, opensAt: null, closesAt: null,
  coverage: { total: 0 }, tasks: [], reviews: [], questions: [], reviewLane: { state: "collecting", responseCount: 0 }, ...fields,
});
function studio({ surveys = [], livePolls = [], weekly = {}, clock = held, lang = "en" } = {}) {
  vi.spyOn(engagementApi, "loadStaff").mockImplementation(async () => ({ surveys, livePolls, pulsePrompts: [], channels: [], chapters, members: [] }));
  vi.spyOn(engagementApi, "loadWeeklySelection").mockImplementation(async () => ({ chapterId: "west", policy: { enabled: true, ...weekly }, items: [] }));
  const page = (value) => <LanguageProvider lang={lang}><GroupTimeZonesProvider value={value}><StaffEngagement client={client} session={{}} /></GroupTimeZonesProvider></LanguageProvider>;
  const view = render(page(clock));
  return { on: (value) => view.rerender(page(value)) };
}
const say = (lang) => (key, values) => t(lang, `engagement.${key}`, values);
const type = (field, value) => fireEvent.change(field, { target: { value } });
const press = (scope, name) => fireEvent.click(scope.getByRole("button", { name }));
const iso = (value) => (value === null ? null : new Date(value).toISOString());

async function newSurvey(lang, chapter = "") {
  const w = say(lang);
  fireEvent.click(await screen.findByRole("button", { name: w("newSurvey") }));
  const editor = within((await screen.findByLabelText(w("title"))).closest("form"));
  type(editor.getByLabelText(w("title")), "Shift bid survey");
  type(editor.getByLabelText(w("cadence")), "one_off");
  type(editor.getByLabelText(w("prompt")), "Which shift do you want?");
  type(editor.getByLabelText(w("surveyAudience")), chapter);
  return editor;
}
async function settings(lang) {
  const w = say(lang);
  const card = within((await screen.findByRole("heading", { name: "Shift survey" })).closest("article"));
  const details = card.getByText(w("operationsSettings")).closest("details");
  details.open = true;
  fireEvent(details, new Event("toggle"));
  return card;
}
async function newPoll(lang) {
  const w = say(lang);
  fireEvent.click(await screen.findByRole("button", { name: w("livePolls") }));
  press(screen, w("newPoll"));
  const editor = within(screen.getByRole("button", { name: w("savePoll") }).closest("form"));
  type(editor.getByLabelText(w("question")), "Ratify?");
  type(editor.getByLabelText(w("optionNumber", { number: 1 })), "Yes");
  type(editor.getByLabelText(w("optionNumber", { number: 2 })), "No");
  return editor;
}
async function weeklyForm(lang) {
  const w = say(lang);
  fireEvent.click(await screen.findByRole("button", { name: w("weeklyPool") }));
  return within((await screen.findByLabelText(w("nextRun"))).closest("form"));
}

beforeEach(() => {
  window.history.replaceState({}, "", "/m/campaigns");
  vi.spyOn(engagementApi, "loadLivePollMeetings").mockResolvedValue({ events: [], links: [] });
  vi.spyOn(engagementApi, "loadAudienceScope").mockResolvedValue({ chapterOnly: false });
  vi.spyOn(engagementApi, "loadOrganizationSwitches").mockResolvedValue({ switches: {} });
  vi.spyOn(engagementApi, "loadSurveyAttention").mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe.each(langs)("typed on the owning group's clock (%s)", (lang) => {
  const w = say(lang);
  it.each([
    ["a held release", held, "west", "2099-01-21T02:00:00.000Z"],
    ["the campaign", released, "west", "2099-01-21T05:00:00.000Z"],
    ["the organization", released, "", "2099-01-20T20:00:00.000Z"],
  ])("publishes a survey window for %s", async (_, clock, chapter, closesAt) => {
    const publish = vi.spyOn(engagementApi, "publishSurvey").mockResolvedValue({ id: "new" });
    studio({ clock, lang });
    const editor = await newSurvey(lang, chapter);
    type(editor.getByLabelText(w("surveyCloses")), "2099-01-20T21:00");
    press(editor, w("publishSurvey"));
    await waitFor(() => expect(publish).toHaveBeenCalled());
    expect(publish.mock.calls[0][1].chapterId).toBe(chapter || null);
    expect(publish.mock.calls[0][2]).toMatchObject({ opensAt: null, closesAt });
  });

  it.each([
    ["a held release", held, "chapter", "2099-01-21T02:00:00.000Z"],
    ["the campaign", released, "chapter", "2099-01-21T05:00:00.000Z"],
    ["the organization", released, "organization", "2099-01-20T20:00:00.000Z"],
  ])("saves a live poll for %s", async (_, clock, eligibility, opensAt) => {
    const save = vi.spyOn(engagementApi, "saveLivePoll").mockResolvedValue({ id: "new" });
    studio({ clock, lang });
    const editor = await newPoll(lang);
    type(editor.getByLabelText(w("eligibility")), eligibility);
    type(editor.getByLabelText(w("starts")), "2099-01-20T21:00");
    press(editor, w("savePoll"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).toMatchObject({ eligibility, opensAt, closesAt: null });
  });

  it.each([
    ["a held release", held, "2099-01-21T02:00:00.000Z"],
    ["the caller's campaign", released, "2099-01-21T05:00:00.000Z"],
  ])("saves the next weekly run for %s", async (_, clock, nextRunAt) => {
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockResolvedValue({});
    studio({ clock, lang });
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("nextRun")), "2099-01-20T21:00");
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledWith(client, expect.objectContaining({ nextRunAt })));
  });

  it.each([
    ["a held release", held, "2099-01-21T02:00:00.000Z"],
    ["the chapter the row does not name", released, "2099-01-21T05:00:00.000Z"],
  ])("saves survey due dates for %s", async (_, clock, due) => {
    vi.spyOn(engagementApi, "loadSurveyDraft").mockResolvedValue({ id: "s1", chapterId: "west" });
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    studio({ surveys: [row()], clock, lang });
    const card = await settings(lang);
    if (clock === released) await card.findByText(/Los Angeles/);
    for (const name of ["readinessDue", "reviewDue", "surveyCloses"]) type(card.getByLabelText(w(name)), "2099-01-20T21:00");
    press(card, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalled());
    expect(configure.mock.calls[0][2]).toMatchObject({ opensAt: null, closesAt: due, reviewDueAt: due, readinessDueAt: due });
  });

  it("names the clock beside every form's times", async () => {
    studio({ surveys: [row({ chapterId: "west" })], clock: released, lang });
    const note = lang === "es" ? /^Las horas de este formulario usan la zona Los Angeles/ : /^Times here are in Los Angeles/;
    const editor = await newSurvey(lang, "west");
    for (const name of ["starts", "surveyCloses"]) expect(editor.getByLabelText(w(name))).toHaveAccessibleDescription(note);
    const card = await settings(lang);
    for (const name of ["starts", "surveyCloses", "readinessDue", "reviewDue"]) expect(card.getByLabelText(w(name))).toHaveAccessibleDescription(note);
    const poll = await newPoll(lang);
    type(poll.getByLabelText(w("eligibility")), "chapter");
    for (const name of ["starts", "closes"]) expect(poll.getByLabelText(w(name))).toHaveAccessibleDescription(note);
    expect((await weeklyForm(lang)).getByLabelText(w("nextRun"))).toHaveAccessibleDescription(note);
  });

  it("reads a saved time back as it was typed", async () => {
    const at = "2099-01-21T05:00:00.000Z";
    const shown = (label) => screen.findByText((text) => label.test(text) && /9:00\s?p\.?\s?m\.?/iu.test(text) && /2099/.test(text));
    studio({ surveys: [row({ chapterId: "west", closesAt: at })], livePolls: [{ id: "p1", title: "Ratify?", state: "scheduled", eligibility: "chapter", chapterId: "west", opensAt: at, voteCount: 0, attendance: {}, options: [] }], clock: released, lang });
    expect(await shown(lang === "es" ? /^Cierra/ : /^Closes/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: w("livePolls") }));
    expect(await shown(lang === "es" ? /autom[aá]ticamente/ : /^Opens automatically/)).toBeVisible();
  });

  it.each([
    ["an hour the clock skips", released, "2099-03-08T02:30", t(lang, "inbox.scheduleTimeInvalid")],
    ["a clock that is not read yet", unread, "2099-03-08T09:30", lang === "es" ? /todavía no está disponible/ : /is not available yet/],
  ])("sends nothing for %s, and says why", async (_, clock, value, message) => {
    const writes = ["publishSurvey", "saveLivePoll", "saveWeeklySelectionPolicy", "configureSurvey"].map((name) => vi.spyOn(engagementApi, name).mockResolvedValue({ id: "x" }));
    studio({ surveys: [row({ chapterId: "west" })], clock, lang });
    const editor = await newSurvey(lang, "west");
    type(editor.getByLabelText(w("surveyCloses")), value);
    press(editor, w("publishSurvey"));
    expect(await editor.findByRole("alert")).toHaveTextContent(message);
    expect(editor.getByLabelText(w("surveyCloses"))).toHaveValue(value);
    const card = await settings(lang);
    type(card.getByLabelText(w("reviewDue")), value);
    expect(card.getByRole("alert")).toHaveTextContent(message);
    expect(card.getByRole("button", { name: w("saveOperations") })).toBeDisabled();
    const poll = await newPoll(lang);
    type(poll.getByLabelText(w("eligibility")), "chapter");
    type(poll.getByLabelText(w("starts")), value);
    fireEvent.submit(poll.getByLabelText(w("starts")).closest("form"));
    expect(await poll.findByRole("alert")).toHaveTextContent(message);
    const weekly = await weeklyForm(lang);
    type(weekly.getByLabelText(w("nextRun")), value);
    fireEvent.submit(weekly.getByLabelText(w("nextRun")).closest("form"));
    expect(await weekly.findByRole("alert")).toHaveTextContent(message);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });
});

describe("the new survey quarter", () => {
  const w = say("en");
  const period = () => screen.getByLabelText(w("periodKey"));
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-12-31T22:59:59Z"));
  });
  afterEach(() => vi.useRealTimers());

  function keptStudio() {
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [], livePolls: [], pulsePrompts: [], channels: [], chapters, members: [] });
    let keeper;
    function Desk() {
      keeper = useKeeper("studio");
      return <KeptDraftsProvider keeper={keeper}><StaffEngagement client={client} session={{}} /></KeptDraftsProvider>;
    }
    render(<LanguageProvider lang="en"><GroupTimeZonesProvider value={released}><Desk /></GroupTimeZonesProvider></LanguageProvider>);
    return async () => {
      act(() => keeper.discardRestored());
      await act(async () => { press(within(screen.getByRole("dialog")), t("en", "leave.discard")); });
    };
  }

  const audience = () => screen.getByLabelText(w("surveyAudience"));
  const submit = () => act(async () => { press(screen, w("saveDraft")); });

  async function pendingWest({ refuse = true, custom } = {}) {
    const content = later();
    const save = vi.spyOn(engagementApi, "saveSurveyDraft").mockReturnValueOnce(content.promise).mockResolvedValue({ id: "retry" });
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    if (refuse) configure.mockRejectedValueOnce(new Error("Settings refused"));
    const discard = keptStudio();
    const editor = await newSurvey("en", "west");
    type(editor.getByLabelText(w("cadence")), "quarterly");
    if (custom) type(period(), custom);
    expect(period()).toHaveValue(custom ?? "2099-Q4");
    await submit();
    expect(save.mock.calls[0][1].chapterId).toBe("west");
    expect(configure).not.toHaveBeenCalled();
    const finish = async () => {
      await act(async () => { content.done({ id: "retry" }); });
      expect(configure).toHaveBeenNthCalledWith(1, client, "retry", expect.objectContaining({ periodKey: custom ?? "2099-Q4" }));
    };
    return { save, configure, finish, discard };
  }

  it.each(["stay", "leave before ID"])("retries the same ID with Nepal's quarter after West settings fail (%s)", async (path) => {
    const { save, configure, finish } = await pendingWest();
    type(audience(), "nepal");
    expect(period()).toHaveValue("2100-Q1");
    if (path === "leave before ID") press(screen, w("livePolls"));
    await finish();
    if (path === "leave before ID") press(screen, w("surveys"));
    expect(audience()).toHaveValue("nepal");
    expect.soft(period()).toHaveValue("2100-Q1");
    await submit();
    expect(save.mock.calls[1][1]).toMatchObject({ id: "retry", chapterId: "nepal" });
    expect(configure).toHaveBeenNthCalledWith(2, client, "retry", expect.objectContaining({ periodKey: "2100-Q1" }));
  });

  it("keeps the same chapter's submitted quarter over midnight on retry", async () => {
    const { save, configure, finish } = await pendingWest();
    vi.setSystemTime(new Date("2100-01-01T08:00:00Z"));
    fireEvent.focus(window);
    await finish();
    expect(period()).toHaveValue("2099-Q4");
    await submit();
    expect(save.mock.calls[1][1]).toMatchObject({ id: "retry", chapterId: "west" });
    expect(configure.mock.calls[1][2].periodKey).toBe("2099-Q4");
  });

  it.each([false, true])("Discard restores the saved quarter or starts fresh after a partial save (refused %s)", async (refuse) => {
    engagementApi.loadAudienceScope.mockResolvedValue({ chapterOnly: true });
    const { save, configure, finish, discard } = await pendingWest({ refuse });
    type(audience(), "nepal");
    type(screen.getByLabelText(w("title")), "Later words");
    await finish();
    press(screen, w("livePolls"));
    vi.setSystemTime(new Date("2100-01-01T08:00:00Z"));
    press(screen, w("surveys"));
    expect(audience()).toHaveValue("nepal");
    await discard();
    expect(audience()).toHaveValue("west");
    expect(screen.getByLabelText(w("title"))).toHaveValue(refuse ? "" : "Shift bid survey");
    const expected = refuse ? "2100-Q1" : "2099-Q4";
    expect(period()).toHaveValue(expected);
    if (refuse) {
      type(screen.getByLabelText(w("title")), "Another survey");
      type(screen.getByLabelText(w("prompt")), "Which day?");
    }
    await submit();
    const next = save.mock.calls[1][1];
    expect(next.chapterId).toBe("west");
    if (refuse) expect(next).not.toHaveProperty("id");
    else expect(next.id).toBe("retry");
    expect(configure.mock.calls[1][2].periodKey).toBe(expected);
  });

  it("keeps a typed key on a different audience after settings fail", async () => {
    const custom = "2099-Q4:manual";
    const { configure, finish } = await pendingWest({ custom });
    type(audience(), "nepal");
    await finish();
    expect(period()).toHaveValue(custom);
    await submit();
    expect(configure.mock.calls[1][2].periodKey).toBe(custom);
  });

  it("rolls at chapter midnight without making a blank survey an edit", async () => {
    engagementApi.loadAudienceScope.mockResolvedValue({ chapterOnly: true });
    keptStudio();
    const open = await screen.findByRole("button", { name: w("newSurvey") });
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2100-01-01T07:59:59Z") });
    fireEvent.click(open);
    expect(period()).toHaveValue("2099-Q4");
    act(() => { vi.advanceTimersByTime(1000); });
    expect(period()).toHaveValue("2100-Q1");
    press(screen, w("livePolls"));
    press(screen, w("surveys"));
    expect(screen.queryByLabelText(w("periodKey"))).toBeNull();
  });

  it("follows the audience across New Year, including a sleeping tab and the held clock", async () => {
    const page = studio({ clock: released });
    fireEvent.click(await screen.findByRole("button", { name: w("newSurvey") }));
    expect(period()).toHaveValue("2099-Q4"); // Berlin. The reader in Tokyo is already in January.
    vi.setSystemTime(new Date("2099-12-31T23:00:00Z"));
    fireEvent.focus(window);
    expect(period()).toHaveValue("2100-Q1");
    page.on(held);
    expect(period()).toHaveValue("2099-Q4");
    vi.setSystemTime(new Date("2100-01-01T05:00:00Z"));
    fireEvent.focus(window);
    expect(period()).toHaveValue("2100-Q1");
    page.on(released);
    type(screen.getByLabelText(w("surveyAudience")), "west");
    expect(period()).toHaveValue("2099-Q4");
    type(period(), "");
    page.on(held);
    expect(period()).toHaveValue("");
  });

  it("waits for the chapter clock before saving either part and sends the displayed key", async () => {
    const save = vi.spyOn(engagementApi, "saveSurveyDraft").mockResolvedValue({ id: "new" });
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    const page = studio({ clock: unread });
    const editor = await newSurvey("en", "nepal");
    type(editor.getByLabelText(w("cadence")), "quarterly");
    expect(period()).toHaveValue("");
    await act(async () => { fireEvent.submit(period().closest("form")); });
    expect(save).not.toHaveBeenCalled();
    expect(configure).not.toHaveBeenCalled();
    expect(editor.getByRole("alert")).toHaveTextContent(/not available yet/);
    page.on(released);
    expect(period()).toHaveValue("2100-Q1");
    press(editor, w("saveDraft"));
    await waitFor(() => expect(configure).toHaveBeenCalledWith(client, "new", expect.objectContaining({ periodKey: "2100-Q1" })));
    expect(save.mock.calls[0][1].chapterId).toBe("nepal");
  });

  it.each([null, "2099-Q4:manual"])("keeps the period with a draft left on another tab (%s)", async (custom) => {
    const publish = vi.spyOn(engagementApi, "publishSurvey").mockResolvedValue({ id: "new" });
    keptStudio();
    const editor = await newSurvey("en", "west");
    type(editor.getByLabelText(w("cadence")), "quarterly");
    if (custom) type(period(), custom);
    press(screen, w("livePolls"));
    vi.setSystemTime(new Date("2100-01-02T12:00:00Z"));
    press(screen, w("surveys"));
    expect(period()).toHaveValue(custom ?? "2099-Q4");
    type(screen.getByLabelText(w("surveyCloses")), "2100-01-10T10:00");
    press(screen, w("publishSurvey"));
    await waitFor(() => expect(publish).toHaveBeenCalledOnce());
    expect(publish.mock.calls[0][2].periodKey).toBe(custom ?? "2099-Q4");
  });
});

describe("a stored time", () => {
  const w = say("en");
  // 1:30 AM on Nov 1, 2099 comes twice in Los Angeles: 08:30 and 09:30 UTC.
  const first = "2099-11-01T08:30:42.123456+00:00";

  it("keeps its seconds and its own repeated hour when left alone or typed back", async () => {
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    studio({ surveys: [row({ chapterId: "west", closesAt: first, reviewDueAt: first, tasks: [{ id: "r", reason: "readiness", status: "open", dueAt: first }] })], clock: released });
    const card = await settings("en");
    const closes = card.getByLabelText(w("surveyCloses"));
    expect(closes).toHaveValue("2099-11-01T01:30");
    type(closes, "2099-11-01T03:00");
    type(closes, "2099-11-01T01:30");
    press(card, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalled());
    expect(configure.mock.calls[0][2]).toMatchObject({ closesAt: first, reviewDueAt: first, readinessDueAt: first });
  });

  it("takes the later of two repeated times when it is new", async () => {
    const publish = vi.spyOn(engagementApi, "publishSurvey").mockResolvedValue({ id: "new" });
    studio({ clock: released });
    const editor = await newSurvey("en", "west");
    type(editor.getByLabelText(w("surveyCloses")), "2099-11-01T01:30");
    press(editor, w("publishSurvey"));
    await waitFor(() => expect(publish).toHaveBeenCalled());
    expect(publish.mock.calls[0][2].closesAt).toBe("2099-11-01T09:30:00.000Z");
  });

  it("of a draft and of the weekly run goes back to the second", async () => {
    const draft = row({ status: "draft", closesAt: first });
    vi.spyOn(engagementApi, "loadSurveyDraft").mockResolvedValue({ id: "s1", title: "Shift survey", chapterId: "west", privacyMinResponses: 3, questions: [{ type: "paragraph", label: "How?", required: true }] });
    vi.spyOn(engagementApi, "saveSurveyDraft").mockResolvedValue({ id: "s1" });
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    const policy = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockResolvedValue({});
    studio({ surveys: [draft], clock: released, weekly: { next_run_at: first } });
    fireEvent.click(await screen.findByRole("button", { name: w("edit") }));
    const editor = within((await screen.findByLabelText(w("title"))).closest("form"));
    type(editor.getByLabelText(w("surveyCloses")), "2099-11-01T03:00");
    type(editor.getByLabelText(w("surveyCloses")), "2099-11-01T01:30");
    press(editor, w("saveDraft"));
    await waitFor(() => expect(configure).toHaveBeenCalled());
    expect(configure.mock.calls[0][2].closesAt).toBe(first);
    const form = await weeklyForm("en");
    type(form.getByLabelText(w("nextRun")), "2099-11-01T03:00");
    type(form.getByLabelText(w("nextRun")), "2099-11-01T01:30");
    press(form, w("savePolicy"));
    await waitFor(() => expect(policy).toHaveBeenCalled());
    expect(policy.mock.calls[0][1].nextRunAt).toBe(first);
  });
});

describe("a clock that changes under the words", () => {
  const w = say("en");
  it("keeps the instant and redraws the time when the audience changes", async () => {
    const publish = vi.spyOn(engagementApi, "publishSurvey").mockResolvedValue({ id: "new" });
    const save = vi.spyOn(engagementApi, "saveLivePoll").mockResolvedValue({ id: "new" });
    studio({ clock: released });
    const editor = await newSurvey("en", "west");
    type(editor.getByLabelText(w("surveyCloses")), "2099-01-20T21:00");
    type(editor.getByLabelText(w("surveyAudience")), "nepal");
    expect(editor.getByLabelText(w("surveyCloses"))).toHaveValue("2099-01-21T10:45");
    press(editor, w("publishSurvey"));
    await waitFor(() => expect(publish).toHaveBeenCalled());
    expect(publish.mock.calls[0][1].chapterId).toBe("nepal");
    expect(publish.mock.calls[0][2].closesAt).toBe("2099-01-21T05:00:00.000Z");
    const poll = await newPoll("en");
    type(poll.getByLabelText(w("starts")), "2099-01-20T21:00");
    type(poll.getByLabelText(w("eligibility")), "chapter");
    expect(poll.getByLabelText(w("starts"))).toHaveValue("2099-01-20T12:00");
    type(poll.getByLabelText(w("chapter"), { selector: "select[required]" }), "nepal");
    expect(poll.getByLabelText(w("starts"))).toHaveValue("2099-01-21T01:45");
    press(poll, w("savePoll"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).toMatchObject({ chapterId: "nepal", opensAt: "2099-01-20T20:00:00.000Z" });
  });

  it("asks for a time typed before the clock was read to be checked", async () => {
    const publish = vi.spyOn(engagementApi, "publishSurvey").mockResolvedValue({ id: "new" });
    const page = studio({ clock: unread });
    const editor = await newSurvey("en", "west");
    const closes = editor.getByLabelText(w("surveyCloses"));
    type(closes, "2099-01-20T21:00");
    page.on(released);
    expect(closes).toHaveValue("2099-01-20T21:00");
    press(editor, w("publishSurvey"));
    expect(await editor.findByRole("alert")).toHaveTextContent("Check the time zone and enter the time again.");
    type(closes, "2099-01-20T21:05");
    expect(editor.queryByRole("alert")).toBeNull();
    press(editor, w("publishSurvey"));
    await waitFor(() => expect(publish).toHaveBeenCalledOnce());
    expect(publish.mock.calls[0][2].closesAt).toBe("2099-01-21T05:05:00.000Z");
  });
});

describe.each(langs)("words typed while a save is on its way (%s)", (lang) => {
  const w = say(lang);
  it("keeps a newer repeated hour typed on another clock in a survey", async () => {
    const answer = later();
    const save = vi.spyOn(engagementApi, "saveSurveyDraft").mockReturnValueOnce(answer.promise).mockResolvedValue({ id: "new" });
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    const page = studio({ clock: released, lang });
    const editor = await newSurvey(lang, "west");
    const closes = editor.getByLabelText(w("surveyCloses"));
    type(closes, "2099-10-31T22:30");
    press(editor, w("saveDraft"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    page.on(newYork);
    expect(closes).toHaveValue("2099-11-01T01:30");
    type(closes, "2099-11-01T01:31");
    type(closes, "2099-11-01T01:30");
    await act(async () => { answer.done({ id: "new" }); });
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(1));
    expect(configure.mock.calls[0][2].closesAt).toBe("2099-11-01T05:30:00.000Z");
    await waitFor(() => expect(editor.getByRole("button", { name: w("saveDraft") })).not.toHaveAttribute("aria-disabled", "true"));
    press(editor, w("saveDraft"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2].closesAt).toBe("2099-11-01T06:30:00.000Z");
  });

  it("keeps a newer time in survey settings", async () => {
    const answer = later();
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockReturnValueOnce(answer.promise).mockResolvedValue({});
    const surveys = [row({ chapterId: "west" })];
    studio({ surveys, clock: released, lang });
    const card = await settings(lang);
    type(card.getByLabelText(w("surveyCloses")), "2099-01-20T21:00");
    type(card.getByLabelText(w("reviewDue")), "2099-01-22T09:00");
    press(card, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(1));
    type(card.getByLabelText(w("surveyCloses")), "2099-01-20T22:00");
    surveys[0] = { ...surveys[0], closesAt: iso("2099-01-21T05:00Z"), reviewDueAt: iso("2099-01-22T17:00Z") };
    await act(async () => { answer.done({}); });
    expect(card.getByLabelText(w("surveyCloses"))).toHaveValue("2099-01-20T22:00");
    press(card, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2]).toMatchObject({ closesAt: "2099-01-21T06:00:00.000Z", reviewDueAt: "2099-01-22T17:00:00.000Z" });
  });

  it("keeps a newer next run in the weekly policy", async () => {
    const answer = later();
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockReturnValueOnce(answer.promise).mockResolvedValue({});
    studio({ clock: released, lang });
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("nextRun")), "2099-01-20T21:00");
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    type(form.getByLabelText(w("nextRun")), "2099-01-20T22:00");
    await act(async () => { answer.done({}); });
    expect(form.getByLabelText(w("nextRun"))).toHaveValue("2099-01-20T22:00");
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1].nextRunAt).toBe("2099-01-21T06:00:00.000Z");
  });
});

describe.each(langs)("a save whose list or workspace is read back late or not at all (%s)", (lang) => {
  const w = say(lang);
  const stored = { opensAt: null, closesAt: "2099-02-01T17:00:00.000Z", reviewDueAt: "2099-01-10T17:00:00.000Z", tasks: [{ id: "r", reason: "readiness", status: "open", dueAt: "2099-01-05T17:00:00.000Z" }] };
  const sent = { closesAt: "2099-02-03T14:00:00.000Z", reviewDueAt: "2099-01-22T14:00:00.000Z", readinessDueAt: "2099-01-20T14:00:00.000Z" };
  const others = Array.from({ length: 19 }, (_, index) => row({ id: `o${index}`, title: `Other ${index}` }));

  it.each(["filtered", "paged"])("keeps the times saved in a %s survey list whose reread fails", async (kind) => {
    const survey = row({ ...stored, chapterId: "west" });
    const counts = { all: 21, open: 21, draft: 0, closed: 0 };
    vi.spyOn(engagementApi, "loadSurveyAttention").mockResolvedValue({});
    const read = vi.spyOn(engagementApi, "loadStaffSurveys");
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    vi.spyOn(engagementApi, "loadStaff").mockImplementation(async () => ({ surveys: [...others, row({ id: "o19", title: "Other 19" })], surveyCounts: counts, surveyCursor: { rank: 0 }, livePolls: [], pulsePrompts: [], channels: [], chapters, members: [{ id: "ana", name: "Ana" }] }));
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={held}><StaffEngagement client={client} session={{}} /></GroupTimeZonesProvider></LanguageProvider>);
    read.mockResolvedValueOnce({ surveys: [survey], nextCursor: null, counts });
    const open = await screen.findByRole("button", { name: new RegExp(`^${w("surveyFilter.open")}`) });
    fireEvent.click(kind === "filtered" ? open : screen.getByRole("button", { name: w("surveysShowMore") }));
    const card = await settings(lang);
    type(card.getByLabelText(w("surveyCloses")), "2099-02-03T09:00");
    type(card.getByLabelText(w("reviewDue")), "2099-01-22T09:00");
    type(card.getByLabelText(w("readinessDue")), "2099-01-20T09:00");
    const reread = later();
    read.mockImplementationOnce(() => reread.promise.then(() => { throw new Error("offline"); }));
    press(card, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(1));
    expect(configure.mock.calls[0][2]).toMatchObject(sent);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    const shows = () => ["surveyCloses", "reviewDue", "readinessDue"].map((name) => card.getByLabelText(w(name)).value);
    await waitFor(() => expect(card.getByRole("button", { name: w("saveOperations") })).not.toHaveAttribute("aria-disabled", "true"));
    expect(shows()).toEqual(["2099-02-03T09:00", "2099-01-22T09:00", "2099-01-20T09:00"]);
    await act(async () => { reread.done(); });
    expect(await screen.findByText(w("surveysLoadFailed"))).toBeVisible();
    expect(shows()).toEqual(["2099-02-03T09:00", "2099-01-22T09:00", "2099-01-20T09:00"]);
    // Words typed after the save go over what was saved, not over the old row.
    type(card.getByLabelText(w("surveyOwner")), "ana");
    type(card.getByLabelText(w("surveyCloses")), "2099-02-04T09:00");
    read.mockResolvedValueOnce({ surveys: [{ ...survey, ownerUserId: "ana", closesAt: "2099-02-04T14:00:00Z", reviewDueAt: "2099-01-25T14:00:00Z", tasks: [{ ...stored.tasks[0], dueAt: sent.readinessDueAt }] }], nextCursor: null, counts });
    press(card, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2]).toMatchObject({ ...sent, ownerUserId: "ana", closesAt: "2099-02-04T14:00:00.000Z" });
    // Once the list is read again, its row counts, a colleague's change included.
    await waitFor(() => expect(shows()).toEqual(["2099-02-04T09:00", "2099-01-25T09:00", "2099-01-20T09:00"]));
  });

  it.each(["while the policy is being saved", "between the save and its read-back", "after the read-back"])("ignores an older weekly read that answers %s", async (when) => {
    const at = (cadence_days, next_run_at) => ({ chapterId: "west", policy: { enabled: true, cadence_days, next_run_at }, items: [{ id: "q1", body: "Which shift?", options: ["Day"], editorialState: "submitted", weekStart: "2099-01-05", score: 2 }] });
    const old = at(7, "2099-01-08T14:00:00Z");
    const now = at(14, "2099-01-21T02:00:00Z");
    studio({ lang });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValueOnce(old);
    vi.spyOn(engagementApi, "reviewWeeklyQuestion").mockResolvedValue({});
    const [older, back, answer] = [later(), later(), later()];
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockReturnValueOnce(answer.promise).mockResolvedValue({});
    const form = await weeklyForm(lang);
    read.mockReturnValueOnce(older.promise).mockReturnValueOnce(back.promise).mockResolvedValue(now);
    fireEvent.click(screen.getByRole("button", { name: w("reserve") }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    type(form.getByLabelText(w("cadenceDays")), "14");
    type(form.getByLabelText(w("nextRun")), "2099-01-20T21:00");
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    if (when.startsWith("while")) await act(async () => { older.done(old); });
    await act(async () => { answer.done({}); });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    if (when.startsWith("between")) await act(async () => { older.done(old); });
    await act(async () => { back.done(now); });
    if (when.startsWith("after")) await act(async () => { older.done(old); });
    expect(form.getByLabelText(w("cadenceDays"))).toHaveValue(14);
    expect(form.getByLabelText(w("nextRun"))).toHaveValue("2099-01-20T21:00");
    // A read that began after the save still brings its own values.
    read.mockResolvedValue(at(21, "2099-01-25T14:00:00Z"));
    fireEvent.click(screen.getByRole("button", { name: w("reserve") }));
    await waitFor(() => expect(form.getByLabelText(w("cadenceDays"))).toHaveValue(21));
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1]).toMatchObject({ cadenceDays: 21, nextRunAt: "2099-01-25T14:00:00Z" });
  });
});

it("a weekly save of one session leaves the next session's policy alone", async () => {
  const w = say("en");
  const answer = later();
  const policies = { a: 7, b: 28 };
  studio();
  vi.spyOn(engagementApi, "loadWeeklySelection").mockImplementation(async (from) => ({ chapterId: "west", policy: { enabled: true, cadence_days: policies[from.name] }, items: [] }));
  vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockReturnValueOnce(answer.promise);
  cleanup();
  const page = (from) => <LanguageProvider lang="en"><GroupTimeZonesProvider value={held}><StaffEngagement client={from} session={{}} /></GroupTimeZonesProvider></LanguageProvider>;
  const view = render(page({ name: "a" }));
  const form = await weeklyForm("en");
  type(form.getByLabelText(w("cadenceDays")), "14");
  press(form, w("savePolicy"));
  view.rerender(page({ name: "b" }));
  await waitFor(() => expect(screen.getByLabelText(w("cadenceDays"))).toHaveValue(28));
  policies.a = 14;
  await act(async () => { answer.done({}); });
  expect(screen.getByLabelText(w("cadenceDays"))).toHaveValue(28);
});

// #16603: the studio reads the whole page again after every write, and those
// reads can answer in any order.
describe.each(langs)("studio reads that answer out of order (%s)", (lang) => {
  const w = say(lang);
  const before = { opensAt: "2098-12-01T17:00:00.000Z", closesAt: "2099-02-01T17:00:00.000Z", reviewDueAt: "2099-01-10T17:00:00.000Z", dueAt: "2099-01-05T17:00:00.000Z" };
  const typed = { starts: "2098-12-02T09:00", surveyCloses: "2099-02-03T09:00", reviewDue: "2099-01-22T09:00", readinessDue: "2099-01-20T09:00" };
  const sent = { opensAt: "2098-12-02T14:00:00.000Z", closesAt: "2099-02-03T14:00:00.000Z", reviewDueAt: "2099-01-22T14:00:00.000Z", readinessDueAt: "2099-01-20T14:00:00.000Z" };
  const page = (times) => ({ surveys: [row({ chapterId: "west", opensAt: times.opensAt, closesAt: times.closesAt, reviewDueAt: times.reviewDueAt, tasks: [{ id: "r", reason: "readiness", status: "open", dueAt: times.dueAt }] }), row({ id: "s2", title: "Other survey", chapterId: "west" })], livePolls: [], pulsePrompts: [], channels: [], chapters, members: [{ id: "ana", name: "Ana" }] });
  // Reads the page twice, a save in between, and hands back each answer.
  async function twoReads(start) {
    studio({ lang });
    const read = engagementApi.loadStaff.mockReset().mockResolvedValue(page(before));
    cleanup();
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={held}><StaffEngagement client={client} session={{}} /></GroupTimeZonesProvider></LanguageProvider>);
    const card = await settings(lang);
    const stored = later();
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockReturnValueOnce(stored.promise).mockResolvedValue({});
    vi.spyOn(engagementApi, "queueReminders").mockResolvedValue({});
    vi.spyOn(engagementApi, "updateSurveyTask").mockResolvedValue({});
    const answers = [later(), later()];
    for (const answer of answers) read.mockImplementationOnce(() => answer.promise.then((value) => { if (value instanceof Error) throw value; return value; }));
    const first = read.mock.calls.length;
    const other = within(screen.getByRole("heading", { name: "Other survey" }).closest("article"));
    if (start === "remind") press(other, w("remind"));
    for (const [name, value] of Object.entries(typed)) type(card.getByLabelText(w(name)), value);
    press(card, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(1));
    if (start === "markDone") press(card, w("markDone"));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(first + 1));
    await act(async () => { stored.done({}); });
    await waitFor(() => expect(read).toHaveBeenCalledTimes(first + 2));
    return { card, configure, read, older: answers[0].done, newer: answers[1].done };
  }
  const saved = page({ ...sent, dueAt: sent.readinessDueAt });

  it.each([
    ["Remind on another survey", "remind", "answers late", () => page(before)],
    ["Remind on another survey", "remind", "fails late", () => new Error("offline")],
    ["Remind on another survey", "remind", "is refused late", () => Object.assign(new Error("no"), { code: "42501" })],
    ["Mark done on the same survey", "markDone", "answers late", () => page(before)],
    ["Mark done on the same survey", "markDone", "fails late", () => new Error("offline")],
  ])("keeps the saved times when the read after %s (%s) %s", async (_, start, __, late) => {
    const { card, configure, older, newer } = await twoReads(start);
    await act(async () => { newer(saved); });
    await act(async () => { older(late()); });
    expect(screen.queryByText(w("unavailable"))).toBeNull();
    for (const [name, value] of Object.entries(typed)) expect(card.getByLabelText(w(name))).toHaveValue(value);
    type(card.getByLabelText(w("surveyOwner")), "ana");
    press(card, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2]).toMatchObject({ ...sent, ownerUserId: "ana" });
  });

  it("waits for the newest read, and says so and offers another when that one fails", async () => {
    const { card, older, newer, read } = await twoReads("remind");
    await act(async () => { older(page(before)); });
    for (const [name, value] of Object.entries(typed)) expect(card.getByLabelText(w(name))).toHaveValue(value);
    await act(async () => { newer(new Error("offline")); });
    expect(screen.getByRole("alert")).toHaveTextContent(w("unavailable"));
    read.mockResolvedValue(saved);
    press(screen, w("tryAgain"));
    const again = await settings(lang);
    for (const [name, value] of Object.entries(typed)) expect(again.getByLabelText(w(name))).toHaveValue(value);
  });

  function DraftStudio() {
    const keeper = useKeeper("studio");
    return <KeptDraftsProvider keeper={keeper}><StaffEngagement client={client} session={{}} /></KeptDraftsProvider>;
  }

  // A draft beside an open survey: `reads` hands back each later page read.
  async function draftPage(extra = {}) {
    const survey = (fields) => row({ id: "s1", status: "draft", chapterId: "west", closesAt: before.closesAt, reviewDueAt: before.reviewDueAt, ...fields });
    const all = (fields) => ({ ...page(before), ...extra, surveys: [survey(fields), row({ id: "s2", title: "Other survey", chapterId: "west" })] });
    const reads = [];
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValueOnce(all()).mockImplementation(() => { const answer = later(); reads.push(answer); return answer.promise; });
    const original = { id: "s1", title: "Shift survey", chapterId: "west", privacyMinResponses: 3, questions: [{ type: "paragraph", label: "How?", required: true }] };
    vi.spyOn(engagementApi, "loadSurveyDraft").mockResolvedValue(original);
    vi.spyOn(engagementApi, "saveSurveyDraft").mockResolvedValue({ id: "s1" });
    vi.spyOn(engagementApi, "queueReminders").mockResolvedValue({});
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={held}><DraftStudio /></GroupTimeZonesProvider></LanguageProvider>);
    const card = await settings(lang);
    const other = within(screen.getByRole("heading", { name: "Other survey" }).closest("article"));
    const answer = (index, fields) => act(async () => { reads[index].done(all(fields)); });
    return { card, other, reads, configure, answer, original };
  }
  const openEditor = async (card) => { press(card, w("edit")); return within((await screen.findByLabelText(w("title"))).closest("form")); };

  // #16617: a tab can leave while the settings request still owns the form.
  it.each(["saved", "refused"])("holds a pending survey across tabs until %s", async (outcome) => {
    const { card, configure } = await draftPage();
    const answer = later();
    configure.mockImplementationOnce(async () => {
      await answer.promise;
      if (outcome === "refused") throw new Error("refused");
    });
    type(card.getByLabelText(w("reviewDue")), typed.reviewDue);
    press(card, w("saveOperations"));
    press(screen, w("livePolls"));
    press(screen, w("surveys"));
    const again = await settings(lang);
    const save = () => again.getByRole("button", { name: w("saveOperations") });
    type(again.getByLabelText(w("surveyOwner")), "ana");
    expect(save()).toHaveAttribute("aria-busy", "true");
    fireEvent.click(save());
    expect(configure).toHaveBeenCalledTimes(1);
    expect(again.getByLabelText(w("reviewDue"))).toHaveValue(typed.reviewDue);
    await act(async () => { answer.done(); });
    expect(await screen.findByText(w(outcome === "refused" ? "surveyOperationFailed" : "operationsSaved"))).toBeVisible();
    expect(save()).not.toHaveAttribute("aria-busy");
    fireEvent.click(save());
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2]).toMatchObject({ ownerUserId: "ana", reviewDueAt: sent.reviewDueAt });
  });

  // A successful settings write also assigns the readiness task. Mark done
  // sends the assignment again, even while the replacement row is in flight.
  it.each([
    ["saved owner", "ana", sent.readinessDueAt],
    ["cleared owner", null, sent.readinessDueAt],
    ["newer task assignment", "lee", "2099-01-23T14:00:42Z"],
    ["missing survey owner", "joe", before.dueAt],
    ["refused settings", "joe", before.dueAt],
    ["distribution task", "joe", before.dueAt],
  ])("Mark done preserves the readiness assignee: %s", async (scenario, assignedTo, dueAt) => {
    const first = page(before);
    first.members.push({ id: "joe", name: "Joe" }, { id: "lee", name: "Lee" });
    const survey = first.surveys[0];
    if (scenario !== "missing survey owner") survey.ownerUserId = "joe";
    const task = survey.tasks[0];
    task.assignedTo = "joe";
    if (scenario === "distribution task") task.reason = "distribution";
    const refresh = later();
    const read = vi.spyOn(engagementApi, "loadStaff").mockResolvedValueOnce(first).mockReturnValue(refresh.promise);
    const rpc = vi.fn(async (name) => {
      if (name === "configure_organization_survey_operations" && scenario === "refused settings") {
        return { error: { code: "22023", message: "refused" } };
      }
      return { data: {} };
    });
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={held}><StaffEngagement client={{ rpc }} session={{}} /></GroupTimeZonesProvider></LanguageProvider>);
    const card = await settings(lang);
    const owner = card.getByLabelText(w("surveyOwner"));
    const chosen = scenario === "cleared owner" ? "" : "ana";
    type(owner, chosen);
    type(card.getByLabelText(w("readinessDue")), typed.readinessDue);
    if (scenario !== "missing survey owner") {
      press(card, w("saveOperations"));
      const refused = scenario === "refused settings";
      expect(await screen.findByText(w(refused ? "surveyOperationFailed" : "operationsSaved"))).toBeVisible();
      expect(rpc).toHaveBeenCalledWith("configure_organization_survey_operations", {
        p_survey_id: "s1", p_operations: expect.objectContaining({ ownerUserId: chosen || null, readinessDueAt: sent.readinessDueAt }),
      });
      expect(read).toHaveBeenCalledTimes(refused ? 1 : 2);
    }
    if (scenario === "newer task assignment") {
      await act(async () => { refresh.done({ ...first, surveys: [{ ...survey, ownerUserId: "ana", tasks: [{ ...task, assignedTo: "lee", dueAt }] }] }); });
      await waitFor(() => expect(card.getByLabelText(w("readinessDue"))).toHaveValue("2099-01-23T09:00"));
    }
    // The next choice is still unsaved.
    type(owner, scenario === "newer task assignment" ? "joe" : "lee");
    press(card, w("markDone"));
    expect(await screen.findByText(w("taskCompleted"))).toBeVisible();
    expect(rpc).toHaveBeenCalledWith("update_organization_survey_task", {
      p_task_id: "r", p_status: "done", p_assigned_to: assignedTo, p_due_at: dueAt,
    });
  });

  it.each(["changed", "cleared"])("Mark done uses the %s readiness date before refresh", async (change) => {
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValueOnce(page(before)).mockReturnValue(later().promise);
    vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    const mark = vi.spyOn(engagementApi, "updateSurveyTask").mockResolvedValue({});
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={held}><StaffEngagement client={client} session={{}} /></GroupTimeZonesProvider></LanguageProvider>);
    const card = await settings(lang);
    type(card.getByLabelText(w("readinessDue")), change === "changed" ? typed.readinessDue : "");
    press(card, w("saveOperations"));
    expect(await screen.findByText(w("operationsSaved"))).toBeVisible();
    // A newer unsaved date is not what Mark done should send.
    type(card.getByLabelText(w("readinessDue")), "2099-01-27T12:00");
    press(card, w("markDone"));
    await waitFor(() => expect(mark).toHaveBeenCalledTimes(1));
    expect(mark.mock.calls[0]).toEqual([client, "r", expect.objectContaining({
      status: "done", dueAt: change === "changed" ? sent.readinessDueAt : null,
    })]);
  });

  it("holds the open draft while settings are pending and allows retry after refusal", async () => {
    const { card, configure } = await draftPage();
    const editor = await openEditor(card);
    const pending = later();
    configure.mockImplementationOnce(async () => { await pending.promise; throw new Error("refused"); });
    type(editor.getByLabelText(w("title")), "Updated shift survey");
    type(card.getByLabelText(w("reviewDue")), typed.reviewDue);
    press(card, w("saveOperations"));
    press(editor, w("saveDraft"));
    expect(engagementApi.saveSurveyDraft).not.toHaveBeenCalled();
    await act(async () => { pending.done(); });
    expect(await screen.findByText(w("surveyOperationFailed"))).toBeVisible();
    expect(editor.getByLabelText(w("title"))).toHaveValue("Updated shift survey");
    press(editor, w("saveDraft"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2]).toMatchObject({ reviewDueAt: before.reviewDueAt });
  });

  // #16617: the editor sends the owner and dates, but only settings edits them.
  it.each(["already open", "Edit awaiting content", "kept words awaiting content"])("keeps saved settings in a draft: %s", async (order) => {
    const { card, configure, reads, original } = await draftPage();
    const words = lang === "es" ? "Turnos y descansos" : "Shifts and breaks";
    const title = () => screen.getByLabelText(w("title"));
    if (order !== "Edit awaiting content") {
      await openEditor(card);
      type(title(), words);
    }
    const saving = later();
    configure.mockReturnValueOnce(saving.promise);
    type(card.getByLabelText(w("surveyOwner")), "ana");
    type(card.getByLabelText(w("reviewDue")), typed.reviewDue);
    type(card.getByLabelText(w("readinessDue")), typed.readinessDue);
    press(card, w("saveOperations"));
    const fresh = { ownerUserId: "ana", reviewDueAt: sent.reviewDueAt, readinessDueAt: sent.readinessDueAt };
    await waitFor(() => expect(configure).toHaveBeenCalledWith(client, "s1", expect.objectContaining(fresh)));

    const content = later();
    engagementApi.loadSurveyDraft.mockReturnValueOnce(content.promise);
    if (order === "Edit awaiting content") press(card, w("edit"));
    if (order === "kept words awaiting content") {
      press(screen, w("livePolls"));
      press(screen, w("surveys"));
      expect(title()).toHaveValue(words);
    }
    await act(async () => { saving.done({}); });
    expect(await screen.findByText(w("operationsSaved"))).toBeVisible();
    expect(reads).toHaveLength(1); // No help from a staff refresh.
    await act(async () => { content.done(original); });
    if (order === "Edit awaiting content") type(title(), words);
    expect(title()).toHaveValue(words);
    press(within(title().closest("form")), w("saveDraft"));
    expect(await screen.findByText(w("surveySaved"))).toBeVisible();
    expect(engagementApi.saveSurveyDraft).toHaveBeenCalledWith(client, expect.objectContaining({ id: "s1", title: words }));
    expect(configure).toHaveBeenCalledTimes(2);
    expect(configure.mock.calls[1][2]).toMatchObject(fresh);
  });

  it.each(["before any read answers", "after the first of two reads"])("Edit sends the owner and dates just saved, pressed %s", async (when) => {
    const { card, other, reads, configure, answer } = await draftPage();
    type(card.getByLabelText(w("surveyOwner")), "ana");
    type(card.getByLabelText(w("reviewDue")), typed.reviewDue);
    press(card, w("saveOperations"));
    await waitFor(() => expect(reads).toHaveLength(1));
    const fresh = { reviewDueAt: sent.reviewDueAt, ownerUserId: "ana" };
    if (when.startsWith("after")) {
      press(other, w("remind"));
      await waitFor(() => expect(reads).toHaveLength(2));
      await answer(0, fresh);
    }
    const editor = await openEditor(card);
    await answer(reads.length - 1, fresh);
    fireEvent.submit(editor.getByLabelText(w("title")).closest("form"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2]).toMatchObject(fresh);
  });

  it("Edit opens with the window an editor save just stored", async () => {
    const { card, reads, configure } = await draftPage();
    const editor = await openEditor(card);
    type(editor.getByLabelText(w("surveyCloses")), typed.surveyCloses);
    fireEvent.submit(editor.getByLabelText(w("title")).closest("form"));
    await waitFor(() => expect(reads).toHaveLength(1));
    expect(configure.mock.calls[0][2]).toMatchObject({ closesAt: sent.closesAt });
    await waitFor(() => expect(screen.queryByLabelText(w("title"))).toBeNull());
    expect((await openEditor(card)).getByLabelText(w("surveyCloses"))).toHaveValue(typed.surveyCloses);
  });

  it.each(["before any read answers", "after the first of two reads"])("another tab and back keeps the date just saved, %s", async (when) => {
    const { card, other, reads, configure, answer } = await draftPage();
    type(card.getByLabelText(w("reviewDue")), typed.reviewDue);
    press(card, w("saveOperations"));
    await waitFor(() => expect(reads).toHaveLength(1));
    if (when.startsWith("after")) {
      press(other, w("remind"));
      await waitFor(() => expect(reads).toHaveLength(2));
      await answer(0, { reviewDueAt: sent.reviewDueAt });
    }
    press(screen, w("livePolls"));
    press(screen, w("surveys"));
    const again = await settings(lang);
    expect(again.getByLabelText(w("reviewDue"))).toHaveValue(typed.reviewDue);
    type(again.getByLabelText(w("surveyOwner")), "ana");
    press(again, w("saveOperations"));
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2]).toMatchObject({ reviewDueAt: sent.reviewDueAt, ownerUserId: "ana" });
    // A read begun after the last save counts, a colleague's change included.
    await waitFor(() => expect(reads.length).toBeGreaterThan(when.startsWith("after") ? 2 : 1));
    await answer(reads.length - 1, { reviewDueAt: "2099-01-25T14:00:00Z", ownerUserId: "ana" });
    expect(again.getByLabelText(w("reviewDue"))).toHaveValue("2099-01-25T09:00");
  });

  it("shows a read that answered while a later one is still on its way", async () => {
    const { card, other, reads } = await draftPage();
    press(card, w("saveOperations"));
    await waitFor(() => expect(reads).toHaveLength(1));
    press(other, w("remind"));
    await waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => { reads[0].done({ ...page(before), surveys: [row({ title: "Renamed survey" })] }); });
    expect(screen.getByRole("heading", { name: "Renamed survey" })).toBeVisible();
  });

  it("keeps the date saved while a filtered list read from before the save is on its way", async () => {
    const counts = { all: 2, open: 2, draft: 0, closed: 0 };
    const rows = (reviewDueAt) => [row({ chapterId: "west", reviewDueAt }), row({ id: "s2", title: "Other survey", chapterId: "west" })];
    vi.spyOn(engagementApi, "loadStaff").mockImplementation(async () => ({ ...page(before), surveys: rows(before.reviewDueAt), surveyCounts: counts, surveyCursor: null }));
    vi.spyOn(engagementApi, "queueReminders").mockResolvedValue({});
    const [older, stored] = [later(), later()];
    const list = vi.spyOn(engagementApi, "loadStaffSurveys").mockResolvedValueOnce({ surveys: rows(before.reviewDueAt), nextCursor: null, counts }).mockReturnValueOnce(older.promise).mockReturnValue(later().promise);
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockReturnValueOnce(stored.promise).mockResolvedValue({});
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={held}><StaffEngagement client={client} session={{}} /></GroupTimeZonesProvider></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${w("surveyFilter.open")}`) }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    const card = await settings(lang);
    type(card.getByLabelText(w("reviewDue")), typed.reviewDue);
    press(within(screen.getByRole("heading", { name: "Other survey" }).closest("article")), w("remind"));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    // The page read after this save never answers: the list keeps its older read.
    engagementApi.loadStaff.mockReturnValue(later().promise);
    press(card, w("saveOperations"));
    await act(async () => { stored.done({}); });
    await act(async () => { older.done({ surveys: rows(before.reviewDueAt), nextCursor: null, counts }); });
    press(screen, w("livePolls"));
    press(screen, w("surveys"));
    expect((await settings(lang)).getByLabelText(w("reviewDue"))).toHaveValue(typed.reviewDue);
    expect(configure).toHaveBeenCalledTimes(1);
  });

  it("refuses a skipped hour that the browser reads as the stored time", async () => {
    // What the browser makes of 2:30 AM on the day New York skips it.
    const skipped = "2099-03-08T02:30";
    const stored = new Date(skipped).toISOString();
    const writes = ["publishSurvey", "saveSurveyDraft", "configureSurvey", "saveWeeklySelectionPolicy"].map((name) => vi.spyOn(engagementApi, name).mockResolvedValue({ id: "s1" }));
    vi.spyOn(engagementApi, "loadSurveyDraft").mockResolvedValue({ id: "s3", title: "Draft survey", chapterId: "west", privacyMinResponses: 3, questions: [{ type: "paragraph", label: "How?", required: true }] });
    studio({ surveys: [row({ chapterId: "west", reviewDueAt: stored }), row({ id: "s3", title: "Draft survey", status: "draft", chapterId: "west", closesAt: stored })], weekly: { next_run_at: stored }, lang });
    const message = t(lang, "inbox.scheduleTimeInvalid");
    const card = await settings(lang);
    type(card.getByLabelText(w("reviewDue")), skipped);
    expect(card.getByLabelText(w("reviewDue"))).toHaveValue(skipped);
    expect(card.getByRole("alert")).toHaveTextContent(message);
    press(screen, w("edit"));
    const editor = within((await screen.findByLabelText(w("title"))).closest("form"));
    type(editor.getByLabelText(w("surveyCloses")), skipped);
    fireEvent.submit(editor.getByLabelText(w("title")).closest("form"));
    expect(await editor.findByRole("alert")).toHaveTextContent(message);
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("nextRun")), skipped);
    fireEvent.submit(form.getByLabelText(w("nextRun")).closest("form"));
    expect(await form.findByRole("alert")).toHaveTextContent(message);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });
});

describe.each(langs)("weekly policy edits that are not saved (%s)", (lang) => {
  const w = say(lang);
  const at = (policy) => ({ chapterId: "west", policy: { enabled: true, cadence_days: 7, minimum_pool_size: 3, selection_count: 1, next_run_at: "2099-01-08T14:00:00Z", ...policy }, items: [{ id: "q1", body: "Which shift?", options: ["Day"], editorialState: "submitted", weekStart: "2099-01-05", score: 2 }] });

  // #16617 + #16619: returning during a save can reveal another owner,
  // even without a change to the signed-in client or shell keeper.
  it.each(["chapter", "organization"])("retires a pending weekly lock on a different %s after a tab change", async (boundary) => {
    const previous = later();
    const current = later();
    const save = vi.fn().mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise);
    const read = vi.fn().mockResolvedValue({ ...at(), organizationId: "one" });
    const notice = vi.fn();
    const rpc = async (name, args) => {
      if (name === "get_staff_engagement_snapshot") return { data: { surveys: [], livePolls: [], pulsePrompts: [], channels: [], chapters } };
      if (name === "get_weekly_question_selection_workspace") return { data: await read() };
      if (name === "save_weekly_question_selection_policy") return save(args);
      return { data: {} };
    };
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={released}><StaffEngagement client={{ rpc }} session={{}} onNotice={notice} /></GroupTimeZonesProvider></LanguageProvider>);
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("cadenceDays")), "14");
    type(form.getByLabelText(w("nextRun")), "2099-01-20T21:00");
    press(form, w("savePolicy"));
    press(screen, w("surveys"));
    const other = { ...at({ cadence_days: 28, minimum_pool_size: 9, next_run_at: "2099-01-25T03:00:42Z" }),
      organizationId: boundary === "organization" ? "two" : "one", chapterId: boundary === "chapter" ? "nepal" : "west" };
    read.mockResolvedValue(other);
    const again = await weeklyForm(lang);
    const submit = again.getByRole("button", { name: w("savePolicy") });
    expect(again.getByLabelText(w("cadenceDays"))).toHaveValue(28);
    expect(submit).not.toHaveAttribute("aria-busy");
    fireEvent.click(submit);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0]).toMatchObject({ p_cadence_days: 28, p_minimum_pool_size: 9, p_next_run_at: other.policy.next_run_at });

    await act(async () => { previous.done(boundary === "chapter" ? { data: {} } : { error: { code: "22023", message: "refused" } }); });
    expect(notice).not.toHaveBeenCalled();
    expect(again.queryByRole("alert")).toBeNull();
    expect(submit).toHaveAttribute("aria-busy", "true");
    fireEvent.click(submit);
    expect(save).toHaveBeenCalledTimes(2);
    await act(async () => { current.done({ data: {} }); });
    expect(submit).not.toHaveAttribute("aria-busy");
    expect(again.getByLabelText(w("cadenceDays"))).toHaveValue(28);
  });

  it("Run now drops a typed-back value and keeps a real edit", async () => {
    studio({ lang });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValue(at());
    const run = later();
    vi.spyOn(engagementApi, "runWeeklySelection").mockReturnValueOnce(run.promise);
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockResolvedValue({});
    const form = await weeklyForm(lang);
    press(form, w("runNow"));
    type(form.getByLabelText(w("cadenceDays")), "14");
    type(form.getByLabelText(w("cadenceDays")), "7");
    type(form.getByLabelText(w("minimumPool")), "6");
    read.mockResolvedValue(at({ cadence_days: 21, next_run_at: "2099-01-15T14:00:42Z" }));
    await act(async () => { run.done({ selectedCount: 1 }); });
    expect(form.getByLabelText(w("cadenceDays"))).toHaveValue(21);
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][1]).toMatchObject({ cadenceDays: 21, minimumPoolSize: "6", nextRunAt: "2099-01-15T14:00:42Z" });
  });

  it.each(["saved", "refused", "run"])("holds a pending weekly policy across tabs until %s", async (outcome) => {
    studio({ lang, clock: released });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValue(at());
    const answer = later();
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockResolvedValue({});
    const run = vi.spyOn(engagementApi, "runWeeklySelection").mockResolvedValue({});
    const running = outcome === "run";
    const write = running ? run : save;
    write.mockImplementationOnce(async () => {
      await answer.promise;
      if (outcome === "refused") throw new Error("refused");
      return { selectedCount: 1 };
    });
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("cadenceDays")), "14");
    press(form, w(running ? "runNow" : "savePolicy"));
    press(screen, w("surveys"));
    const again = await weeklyForm(lang);
    type(again.getByLabelText(w("minimumPool")), "5");
    for (const action of ["savePolicy", "runNow"]) {
      expect(again.getByRole("button", { name: w(action) })).toHaveAttribute("aria-busy", "true");
      press(again, w(action));
    }
    fireEvent.submit(again.getByLabelText(w("minimumPool")).closest("form"));
    expect(save.mock.calls.length + run.mock.calls.length).toBe(1);
    expect(again.getByLabelText(w("cadenceDays"))).toHaveValue(14);
    read.mockResolvedValue(at({ cadence_days: running ? 7 : 14, next_run_at: "2099-01-15T14:00:42Z" }));
    await act(async () => { answer.done(); });
    if (outcome === "refused") expect(await again.findByRole("alert")).toBeVisible();
    const next = "2099-01-15T14:00:42Z";
    expect(again.getByLabelText(w("nextRun"))).toHaveValue(next.slice(0, 10) + "T06:00");
    press(again, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(running ? 1 : 2));
    const policy = save.mock.calls.at(-1)[1];
    expect(Number(policy.cadenceDays)).toBe(14);
    expect(policy).toMatchObject({ minimumPoolSize: "5", nextRunAt: next });
  });

  it.each(["before", "after", "failed refresh"])("refreshes a refused policy after Reserve starts a read: %s", async (order) => {
    const pending = later(), refused = later(), refresh = later();
    const old = at({ next_run_at: "2099-01-08T14:00:42Z" });
    const current = at({ next_run_at: "2099-01-15T14:00:42Z" });
    const read = vi.fn().mockResolvedValueOnce({ data: old }).mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(refresh.promise).mockResolvedValue({ data: current });
    const save = vi.fn().mockReturnValueOnce(refused.promise).mockResolvedValue({ data: {} });
    const rpc = async (name, args) => {
      if (name === "get_staff_engagement_snapshot") return { data: { surveys: [], livePolls: [], pulsePrompts: [], channels: [], chapters } };
      if (name === "get_weekly_question_selection_workspace") return read();
      if (name === "save_weekly_question_selection_policy") return save(args);
      return { data: {} };
    };
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={held}><StaffEngagement client={{ rpc }} session={{}} /></GroupTimeZonesProvider></LanguageProvider>);
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("cadenceDays")), "14");
    type(form.getByLabelText(w("questionsReserve")), "4");
    press(screen, w("reserve"));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    press(form, w("savePolicy"));
    expect(save.mock.calls[0][0].p_next_run_at).toBe(old.policy.next_run_at);
    type(form.getByLabelText(w("minimumPool")), "5");
    const resolveRead = () => act(async () => { pending.done({ data: current }); });
    if (order === "before") await resolveRead();
    await act(async () => { refused.done({ error: { code: "22023", message: "invalid weekly selection policy" } }); });
    if (order !== "before") await resolveRead();
    expect(form.getByRole("button", { name: w("savePolicy") })).toHaveAttribute("aria-busy", "true");
    press(form, w("savePolicy"));
    expect(save).toHaveBeenCalledOnce();
    if (order === "failed refresh") {
      await act(async () => { refresh.done({ error: { code: "22023", message: "read failed" } }); });
      expect(screen.queryByRole("button", { name: w("savePolicy") })).toBeNull();
      press(screen, t(lang, "app.tryAgain"));
    } else await act(async () => { refresh.done({ data: current }); });
    expect(await screen.findByLabelText(w("nextRun"))).toHaveValue("2099-01-15T09:00");
    expect(screen.getByText(w("policyReserveExceedsPool"))).toBeVisible();
    press(screen, w("savePolicy"));
    const payload = save.mock.calls[1]?.[0];
    expect(payload).toEqual({ p_enabled: true, p_cadence_days: 14, p_minimum_pool_size: 5,
      p_selection_count: 4, p_priority_rule: "weighted_random", p_next_run_at: current.policy.next_run_at });
  });

  // #16636: the read on return overlaps the save. A direct retry needs
  // the current schedule to the second, not the policy from before the trip.
  async function refuseAcrossTabs(clock) {
    const first = later();
    const refresh = later();
    const old = at({ next_run_at: "2099-01-08T14:00:42Z" });
    const current = at({ next_run_at: "2099-01-15T14:00:42Z" });
    const read = vi.fn().mockResolvedValueOnce({ data: old }).mockResolvedValueOnce({ data: current })
      .mockReturnValueOnce(refresh.promise).mockResolvedValue({ data: current });
    const save = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ data: {} });
    const rpc = async (name, args) => {
      if (name === "get_staff_engagement_snapshot") return { data: { surveys: [], livePolls: [], pulsePrompts: [], channels: [], chapters } };
      if (name === "get_weekly_question_selection_workspace") return read();
      if (name === "save_weekly_question_selection_policy") return save(args);
      return { data: {} };
    };
    render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={clock}><StaffEngagement client={{ rpc }} session={{}} /></GroupTimeZonesProvider></LanguageProvider>);
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("cadenceDays")), "14");
    type(form.getByLabelText(w("questionsReserve")), "4");
    press(form, w("savePolicy"));
    expect(save).toHaveBeenCalledWith({
      p_enabled: true, p_cadence_days: 14, p_minimum_pool_size: 3, p_selection_count: 4,
      p_priority_rule: "weighted_random", p_next_run_at: old.policy.next_run_at,
    });
    press(screen, w("surveys"));
    const again = await weeklyForm(lang);
    type(again.getByLabelText(w("minimumPool")), "5");
    await act(async () => { first.done({ error: { code: "22023", message: "invalid weekly selection policy" } }); });
    expect(again.getByRole("alert")).toHaveTextContent(w("policyReserveExceedsPool"));
    expect(again.getByLabelText(w("minimumPool"))).toHaveValue(5);
    expect(again.getByRole("button", { name: w("savePolicy") })).toHaveAttribute("aria-busy", "true");
    press(again, w("savePolicy"));
    fireEvent.submit(again.getByLabelText(w("minimumPool")).closest("form"));
    expect(save).toHaveBeenCalledOnce();
    return { save, read, refresh, current };
  }

  it.each([["held", held, "09"], ["released", released, "06"]])("retries a refusal on the refreshed schedule (%s)", async (_, clock, hour) => {
    const { save, refresh, current } = await refuseAcrossTabs(clock);
    await act(async () => { refresh.done({ data: current }); });
    expect(screen.getByLabelText(w("nextRun"))).toHaveValue("2099-01-15T" + hour + ":00");
    expect(screen.getByText(w("policyReserveExceedsPool"))).toBeVisible();
    press(screen, w("savePolicy"));
    expect(save).toHaveBeenNthCalledWith(2, {
      p_enabled: true, p_cadence_days: 14, p_minimum_pool_size: 5, p_selection_count: 4,
      p_priority_rule: "weighted_random", p_next_run_at: "2099-01-15T14:00:42Z",
    });
    expect(await screen.findByText(w("policySaved"))).toBeVisible();
  });

  it("recovers a failed refusal refresh with later edits intact", async () => {
    const { save, refresh } = await refuseAcrossTabs(held);
    type(screen.getByLabelText(w("cadenceDays")), "21");
    await act(async () => { refresh.done({ error: { code: "22023", message: "read failed" } }); });
    expect(screen.queryByRole("button", { name: w("savePolicy") })).toBeNull();
    press(screen, t(lang, "app.tryAgain"));
    expect(await screen.findByLabelText(w("nextRun"))).toHaveValue("2099-01-15T09:00");
    expect(screen.getByText(w("policyReserveExceedsPool"))).toBeVisible();
    press(screen, w("savePolicy"));
    expect(save.mock.calls[1][0]).toMatchObject({ p_cadence_days: 21, p_minimum_pool_size: 5, p_selection_count: 4, p_next_run_at: "2099-01-15T14:00:42Z" });
  });

  it("retires a refusal refresh when Archive finds another campaign", async () => {
    const { save, read, refresh, current } = await refuseAcrossTabs(held);
    const other = { ...at({ cadence_days: 28, next_run_at: "2099-01-22T14:00:42Z" }), chapterId: "nepal" };
    read.mockResolvedValue({ data: other });
    press(screen, w("showArchive"));
    await screen.findByText(w("archiveEmpty"));
    await act(async () => { refresh.done({ data: current }); });
    expect(screen.getByText(w("archiveEmpty"))).toBeVisible();
    expect(screen.queryByText(w("policyReserveExceedsPool"))).toBeNull();
    press(screen, w("savePolicy"));
    expect(save.mock.calls[1][0]).toMatchObject({ p_cadence_days: 28, p_minimum_pool_size: 3, p_selection_count: 1, p_next_run_at: other.policy.next_run_at });
  });

  it("does not unlock a stale retry when a newer read is still pending", async () => {
    const { save, read, refresh, current } = await refuseAcrossTabs(held);
    const latest = later();
    read.mockReturnValueOnce(latest.promise);
    press(screen, w("reserve"));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(4));
    await act(async () => { refresh.done({ data: at() }); });
    fireEvent.submit(screen.getByLabelText(w("minimumPool")).closest("form"));
    expect(save).toHaveBeenCalledOnce();
    await act(async () => { latest.done({ data: current }); });
    press(screen, w("savePolicy"));
    expect(save.mock.calls[1][0].p_next_run_at).toBe(current.policy.next_run_at);
  });

  it.each(["reserve", "return", "archive", "showArchive"])("stay through %s, over the newer saved values", async (action) => {
    studio({ lang });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValue(at());
    vi.spyOn(engagementApi, "reviewWeeklyQuestion").mockResolvedValue({});
    vi.spyOn(engagementApi, "loadWeeklySelectionPage").mockResolvedValue({ items: [] });
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockResolvedValue({});
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("cadenceDays")), "21");
    type(form.getByLabelText(w("nextRun")), "2099-01-20T21:00");
    // Somebody else raised the pool meanwhile; nobody here touched it.
    read.mockResolvedValue(at({ minimum_pool_size: 9 }));
    press(screen, w(action));
    await waitFor(() => expect(screen.getByLabelText(w("minimumPool"))).toHaveValue(9));
    expect(screen.getByLabelText(w("cadenceDays"))).toHaveValue(21);
    expect(screen.getByLabelText(w("nextRun"))).toHaveValue("2099-01-20T21:00");
    press(screen, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).toMatchObject({ enabled: true, nextRunAt: "2099-01-21T02:00:00.000Z", minimumPoolSize: 9 });
    expect(Number(save.mock.calls[0][1].cadenceDays)).toBe(21);
    // Saved now: the next read shows what is stored.
    read.mockResolvedValue(at({ cadence_days: 28 }));
    if (action !== "showArchive") {
      press(screen, w(action));
      await waitFor(() => expect(screen.getByLabelText(w("cadenceDays"))).toHaveValue(28));
    }
  });

  it("stay after a refused save, and an edit typed back to the saved value is no edit", async () => {
    studio({ lang });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValue(at());
    vi.spyOn(engagementApi, "reviewWeeklyQuestion").mockResolvedValue({});
    vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockRejectedValue(new Error("refused"));
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("cadenceDays")), "21");
    type(form.getByLabelText(w("questionsReserve")), "2");
    press(form, w("savePolicy"));
    expect(await form.findByRole("alert")).toBeVisible();
    type(form.getByLabelText(w("questionsReserve")), "1");
    read.mockResolvedValue(at({ selection_count: 3, minimum_pool_size: 9 }));
    press(screen, w("reserve"));
    await waitFor(() => expect(form.getByLabelText(w("minimumPool"))).toHaveValue(9));
    expect(form.getByLabelText(w("cadenceDays"))).toHaveValue(21);
    expect(form.getByLabelText(w("questionsReserve"))).toHaveValue(3);
  });

  it("stay when the old value is typed back while a save of another is on its way", async () => {
    studio({ lang });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValue(at());
    const answer = later();
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockReturnValueOnce(answer.promise).mockResolvedValue({});
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("cadenceDays")), "14");
    type(form.getByLabelText(w("nextRun")), "2099-01-20T21:00");
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    type(form.getByLabelText(w("cadenceDays")), "7");
    type(form.getByLabelText(w("nextRun")), "2099-01-08T09:00");
    read.mockResolvedValue(at({ cadence_days: 14, next_run_at: "2099-01-21T02:00:00Z" }));
    await act(async () => { answer.done({}); });
    expect(form.getByLabelText(w("cadenceDays"))).toHaveValue(7);
    expect(form.getByLabelText(w("nextRun"))).toHaveValue("2099-01-08T09:00");
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(Number(save.mock.calls[1][1].cadenceDays)).toBe(7);
    expect(save.mock.calls[1][1].nextRunAt).toBe("2099-01-08T14:00:00Z");
  });

  it("typed back to the stored value are gone once that save is refused", async () => {
    studio({ lang });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValue(at());
    vi.spyOn(engagementApi, "reviewWeeklyQuestion").mockResolvedValue({});
    let refuse;
    vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; }));
    const form = await weeklyForm(lang);
    type(form.getByLabelText(w("cadenceDays")), "14");
    press(form, w("savePolicy"));
    type(form.getByLabelText(w("cadenceDays")), "7");
    await act(async () => { refuse(new Error("refused")); });
    // A colleague's newer value shows: nothing here differs from what was stored.
    read.mockResolvedValue(at({ cadence_days: 28 }));
    press(screen, w("reserve"));
    await waitFor(() => expect(form.getByLabelText(w("cadenceDays"))).toHaveValue(28));
  });

  it.each(["before", "after"])("Run now keeps its next run when an older read answers %s its own", async (when) => {
    studio({ lang });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValueOnce(at());
    const [older, back] = [later(), later()];
    read.mockReturnValueOnce(older.promise).mockReturnValueOnce(back.promise);
    vi.spyOn(engagementApi, "reviewWeeklyQuestion").mockResolvedValue({});
    vi.spyOn(engagementApi, "runWeeklySelection").mockResolvedValue({ selectedCount: 1 });
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockResolvedValue({});
    const form = await weeklyForm(lang);
    press(screen, w("reserve"));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    press(form, w("runNow"));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
    const moved = at({ next_run_at: "2099-01-15T14:00:00Z" });
    if (when === "before") await act(async () => { older.done(at()); });
    await act(async () => { back.done(moved); });
    if (when === "after") await act(async () => { older.done(at()); });
    expect(form.getByLabelText(w("nextRun"))).toHaveValue("2099-01-15T09:00");
    read.mockResolvedValue(moved);
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).toMatchObject({ nextRunAt: "2099-01-15T14:00:00Z" });
  });

  it("do not keep a blank next run over the one the save set", async () => {
    studio({ lang });
    const read = engagementApi.loadWeeklySelection.mockReset().mockResolvedValue(at({ enabled: false, next_run_at: null }));
    const answer = later();
    const save = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockReturnValueOnce(answer.promise).mockResolvedValue({});
    const form = await weeklyForm(lang);
    fireEvent.click(form.getByRole("checkbox"));
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    type(form.getByLabelText(w("minimumPool")), "5");
    read.mockResolvedValue(at({ next_run_at: "2099-01-15T14:00:42Z" }));
    await act(async () => { answer.done({}); });
    await waitFor(() => expect(form.getByLabelText(w("nextRun"))).toHaveValue("2099-01-15T09:00"));
    expect(form.getByLabelText(w("minimumPool"))).toHaveValue(5);
    press(form, w("savePolicy"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][1]).toMatchObject({ enabled: true, nextRunAt: "2099-01-15T14:00:42Z" });
  });
});

it("a new session starts without the last one's unsaved weekly edits", async () => {
  const w = say("en");
  studio();
  vi.spyOn(engagementApi, "loadWeeklySelection").mockImplementation(async (from) => ({ chapterId: "west", policy: { enabled: true, cadence_days: from.name === "a" ? 7 : 28 }, items: [] }));
  cleanup();
  const page = (from) => <LanguageProvider lang="en"><GroupTimeZonesProvider value={held}><StaffEngagement client={from} session={{}} /></GroupTimeZonesProvider></LanguageProvider>;
  const view = render(page({ name: "a" }));
  const form = await weeklyForm("en");
  type(form.getByLabelText(w("cadenceDays")), "21");
  view.rerender(page({ name: "b" }));
  await waitFor(() => expect(screen.getByLabelText(w("cadenceDays"))).toHaveValue(28));
});

describe("survey settings whose row does not name its campaign", () => {
  const w = say("en");
  it.each([["open", "2099-01-20T09:00"], ["draft", ""]])("while the list is read again, a survey that is %s shows %j", async (status, shown) => {
    const again = later();
    const read = vi.spyOn(engagementApi, "loadSurveyDraft").mockResolvedValueOnce({ id: "s1", chapterId: "west" }).mockReturnValue(again.promise);
    vi.spyOn(engagementApi, "queueReminders").mockResolvedValue({});
    vi.spyOn(engagementApi, "updateSurveyTask").mockResolvedValue({});
    const surveys = [row({ status, reviewDueAt: "2099-01-20T17:00:00Z", tasks: [{ id: "x", reason: "distribution", status: "open", dueAt: null }] })];
    studio({ surveys, clock: released });
    const card = await settings("en");
    await waitFor(() => expect(card.getByLabelText(w("reviewDue"))).toHaveValue("2099-01-20T09:00"));
    surveys[0] = { ...surveys[0], title: "Shift survey" };
    const pages = engagementApi.loadStaff.mock.calls.length;
    press(card, w("markDone"));
    await waitFor(() => expect(engagementApi.loadStaff.mock.calls.length).toBeGreaterThan(pages));
    await act(async () => {});
    // A draft's chapter can still change, so its clock waits for the new read.
    expect(card.getByLabelText(w("reviewDue"))).toHaveValue(shown);
    await act(async () => { again.done({ id: "s1", chapterId: "west" }); });
    expect(card.getByLabelText(w("reviewDue"))).toHaveValue("2099-01-20T09:00");
    expect(read).toHaveBeenCalledTimes(status === "open" ? 1 : 2);
  });
});

// #9446: a report's From and To are days of the survey's own group. The day the
// clocks go forward in Los Angeles is 23 hours long; the last instant is by hand.
describe("a survey report's dates", () => {
  it.each(langs.flatMap((lang) => [
    [lang, "held", held, "west", "2027-03-14T05:00:00.000Z", "2027-03-15T03:59:59.999Z"],
    [lang, "released, West", released, "west", "2027-03-14T08:00:00.000Z", "2027-03-15T06:59:59.999Z"],
    [lang, "released, Nepal", released, "nepal", "2027-03-13T18:15:00.000Z", "2027-03-14T18:14:59.999Z"],
    [lang, "released, the organization", released, null, "2027-03-13T23:00:00.000Z", "2027-03-14T22:59:59.999Z"],
    [lang, "released, a survey that names no campaign", released, undefined, "2027-03-13T15:00:00.000Z", "2027-03-14T14:59:59.999Z"],
  ]))("cover whole days of the group (%s, %s)", async (lang, _state, clock, chapterId, from, to) => {
    const w = say(lang);
    const report = { available: true, responseCount: 5, privacyMinResponses: 3, questions: [] };
    vi.spyOn(engagementApi, "loadSurveyReport").mockResolvedValue(report);
    const read = vi.spyOn(engagementApi, "loadSurveyReportWindow").mockResolvedValue(report);
    const file = vi.spyOn(engagementApi, "exportSurveyWindow").mockRejectedValue(new Error("privacy floor"));
    studio({ surveys: [row(chapterId === undefined ? {} : { chapterId })], clock, lang });
    const card = within((await screen.findByRole("heading", { name: "Shift survey" })).closest("article"));
    press(card, w("report"));
    type(await card.findByLabelText(w("reportFrom")), "2027-03-14");
    type(card.getByLabelText(w("reportTo")), "2027-03-14");
    press(card, w("applyRange"));
    await waitFor(() => expect(read).toHaveBeenCalledWith(client, "s1", from, to));
    await waitFor(() => expect(card.getByRole("button", { name: w("exportCsv") })).toBeEnabled());
    press(card, w("exportCsv"));
    await waitFor(() => expect(file).toHaveBeenCalledWith(client, "s1", from, to, "csv"));
  });
});
