// An earlier access fix (#14650):
// the engagement studio offers a grievance
// coordinator whose only organization-wide grant is coordinator chapters
// only, says why the whole organization is not offered, and names the
// server's refusal while keeping the draft. The server refuses the
// organization-wide send whatever the picker shows
// (tests/coordinator-engagement-chapter-only-db.test.js).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import * as pollApi from "../src/features/engagement/api.js";
import { isCoordinatorChapterOnlyRefusal } from "../src/features/engagement/surveyAuthoring.js";
import { surveyWindowForSave } from "../src/features/engagement/StaffEngagement.jsx";
import { engagementStrings as en } from "../src/lib/i18n/locales/en/engagement.js";
import { engagementStrings as es } from "../src/lib/i18n/locales/es/engagement.js";

const { engagementApi } = pollApi;
const client = {};
const chapters = [{ id: "wor", name: "Harborview Care United" }, { id: "bos", name: "Eastgate Dispatch" }];
const refusal = Object.assign(new Error("Save live poll: grievance coordinators run live polls for one chapter only"), {
  code: "42501", hint: "coordinator-chapter-only", label: "Save live poll",
});

async function openStudio({ chapterOnly, lang = "en", members = [] }) {
  vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [], livePolls: [], pulsePrompts: [], channels: [], chapters, members });
  vi.spyOn(engagementApi, "loadAudienceScope").mockResolvedValue({ chapterOnly });
  render(<LanguageProvider lang={lang}><StaffEngagement client={client} /></LanguageProvider>);
  await screen.findByTestId("staff-engagement");
  await waitFor(() => expect(engagementApi.loadAudienceScope).toHaveBeenCalled());
}

beforeEach(() => {
  vi.spyOn(engagementApi, "loadSurveyAttention").mockResolvedValue({});
  vi.spyOn(engagementApi, "loadOrganizationSwitches").mockResolvedValue({ switches: {} });
  vi.spyOn(engagementApi, "loadLivePollMeetings").mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const optionTexts = (select) => [...select.querySelectorAll("option")].map((option) => option.textContent);

// #16617 (review G): a suggested poll must not choose who can answer.
describe.each(["en", "es"])("Create draft keeps the poll audience (%s)", (lang) => {
  const text = (key) => (lang === "es" ? es : en)[`engagement.${key}`];
  const press = (key) => fireEvent.click(screen.getByRole("button", { name: text(key) }));
  const pick = (field, value) => fireEvent.change(field, { target: { value } });

  it.each([
    [false, "chapter", "chapter"],
    [false, "organization", "chapter"],
    [false, "chapter", "roster"],
    [false, "chapter", "organization"],
    [true, "chapter", "chapter"],
  ])("chapter-only %s: %s before, %s when the reply arrives", async (chapterOnly, before, after) => {
    await openStudio({ chapterOnly, lang, members: [{ id: "m1", name: "Ana" }] });
    const save = vi.spyOn(engagementApi, "saveLivePoll").mockResolvedValue({ id: "poll" });
    const roster = vi.spyOn(engagementApi, "setLivePollRoster").mockResolvedValue({});
    let reply;
    vi.spyOn(pollApi, "requestPollDraft").mockReturnValue(new Promise((resolve) => { reply = resolve; }));
    press("livePolls");
    press("newPoll");
    const audience = screen.getByLabelText(text("eligibility"), { exact: false });
    const chapter = () => screen.getByRole("combobox", { name: text("chapter") });
    if (!chapterOnly) pick(audience, before);
    if (before === "chapter") pick(chapter(), chapterOnly ? "wor" : "bos");
    pick(screen.getByLabelText(text("draftCompass")), "Meeting time");
    press("createDraft");
    if (before !== after) pick(audience, after);
    if (after === "chapter" && (chapterOnly || before !== after)) pick(chapter(), "bos");
    if (after === "roster") fireEvent.click(screen.getByRole("checkbox", { name: "Ana" }));

    const draft = { title: "Meet at noon?", description: "", options: [{ label: "Yes" }, { label: "No" }], resultsVisibility: "after_close", eligibility: "organization" };
    reply({ draft });
    expect(await screen.findByText(text("compassReady"))).toBeVisible();
    expect(audience).toHaveValue(after);
    if (after === "chapter") expect(chapter()).toHaveValue("bos");
    press("savePoll");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const payload = save.mock.calls[0][1];
    expect(payload).toMatchObject({ title: draft.title, options: draft.options, eligibility: after });
    if (after === "chapter") expect(payload.chapterId).toBe("bos");
    else expect(payload).not.toHaveProperty("chapterId");
    if (after === "roster") expect(roster).toHaveBeenCalledWith(client, "poll", ["m1"]);
    else expect(roster).not.toHaveBeenCalled();
  });
});

describe("grievance coordinator audience pickers (#14650)", () => {
  it("offers a coordinator-only caller chapters only on a new survey, starting on the first campaign", async () => {
    await openStudio({ chapterOnly: true });
    fireEvent.click(screen.getByRole("button", { name: "New survey" }));
    const audience = await screen.findByRole("combobox", { name: "Who can answer" });
    await waitFor(() => expect(audience.value).toBe("wor"));
    expect(optionTexts(audience)).toEqual(["Harborview Care United", "Eastgate Dispatch"]);
    expect(optionTexts(audience)).not.toContain(en["engagement.surveyAudienceOrganization"]);
    expect(audience.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(audience.getAttribute("aria-describedby")).textContent).toBe(en["engagement.audienceChapterOnly"]);
  });

  it("keeps the whole organization for every other caller", async () => {
    await openStudio({ chapterOnly: false });
    fireEvent.click(screen.getByRole("button", { name: "New survey" }));
    const audience = await screen.findByRole("combobox", { name: "Who can answer" });
    expect(optionTexts(audience)).toEqual(["The whole organization", "Harborview Care United", "Eastgate Dispatch"]);
    expect(screen.queryByText(en["engagement.audienceChapterOnly"])).toBeNull();
  });

  it("starts a coordinator-only caller's live poll on a campaign and offers no organization or roster", async () => {
    await openStudio({ chapterOnly: true });
    fireEvent.click(screen.getByRole("button", { name: "Live polls" }));
    fireEvent.click(await screen.findByRole("button", { name: "New live poll" }));
    const eligibility = await screen.findByRole("combobox", { name: /^Eligibility/ });
    expect(eligibility.value).toBe("chapter");
    expect(optionTexts(eligibility)).toEqual(["Campaign"]);
    expect(within(eligibility.closest("label")).getByText(en["engagement.audienceChapterOnly"])).toBeInTheDocument();
  });

  it("says why a refused poll was not sent and keeps what was typed", async () => {
    await openStudio({ chapterOnly: true });
    vi.spyOn(engagementApi, "saveLivePoll").mockRejectedValue(refusal);
    fireEvent.click(screen.getByRole("button", { name: "Live polls" }));
    fireEvent.click(await screen.findByRole("button", { name: "New live poll" }));
    const editor = screen.getByRole("combobox", { name: /^Eligibility/ }).closest("form");
    const question = within(editor).getByRole("textbox", { name: "Question" });
    fireEvent.change(question, { target: { value: "Picket on Friday?" } });
    within(editor).getAllByRole("textbox").filter((box) => box !== question && box.tagName === "INPUT").slice(0, 2)
      .forEach((box, index) => fireEvent.change(box, { target: { value: index ? "No" : "Yes" } }));
    fireEvent.submit(editor);
    expect((await within(editor).findByRole("alert")).textContent).toBe(en["engagement.coordinatorChapterOnlyRefused"]);
    expect(question.value).toBe("Picket on Friday?");
  });

  // Round 1 of the gate on #14807: a scope that answers after the editor
  // opened must still put the poll on Chapter, or the picker would show
  // Chapter over a draft the server refuses.
  it("moves a poll opened before the scope answered onto Chapter and saves it for a campaign", async () => {
    let answer;
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [], livePolls: [], pulsePrompts: [], channels: [], chapters, members: [] });
    vi.spyOn(engagementApi, "loadAudienceScope").mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const save = vi.spyOn(engagementApi, "saveLivePoll").mockResolvedValue({ id: "poll-1" });
    render(<LanguageProvider lang="en"><StaffEngagement client={client} /></LanguageProvider>);
    await screen.findByTestId("staff-engagement");
    fireEvent.click(screen.getByRole("button", { name: "Live polls" }));
    fireEvent.click(await screen.findByRole("button", { name: "New live poll" }));
    const eligibility = screen.getByRole("combobox", { name: /^Eligibility/ });
    expect(eligibility.value).toBe("organization");
    answer({ chapterOnly: true });
    await waitFor(() => expect(eligibility.value).toBe("chapter"));
    const editor = eligibility.closest("form");
    const question = within(editor).getByRole("textbox", { name: "Question" });
    fireEvent.change(question, { target: { value: "Picket on Friday?" } });
    within(editor).getAllByRole("textbox").filter((box) => box !== question && box.tagName === "INPUT").slice(0, 2)
      .forEach((box, index) => fireEvent.change(box, { target: { value: index ? "No" : "Yes" } }));
    fireEvent.submit(editor);
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).toMatchObject({ eligibility: "chapter", chapterId: "wor" });
  });

  it("keeps an existing whole-organization draft's audience instead of narrowing it", async () => {
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({
      surveys: [{ id: "survey-wide", title: "Whole local draft", status: "draft", chapterId: null, questions: [] }],
      livePolls: [], pulsePrompts: [], channels: [], chapters, members: [],
    });
    vi.spyOn(engagementApi, "loadAudienceScope").mockResolvedValue({ chapterOnly: true });
    vi.spyOn(engagementApi, "loadSurveyDraft").mockResolvedValue({ id: "survey-wide", title: "Whole local draft", status: "draft", chapterId: null, privacyMinResponses: 3, questions: [{ type: "paragraph", label: "How are we doing?", required: true }] });
    render(<LanguageProvider lang="en"><StaffEngagement client={client} /></LanguageProvider>);
    await screen.findByTestId("staff-engagement");
    await waitFor(() => expect(engagementApi.loadAudienceScope).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const audience = await screen.findByRole("combobox", { name: "Who can answer" });
    expect(audience.value).toBe("");
    expect(optionTexts(audience)[0]).toBe("The whole organization");
  });

  it("reads in Spanish", async () => {
    await openStudio({ chapterOnly: true, lang: "es" });
    fireEvent.click(screen.getByRole("button", { name: es["engagement.newSurvey"] }));
    const audience = await screen.findByRole("combobox", { name: es["engagement.surveyAudience"] });
    expect(document.getElementById(audience.getAttribute("aria-describedby")).textContent).toBe(es["engagement.audienceChapterOnly"]);
  });
});

// #14882 (the #14807 gate follow-up): a coordinator-only caller editing a
// whole-organization draft. The server refuses a window move on it, and the
// draft saves in two calls, so the studio says so before either runs; an
// unchanged window is sent with its stored times, seconds included.
const wideDraft = {
  id: "survey-wide", title: "Whole local draft", status: "draft", chapterId: null, privacyMinResponses: 3,
  opensAt: "2026-12-21T14:00:30.000Z", closesAt: "2026-12-28T22:15:45.000Z",
  questions: [{ type: "paragraph", label: "How are we doing?", required: true }],
};

async function openWideDraft() {
  vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({
    // The editor takes the window from the staff snapshot, not the draft read.
    surveys: [{ id: wideDraft.id, title: wideDraft.title, status: "draft", chapterId: null, questions: [], opensAt: wideDraft.opensAt, closesAt: wideDraft.closesAt }],
    livePolls: [], pulsePrompts: [], channels: [], chapters, members: [],
  });
  vi.spyOn(engagementApi, "loadAudienceScope").mockResolvedValue({ chapterOnly: true });
  vi.spyOn(engagementApi, "loadSurveyDraft").mockResolvedValue(wideDraft);
  render(<LanguageProvider lang="en"><StaffEngagement client={client} /></LanguageProvider>);
  await screen.findByTestId("staff-engagement");
  await waitFor(() => expect(engagementApi.loadAudienceScope).toHaveBeenCalled());
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  return (await screen.findByRole("combobox", { name: "Who can answer" })).closest("form");
}

describe("a coordinator's whole-organization draft window (#14882)", () => {
  it("refuses a window move before anything is written and keeps the draft open", async () => {
    const saveDraft = vi.spyOn(engagementApi, "saveSurveyDraft").mockResolvedValue({ id: wideDraft.id });
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    const editor = await openWideDraft();
    fireEvent.change(within(editor).getByLabelText("Closes"), { target: { value: "2026-12-30T17:00" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save draft" }));
    expect(await within(editor).findByText(en["engagement.coordinatorWindowOrganizationRefused"])).toBeInTheDocument();
    expect(saveDraft).not.toHaveBeenCalled();
    expect(configure).not.toHaveBeenCalled();
    expect(within(editor).getByLabelText("Closes").value).toBe("2026-12-30T17:00");
  });

  it("saves an unchanged window with its stored times, seconds included", async () => {
    const saveDraft = vi.spyOn(engagementApi, "saveSurveyDraft").mockResolvedValue({ id: wideDraft.id });
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    const editor = await openWideDraft();
    fireEvent.change(within(editor).getByRole("textbox", { name: "Title" }), { target: { value: "Whole local draft, revised" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(configure).toHaveBeenCalled());
    expect(saveDraft).toHaveBeenCalledTimes(1);
    expect(configure.mock.calls[0][2]).toMatchObject({ opensAt: wideDraft.opensAt, closesAt: wideDraft.closesAt });
    expect(screen.queryByText(en["engagement.coordinatorWindowOrganizationRefused"])).toBeNull();
  });

  it("says the text was saved and the times were not when the settings call is still refused", async () => {
    vi.spyOn(engagementApi, "saveSurveyDraft").mockResolvedValue({ id: wideDraft.id });
    vi.spyOn(engagementApi, "configureSurvey").mockRejectedValue(Object.assign(new Error("refused"), { code: "42501", hint: "coordinator-chapter-only" }));
    const editor = await openWideDraft();
    fireEvent.click(within(editor).getByRole("button", { name: "Save draft" }));
    expect(await within(editor).findByText(en["engagement.coordinatorWindowNotSaved"])).toBeInTheDocument();
    expect(screen.queryByText(en["engagement.coordinatorChapterOnlyRefused"])).toBeNull();
  });

  it("keeps a stored time the person left alone and sends a changed one as typed", () => {
    expect(surveyWindowForSave({ opens: "2026-12-21T14:00:00.000Z", closes: wideDraft.closesAt }, wideDraft))
      .toEqual({ opensAt: wideDraft.opensAt, closesAt: wideDraft.closesAt, moved: false });
    const moved = surveyWindowForSave({ opens: wideDraft.opensAt, closes: "2026-12-30T22:00:00.000Z" }, wideDraft);
    expect(moved).toMatchObject({ opensAt: wideDraft.opensAt, closesAt: "2026-12-30T22:00:00.000Z", moved: true });
    expect(surveyWindowForSave({ opens: "", closes: "" }, { opensAt: null, closesAt: null })).toEqual({ opensAt: null, closesAt: null, moved: false });
    expect(surveyWindowForSave({ opens: "", closes: "" }, wideDraft)).toEqual({ opensAt: null, closesAt: null, moved: true });
  });

  it("words both messages in English and Spanish", () => {
    for (const key of ["engagement.coordinatorWindowOrganizationRefused", "engagement.coordinatorWindowNotSaved"]) {
      expect(en[key]).toMatch(/[Cc]ampaign lead/);
      expect(es[key]).toMatch(/[Ll]íder de campaña/);
    }
  });
});

describe("the refusal and the role text (#14650)", () => {
  it("recognises only the server's coordinator chapter-only refusal", () => {
    expect(isCoordinatorChapterOnlyRefusal({ code: "42501", hint: "coordinator-chapter-only" })).toBe(true);
    expect(isCoordinatorChapterOnlyRefusal({ code: "42501", hint: null })).toBe(false);
    expect(isCoordinatorChapterOnlyRefusal({ code: "22023", hint: "coordinator-chapter-only" })).toBe(false);
    expect(isCoordinatorChapterOnlyRefusal(null)).toBe(false);
  });

  it("says in English and Spanish that a campaign lead sends to one campaign at a time", () => {
    for (const key of ["engagement.roleLimited", "engagement.roleLimitedPage"]) {
      expect(en[key]).toContain("a campaign lead sends surveys and live polls to one campaign at a time");
      expect(es[key]).toContain("quien es líder de campaña envía encuestas y votaciones en vivo a una campaña a la vez");
    }
    for (const key of ["engagement.audienceChapterOnly", "engagement.audienceChooseChapter", "engagement.coordinatorChapterOnlyRefused", "engagement.coordinatorChapterOnlyActionRefused"]) {
      expect(en[key]).toBeTruthy();
      expect(es[key]).toBeTruthy();
      expect(es[key]).not.toBe(en[key]);
    }
  });

  it("maps the refusal on the survey list actions and poll moves too", () => {
    const studio = readFileSync(resolve(process.cwd(), "src/features/engagement/StaffEngagement.jsx"), "utf8");
    expect(studio).toContain('isCoordinatorChapterOnlyRefusal(error) ? "engagement.coordinatorChapterOnlyActionRefused" : "engagement.surveyOperationFailed"');
    expect(studio).toContain('if (isCoordinatorChapterOnlyRefusal(error)) return "engagement.coordinatorChapterOnlyActionRefused";');
  });
});
