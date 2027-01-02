import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Assistant } from "../src/components/FloatingControls.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { agreeToSignOut, allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { TasksView } from "../src/views/TasksView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

// #15724: a Steward's unsaved plan answers are never lost without a question,
// the way to save is named on every question page, a complete plan says so,
// and a failed save is an alert.
const words = {
  en: { full: "Open the full Guide page", back: "Back to Guide", quick: "Quick chat", closeCompass: "Close and discard this draft",
    enter: "Plan an action", name: "Name and save this plan", save: "Save private plan", unsaved: "Unsaved changes",
    ask: "Discard unsaved changes to your new plan?", yes: "Discard changes", no: "Cancel", planName: "Private plan name",
    finished: "Your plan is complete: every question is answered. Choose any entry to change it." },
  es: { enter: "Planear una acción", name: "Ponle nombre y guarda este plan", save: "Guardar plan privado",
    unsaved: "Cambios sin guardar", ask: "¿Descartar los cambios sin guardar de tu plan nuevo?", yes: "Descartar los cambios", no: "Cancelar",
    finished: "Tu plan está completo: respondiste todas las preguntas. Elige cualquier entrada para cambiarla." },
};
const W = words.en;
const button = name => screen.getByRole("button", { name });
const click = name => fireEvent.click(button(name));
// The plan's card has its own Save, above; the other stands under the answer.
const saves = () => screen.getAllByRole("button", { name: W.save });
const cardSave = () => saves()[0];
const lineSave = () => saves().at(-1);
const answerBox = () => document.querySelector(".action-planner textarea");
const type = value => fireEvent.change(answerBox(), { target: { value } });
const escape = () => fireEvent.keyDown(window, { key: "Escape" });
const blank = () => Array.from({ length: 13 }, () => ({ value: "", status: "" }));

function server({ plans = [], answers = blank() } = {}) {
  let stored = plans;
  return vi.fn(async (name, args) => {
    if (name === "steward_former_chapter_plans") return { data: { plans: [] } };
    if (args.p_action === "save") {
      stored = [{ id: "p", title: args.p_title, revision: (args.p_revision ?? 0) + 1, tasks: [] }];
      return { data: { plans: stored, id: "p" } };
    }
    return { data: { plans: stored, id: args.p_action === "list" ? null : "p", answers: args.p_action === "open" ? answers : null } };
  });
}
const access = (rpc, extra) => ({ client: async () => ({ rpc }), chapter: "chap", organization: "org", temporary: false, ...extra });

const realMatchMedia = window.matchMedia;
function viewport(width) {
  window.matchMedia = query => ({ matches: width >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? Infinity), media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
}
let confirm;
beforeEach(() => { viewport(1600); confirm = vi.spyOn(window, "confirm").mockReturnValue(false); });
afterEach(() => { window.matchMedia = realMatchMedia; confirm.mockRestore(); window.history.replaceState({}, "", "/m"); });

function compass({ planAccess = access(server()), lang = "en", ...props } = {}) {
  const onClose = vi.fn();
  const view = render(<LanguageProvider lang={lang}><Assistant hat="steward" staffScope="chapter" onClose={onClose} planAccess={planAccess} {...props} /></LanguageProvider>);
  fireEvent.click(document.querySelector(".assistant__tools button"));
  click(words[lang].enter);
  return { onClose, view };
}

describe("closing Union Ground Guide", () => {
  it("asks on Escape, on the close button and on a press outside, keeps the answer on Cancel and closes on Discard", () => {
    viewport(900);
    const { onClose } = compass();
    type("Night shift wants notice");
    escape(); // the planner steps back to Compass, which keeps the answer
    escape(); // the full page steps back to quick chat
    expect(screen.queryByRole("dialog", { name: W.ask })).toBeNull();
    const ways = [escape, () => click(W.closeCompass), () => fireEvent.mouseDown(document.querySelector(".assistant-scrim"))];
    for (const close of ways) {
      close();
      const question = screen.getByRole("dialog", { name: W.ask });
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(within(question).getByRole("button", { name: W.no }));
      expect(screen.queryByRole("dialog", { name: W.ask })).toBeNull();
    }
    click(W.full);
    click(W.enter);
    expect(answerBox()).toHaveValue("Night shift wants notice");
    click(W.back);
    click(W.closeCompass);
    click(W.yes);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes at once with nothing unsaved, after an answer is erased, and once the plan is saved", async () => {
    const { onClose } = compass();
    type("A thought");
    type("");
    click(W.back);
    click(W.closeCompass);
    expect(onClose).toHaveBeenCalledTimes(1);
    click(W.enter);
    type("A thought");
    click(W.name);
    fireEvent.change(screen.getByRole("textbox", { name: W.planName }), { target: { value: "Evening shifts" } });
    await waitFor(() => expect(cardSave()).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(cardSave());
    await screen.findByText("Plan saved");
    click(W.back);
    click(W.closeCompass);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog", { name: W.ask })).toBeNull();
  });

  it("never asks in practice, whose notice says the notes end with the screen", async () => {
    const { onClose } = compass({ planAccess: access(server(), { temporary: true, tasks: [] }) });
    expect(screen.getByText("Practice only. Notes and links stay here until you leave this screen.")).toBeVisible();
    type("Practice answer");
    click(W.back);
    click(W.closeCompass);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(await agreeToSignOut()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks in Spanish", () => {
    const { onClose } = compass({ lang: "es" });
    type("Turno de noche");
    escape();
    escape();
    escape();
    const question = screen.getByRole("dialog", { name: words.es.ask });
    fireEvent.click(within(question).getByRole("button", { name: words.es.yes }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  const dialog = () => screen.queryByRole("dialog", { name: W.ask });
  const reply = name => fireEvent.click(within(dialog()).getByRole("button", { name }));

  it("asks in the app's own dialog before a change of hat or chapter and before a sign-out, but not when a page changes beside it", async () => {
    compass();
    const unload = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    expect(unload()).toBe(false);
    type("Night shift wants notice");
    const retry = vi.fn(() => allowWorkspaceNavigation("/m/admin", { scopeChange: true }));
    expect(allowWorkspaceNavigation("/m/cases", { retry })).toBe(true);
    expect(dialog()).toBeNull();
    let allowed;
    act(() => { allowed = allowWorkspaceNavigation("/m/admin", { scopeChange: true, retry }); });
    expect(allowed).toBe(false);
    reply(W.no);
    expect(retry).not.toHaveBeenCalled();
    act(() => { allowWorkspaceNavigation("/m/admin", { scopeChange: true, retry }); });
    await act(async () => { reply(W.yes); });
    // The move the Steward agreed to runs once and is not asked about again.
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry).toHaveReturnedWith(true);
    expect(dialog()).toBeNull();
    let leaving;
    act(() => { leaving = agreeToSignOut(); });
    reply(W.no);
    expect(await leaving).toBe(false);
    act(() => { leaving = agreeToSignOut(); });
    reply(W.yes);
    expect(await leaving).toBe(true);
    expect(unload()).toBe(true);
    // No in-app move depends on the browser's own box, which it may suppress.
    expect(confirm).not.toHaveBeenCalled();
  });

  it("answers a waiting Sign out with no when the screen goes away under the question", async () => {
    const { view } = compass();
    type("Night shift wants notice");
    let leaving;
    act(() => { leaving = agreeToSignOut(); });
    expect(dialog()).not.toBeNull();
    view.unmount();
    expect(await leaving).toBe(false);
  });

  it("asks before Back closes it on a phone", () => {
    viewport(390);
    compass();
    type("Night shift wants notice");
    act(() => { expect(allowWorkspaceNavigation("/m")).toBe(false); });
    expect(dialog()).toBeVisible();
  });

  it("does not ask when an answered question is typed back to what it was", async () => {
    const { onClose } = compass({ planAccess: access(server({ plans: [{ id: "p", title: "Shifts", revision: 1, tasks: [] }], answers: blank().map((item, i) => i ? item : { value: "Ask nights", status: "done" }) })) });
    fireEvent.click(await screen.findByRole("button", { name: "Resume my plan" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Resume my plan" }), { target: { value: "p" } });
    await screen.findByText("Ask nights");
    click("Back to my question");
    type("Ask nightsx");
    expect(screen.getByText(W.unsaved)).toBeVisible();
    type("Ask nights");
    expect(screen.queryByText(W.unsaved)).toBeNull();
    click(W.back);
    click(W.closeCompass);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before forwarding an answer closes it, and says nothing was forwarded when the Steward stays", async () => {
    viewport(390);
    // As in App: the copy is awaited, Compass closes, then the page changes.
    const forward = vi.fn(async () => { await Promise.resolve(); if (!allowWorkspaceNavigation("/m/messages")) throw new Error("asked twice"); });
    const messages = [{ id: "11111111-1111-4111-8111-111111111111", role: "assistant", body: "Article 9 sets the deadline.", sources: [] }];
    compass({ answerActions: { forward, forwardTargets: ["message"], pin: vi.fn(), pinnedIds: new Set() }, threads: [{ id: "t", title: "Deadlines", messages }] });
    type("Night shift wants notice");
    click(W.back);
    click("Forward");
    const send = document.querySelector(".compass-actions .dialog-primary, .dialog-primary");
    fireEvent.click(send);
    fireEvent.click(within(await screen.findByRole("dialog", { name: W.ask })).getByRole("button", { name: W.no }));
    await waitFor(() => expect(send).not.toHaveAttribute("aria-busy", "true"));
    expect(forward).not.toHaveBeenCalled();
    fireEvent.click(send);
    fireEvent.click(await screen.findByRole("button", { name: W.yes }));
    await waitFor(() => expect(forward).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(confirm).not.toHaveBeenCalled();
    expect(await screen.findByText(/Copied/)).toBeInTheDocument();
  });

  it("closes by itself when the save that was running settles the question", async () => {
    let release;
    const base = server();
    const rpc = vi.fn(async (name, args) => {
      if (args.p_action === "save") await new Promise(resolve => { release = resolve; });
      return base(name, args);
    });
    const { onClose } = compass({ planAccess: access(rpc) });
    type("Night shift wants notice");
    click(W.name);
    fireEvent.change(screen.getByRole("textbox", { name: W.planName }), { target: { value: "Shifts" } });
    await waitFor(() => expect(cardSave()).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(cardSave());
    await waitFor(() => expect(release).toBeTypeOf("function"));
    click(W.back);
    click(W.closeCompass);
    expect(screen.getByRole("dialog", { name: "Discard unsaved changes to “Shifts”?" })).toBeVisible();
    await act(async () => { release(); });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});

describe("saving from a question page", () => {
  it.each(["en", "es"])("names the way to save on every question until the plan is saved (%s)", async lang => {
    const c = words[lang];
    compass({ lang, planAccess: access(server({ plans: [{ id: "old", title: "Older plan", revision: 1, tasks: [] }] })) });
    await screen.findByRole("button", { name: lang === "en" ? "Resume my plan" : "Retomar mi plan" });
    for (let i = 0; i < 12; i++) {
      expect(button(c.name)).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(button(lang === "en" ? "Come back later" : "Dejar para después"));
    }
    expect(button(c.name)).toBeVisible();
    expect(screen.queryByRole("button", { name: lang === "en" ? "Action plan" : "Plan de acción" })).toBeNull();
  });

  async function openSaved(rpc) {
    const result = compass({ planAccess: access(rpc) });
    fireEvent.click(await screen.findByRole("button", { name: "Resume my plan" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Resume my plan" }), { target: { value: "p" } });
    await waitFor(() => expect(screen.getByRole("textbox", { name: W.planName })).toHaveValue("Shifts"));
    click("Back to my question");
    if (button("Shifts").getAttribute("aria-expanded") === "true") click("Shifts");
    return result;
  }
  const saved = { plans: [{ id: "p", title: "Shifts", revision: 1, tasks: [] }] };

  it("shows Save beside Unsaved changes under the answer, saves in place and keeps focus there", async () => {
    const rpc = server(saved);
    await openSaved(rpc);
    expect(screen.queryByRole("button", { name: W.save })).toBeNull();
    type("Night shift wants notice");
    const save = button(W.save);
    expect(save.closest(".ap-row")).toHaveTextContent(W.unsaved);
    expect(answerBox().closest(".sg-surface")).toContainElement(save);
    save.focus();
    fireEvent.click(save);
    const said = await screen.findByText("Plan saved");
    expect(said).toHaveAttribute("role", "status");
    expect(said).toHaveFocus();
    expect(screen.queryByText(W.unsaved)).toBeNull();
    expect(screen.queryByRole("button", { name: W.save })).toBeNull();
    expect(rpc.mock.calls.at(-1)[1]).toMatchObject({ p_action: "save", p_plan_id: "p", p_revision: 1 });
    expect(answerBox()).toHaveValue("Night shift wants notice");
  });

  it("announces a failed save as an alert under the answer, and saves again from there", async () => {
    const rpc = server(saved);
    await openSaved(rpc);
    type("Night shift wants notice");
    rpc.mockRejectedValueOnce(new Error("offline"));
    const shown = vi.fn();
    HTMLElement.prototype.scrollIntoView = function scrollIntoView() { shown(this.textContent); };
    // Typing on moves nothing; the first unsaved letter shows Save.
    type("Night shift wants notices");
    expect(shown).not.toHaveBeenCalled();
    type("");
    type("Night shift wants notice");
    expect(shown).toHaveBeenCalledTimes(1);
    expect(shown.mock.calls[0][0]).toMatch(/^Unsaved changes/);
    button(W.save).focus();
    click(W.save);
    const failure = await screen.findByRole("alert");
    expect(shown).toHaveBeenCalledWith(expect.stringMatching(/^Not saved yet/));
    delete HTMLElement.prototype.scrollIntoView;
    expect(failure).toHaveTextContent("Not saved yet. What you typed is still here. Save again.");
    expect(answerBox().closest(".sg-surface")).toContainElement(failure);
    expect(button("Shifts")).toHaveAttribute("aria-expanded", "false");
    expect(button(W.save)).toHaveFocus();
    expect(answerBox()).toHaveValue("Night shift wants notice");
    // "Not saved yet" says it; a second line would push the answer off a phone.
    expect(screen.queryByText(W.unsaved)).toBeNull();
    click(W.save);
    await screen.findByText("Plan saved");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens the name field when Save under the answer has no name yet, and says each result once", async () => {
    compass();
    type("Night shift wants notice");
    await waitFor(() => expect(button(W.save)).not.toHaveAttribute("aria-disabled"));
    click(W.save);
    const field = screen.getByRole("textbox", { name: W.planName });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: "Shifts" } });
    fireEvent.click(lineSave());
    expect(await screen.findAllByText("Plan saved")).toHaveLength(1);
    type("Night shift wants more notice");
    fireEvent.click(cardSave());
    await waitFor(() => expect(screen.queryByText(W.unsaved)).toBeNull());
    expect(screen.getAllByText("Plan saved")).toHaveLength(1);
  });

  it("opens the choices on a conflict and takes focus there", async () => {
    const rpc = server(saved);
    await openSaved(rpc);
    type("Night shift wants notice");
    const base = rpc.getMockImplementation();
    rpc.mockImplementation(async (name, args) => args.p_action === "save" ? { error: { code: "PT409" } } : base(name, args));
    button(W.save).focus();
    click(W.save);
    expect(await screen.findByRole("button", { name: "Save as a new plan" })).toBeVisible();
    await waitFor(() => expect(button("Shifts")).toHaveFocus());
    expect(answerBox()).toHaveValue("Night shift wants notice");
  });

  it("keeps the choices when saving a conflicting plan as a new one fails", async () => {
    const rpc = server(saved);
    await openSaved(rpc);
    type("Night shift wants notice");
    const base = rpc.getMockImplementation();
    let failure = { error: { code: "PT409" } };
    rpc.mockImplementation(async (name, args) => args.p_action === "save" ? failure : base(name, args));
    click(W.save);
    const copy = await screen.findByRole("button", { name: "Save as a new plan" });
    await waitFor(() => expect(copy).not.toHaveAttribute("aria-busy", "true"));
    failure = { error: { code: "08006", message: "offline" } };
    fireEvent.click(copy);
    expect(await screen.findByText(/^Not saved yet\. What you typed is still here/)).toBeVisible();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(button("Save as a new plan")).toBeVisible();
    expect(answerBox()).toHaveValue("Night shift wants notice");
  });

  it("moves focus into the card it opens, and back to the row when it closes", async () => {
    compass({ planAccess: access(server({ plans: [{ id: "old", title: "Older plan", revision: 1, tasks: [] }] })) });
    await screen.findByRole("button", { name: "Resume my plan" });
    click(W.name);
    expect(screen.getByRole("textbox", { name: W.planName })).toHaveFocus();
    click(W.name);
    expect(button(W.name)).toHaveFocus();
    click("Resume my plan");
    expect(screen.getByRole("combobox", { name: "Resume my plan" })).toHaveFocus();
  });
});

describe("a save the database refuses", () => {
  it.each(["en", "es"])("says so under the answer, lets the Steward copy the text and still asks before closing (%s)", async lang => {
    const rpc = server();
    const base = rpc.getMockImplementation();
    rpc.mockImplementation(async (name, args) => args.p_action === "save" ? { error: { code: "42501", message: "active committee worker access required" } } : base(name, args));
    const { onClose } = compass({ lang, planAccess: access(rpc) });
    const c = words[lang];
    const saveButtons = () => screen.getAllByRole("button", { name: c.save });
    type("Night shift wants notice");
    await waitFor(() => expect(saveButtons()[0]).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(saveButtons()[0]);
    fireEvent.change(screen.getByRole("textbox", { name: lang === "en" ? W.planName : "Nombre privado del plan" }), { target: { value: "Shifts" } });
    fireEvent.click(saveButtons().at(-1));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(lang === "en" ? /^Not saved\. We couldn’t confirm that you can save plans as a committee member/ : /^No se guardó\. No pudimos confirmar que puedas guardar planes como miembro del comité/);
    expect(answerBox().closest(".sg-surface")).toContainElement(alert);
    expect(answerBox()).toHaveValue("Night shift wants notice");
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { clipboard: { writeText } }));
    const copy = () => fireEvent.click(button(lang === "en" ? "Copy my text" : "Copiar mi texto"));
    copy();
    expect(await screen.findByText(lang === "en" ? "Text copied" : "Texto copiado")).toBeVisible();
    // Those words are copied, newer ones are not.
    const copied = answerBox().value;
    type(copied + "!");
    expect(screen.queryByText(lang === "en" ? "Text copied" : "Texto copiado")).toBeNull();
    type(copied);
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Shifts\n\n[^]+Night shift wants notice$/));
    writeText.mockRejectedValueOnce(new Error("blocked"));
    copy();
    expect(await screen.findByText(lang === "en" ? /^Couldn’t copy\./ : /^No se pudo copiar\./)).toBeVisible();
    vi.unstubAllGlobals();
    fireEvent.click(document.querySelector(".action-planner button"));
    fireEvent.click([...document.querySelectorAll(".assistant__tools button")].at(-1));
    expect(screen.getAllByRole("dialog").some(node => /Shifts/.test(node.textContent))).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("reading the plan", () => {
  it.each(["en", "es"])("says in one line when every question is answered, and not before (%s)", lang => {
    compass({ lang });
    const next = () => fireEvent.click(document.querySelector(".ap-next"));
    for (let i = 0; i < 13; i++) { type(`Answer ${i}`); if (i < 12) next(); }
    fireEvent.click(screen.getAllByRole("button", { name: lang === "en" ? "View plan" : "Ver plan" })[0]);
    expect(screen.queryByText(words[lang].finished)).toBeNull();
    fireEvent.click(document.querySelectorAll(".ap-line")[12]);
    next();
    expect(screen.getByText(words[lang].finished)).toBeVisible();
  });

  it("skips no heading level with a saved plan open", async () => {
    compass({ planAccess: access(server({ plans: [{ id: "p", title: "Shifts", revision: 1, tasks: [] }] })) });
    fireEvent.click(await screen.findByRole("button", { name: "Resume my plan" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Resume my plan" }), { target: { value: "p" } });
    expect(await screen.findByRole("heading", { name: "Linked tasks" })).toBeVisible();
    for (const page of [null, "Back to my question", "Toolkit"]) {
      if (page) click(page);
      const levels = [...document.querySelectorAll(".action-planner :is(h1,h2,h3,h4)")].map(node => Number(node.tagName[1]));
      expect(levels[0]).toBe(1);
      levels.slice(1).forEach((level, i) => expect(level - levels[i]).toBeLessThanOrEqual(1));
    }
  });
});

describe("the planner on Tasks", () => {
  const task = { id: "33333333-3333-4333-8333-333333333333", taskNumber: 1, title: "Listen on nights", description: "", status: "to_do", priority: "medium",
    taskType: "general", chapterId: fallbackData.member.chapterId, assigneeId: fallbackData.member.id, assigneeName: "", workstream: "", createdBy: fallbackData.member.id,
    createdAt: "2026-08-01T09:00:00Z", updatedAt: "2026-08-01T09:00:00Z", orderIndex: 1, progress: 0 };
  function tasks(planAccess) {
    window.history.replaceState({}, "", "/m/tasks");
    return render(<LanguageProvider lang="en"><TasksView data={{ ...structuredClone(fallbackData), tasks: [task] }} onProfile={vi.fn()} onAssistant={vi.fn()}
      onCreateTask={vi.fn()} onUpdateTask={vi.fn()} onDeleteTask={vi.fn()} onSendTaskMessage={vi.fn()} staffAccess
      planAccess={{ scope: "chapter", ...planAccess }} /></LanguageProvider>);
  }

  const openPlanner = async () => { click(W.enter); await waitFor(() => expect(answerBox()).not.toBeNull()); };

  it("asks before leaving Tasks, open or closed, and not between Tasks pages", async () => {
    tasks(access(server()));
    expect(allowWorkspaceNavigation("/m/cases")).toBe(true);
    await openPlanner();
    type("Night shift wants notice");
    expect(allowWorkspaceNavigation("/m/tasks/list")).toBe(true);
    const asks = path => {
      let allowed;
      act(() => { allowed = allowWorkspaceNavigation(path); });
      expect(allowed).toBe(false);
      fireEvent.click(within(screen.getByRole("dialog", { name: W.ask })).getByRole("button", { name: W.no }));
    };
    asks("/m/cases");
    click("Close planner");
    asks("/m/tasks?task=wor-9");
    asks("/m/cases");
    await openPlanner();
    expect(answerBox()).toHaveValue("Night shift wants notice");
  });

  it("asks one question for two open plans and names both", async () => {
    tasks(access(server()));
    await openPlanner();
    type("On Tasks");
    click(W.name);
    fireEvent.change(screen.getByRole("textbox", { name: W.planName }), { target: { value: "Night shifts" } });
    click("Close planner");
    render(<LanguageProvider lang="en"><Assistant hat="steward" staffScope="chapter" onClose={vi.fn()} planAccess={access(server())} /></LanguageProvider>);
    fireEvent.click(document.querySelector(".assistant__tools button"));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Union Ground Guide" })).getByRole("button", { name: W.enter }));
    type("in the Guide");
    let leaving;
    act(() => { leaving = agreeToSignOut(); });
    const questions = screen.getAllByRole("dialog").filter(node => /Discard/.test(node.textContent));
    expect(questions).toHaveLength(1);
    expect(questions[0]).toHaveAccessibleName("Discard unsaved changes to “Night shifts” and your new plan?");
    fireEvent.click(within(questions[0]).getByRole("button", { name: W.yes }));
    expect(await leaving).toBe(true);
  });

  // The first question names the Compass plan only, so a yes covers no other.
  it("still asks about the plan on Tasks when forwarding an answer from Compass moves away", async () => {
    tasks(access(server()));
    await openPlanner();
    type("On Tasks");
    click(W.name);
    fireEvent.change(screen.getByRole("textbox", { name: W.planName }), { target: { value: "Night shifts" } });
    click("Close planner");
    const moved = vi.fn();
    const forward = vi.fn(async () => { await Promise.resolve(); if (allowWorkspaceNavigation("/m/messages", { retry: moved })) moved(); });
    const messages = [{ id: "11111111-1111-4111-8111-111111111111", role: "assistant", body: "Article 9 sets the deadline.", sources: [] }];
    render(<LanguageProvider lang="en"><Assistant hat="steward" staffScope="chapter" onClose={vi.fn()} planAccess={access(server())}
      answerActions={{ forward, forwardTargets: ["message"], pin: vi.fn(), pinnedIds: new Set() }} threads={[{ id: "t", title: "Deadlines", messages }]} /></LanguageProvider>);
    fireEvent.click(document.querySelector(".assistant__tools button"));
    const panel = within(screen.getByRole("dialog", { name: "Union Ground Guide" }));
    fireEvent.click(panel.getByRole("button", { name: W.enter }));
    type("in the Guide");
    fireEvent.click(panel.getByRole("button", { name: W.back }));
    fireEvent.click(panel.getByRole("button", { name: "Forward" }));
    fireEvent.click(document.querySelector(".compass-actions .dialog-primary, .dialog-primary"));
    fireEvent.click(within(await screen.findByRole("dialog", { name: W.ask })).getByRole("button", { name: W.yes }));
    const second = await screen.findByRole("dialog", { name: "Discard unsaved changes to “Night shifts”?" });
    expect(moved).not.toHaveBeenCalled();
    fireEvent.click(within(second).getByRole("button", { name: W.yes }));
    expect(moved).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog", { name: /^Discard/ })).toBeNull();
  });

  it("leaves practice notes without a question", async () => {
    tasks(access(server(), { temporary: true, tasks: [] }));
    await openPlanner();
    type("Practice answer");
    expect(allowWorkspaceNavigation("/m/cases")).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("returns focus to the board control that opened it", async () => {
    tasks(access(server({ plans: [{ id: "p", title: "Shifts", revision: 1, tasks: [task] }] })));
    button(W.enter).focus();
    click(W.enter);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    click("Close planner");
    expect(button(W.enter)).toHaveFocus();
    fireEvent.change(await screen.findByRole("combobox", { name: "Action plan" }), { target: { value: "p" } });
    click("Resume my plan");
    await waitFor(() => expect(document.querySelector(".action-planner h1")).toHaveFocus());
    click("Close planner");
    expect(button("Resume my plan")).toHaveFocus();
  });
});
