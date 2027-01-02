// REQ-UG-CONTEXTUAL-PULSE-PRODUCT-TRIGGERS-20261001 (CR-014): the web
// reading-screen slot asks after the dwell OR scroll threshold, once per tab
// session, only while the organization switch is on, and answers through the
// prompt's own event. The staff editor offers only real screens.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContextualPulseSlot } from "../src/features/engagement/ContextualPulseSlot.jsx";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { MemberApiError } from "../src/lib/memberApi.js";
import { PULSE_SESSION_STORAGE_KEY, PULSE_SESSION_USED_STORAGE_KEY } from "../src/features/engagement/contextualPulse.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const ON = { switches: { "features.engagement_voice.contextual_pulses": true, "limits.engagement_voice.pulse_dwell_seconds": 20, "limits.engagement_voice.pulse_scroll_percent": 50 } };
const OFF = { switches: { "features.engagement_voice.contextual_pulses": false } };
const SHOWN = { eligible: true, eventId: "event-1", promptId: "prompt-1", question: "Was this clause clear?", options: ["Yes", "No"], contextKey: "contract.page" };

function slot(configuration = ON, lang = "en", contextKey = "contract.page", active = true) {
  return render(<LanguageProvider lang={lang}><ContextualPulseSlot pulse={{ client: {}, configuration }} contextKey={contextKey} active={active} /></LanguageProvider>);
}

beforeEach(() => {
  globalThis.sessionStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setInterval", "clearInterval", "Date"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reading-screen quick check (web)", () => {
  it("counts only foreground reading time across a hidden tab", async () => {
    const evaluate = vi.spyOn(engagementApi, "evaluatePulseInContext").mockResolvedValue({ eligible: false, reason: "sampled_out" });
    let hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    try {
      slot();
      await act(async () => { vi.advanceTimersByTime(10_000); });
      hidden = true;
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); vi.advanceTimersByTime(60_000); });
      expect(evaluate).not.toHaveBeenCalled();
      hidden = false;
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); vi.advanceTimersByTime(9_000); });
      expect(evaluate).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(1_000); });
      expect(evaluate).toHaveBeenCalledTimes(1);
      expect(evaluate.mock.calls[0][3]).toBe(20);
    } finally {
      delete document.hidden;
    }
  });
  it("asks after 20 seconds of reading and answers through the shown meeting", async () => {
    const evaluate = vi.spyOn(engagementApi, "evaluatePulseInContext").mockResolvedValue(SHOWN);
    const respond = vi.spyOn(engagementApi, "respondPulse").mockResolvedValue({ eventId: "event-1", state: "responded" });
    slot();
    await act(async () => { vi.advanceTimersByTime(19_000); });
    expect(evaluate).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(evaluate).toHaveBeenCalledTimes(1);
    const [, contextKey, sessionKey, dwell, scroll] = evaluate.mock.calls[0];
    expect(contextKey).toBe("contract.page");
    expect(sessionKey).toBe(globalThis.sessionStorage.getItem(PULSE_SESSION_STORAGE_KEY));
    expect(dwell).toBeGreaterThanOrEqual(20);
    expect(scroll).toBe(0);
    vi.useRealTimers();
    const card = await screen.findByRole("region", { name: "Was this clause clear?" });
    fireEvent.click(within(card).getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(respond).toHaveBeenCalledWith({}, "event-1", "Yes", false));
    expect(await screen.findByText(SPOKEN)).toHaveTextContent("Response saved");
    expect(screen.queryByRole("region", { name: "Was this clause clear?" })).not.toBeInTheDocument();
    expect(globalThis.sessionStorage.getItem(PULSE_SESSION_USED_STORAGE_KEY)).toBe("1");
  });

  it("dismisses through Not now and says so", async () => {
    vi.spyOn(engagementApi, "evaluatePulseInContext").mockResolvedValue(SHOWN);
    const respond = vi.spyOn(engagementApi, "respondPulse").mockResolvedValue({ eventId: "event-1", state: "dismissed" });
    slot();
    await act(async () => { vi.advanceTimersByTime(20_000); });
    vi.useRealTimers();
    const card = await screen.findByRole("region", { name: "Was this clause clear?" });
    fireEvent.click(within(card).getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(respond).toHaveBeenCalledWith({}, "event-1", null, true));
    expect(await screen.findByText(SPOKEN)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Was this clause clear?" })).not.toBeInTheDocument();
  });

  it("asks as soon as half the page is scrolled", async () => {
    const evaluate = vi.spyOn(engagementApi, "evaluatePulseInContext").mockResolvedValue({ eligible: false, reason: "sampled_out" });
    Object.defineProperty(document.documentElement, "scrollHeight", { configurable: true, value: 2000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
    slot();
    Object.defineProperty(window, "scrollY", { configurable: true, value: 600 });
    await act(async () => { document.dispatchEvent(new Event("scroll")); });
    expect(evaluate).toHaveBeenCalledTimes(1);
    expect(evaluate.mock.calls[0][4]).toBe(60);
    expect(globalThis.sessionStorage.getItem(PULSE_SESSION_USED_STORAGE_KEY)).toBeNull();
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    delete document.documentElement.scrollHeight;
  });

  it("never asks while the organization switch is off, on a blocked screen, while inactive, or after the session is spent", async () => {
    const evaluate = vi.spyOn(engagementApi, "evaluatePulseInContext").mockResolvedValue(SHOWN);
    slot(OFF);
    slot(ON, "en", "case.updated");
    slot(ON, "en", "contract.page", false);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(evaluate).not.toHaveBeenCalled();
    cleanup();
    globalThis.sessionStorage.setItem(PULSE_SESSION_USED_STORAGE_KEY, "1");
    slot();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(evaluate).not.toHaveBeenCalled();
  });

  it("keeps the card and says so in Spanish when the answer fails to save", async () => {
    vi.spyOn(engagementApi, "evaluatePulseInContext").mockResolvedValue(SHOWN);
    vi.spyOn(engagementApi, "respondPulse").mockRejectedValue(new Error("offline"));
    slot(ON, "es");
    await act(async () => { vi.advanceTimersByTime(20_000); });
    vi.useRealTimers();
    const card = await screen.findByRole("region", { name: "Was this clause clear?" });
    fireEvent.click(within(card).getByRole("button", { name: "Ahora no" }));
    expect(await within(card).findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Was this clause clear?" })).toBeInTheDocument();
  });

  // UX-UNIONGROUND-WEEKLY-QUESTION-LOST-ANSWER-CALLED-NOT-SAVED-20270101 (#16739).
  it.each([
    ["en", "Yes", "Response could not be saved.", "We could not confirm that your choice was saved. You can choose again: it never counts twice.", "This quick check is no longer open. Your earlier choice may have been saved."],
    ["es", "Ahora no", "No se pudo guardar la respuesta.", "No pudimos confirmar que tu elección se guardó. Puedes elegir de nuevo: nunca cuenta dos veces.", "Esta consulta rápida ya no está abierta. Es posible que tu elección anterior se haya guardado."],
  ])("does not call a choice unsaved when only the reply was lost, and never names it (%s, %s)", async (lang, choice, failed, unconfirmed, closed) => {
    vi.spyOn(engagementApi, "evaluatePulseInContext").mockResolvedValue(SHOWN);
    const label = "Respond to contextual prompt";
    const respond = vi.spyOn(engagementApi, "respondPulse")
      .mockRejectedValueOnce(new MemberApiError(label, { code: "42501", message: "active organization membership required", details: null, hint: null }))
      .mockRejectedValueOnce(new MemberApiError(label, { code: "", message: "TypeError: Failed to fetch", details: "", hint: "" }))
      .mockRejectedValueOnce(new MemberApiError(label, { code: "P0002", message: "not found", details: null, hint: null }));
    slot(ON, lang);
    await act(async () => { vi.advanceTimersByTime(20_000); });
    vi.useRealTimers();
    const card = await screen.findByRole("region", { name: "Was this clause clear?" });
    fireEvent.click(within(card).getByRole("button", { name: choice }));
    await waitFor(() => expect(within(card).getByRole("alert")).toHaveTextContent(failed));
    fireEvent.click(within(card).getByRole("button", { name: choice }));
    await waitFor(() => expect(within(card).getByRole("alert")).toHaveTextContent(unconfirmed));
    fireEvent.click(within(card).getByRole("button", { name: "No" }));
    const status = await screen.findByText(SPOKEN);
    expect(status.textContent).toBe(closed);
    expect(respond).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("region", { name: "Was this clause clear?" })).not.toBeInTheDocument();
  });

  // #12168: the server completes a check-in once; another tab's later answer
  // or dismissal is refused as gone. The card closes and says why, instead of
  // a retry that could never succeed.
  it.each([
    // Tooling ledger 1089: neutral wording, since "not found" also covers a
    // deleted check-in or one in another organization.
    ["en", "Yes", "This quick check is no longer open."],
    ["en", "Not now", "This quick check is no longer open."],
    ["es", "Yes", "Esta consulta rápida ya no está abierta."],
    ["es", "Ahora no", "Esta consulta rápida ya no está abierta."],
  ])("closes a check-in already completed in another tab (%s, %s)", async (lang, choice, closed) => {
    vi.spyOn(engagementApi, "evaluatePulseInContext").mockResolvedValue(SHOWN);
    const respond = vi.spyOn(engagementApi, "respondPulse")
      .mockRejectedValue(new MemberApiError("Respond to contextual prompt", { code: "P0002", message: "not found", details: null, hint: null }));
    slot(ON, lang);
    await act(async () => { vi.advanceTimersByTime(20_000); });
    vi.useRealTimers();
    const card = await screen.findByRole("region", { name: "Was this clause clear?" });
    fireEvent.click(within(card).getByRole("button", { name: choice }));
    await waitFor(() => expect(respond).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(SPOKEN)).toHaveTextContent(closed);
    expect(screen.queryByRole("region", { name: "Was this clause clear?" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("staff prompt editor offers only real screens", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [], livePolls: [], channels: [], pulsePrompts: [
      { id: "legacy", eventKey: "case.updated", question: "Need help?", options: ["Yes", "No"], active: true, cooldownHours: 168, shown: 0, responded: 0 },
      { id: "contract", eventKey: "contract.page", question: "Clear?", options: ["Yes", "No"], active: true, cooldownHours: 168, shown: 0, responded: 0 },
      { id: "rights", eventKey: "rights.page", question: "Was the lesson clear?", options: ["Yes", "No"], active: true, cooldownHours: 168, shown: 0, responded: 0 },
    ] });
    vi.spyOn(engagementApi, "savePulsePrompt").mockResolvedValue({});
  });

  it.each([
    ["en", "Contextual", "New prompt", "Where to ask", "Organizing rights guide"],
    ["es", "Contextuales", "Nueva pregunta", "Dónde preguntar", "Guía para conocer tus derechos"],
  ])("names the guide in the pulse context card and picker in %s", async (lang, contextual, newPrompt, where, title) => {
    render(<LanguageProvider lang={lang}><StaffEngagement client={{}} /></LanguageProvider>);
    await screen.findByTestId("staff-engagement");
    fireEvent.click(screen.getByRole("button", { name: contextual }));
    const card = (await screen.findByRole("heading", { name: "Was the lesson clear?" })).closest("article");
    fireEvent.click(screen.getByRole("button", { name: newPrompt }));
    const picker = screen.getByLabelText(where);
    const guide = within(picker).getAllByRole("option").find((option) => option.value === "rights.page");
    expect.soft(card.querySelector(".eng-kicker")).toHaveTextContent(title);
    expect(guide).toHaveTextContent(title);
  });

  it("lists the registered screens with readable names and explains the switch", async () => {
    render(<LanguageProvider lang="en"><StaffEngagement client={{}} /></LanguageProvider>);
    await screen.findByTestId("staff-engagement");
    fireEvent.click(screen.getByRole("button", { name: "Contextual" }));
    expect(await screen.findByText("Contract clauses")).toBeInTheDocument();
    expect(screen.getByText("case.updated (no screen asks this)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New prompt" }));
    const picker = screen.getByLabelText("Where to ask");
    expect(within(picker).getAllByRole("option").map((option) => option.value)).toEqual(["voice.open", "contract.page", "rights.page", "qa.detail", "issue-thread.detail"]);
    expect(picker).toHaveValue("voice.open");
    fireEvent.change(picker, { target: { value: "rights.page" } });
    expect(picker).toHaveAccessibleDescription(/Quick checks on reading screens switch/);
  });

  it("keeps a legacy prompt's key until staff choose a real screen", async () => {
    render(<LanguageProvider lang="en"><StaffEngagement client={{}} /></LanguageProvider>);
    await screen.findByTestId("staff-engagement");
    fireEvent.click(screen.getByRole("button", { name: "Contextual" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit prompt: Need help?" }));
    const picker = screen.getByLabelText("Where to ask");
    expect(picker).toHaveValue("case.updated");
    expect(picker).toHaveAccessibleDescription(/never asks/);
    fireEvent.change(picker, { target: { value: "qa.detail" } });
    fireEvent.submit(picker.closest("form"));
    await waitFor(() => expect(engagementApi.savePulsePrompt).toHaveBeenCalledWith({}, expect.objectContaining({ id: "legacy", eventKey: "qa.detail" })));
  });
});
