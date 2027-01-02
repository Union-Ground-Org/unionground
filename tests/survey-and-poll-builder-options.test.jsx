// REQ-UG-SURVEY-AND-POLL-BUILDER-OPTIONS-20261030 (#6575).
//
// The October 29-30, 2026 role-play run (findings 21, 91 and 92): a survey
// could not be given an audience or a close date and showed no response
// count; a Campaigns pulse demanded Spanish for every field and a duplicate
// draft could not be deleted; a live poll could not be tied to a meeting.
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement, surveyWindowProblem } from "../src/features/engagement/StaffEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { deleteCampaignDraft, saveCampaignDraft, typedSpanish } from "../src/lib/campaignApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { CampaignsView, draftFromCampaign } from "../src/views/CampaignsView.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const wrap = (ui, lang = "en") => render(<LanguageProvider lang={lang}>{ui}</LanguageProvider>);

const pulseDraft = {
  id: "pulse-draft", kind: "pulse", scope: "chapter", chapterId: "wor",
  titleEn: "Overtime list poll", titleEs: "Overtime list poll", bodyEn: "", bodyEs: "",
  closesAt: "2026-11-06T16:00:00.000Z", quorumTarget: null, state: "draft", active: false,
  options: [
    { id: "a", labelEn: "Yes", labelEs: "Sí", orderIndex: 1 },
    { id: "b", labelEn: "Wait for bargaining", labelEs: "Wait for bargaining", orderIndex: 2 },
  ],
};

function rpcClient(result = {}) {
  return { rpc: vi.fn().mockResolvedValue({ data: result, error: null }) };
}

describe("Campaigns: Spanish is optional with an English fallback", () => {
  // #9520: a blank Spanish field is saved blank, never as a copy of the
  // English, so a later English correction is what Spanish readers see.
  it("keeps a blank Spanish field blank, and keeps typed Spanish", async () => {
    expect(typedSpanish("")).toBe("");
    expect(typedSpanish("  Sí ")).toBe("Sí");
    expect(typedSpanish(undefined)).toBe("");
    const client = rpcClient({ id: "pulse-1" });
    await saveCampaignDraft(client, {
      kind: "pulse", id: "", scope: "chapter", titleEn: "Overtime list poll", titleEs: "  ",
      closesAt: "2026-11-06T16:00:00.000Z", bodyEn: "Choose one.", bodyEs: undefined,
      options: [{ labelEn: "Yes", labelEs: "Sí" }, { labelEn: "Wait for bargaining", labelEs: "" }],
    });
    expect(client.rpc).toHaveBeenCalledWith("save_vote_campaign_draft", expect.objectContaining({
      p_title_en: "Overtime list poll",
      p_title_es: "",
      p_body_es: "",
      p_options: [{ labelEn: "Yes", labelEs: "Sí" }, { labelEn: "Wait for bargaining", labelEs: "" }],
    }));
  });

  it("keeps Spanish blank when a blank-Spanish draft's English is corrected", async () => {
    const saved = { ...pulseDraft, titleEs: "", options: pulseDraft.options.map((option) => ({ ...option, labelEs: option.id === "a" ? "Sí" : "" })) };
    const reopened = draftFromCampaign(saved);
    const client = rpcClient({ id: saved.id });
    await saveCampaignDraft(client, {
      ...reopened, titleEn: "Overtime list vote",
      options: reopened.options.map((option, index) => (index === 1 ? { ...option, labelEn: "Wait for the next session" } : option)),
    });
    expect(client.rpc).toHaveBeenCalledWith("save_vote_campaign_draft", expect.objectContaining({
      p_campaign_id: "pulse-draft", p_title_en: "Overtime list vote", p_title_es: "",
      p_options: [{ labelEn: "Yes", labelEs: "Sí" }, { labelEn: "Wait for the next session", labelEs: "" }],
    }));
  });

  it("reopens a fallback Spanish field blank instead of showing English in it", () => {
    const reopened = draftFromCampaign(pulseDraft);
    expect(reopened.titleEs).toBe("");
    expect(reopened.options.map((option) => option.labelEs)).toEqual(["Sí", ""]);
  });

  it("lets a pulse save with English only", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [], canManageUnion: false, chapterId: "wor" }),
      saveDraft: vi.fn().mockResolvedValue({ id: "pulse-new", state: "draft" }),
    };
    wrap(<CampaignsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "New campaign" }));
    fireEvent.click(screen.getByLabelText("Pulse"));
    expect(screen.getByText(t("en", "campaigns.spanishOptional"))).toBeInTheDocument();
    expect(screen.getByLabelText("Spanish title")).not.toBeRequired();
    expect(screen.getByLabelText("Option 1 in Spanish")).not.toBeRequired();
    fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Overtime list poll" } });
    fireEvent.change(screen.getByLabelText("Option 1 in English"), { target: { value: "Yes" } });
    fireEvent.change(screen.getByLabelText("Option 2 in English"), { target: { value: "No" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ titleEn: "Overtime list poll", titleEs: "" })));
  });
});

describe("Campaigns: a draft can be archived", () => {
  it("asks first, then archives the draft through delete_vote_campaign_draft", async () => {
    const client = rpcClient({ id: "pulse-draft", kind: "pulse", state: "archived" });
    await deleteCampaignDraft(client, "pulse", "pulse-draft");
    expect(client.rpc).toHaveBeenCalledWith("delete_vote_campaign_draft", { p_kind: "pulse", p_campaign_id: "pulse-draft" });

    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [pulseDraft, { ...pulseDraft, id: "pulse-open", state: "open", active: true }], canManageUnion: false, chapterId: "wor" }),
      delete: vi.fn().mockResolvedValue({ id: "pulse-draft", state: "archived" }),
    };
    wrap(<CampaignsView api={api} />);
    const remove = await screen.findByRole("button", { name: "Archive draft Overtime list poll" });
    expect(screen.getAllByRole("button", { name: /^Archive draft/ })).toHaveLength(1);
    fireEvent.click(remove);
    const dialog = screen.getByRole("dialog", { name: "Archive this draft?" });
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive draft" }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith("pulse", "pulse-draft"));
    expect(await screen.findByText("Draft archived. You can restore it under Archived drafts.")).toBeInTheDocument();
  });

  it("archiving the draft being edited closes its editor, so nothing saves into an archived draft", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [pulseDraft], canManageUnion: false, chapterId: "wor" }),
      delete: vi.fn().mockResolvedValue({ id: "pulse-draft", state: "archived" }),
      saveDraft: vi.fn(),
    };
    wrap(<CampaignsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Overtime list poll" }));
    expect(screen.getByRole("button", { name: "Save draft" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Archive draft Overtime list poll" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Archive this draft?" })).getByRole("button", { name: "Archive draft" }));
    expect(await screen.findByText("Draft archived. You can restore it under Archived drafts.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(api.saveDraft).not.toHaveBeenCalled();
  });

  it("offers no archive without the API or for an officer-removal ballot", async () => {
    const ballot = { ...pulseDraft, id: "ballot-removal", kind: "ballot", quorumTarget: 10 };
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [ballot], canManageUnion: false, chapterId: "wor" }),
      delete: vi.fn(),
      removalDetails: vi.fn().mockResolvedValue({ enabled: true, byId: new Map([["ballot-removal", { officerName: "Officer", outcome: null }]]) }),
    };
    wrap(<CampaignsView api={api} />);
    await screen.findByRole("button", { name: /Edit Overtime list poll/ });
    expect(screen.queryByRole("button", { name: /^Archive draft/ })).toBeNull();
    cleanup();
    wrap(<CampaignsView api={{ load: vi.fn().mockResolvedValue({ campaigns: [pulseDraft], canManageUnion: false, chapterId: "wor" }) }} />);
    await screen.findByRole("button", { name: /Edit Overtime list poll/ });
    expect(screen.queryByRole("button", { name: /^Archive draft/ })).toBeNull();
  });
});

const chapters = [{ id: "chapter-garage-a", name: "Garage A" }, { id: "chapter-garage-b", name: "Garage B" }];

function staffSnapshot(overrides = {}) {
  return { surveys: [], livePolls: [], channels: [], pulsePrompts: [], members: [], chapters, ...overrides };
}

async function renderStaff(snapshot, meetings = { events: [], links: [] }, lang = "en", client = {}) {
  vi.spyOn(engagementApi, "loadOrganizationSwitches").mockResolvedValue({ switches: {} });
  vi.spyOn(engagementApi, "loadStaff").mockResolvedValue(snapshot);
  vi.spyOn(engagementApi, "loadSurveyAttention").mockResolvedValue(null);
  // #14650: the audience scope read is answered here, so a test's queued rpc replies reach the writes.
  vi.spyOn(engagementApi, "loadAudienceScope").mockResolvedValue({ chapterOnly: false });
  const loadMeetings = vi.spyOn(engagementApi, "loadLivePollMeetings").mockResolvedValue(meetings);
  wrap(<StaffEngagement client={client} />, lang);
  await screen.findByTestId("staff-engagement");
  return { loadMeetings };
}

describe("contextual prompt pause and resume feedback", () => {
  it.each(["en", "es"])("keeps each result on the affected prompt (%s)", async (lang) => {
    const client = {};
    const prompt = { id: "pulse-target", eventKey: "contract.page", question: "Was this clear?", options: ["Yes", "No"], active: true, cooldownHours: 168, shown: 4, responded: 2 };
    const other = { ...prompt, id: "pulse-other", question: "Another prompt" };
    await renderStaff(staffSnapshot({ pulsePrompts: [other, prompt] }), undefined, lang, client);
    const save = vi.spyOn(engagementApi, "savePulsePrompt")
      .mockRejectedValueOnce(new Error("refused"))
      .mockImplementation(async (_client, payload) => {
        vi.mocked(engagementApi.loadStaff).mockResolvedValue(staffSnapshot({ pulsePrompts: [other, { ...prompt, active: payload.active }] }));
      });

    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.contextual") }));
    const card = within((await screen.findByRole("heading", { name: prompt.question })).closest("article"));
    const pause = t(lang, "engagement.pausePromptName", { question: prompt.question });
    const resume = t(lang, "engagement.resumePromptName", { question: prompt.question });
    const toggle = card.getByRole("button", { name: pause });
    toggle.focus();
    fireEvent.click(toggle);
    const failure = t(lang, "engagement.promptSaveFailed");
    expect(await card.findByRole("alert")).toHaveTextContent(failure);
    expect(screen.getAllByText(failure)).toHaveLength(1);
    expect(toggle).toHaveFocus();
    expect(card.queryByRole("button", { name: resume })).not.toBeInTheDocument();

    fireEvent.click(toggle);
    const paused = t(lang, "engagement.promptPaused");
    expect(await card.findByText(paused)).toHaveAttribute("aria-live", "polite");
    expect(await card.findByRole("button", { name: resume })).toBe(toggle);
    expect(screen.getAllByText(paused)).toHaveLength(1);
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
    expect(toggle).toHaveFocus();

    fireEvent.click(toggle);
    const resumed = t(lang, "engagement.promptResumed");
    expect(await card.findByText(resumed)).toHaveAttribute("aria-live", "polite");
    expect(await card.findByRole("button", { name: pause })).toBe(toggle);
    expect(screen.getAllByText(resumed)).toHaveLength(1);
    expect(toggle).toHaveFocus();
    const { shown, responded, ...payload } = prompt;
    expect(save.mock.calls).toEqual([[client, { ...payload, active: false }], [client, { ...payload, active: false }], [client, payload]]);
  });
});

describe("staff builder limits before entry", () => {
  it.each([
    ["en", "Use letters A–Z, numbers, periods, underscores, colons or hyphens. No spaces."],
    ["es", "Usa letras de la A a la Z, números, puntos, guiones bajos, dos puntos o guiones. Sin espacios."],
  ])("describes the survey key format beside both fields (%s)", async (lang, hint) => {
    await renderStaff(staffSnapshot(), undefined, lang);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.newSurvey") }));
    for (const key of ["periodKey", "sectionKey"]) {
      const field = screen.getByRole("textbox", { name: t(lang, `engagement.${key}`) });
      expect(field).toHaveAccessibleDescription(hint);
      expect(field).toHaveAttribute("title", hint);
      expect(field).toHaveAttribute("pattern", String.raw`[A-Za-z0-9._:\-]+`);
    }
    expect(screen.getByRole("textbox", { name: t(lang, "engagement.periodKey") }).value).toMatch(/^\d{4}-Q[1-4]$/u);
  });

  it.each([
    ["en", "Use 2 to 10 options.", "You’ve reached the limit.", "This poll is already open or closed and can no longer be edited."],
    ["es", "Usa de 2 a 10 opciones.", "Llegaste al límite.", "Esta votación ya está abierta o cerrada y ya no se puede editar."],
  ])("shows the live poll choice cap and explains a poll that opened during a save (%s)", async (lang, help, limit, refusal) => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ error: { code: "55000", message: "an active or closed poll cannot be edited" } })
      .mockResolvedValueOnce({ error: { code: "22023", message: "live polls require between 2 and 10 options" } });
    await renderStaff(staffSnapshot(), undefined, lang, { rpc });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.livePolls") }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.newPoll") }));
    const form = within(screen.getByRole("heading", { name: t(lang, "engagement.authorPoll") }).closest("form"));
    const add = form.getByRole("button", { name: t(lang, "engagement.addOption") });
    expect(add).toHaveAccessibleDescription(help);
    add.focus();
    expect(add).toHaveFocus();
    for (let index = 0; index < 8; index += 1) fireEvent.click(add);
    expect(add).toHaveFocus();
    expect(add).toHaveAttribute("aria-disabled", "true");
    expect(add).toBeEnabled();
    fireEvent.click(add);
    expect(add).toHaveFocus();
    expect(form.queryByRole("textbox", { name: t(lang, "engagement.optionNumber", { number: 11 }) })).not.toBeInTheDocument();
    expect(add).toHaveAccessibleDescription(`${help} ${limit}`);
    expect(form.getByText(SPOKEN)).toHaveTextContent(limit);
    const title = form.getByRole("textbox", { name: t(lang, "engagement.question") });
    fireEvent.change(title, { target: { value: "Agenda" } });
    for (let number = 1; number <= 10; number += 1) {
      const option = form.getByRole("textbox", { name: t(lang, "engagement.optionNumber", { number }) });
      fireEvent.change(option, { target: { value: String(number) } });
    }
    fireEvent.click(form.getByRole("button", { name: t(lang, "engagement.savePoll") }));
    expect(await form.findByRole("alert")).toHaveTextContent(refusal);
    expect(title).toHaveValue("Agenda");
    expect(rpc.mock.calls[0][0]).toBe("save_organization_live_poll");
    expect(rpc.mock.calls[0][1].p_poll.options).toHaveLength(10);
    fireEvent.click(form.getByRole("button", { name: t(lang, "engagement.savePoll") }));
    expect(await form.findByRole("alert")).toHaveTextContent(help);
  });

  it.each([
    ["en", "Enter 2 to 10 options, one per line.", "This moment already has a prompt. Edit the existing prompt."],
    ["es", "Ingresa de 2 a 10 opciones, una por línea.", "Ya hay una pregunta para este momento. Edita la pregunta existente."],
  ])("names the contextual prompt choice rule and keeps invalid text (%s)", async (lang, help, duplicate) => {
    const rpc = vi.fn().mockResolvedValue({ error: { code: "23505", message: "duplicate key value" } });
    await renderStaff(staffSnapshot(), undefined, lang, { rpc });
    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.contextual") }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.newPrompt") }));
    const form = within(screen.getByRole("heading", { name: t(lang, "engagement.microPoll") }).closest("form"));
    const options = form.getByRole("textbox", { name: t(lang, "engagement.optionsLines") });
    expect(options).toHaveAccessibleDescription(help);
    const question = form.getByRole("textbox", { name: t(lang, "engagement.question") });
    fireEvent.change(question, { target: { value: "¿Qué prefieres?" } });
    const submit = form.getByRole("button", { name: t(lang, "engagement.savePrompt") });
    for (const invalid of ["Only one option", Array.from({ length: 11 }, (_, index) => String(index)).join("\n")]) {
      fireEvent.change(options, { target: { value: invalid } });
      fireEvent.click(submit);
      expect(form.getByRole("alert")).toHaveTextContent(help);
      expect(rpc).not.toHaveBeenCalled();
      expect(options).toHaveValue(invalid);
    }
    const corrected = "  Uno  \n\n Dos ";
    fireEvent.change(options, { target: { value: corrected } });
    expect(options).not.toHaveAttribute("aria-invalid");
    fireEvent.click(submit);
    expect(await form.findByRole("alert")).toHaveTextContent(duplicate);
    expect(rpc).toHaveBeenCalledWith("save_organization_pulse_prompt", {
      p_prompt: expect.objectContaining({ options: ["Uno", "Dos"] }),
    });
    expect(options).toHaveValue(corrected);
  });
});

describe("Surveys: audience, close date, reminders and response counts", () => {
  it("checks the answer window before the request", () => {
    const now = Date.parse("2026-10-30T20:00:00Z");
    expect(surveyWindowProblem({}, true, now)).toBeNull();
    expect(surveyWindowProblem({ opens: "2026-11-02T13:00Z", closes: "2026-11-06T22:00Z" }, true, now)).toBeNull();
    expect(surveyWindowProblem({ opens: "2026-11-06T22:00Z", closes: "2026-11-02T13:00Z" }, false, now)).toBe("engagement.surveyWindowOrder");
    expect(surveyWindowProblem({ closes: "2026-10-01T12:00Z" }, true, now)).toBe("engagement.surveyClosesPast");
    expect(surveyWindowProblem({ closes: "2026-10-01T12:00Z" }, false, now)).toBeNull();
    // A time with no zone was never read on a clock (#9446).
    expect(surveyWindowProblem({ closes: "2026-11-06T17:00" }, false, now)).toBe("engagement.surveyWindowInvalid");
    expect(surveyWindowProblem({ closes: "not a date" }, false, now)).toBe("engagement.surveyWindowInvalid");
  });

  it("publishes to a chosen chapter with a close date, and explains reminders", async () => {
    await renderStaff(staffSnapshot());
    const publish = vi.spyOn(engagementApi, "publishSurvey").mockResolvedValue({ id: "survey-1" });
    fireEvent.click(screen.getByRole("button", { name: "New survey" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Shift bid survey" } });
    fireEvent.change(screen.getByLabelText("Cadence"), { target: { value: "one_off" } });
    fireEvent.change(screen.getByLabelText("Prompt"), { target: { value: "Which shift do you want?" } });
    expect(screen.getByText(/reminded automatically/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Who can answer"), { target: { value: "chapter-garage-b" } });
    fireEvent.change(screen.getAllByLabelText("Closes")[0], { target: { value: "2099-11-06T17:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish survey" }));
    await waitFor(() => expect(publish).toHaveBeenCalled());
    const [, payload, operations] = publish.mock.calls[0];
    expect(payload.chapterId).toBe("chapter-garage-b");
    expect(operations.closesAt).toBe("2099-11-06T22:00:00.000Z");
    expect(operations.opensAt).toBeNull();
  });

  it("refuses a close time before the start time with a reason, sending nothing", async () => {
    await renderStaff(staffSnapshot());
    const save = vi.spyOn(engagementApi, "saveSurveyDraft");
    fireEvent.click(screen.getByRole("button", { name: "New survey" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Shift bid survey" } });
    fireEvent.change(screen.getByLabelText("Cadence"), { target: { value: "one_off" } });
    fireEvent.change(screen.getByLabelText("Prompt"), { target: { value: "Which shift do you want?" } });
    fireEvent.change(screen.getAllByLabelText("Starts")[0], { target: { value: "2099-11-06T17:00" } });
    fireEvent.change(screen.getAllByLabelText("Closes")[0], { target: { value: "2099-11-02T08:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("The close time must be after the start time.")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("shows the response count and close date on an open survey, and edits the close date", async () => {
    const survey = {
      id: "survey-open", title: "Seasonal crew check-out survey", status: "open", cadence: "one_off",
      privacyMinResponses: 3, closesAt: "2099-10-31T21:00:00.000Z", opensAt: null,
      coverage: { total: 12, sent: 12, engaged: 4, failed: 0 }, tasks: [], reviews: [], questions: [],
      reviewLane: { state: "collecting", responseCount: 2, privacyMinResponses: 3 },
    };
    await renderStaff(staffSnapshot({ surveys: [survey] }));
    const card = (await screen.findByRole("heading", { name: "Seasonal crew check-out survey" })).closest("article");
    expect(within(card).getByText("Responses").nextSibling).toHaveTextContent("2");
    expect(within(card).getByText(/^Closes /)).toBeInTheDocument();
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    fireEvent.click(within(card).getByText(t("en", "engagement.operationsSettings")));
    fireEvent.change(within(card).getByLabelText("Closes"), { target: { value: "2099-11-01T17:00" } });
    fireEvent.click(within(card).getByRole("button", { name: t("en", "engagement.saveOperations") }));
    await waitFor(() => expect(configure).toHaveBeenCalledWith({}, "survey-open", expect.objectContaining({ closesAt: "2099-11-01T22:00:00.000Z" })));
  });
});

describe("Gate round 1 repairs (PR #6601)", () => {
  it("an untouched close date follows the saved survey instead of a stale copy", async () => {
    const base = {
      id: "survey-open", title: "Shift bid survey", status: "open", cadence: "one_off", privacyMinResponses: 3,
      opensAt: null, closesAt: null, coverage: { total: 0, sent: 0, engaged: 0, failed: 0 }, tasks: [], reviews: [], questions: [],
      reviewLane: { state: "collecting", responseCount: 0, privacyMinResponses: 3 },
    };
    vi.spyOn(engagementApi, "loadOrganizationSwitches").mockResolvedValue({ switches: {} });
    vi.spyOn(engagementApi, "loadLivePollMeetings").mockResolvedValue({ events: [], links: [] });
    const later = { ...base, closesAt: "2099-11-06T22:00:00.000Z" };
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValueOnce(staffSnapshot({ surveys: [base] })).mockResolvedValue(staffSnapshot({ surveys: [later] }));
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    wrap(<StaffEngagement client={{}} />);
    const card = (await screen.findByRole("heading", { name: "Shift bid survey" })).closest("article");
    fireEvent.click(within(card).getByText(t("en", "engagement.operationsSettings")));
    const save = () => fireEvent.click(within(screen.getByRole("heading", { name: "Shift bid survey" }).closest("article")).getByRole("button", { name: t("en", "engagement.saveOperations") }));
    save();
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(1));
    expect(configure.mock.calls[0][2].closesAt).toBeNull();
    await screen.findByText(/^Closes /);
    save();
    await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
    expect(configure.mock.calls[1][2].closesAt).toBe("2099-11-06T22:00:00.000Z");
  });

  it("an open survey past its close time still saves owner and due dates; a new past close is refused", async () => {
    const expired = {
      id: "survey-expired", title: "Seasonal crew check-out survey", status: "open", cadence: "one_off", privacyMinResponses: 3,
      opensAt: null, closesAt: "2026-10-28T21:00:00.000Z", coverage: { total: 4, sent: 4, engaged: 1, failed: 0 }, tasks: [], reviews: [], questions: [],
      reviewLane: { state: "collecting", responseCount: 1, privacyMinResponses: 3 },
    };
    await renderStaff(staffSnapshot({ surveys: [expired] }));
    const card = (await screen.findByRole("heading", { name: "Seasonal crew check-out survey" })).closest("article");
    fireEvent.click(within(card).getByText(t("en", "engagement.operationsSettings")));
    const saveButton = within(card).getByRole("button", { name: t("en", "engagement.saveOperations") });
    expect(saveButton).toBeEnabled();
    expect(within(card).queryByText(t("en", "engagement.surveyClosesPast"))).toBeNull();
    const configure = vi.spyOn(engagementApi, "configureSurvey").mockResolvedValue({});
    fireEvent.change(within(card).getByLabelText(t("en", "engagement.reviewDue")), { target: { value: "2099-11-10T09:00" } });
    fireEvent.click(saveButton);
    await waitFor(() => expect(configure).toHaveBeenCalledWith({}, "survey-expired", expect.objectContaining({ closesAt: "2026-10-28T21:00:00.000Z", reviewDueAt: "2099-11-10T14:00:00.000Z" })));
    fireEvent.change(within(card).getByLabelText("Closes"), { target: { value: "2026-10-29T09:00" } });
    expect(within(card).getByText(t("en", "engagement.surveyClosesPast"))).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: t("en", "engagement.saveOperations") })).toBeDisabled();
  });

  it("a meeting outside the caller's chapter shows as selected and can be cleared", async () => {
    const poll = { id: "poll-a", title: "Poll A", state: "open", voteCount: 0, attendance: { roster: 0, rsvpYes: 0, checkedIn: 0 }, options: [] };
    await renderStaff(staffSnapshot({ livePolls: [poll] }), { events: [], links: [{ pollId: "poll-a", eventId: "event-elsewhere", title: null, startsAt: null }] });
    fireEvent.click(screen.getByRole("button", { name: "Live polls" }));
    const select = await screen.findByLabelText("Meeting for Poll A");
    expect(select).toHaveValue("event-elsewhere");
    expect(within(select).getByRole("option", { name: t("en", "engagement.pollMeetingHiddenOption") })).toBeInTheDocument();
    const link = vi.spyOn(engagementApi, "setLivePollMeeting").mockResolvedValue({ pollId: "poll-a", eventId: null });
    fireEvent.change(select, { target: { value: "" } });
    await waitFor(() => expect(link).toHaveBeenCalledWith({}, "poll-a", ""));
  });

  it.each(["en", "es"])("a failed meeting link stays beside Save, and retry updates the created poll (%s)", async (lang) => {
    await renderStaff(staffSnapshot(), { events: [{ id: "event-8am", title: "Overtime meeting", startsAt: "2099-10-21T12:00:00.000Z" }], links: [] }, lang);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.livePolls") }));
    const save = vi.spyOn(engagementApi, "saveLivePoll").mockResolvedValue({ id: "poll-new" });
    const link = vi.spyOn(engagementApi, "setLivePollMeeting").mockRejectedValueOnce(new Error("meeting unavailable")).mockResolvedValue({});
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "engagement.newPoll") }));
    const editor = screen.getByRole("button", { name: t(lang, "engagement.savePoll") }).closest("form");
    fireEvent.change(within(editor).getByLabelText(t(lang, "engagement.question")), { target: { value: "File a group grievance?" } });
    fireEvent.change(within(editor).getByLabelText(t(lang, "engagement.optionNumber", { number: 1 })), { target: { value: "Yes" } });
    fireEvent.change(within(editor).getByLabelText(t(lang, "engagement.optionNumber", { number: 2 })), { target: { value: "No" } });
    fireEvent.change(within(editor).getByLabelText(t(lang, "engagement.pollMeeting")), { target: { value: "event-8am" } });
    const saveButton = within(editor).getByRole("button", { name: t(lang, "engagement.savePoll") });
    saveButton.focus();
    fireEvent.click(saveButton);
    const failure = t(lang, "engagement.pollMeetingFailed");
    expect(await within(editor).findByRole("alert")).toHaveTextContent(failure);
    expect(screen.getAllByText(failure)).toHaveLength(1);
    expect(saveButton).toHaveFocus();
    expect(within(editor).getByLabelText(t(lang, "engagement.question"))).toHaveValue("File a group grievance?");
    expect(within(editor).getByLabelText(t(lang, "engagement.pollMeeting"))).toHaveValue("event-8am");
    expect(save.mock.calls[0][1].id).toBeUndefined();
    fireEvent.click(within(editor).getByRole("button", { name: t(lang, "engagement.savePoll") }));
    await waitFor(() => expect(link).toHaveBeenCalledTimes(2));
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][1].id).toBe("poll-new");
    expect(link).toHaveBeenLastCalledWith({}, "poll-new", "event-8am");
  });
});

describe("Live polls can be tied to a meeting", () => {
  const meetings = {
    events: [{ id: "event-8am", title: "Overtime meeting", startsAt: "2099-10-21T12:00:00.000Z" }],
    links: [{ pollId: "poll-linked", eventId: "event-8am", title: "Overtime meeting", startsAt: "2099-10-21T12:00:00.000Z" }, { pollId: "poll-hidden", eventId: "event-other", title: null, startsAt: null }],
  };
  const poll = (id, state = "draft") => ({ id, title: `Poll ${id}`, state, voteCount: 0, attendance: { roster: 0, rsvpYes: 0, checkedIn: 0 }, options: [] });

  it("names the meeting, picks from events (not people), and saves the link", async () => {
    const { loadMeetings } = await renderStaff(staffSnapshot({ livePolls: [poll("poll-linked"), poll("poll-hidden"), poll("poll-closed", "closed")] }), meetings);
    await waitFor(() => expect(loadMeetings).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Live polls" }));
    expect(await screen.findByText(/^Meeting: Overtime meeting/)).toBeInTheDocument();
    expect(screen.getByText(t("en", "engagement.pollMeetingHidden"))).toBeInTheDocument();
    expect(screen.queryByLabelText("Meeting for Poll poll-closed")).toBeNull();
    const link = vi.spyOn(engagementApi, "setLivePollMeeting").mockResolvedValue({ pollId: "poll-hidden", eventId: "event-8am" });
    fireEvent.change(screen.getByLabelText("Meeting for Poll poll-hidden"), { target: { value: "event-8am" } });
    await waitFor(() => expect(link).toHaveBeenCalledWith({}, "poll-hidden", "event-8am"));

    const save = vi.spyOn(engagementApi, "saveLivePoll").mockResolvedValue({ id: "poll-new" });
    fireEvent.click(screen.getByRole("button", { name: "New live poll" }));
    const editor = screen.getByRole("button", { name: "Save live poll" }).closest("form");
    expect(within(editor).getByRole("option", { name: /Overtime meeting/ })).toBeInTheDocument();
    fireEvent.change(within(editor).getByLabelText("Question"), { target: { value: "File a group grievance?" } });
    fireEvent.change(within(editor).getByLabelText("Option 1"), { target: { value: "Yes" } });
    fireEvent.change(within(editor).getByLabelText("Option 2"), { target: { value: "No" } });
    fireEvent.change(within(editor).getByLabelText("Meeting"), { target: { value: "event-8am" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Save live poll" }));
    await waitFor(() => expect(link).toHaveBeenCalledWith({}, "poll-new", "event-8am"));
    expect(save).toHaveBeenCalled();
  });

  it.each(["en", "es"])("reports meeting changes beside the affected poll picker (%s)", async (lang) => {
    const id = "poll-linked";
    const event = meetings.events[0];
    const client = {};
    const { loadMeetings } = await renderStaff(staffSnapshot({ livePolls: [poll("other"), poll(id)] }), meetings, lang, client);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.livePolls") }));
    const picker = await screen.findByLabelText(t(lang, "engagement.pollMeetingNamed", { title: "Poll poll-linked" }));
    const card = within(picker.closest("article"));
    const update = vi.spyOn(engagementApi, "setLivePollMeeting")
      .mockRejectedValueOnce(new Error("refused"))
      .mockImplementation(async (_client, pollId, eventId) => {
        loadMeetings.mockResolvedValue({ ...meetings, links: eventId ? [{ ...event, pollId, eventId }] : [] });
      });

    picker.focus();
    fireEvent.change(picker, { target: { value: "" } });
    const failure = t(lang, "engagement.pollUpdateFailed");
    expect(await card.findByRole("alert")).toHaveTextContent(failure);
    expect(screen.getAllByText(failure)).toHaveLength(1);
    expect(picker).toHaveValue(event.id);
    expect(picker).toHaveFocus();

    fireEvent.change(picker, { target: { value: "" } });
    const cleared = t(lang, "engagement.pollMeetingCleared");
    expect(await card.findByText(cleared)).toHaveAttribute("aria-live", "polite");
    expect(screen.getAllByText(cleared)).toHaveLength(1);
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(picker).toHaveValue(""));
    expect(picker).toHaveFocus();

    fireEvent.change(picker, { target: { value: event.id } });
    const linked = t(lang, "engagement.pollMeetingSaved");
    expect(await card.findByText(linked)).toHaveAttribute("aria-live", "polite");
    expect(screen.getAllByText(linked)).toHaveLength(1);
    await waitFor(() => expect(picker).toHaveValue(event.id));
    expect(update.mock.calls).toEqual([[client, id, ""], [client, id, ""], [client, id, event.id]]);
  });

  it("renders polls as before when the meetings read is unavailable", async () => {
    vi.spyOn(engagementApi, "loadOrganizationSwitches").mockResolvedValue({ switches: {} });
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValue(staffSnapshot({ livePolls: [poll("poll-a")] }));
    vi.spyOn(engagementApi, "loadLivePollMeetings").mockRejectedValue(Object.assign(new Error("missing"), { code: "PGRST202" }));
    wrap(<StaffEngagement client={{}} />);
    await screen.findByTestId("staff-engagement");
    fireEvent.click(screen.getByRole("button", { name: "Live polls" }));
    expect(await screen.findByText("Poll poll-a")).toBeInTheDocument();
    expect(screen.queryByLabelText("Meeting for Poll poll-a")).toBeNull();
  });
});

describe("staff live poll lifecycle feedback", () => {
  it.each(["en", "es"])("keeps an open refusal and confirmed retry beside the affected poll (%s)", async (lang) => {
    const client = {};
    const poll = { id: "poll-target", title: "Assembly poll", state: "draft", voteCount: 0, attendance: {}, options: [] };
    const other = { ...poll, id: "poll-other", title: "Another poll" };
    await renderStaff(staffSnapshot({ livePolls: [other, poll] }), undefined, lang, client);
    const move = vi.spyOn(engagementApi, "transitionLivePoll")
      .mockRejectedValueOnce(new Error("refused"))
      .mockImplementationOnce(async () => {
        vi.mocked(engagementApi.loadStaff).mockResolvedValue(staffSnapshot({ livePolls: [other, { ...poll, state: "open" }] }));
      });

    fireEvent.click(screen.getByRole("button", { name: t(lang, "engagement.livePolls") }));
    const card = within((await screen.findByRole("heading", { name: poll.title })).closest("article"));
    const open = card.getByRole("button", { name: t(lang, "engagement.action.open") });
    const close = t(lang, "engagement.action.close");
    open.focus();
    fireEvent.click(open);
    const failure = t(lang, "engagement.pollUpdateFailed");
    expect(await card.findByRole("alert")).toHaveTextContent(failure);
    expect(screen.getAllByText(failure)).toHaveLength(1);
    expect(open).toHaveFocus();
    expect(card.queryByRole("button", { name: close })).not.toBeInTheDocument();

    fireEvent.click(open);
    const confirmed = t(lang, "engagement.notice.open");
    expect(await card.findByText(confirmed)).toHaveAttribute("aria-live", "polite");
    expect(await card.findByRole("button", { name: close })).toBeInTheDocument();
    expect(screen.getAllByText(confirmed)).toHaveLength(1);
    expect(card.queryByRole("alert")).not.toBeInTheDocument();
    expect(move.mock.calls).toEqual([[client, poll.id, "open"], [client, poll.id, "open"]]);
  });
});

describe("the migration", () => {
  const sql = readFileSync("supabase/migrations/20261030203001_campaign_draft_delete_and_live_poll_meeting.sql", "utf8");

  it("deletes only a never-published standard draft under the publish predicate", () => {
    expect(sql).toContain("private.can_manage_vote_campaign(b.organization_id, b.chapter_id)");
    expect(sql).toContain("private.can_manage_vote_campaign(s.organization_id, s.chapter_id)");
    expect(sql).toContain("b.campaign_state = 'draft' and b.published_at is null");
    expect(sql).toContain("s.campaign_state = 'draft' and s.published_at is null");
    expect(sql).toContain("b.ballot_type = 'standard'");
    expect(sql).toContain("perform private.lock_case_graph(array[auth.uid()], array[]::uuid[])");
    expect(sql).not.toMatch(/delete from public\.member_(ballots|surveys) where (?!id = p_campaign_id)/);
  });

  it("sends no survey reminder after the close time, scheduled, manual or already queued", () => {
    expect(sql).toContain("if survey.status = 'open' and (survey.closes_at is null or survey.closes_at > pg_catalog.now()) then\n      -- Reminder cadence:");
    const queue = sql.slice(sql.indexOf("function public.queue_organization_survey_reminders"), sql.indexOf("function public.get_engagement_delivery_payload"));
    expect(queue).toContain("and (s.closes_at is null or s.closes_at > pg_catalog.now())");
    const payload = sql.slice(sql.indexOf("function public.get_engagement_delivery_payload"));
    expect(payload).toContain("and survey.organization_id = row.organization_id and survey.status = 'open'\n      -- An email queued before the close time is not sent after it.\n      and (survey.closes_at is null or survey.closes_at > pg_catalog.now());");
  });

  it("validates the meeting on every write and gives no execute beyond authenticated", () => {
    expect(sql).toContain("not private.live_poll_meeting_visible(org, next_event)");
    expect(sql).toContain("e.chapter_id = private.current_member_chapter()");
    expect(sql).toContain("where id = p_poll_id and organization_id = org");
    expect(sql).not.toMatch(/event_id text references/i);
    for (const fn of ["delete_vote_campaign_draft(text, text)", "set_organization_live_poll_event(uuid, text)", "get_live_poll_meetings()"]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated, service_role;`);
      expect(sql).toContain(`grant execute on function public.${fn} to authenticated;`);
    }
    expect(sql).toContain("revoke all on function private.live_poll_meeting_visible(uuid, text) from public, anon, authenticated, service_role;");
  });
});
