// UX-UNIONGROUND-WORDS-FOR-A-DELETED-TASK-OR-EVENT-STILL-ASK-20261224: words
// typed about a task or an event that was deleted meanwhile are shown once, to
// copy or discard, and no change of role or chapter asks about them after that.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventAuthoringCard } from "../src/components/EventAuthoringCard.jsx";
import { GoneTaskWords } from "../src/components/KeptGoneWords.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { KeptDraftsProvider, useKeeper, useKeptForm } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { TaskModal } from "../src/views/TaskModal.jsx";
import { TasksView } from "../src/views/TasksView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const stays = {
  en: "Copy your text if you still need it. It stays here until you change role or campaign, sign out or reload the page.",
  es: "Copia tu texto si todavía lo necesitas. Sigue aquí hasta que cambies de rol o de campaña, cierres sesión o recargues la página.",
};
function App({ scope = "one", lang = "en", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const question = () => screen.queryByRole("dialog", { name: /^(Discard unsaved changes to|¿Descartar los cambios) / });
const ask = () => { act(() => { allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return question(); };
const type = (node, value) => fireEvent.change(node, { target: { value } });
const settle = () => act(async () => {});
const writeText = vi.fn(async () => {});
beforeEach(() => { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } }); writeText.mockClear(); writeText.mockImplementation(async () => {}); });
afterEach(() => { cleanup(); clearDeviceParityState(); endMessageDraftSession(); vi.restoreAllMocks(); window.history.replaceState({}, "", "/"); });

const { member } = fallbackData;
const task = { ...fallbackData.tasks[0], id: "task-gone", title: "Call the night shift", description: "One line", createdBy: "creator-1", assigneeId: member.id };
const unavailable = async () => { throw Object.assign(new Error("Task unavailable"), { code: "task_unavailable" }); };

describe("words about a task", () => {
  function Modal() {
    const { lang, t: say } = useLang();
    return <TaskModal task={task} chapterId={member.chapterId} memberId={member.id} onClose={vi.fn()} onUpdate={vi.fn()} onAddComment={vi.fn()} onCreateSubtask={vi.fn()} onAddAttachment={vi.fn()} onSendMessage={vi.fn()} lang={lang} t={say} />;
  }
  const comment = (lang) => screen.queryByPlaceholderText(t(lang, "tasks.commentPlaceholder"));
  // Types a comment in the task window and leaves the page.
  function typeAndLeave(lang = "en") {
    const page = (node, scope) => <App lang={lang} scope={scope}><div key={scope}>{node}</div></App>;
    const view = render(page(<Modal />));
    if (!comment(lang)) fireEvent.click(screen.getByRole("button", { name: t(lang, "kanban.comments") }));
    type(comment(lang), "Rae cannot come on Friday\nAsk Ana");
    view.rerender(page(<p>Messages</p>));
    return { ...view, page };
  }
  const box = (label) => screen.findByRole("group", { name: label });
  const labels = { en: "your comment on “Call the night shift”", es: "tu comentario sobre «Call the night shift»" };

  it.each([
    ["en", "The task for your comment on “Call the night shift” was deleted, or you can no longer open it.", "Copy text", "Copied", "Discard text", "Text discarded."],
    ["es", "La tarea de tu comentario sobre «Call the night shift» se eliminó o ya no puedes abrirla.", "Copiar texto", "Copiado", "Descartar texto", "Texto descartado."],
  ])("shows them on the Tasks page once the task is deleted, to copy or discard, and asks no more (%s)", async (lang, sentence, copy, copied, discard, discarded) => {
    const { rerender, page } = typeAndLeave(lang);
    expect(ask()).not.toBeNull();
    fireEvent.click(within(question()).getAllByRole("button")[0]);
    await waitFor(() => expect(question()).toBeNull());
    const onFindTask = vi.fn(unavailable);
    const tasks = <TasksView data={{ ...fallbackData, tasks: fallbackData.tasks }} staffAccess onFindTask={onFindTask} />;
    rerender(page(tasks));
    const shown = await box(labels[lang]);
    expect(onFindTask).toHaveBeenCalledWith("task-gone");
    expect(within(shown).getByText(`${sentence} ${stays[lang]}`)).toHaveAttribute("aria-live", "polite");
    expect(shown).toHaveTextContent("Rae cannot come on Friday Ask Ana");
    expect(ask()).toBeNull();
    // A menu press keeps them, and still nothing asks.
    rerender(page(<p>Messages</p>));
    expect(ask()).toBeNull();
    rerender(page(tasks));
    await box(labels[lang]);
    fireEvent.click(screen.getByRole("button", { name: copy }));
    expect(await screen.findByText(copied)).toBeVisible();
    expect(writeText).toHaveBeenCalledWith("Rae cannot come on Friday\nAsk Ana");
    fireEvent.click(screen.getByRole("button", { name: discard }));
    expect(screen.queryByRole("group", { name: labels[lang] })).toBeNull();
    expect(screen.getByText(discarded)).toHaveFocus();
    rerender(page(<p>Messages</p>));
    rerender(page(tasks));
    await settle();
    expect(screen.queryByRole("group", { name: labels[lang] })).toBeNull();
  });

  const list = (props) => <GoneTaskWords tasks={[{ id: "other" }]} findTask={unavailable} {...props} />;

  it("says how to copy by hand when the browser refuses", async () => {
    writeText.mockImplementation(async () => { throw new Error("denied"); });
    const { rerender, page } = typeAndLeave();
    rerender(page(list()));
    await box(labels.en);
    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));
    expect(await screen.findByText("Your browser did not allow copying. Select the text and copy it.")).toBeVisible();
    expect(screen.getByText(/Rae cannot come/)).toBeVisible();
  });

  it.each([
    ["is older than the list", async () => task],
    ["could not be read", async () => { throw new TypeError("Failed to fetch"); }],
  ])("shows nothing and still asks while the task %s", async (_what, findTask) => {
    const { rerender, page } = typeAndLeave();
    rerender(page(list({ findTask })));
    await settle();
    expect(screen.queryByRole("group")).toBeNull();
    expect(ask()).not.toBeNull();
  });

  it("waits for the list, and gives the words back to a task that was restored", async () => {
    const { rerender, page } = typeAndLeave();
    const findTask = vi.fn(unavailable);
    rerender(page(list({ tasks: undefined, findTask })));
    await settle();
    expect(findTask).not.toHaveBeenCalled();
    rerender(page(list({ findTask })));
    await box(labels.en);
    rerender(page(list({ tasks: [task], findTask })));
    expect(screen.queryByRole("group")).toBeNull();
    expect(ask()).not.toBeNull();
    fireEvent.click(within(question()).getByRole("button", { name: "Cancel" }));
    rerender(page(<Modal />));
    expect(comment("en")).toHaveValue("Rae cannot come on Friday\nAsk Ana");
  });

  it("shows nothing of them in another chapter or role", async () => {
    const { rerender, page } = typeAndLeave();
    rerender(<App>{list()}</App>);
    await box(labels.en);
    rerender(<App scope="two">{list()}</App>);
    expect(document.body).not.toHaveTextContent("Rae cannot come");
    rerender(page(<p>Messages</p>));
    await settle();
    expect(document.body).not.toHaveTextContent("Rae cannot come");
  });

  it("reads each kind of text, and drops choices without any", async () => {
    const forms = {
      "task:t1:message": { text: "Running late.", assoc: null }, "task:t1:record": { recordLabel: "Letter", recordUrl: "https://example.org/a" }, "task:t2:subtask": "Book the hall",
      "task:t2:checkoff:e1": "Call after six", "task:t2:template": { values: { place: "Hall B", days: ["Mon", "Tue"], same: "x" }, over: { place: "Hall A", days: [], same: "x" } },
      "task-note:t3": { text: "Nobody at the desk", mentions: [] }, "task:t3:checkoff-list": { mode: "split_even", members: ["m1"], stewards: [], manual: {} },
    };
    function Form({ name, value }) { useKeptForm(name, { read: () => value, restore: () => {}, label: () => name, reset: () => {} }); return null; }
    const { rerender } = render(<App>{Object.entries(forms).map(([name, value]) => <Form key={name} name={name} value={value} />)}</App>);
    rerender(<App>{list()}</App>);
    await box("task:t1:message");
    const shown = Object.fromEntries(screen.getAllByRole("group").map((node) => [node.getAttribute("aria-label"), node.querySelector(".kept-gone__text").textContent]));
    expect(shown).toEqual({ "task:t1:message": "Running late.", "task:t1:record": "Letter\nhttps://example.org/a", "task:t2:subtask": "Book the hall", "task:t2:checkoff:e1": "Call after six",
      "task:t2:template": "Hall B\nMon\nTue", "task-note:t3": "Nobody at the desk" });
    expect(ask()).toBeNull();
  });
});

describe("words about an meeting", () => {
  const events = ["Night shift meeting", "Bargaining update"].map((title, index) => ({ id: `e${index}`, title, startsAt: "2099-11-18T18:00:00Z", location: "Hall", summary: "Plan.", checkInCode: "SG-TAMAR", agenda: "" }));
  const card = (lang, list = events, props) => <App lang={lang}><EventAuthoringCard events={list} api={{ setEventAgenda: vi.fn() }} onNotice={vi.fn()} reload={vi.fn()} chapterName="Tamarack campaign" {...props} /></App>;
  const away = (lang) => <App lang={lang}><p>Messages</p></App>;
  const press = (lang, key) => fireEvent.click(screen.getAllByText(t(lang, key), { selector: "button" })[0]);
  const title = (lang) => screen.queryByRole("textbox", { name: new RegExp(`^${t(lang, "admin.fieldTitle")}`) });
  const cases = {
    edit: { open: "admin.editEvent", fill: (lang) => { type(title(lang), "Night shift rally"); type(screen.getByRole("textbox", { name: new RegExp(`^${t(lang, "admin.fieldSummary")}`) }), "Bring signs."); }, text: "Night shift rally\nBring signs.", en: "your changes to “Night shift meeting”", es: "tus cambios en «Night shift meeting»" },
    agenda: { open: "admin.addEventAgenda", fill: () => type(document.querySelector("textarea"), "1. Overtime\n2. Vote"), text: "1. Overtime\n2. Vote", en: "your agenda for “Night shift meeting”", es: "tu agenda para «Night shift meeting»" },
    reason: { open: "admin.cancelEvent", fill: (lang) => type(screen.getByLabelText(new RegExp(`^${t(lang, "admin.eventCancelReason").slice(0, 12).replace(/[¿?()]/g, ".")}`)), "The hall is closed"), text: "The hall is closed", en: "your reason for cancelling “Night shift meeting”", es: "tu motivo para cancelar «Night shift meeting»" },
  };
  const sentence = { en: (label) => `The meeting for ${label} was deleted, or you can no longer open it. ${stays.en}`, es: (label) => `La reunión de ${label} se eliminó o ya no puedes abrirla. ${stays.es}` };

  it.each([["edit", "en"], ["edit", "es"], ["agenda", "en"], ["agenda", "es"], ["reason", "en"], ["reason", "es"]])("shows the %s on the desk once the event is deleted, and asks no more (%s)", async (kind, lang) => {
    const { open, fill, text, [lang]: label } = cases[kind];
    const { rerender } = render(card(lang));
    press(lang, open);
    fill(lang);
    rerender(away(lang));
    expect(ask()).not.toBeNull();
    fireEvent.click(within(question()).getAllByRole("button")[0]);
    await waitFor(() => expect(question()).toBeNull());
    // Nothing is called gone while the list is still being read.
    rerender(card(lang, [], { loading: true }));
    expect(screen.queryByRole("group", { name: label })).toBeNull();
    rerender(card(lang, [events[1]]));
    const shown = await screen.findByRole("group", { name: label });
    expect(within(shown).getByText(sentence[lang](label))).toHaveAttribute("aria-live", "polite");
    expect(shown.querySelector(".kept-gone__text").textContent).toBe(text);
    expect(ask()).toBeNull();
    // The form is free again: a new event starts empty and asks for itself only.
    fireEvent.click(screen.getByRole("button", { name: t(lang, "admin.newEvent") }));
    expect(title(lang)).toHaveValue("");
    type(title(lang), "Rally");
    expect(ask()).toHaveAccessibleName(lang === "en" ? "Discard unsaved changes to “Rally”?" : "¿Descartar los cambios sin guardar de «Rally»?");
    fireEvent.click(within(question()).getAllByRole("button")[0]);
    await waitFor(() => expect(question()).toBeNull());
    fireEvent.click(within(await screen.findByRole("group", { name: label })).getByRole("button", { name: t(lang, "leave.discardText") }));
    expect(screen.queryByRole("group", { name: label })).toBeNull();
    expect(screen.getByText(t(lang, "leave.textDiscarded"))).toHaveFocus();
    expect(title(lang)).toHaveValue("Rally");
  });

  it("shows them at once when the event is deleted while its form is open, and keeps them over a menu press", async () => {
    const { rerender } = render(card("en"));
    press("en", "admin.editEvent");
    cases.edit.fill("en");
    rerender(card("en", [events[1]]));
    await screen.findByRole("group", { name: cases.edit.en });
    expect(title("en")).toBeNull();
    rerender(away("en"));
    expect(ask()).toBeNull();
    rerender(card("en", [events[1]]));
    expect(await screen.findByRole("group", { name: cases.edit.en })).toBeVisible();
    rerender(<App scope="two"><EventAuthoringCard events={[events[1]]} api={{}} onNotice={vi.fn()} reload={vi.fn()} chapterName="Birch campaign" /></App>);
    expect(document.body).not.toHaveTextContent("Night shift rally");
  });

  it("says nothing about an event whose form held no words", async () => {
    const { rerender } = render(card("en"));
    press("en", "admin.editEvent");
    rerender(card("en", [events[1]]));
    await settle();
    expect(screen.queryByRole("group", { name: /Night shift/ })).toBeNull();
    expect(ask()).toBeNull();
  });
});
