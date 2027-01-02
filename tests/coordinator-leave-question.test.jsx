import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { agreeToNavigation, agreeToSignOut, allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { caseListOpenerName } from "./helpers/case-list-opener.js";
import { openCaseToolsTab } from "./helpers/caseToolsTabs.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// A Grievance coordinator's half-written note, contact or outcome is never
// thrown away without a question on leaving the case. The menu, Back and another
// view keep every form of the case (coordinator-kept-drafts.test.jsx) and ask about
// a field nothing keeps, as some case tools still have.
beforeEach(() => window.history.replaceState({}, "", "/m/coordinator/cases"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });

const [first, second] = fallbackData.coordinatorDesk.cases;
const TYPED = "Rosa saw the schedule change";
const row = (item) => screen.getByRole("button", { name: caseListOpenerName(item) });
const field = (name) => document.querySelector(`.gq-detail [name="${name}"]`);
const type = (name = "note", value = TYPED) => fireEvent.input(field(name), { target: { value } });
const question = () => screen.queryByRole("dialog");
// A field of the open case that no form keeps: only the page is read for it.
const unkept = (root = document) => {
  const detail = root.querySelector(".gq-detail");
  if (!detail.querySelector('[name="unkept"]')) detail.append(Object.assign(document.createElement("textarea"), { name: "unkept" }));
  return detail.querySelector('[name="unkept"]');
};
const answer = (name) => fireEvent.click(within(question()).getByRole("button", { name }));

async function openCase(lang = "en", extra = {}, onNotice = null) {
  const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
  const api = {
    loadDesk: vi.fn(async () => desk), updateCase: vi.fn(), addCaseNote: vi.fn(async () => ({})),
    logCaseContact: vi.fn(), recordCaseOutcome: vi.fn(), ...extra,
  };
  render(<LanguageProvider lang={lang}><CoordinatorView data={{ member: { initials: "JP" } }} api={api} onNotice={onNotice} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: caseListOpenerName(first) }));
  await waitFor(() => expect(field("note")).not.toBeNull());
  return api;
}

describe("leaving a coordinator's case with unsaved text", () => {
  it.each([["note", TYPED], ["outcome summary", TYPED], ["contact summary", TYPED], ["reason", TYPED]])("asks before closing it with a typed %s, and Cancel keeps the text", async (kind) => {
    await openCase();
    const box = kind === "note" ? field("note") : kind === "reason" ? field("reason")
      : [...document.querySelectorAll('.gq-write [name="summary"]')][kind.startsWith("contact") ? 0 : 1];
    fireEvent.input(box, { target: { value: TYPED } });
    fireEvent.click(row(first));
    expect(question()).toHaveAccessibleName(`Leave ${first.reference} without saving?`);
    answer("Cancel");
    expect(question()).toBeNull();
    expect(box).toBeInTheDocument();
    expect(box).toHaveValue(TYPED);
    fireEvent.click(row(first));
    answer("Discard and leave");
    expect(document.querySelector(".gq-detail")).toBeNull();
  });

  it("asks before another case opens, and the next case starts empty", async () => {
    await openCase();
    type();
    fireEvent.click(row(second));
    expect(field("note")).toHaveValue(TYPED);
    answer("Discard and leave");
    await waitFor(() => expect(row(second)).toHaveAttribute("aria-expanded", "true"));
    expect(row(first)).toHaveAttribute("aria-expanded", "false");
    expect(field("note")).toHaveValue("");
  });

  // #15831: what is on its way can no longer be discarded, so nothing offers it.
  it.each([
    ["en", "note", "addCaseNote", `${first.reference} is still being saved. It stays open until there is an answer.`],
    ["es", "note", "addCaseNote", `${first.reference} todavía se está guardando. Sigue abierto hasta que haya una respuesta.`],
    ["en", "contact", "logCaseContact", `${first.reference} is still being saved. It stays open until there is an answer.`],
    ["en", "outcome", "recordCaseOutcome", `${first.reference} is still being saved. It stays open until there is an answer.`],
    ["en", "change of the issue", "updateCase", `${first.reference} is still being saved. It stays open until there is an answer.`],
  ])("waits while a save runs, in %s: %s", async (lang, kind, call, said) => {
    const answers = [];
    const onNotice = vi.fn();
    const api = await openCase(lang, { [call]: vi.fn(() => new Promise((resolve, reject) => { answers.push({ resolve, reject }); })) }, onNotice);
    const box = kind === "note" ? field("note") : call === "updateCase" ? field("reason") : [...document.querySelectorAll('.gq-write [name="summary"]')][kind === "contact" ? 0 : 1];
    const send = () => {
      if (call === "updateCase") fireEvent.change(field("deadline"), { target: { value: "2099-03-01" } });
      if (kind === "contact") for (const [name, value] of [["with", "management"], ["contactedAt", "2026-12-23T10:00"]]) fireEvent.change(field(name), { target: { value } });
      fireEvent.input(box, { target: { value: TYPED } });
      fireEvent.submit(box.form);
    };
    const moves = [() => fireEvent.click(row(first)), () => fireEvent.click(row(second))];
    send();
    await waitFor(() => expect(api[call]).toHaveBeenCalledTimes(1));
    for (const move of moves) {
      onNotice.mockClear();
      move();
      expect(onNotice).toHaveBeenCalledExactlyOnceWith(said);
      expect(question()).toBeNull();
      expect(box).toHaveValue(TYPED);
    }
    await expect(agreeToSignOut()).resolves.toBe(false);
    await expect(agreeToNavigation("/m/steward", { scopeChange: true })).resolves.toBe(false);
    // Refused: the text is still there, and leaving asks as usual.
    await act(async () => { answers[0].reject(new Error("offline")); });
    await waitFor(() => { fireEvent.click(row(first)); expect(question()).not.toBeNull(); });
    expect(box).toHaveValue(TYPED);
    answer(lang === "es" ? "Cancelar" : "Cancel");
    // Saved: the same press leaves at once.
    send();
    await waitFor(() => expect(api[call]).toHaveBeenCalledTimes(2));
    await act(async () => { answers[1].resolve(call === "recordCaseOutcome" ? { caseId: first.id, outcome: "upheld", summary: TYPED } : {}); });
    await waitFor(() => expect(box).toHaveValue(""));
    expect(allowWorkspaceNavigation("/m/messages")).toBe(true);
    expect(question()).toBeNull();
  });

  it("holds the menu too while a field nothing keeps is being saved", async () => {
    const onNotice = vi.fn();
    await openCase("en", {}, onNotice);
    Object.assign(unkept(), { value: TYPED }).setAttribute("aria-busy", "true");
    unkept().dataset.busyControl = "";
    expect(allowWorkspaceNavigation("/m/messages")).toBe(false);
    expect(question()).toBeNull();
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(`${first.reference} is still being saved. It stays open until there is an answer.`);
    unkept().removeAttribute("aria-busy");
    act(() => { allowWorkspaceNavigation("/m/messages"); });
    expect(question()).not.toBeNull();
  });

  // The app's own guard asks here, as App uses it: no made-up event.
  it("holds the menu, Back, another chapter or role and Sign out, and nothing else", async () => {
    await openCase();
    expect(allowWorkspaceNavigation("/m/messages")).toBe(true);
    await expect(agreeToSignOut()).resolves.toBe(true);
    unkept().value = TYPED;
    const asks = (path, options) => {
      const retry = vi.fn();
      let now; act(() => { now = allowWorkspaceNavigation(path, { ...options, retry }); });
      expect(now).toBe(false);
      expect(question()).toHaveAccessibleName(`Leave ${first.reference} without saving?`);
      answer("Cancel");
      expect(question()).toBeNull();
      expect(retry).not.toHaveBeenCalled();
      expect(unkept()).toHaveValue(TYPED);
    };
    asks("/m/messages");
    asks("/m/coordinator/cases", { scopeChange: true });
    asks(`/m/coordinator/cases?case=${second.id}`);
    // Back: the browser shows the earlier address before the app asks, and the
    // app puts the case's own address back in the same turn (onPopState).
    let left; act(() => {
      window.history.replaceState({}, "", "/m/messages");
      left = allowWorkspaceNavigation("/m/messages");
      window.history.replaceState({}, "", "/m/coordinator/cases");
    });
    expect(left).toBe(false);
    answer("Cancel");
    expect(allowWorkspaceNavigation("/m/coordinator/cases")).toBe(true);
    expect(allowWorkspaceNavigation(`/m/coordinator/cases?case=${first.id}`)).toBe(true);
    expect(question()).toBeNull();
    const reload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(reload);
    expect(reload.defaultPrevented).toBe(true);
  });

  it("goes on with the menu press once the person agrees, without a second question", async () => {
    await openCase();
    unkept().value = TYPED;
    const retry = vi.fn(() => { expect(allowWorkspaceNavigation("/m/messages")).toBe(true); });
    act(() => { allowWorkspaceNavigation("/m/messages", { retry }); });
    answer("Discard and leave");
    expect(retry).toHaveBeenCalledOnce();
    expect(question()).toBeNull();
    // A page of this same desk: the text does not come back, nor the question.
    expect(document.querySelector(".gq-detail")).toBeNull();
  });

  it("answers a waiting Sign out with no when a second move asks, and when the desk goes away", async () => {
    await openCase();
    unkept().value = TYPED;
    let signOut; act(() => { signOut = agreeToSignOut(); });
    let chapter; act(() => { chapter = agreeToNavigation("/m/organize", { scopeChange: true }); });
    await expect(signOut).resolves.toBe(false);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    cleanup();
    await expect(chapter).resolves.toBe(false);
  });

  it("names the case in the case window and asks above it", async () => {
    const closed = { ...first, id: "closed-1", reference: "GR-CLOSED-1", status: "resolved", subjectUserId: "member-ana" };
    window.history.replaceState({}, "", "/m/coordinator/cases?case=closed-1");
    const desk = JSON.parse(JSON.stringify(fallbackData.coordinatorDesk));
    const api = { loadDesk: vi.fn(async () => desk), recordAccess: vi.fn(async () => ({ ok: true })), loadCoordinatorCase: vi.fn(async () => closed), updateCase: vi.fn(), addCaseNote: vi.fn(), logCaseContact: vi.fn(), recordCaseOutcome: vi.fn() };
    render(<LanguageProvider lang="en"><CoordinatorView data={{ member: { id: "jordan", initials: "JP", chapterId: "ch-1", organizationId: "org-a" } }} api={api}
      accessActor={{ userId: "jordan", selectedOrganizationId: "org-a", roles: ["coordinator"], membershipStatus: "active" }} /></LanguageProvider>);
    const over = await screen.findByRole("dialog", { name: /GR-CLOSED-1/ });
    await waitFor(() => expect(over.querySelector(".gq-detail")).not.toBeNull());
    // A closed case keeps its date, but nothing is due on it any more.
    const facts = [...over.querySelectorAll(".gq-fact")].map((fact) => fact.firstElementChild.textContent);
    expect(facts).toContain("Issue deadline");
    expect(facts).not.toContain("Next deadline");
    const note = unkept(over);
    fireEvent.input(note, { target: { value: TYPED } });
    act(() => { allowWorkspaceNavigation("/m/messages"); });
    const asked = screen.getByRole("dialog", { name: "Leave GR-CLOSED-1 without saving?" });
    expect(over.contains(asked)).toBe(false);
    expect(over.compareDocumentPosition(asked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(asked).getByRole("button", { name: "Cancel" }));
    expect(note).toHaveValue(TYPED);
    act(() => { allowWorkspaceNavigation("/m/messages"); });
    fireEvent.click(screen.getByRole("button", { name: "Discard and leave" }));
    expect(question()).toBeNull();
  });

  it("keeps the case with its text in view while the search box narrows the list", async () => {
    await openCase();
    type();
    const search = document.querySelector(".gq-search__input");
    fireEvent.change(search, { target: { value: second.reference } });
    expect(field("note")).toHaveValue(TYPED);
    type("note", "");
    fireEvent.change(search, { target: { value: `${second.reference} ` } });
    expect(document.querySelector(".gq-detail")).toBeNull();
  });

  it("asks nothing while nothing is typed or once the note is saved", async () => {
    const api = await openCase();
    fireEvent.click(row(first));
    expect(question()).toBeNull();
    fireEvent.click(row(first));
    await waitFor(() => expect(field("note")).not.toBeNull());
    fireEvent.change(field("note"), { target: { value: TYPED } });
    await act(async () => { fireEvent.submit(field("note").form); });
    expect(api.addCaseNote).toHaveBeenCalledWith(first.id, TYPED, expect.any(String));
    await waitFor(() => expect(field("note")).toHaveValue(""));
    fireEvent.click(row(first));
    expect(question()).toBeNull();
    expect(document.querySelector(".gq-detail")).toBeNull();
  });

  it("asks in Spanish and writes nothing typed to the browser's storage", async () => {
    await openCase("es");
    type();
    fireEvent.click(row(first));
    expect(question()).toHaveAccessibleName(`¿Salir de ${first.reference} sin guardar?`);
    expect(within(question()).getByRole("button", { name: "Descartar y salir" })).toBeInTheDocument();
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(TYPED);
  });
});
