// The keeper of typed text (src/lib/keptDrafts.jsx) and the forms on it:
// a menu press brings the words back, a save or a new scope drops them, and
// only a move that ends them asks.
import { StrictMode, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Assistant } from "../src/components/FloatingControls.jsx";
import { EventAuthoringCard } from "../src/components/EventAuthoringCard.jsx";
import { PresidentInvitations } from "../src/components/PresidentInvitations.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { KeptDraftsProvider, useKeeper, useKeptDraft, useKeptEdit, useKeptForm, useKeptNames, useLeaveForms } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { agreeToNavigation, allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { StewardView } from "../src/views/StewardView.jsx";

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, "", "/"); });

const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const answer = name => fireEvent.click(within(question()).getByRole("button", { name }));
function App({ scope = "one", onKeeper = undefined, children }) {
  const keeper = useKeeper(scope);
  onKeeper?.(keeper);
  return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}

function Note({ name = "note", save = async () => {} }) {
  const [text, setText, saved] = useKeptDraft(name, "", { label: () => `“${name}”` });
  return <><textarea aria-label={name} value={text} onChange={event => setText(event.target.value)} />
    <button onClick={async () => { try { await save(text); saved(text); } catch { /* refused: the words stay */ } }}>Save {name}</button></>;
}
const box = (name = "note") => screen.getByRole("textbox", { name });
const type = (value, name) => fireEvent.change(box(name), { target: { value } });
const move = scopeChange => { const retry = vi.fn(); let allowed; act(() => { allowed = allowWorkspaceNavigation("/m/x", { retry, scopeChange }); }); return { allowed, retry }; };

describe.each([["as drawn", false], ["drawn twice (StrictMode)", true]])("the keeper, %s", (_name, strict) => {
  const wrap = node => (strict ? <StrictMode>{node}</StrictMode> : node);
  const page = (content, scope) => wrap(<App scope={scope}>{content}</App>);

  it("brings the words back after the form left, and writes them nowhere else", () => {
    const logs = ["log", "info", "warn", "error", "debug"].map(level => vi.spyOn(console, level));
    const set = vi.spyOn(Storage.prototype, "setItem");
    const { rerender } = render(page(<Note />));
    type("What the manager said");
    rerender(page(<p>Messages</p>));
    expect(move(false).allowed).toBe(true);
    rerender(page(<Note />));
    expect(box()).toHaveValue("What the manager said");
    expect(set).not.toHaveBeenCalled();
    expect(JSON.stringify(logs.map(spy => spy.mock.calls))).not.toContain("manager");
    expect(window.location.href + JSON.stringify(window.history.state)).not.toContain("manager");
  });

  it("discards only the restored forms named in the question, preserving a fresh form and newer changes", () => {
    let keeper;
    const here = () => wrap(<App onKeeper={value => { keeper = value; }}><Note name="one" /><Note name="two" /><Note name="three" /></App>);
    const { rerender } = render(here());
    type("First", "one");
    type("Second", "two");
    rerender(page(<p>Messages</p>));
    rerender(here());
    type("Fresh", "three");
    act(() => keeper.discardRestored());
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “one” and “two”?");
    answer("Cancel");
    expect(box("one")).toHaveValue("First");
    const second = box("two");
    act(() => keeper.discardRestored());
    // A paired update arrives while the dialog isolates the other fields.
    fireEvent.change(second, { target: { value: "Newer" } });
    answer("Discard changes");
    expect(box("one")).toHaveValue("");
    expect(box("two")).toHaveValue("Newer");
    expect(box("three")).toHaveValue("Fresh");
  });

  it("is empty in another scope, on screen or not, and in the first one afterwards", () => {
    const { rerender } = render(page(<Note />));
    type("Private words");
    rerender(page(<Note />, "two"));
    expect(box()).toHaveValue("");
    rerender(page(<Note />));
    expect(box()).toHaveValue("");
    type("Private words");
    rerender(page(<p>Messages</p>));
    rerender(page(<Note />, "two"));
    expect(box()).toHaveValue("");
  });

  it("brings the words over when the same form is drawn anew in one step", () => {
    const { rerender } = render(page(<Note key="one" />));
    type("Two weeks of notice");
    rerender(page(<Note key="two" />));
    expect(box()).toHaveValue("Two weeks of notice");
    expect(move(true).allowed).toBe(false);
  });

  it("does not bring back words that were cleared before the same form was drawn anew in one step", () => {
    const { rerender } = render(page(<Note key="one" />));
    type("Two weeks of notice");
    rerender(page(null));
    rerender(page(<Note key="one" />));
    expect(box()).toHaveValue("Two weeks of notice");
    type("");
    rerender(page(<Note key="two" />));
    expect(box()).toHaveValue("");
    expect(move(true).allowed).toBe(true);
  });

  it("opens a form that shows only on request when another page with it is replaced in one step", () => {
    function OnRequest() {
      const [open, setOpen] = useState(useKeptNames("note").length > 0);
      return open ? <Note /> : <button onClick={() => setOpen(true)}>Edit</button>;
    }
    const { rerender } = render(page(<OnRequest key="one" />));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    type("A new intro");
    rerender(page(<OnRequest key="two" />));
    expect(box()).toHaveValue("A new intro");
    type("");
    rerender(page(<OnRequest key="three" />));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps each record's words apart", () => {
    const { rerender } = render(page(<Note name="case 1" />));
    type("For case one", "case 1");
    rerender(page(<Note name="case 2" />));
    expect(box("case 2")).toHaveValue("");
    rerender(page(<Note name="case 1" />));
    expect(box("case 1")).toHaveValue("For case one");
  });

  it("asks once, by every name, before a change of scope, and nothing when all is saved or cleared", async () => {
    const both = <><Note name="first" /><Note name="second" /></>;
    render(page(both));
    expect(move(true).allowed).toBe(true);
    type("a", "first"); type("b", "second");
    const { allowed, retry } = move(true);
    expect(allowed).toBe(false);
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “first” and “second”?");
    answer("Cancel");
    expect(retry).not.toHaveBeenCalled();
    expect(box("first")).toHaveValue("a");
    const again = move(true);
    answer("Discard changes");
    expect(again.retry).toHaveBeenCalledTimes(1);
    type("", "first");
    fireEvent.click(screen.getByRole("button", { name: "Save second" }));
    await waitFor(() => expect(box("second")).toHaveValue(""));
    expect(move(true).allowed).toBe(true);
  });

  it("asks once for a window with two forms, and a yes holds although the window closes with the words in it", () => {
    const closed = vi.fn();
    function Window() {
      const leaveForms = useLeaveForms();
      return <><Note name="case:1:note" /><Note name="case:1:report" /><button onClick={() => leaveForms("case:1:", closed)}>Close</button></>;
    }
    const view = open => page(open ? <Window /> : <Note name="case:2:note" />);
    const { rerender } = render(view(true));
    const close = () => fireEvent.click(screen.getByRole("button", { name: "Close" }));
    close();
    expect(closed).toHaveBeenCalledTimes(1);
    rerender(view(false));
    type("Another issue", "case:2:note");
    rerender(view(true));
    type("Note", "case:1:note"); type("Report", "case:1:report");
    close();
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “case:1:note” and “case:1:report”?");
    answer("Cancel");
    expect(closed).toHaveBeenCalledTimes(1);
    expect(box("case:1:note")).toHaveValue("Note");
    close();
    answer("Discard changes");
    expect(closed).toHaveBeenCalledTimes(2);
    rerender(view(false));
    expect(box("case:2:note")).toHaveValue("Another issue");
    rerender(view(true));
    expect(box("case:1:note")).toHaveValue("");
    expect(box("case:1:report")).toHaveValue("");
    // The same words typed again are new words.
    type("Note", "case:1:note");
    rerender(view(false));
    rerender(view(true));
    expect(box("case:1:note")).toHaveValue("Note");
  });

  it("counts the same words again when they are typed anew into a form that stayed open after a yes", async () => {
    function Panel() {
      const leaveForms = useLeaveForms();
      return <><Note name="note" /><button onClick={() => leaveForms("note", () => {})}>Close</button></>;
    }
    render(page(<Panel />));
    type("Same words");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    answer("Discard changes");
    expect(move(true).allowed).toBe(true);
    type("");
    type("Same words");
    expect(move(true).allowed).toBe(false);
  });

  it("still asks about another form when closing a window moves to another campaign", () => {
    const moved = vi.fn();
    function Window() {
      const leaveForms = useLeaveForms();
      const go = () => { if (allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: moved })) moved(); };
      return <><Note name="case:1:note" /><Note name="event" /><button onClick={() => leaveForms("case:1:", go)}>Close</button></>;
    }
    render(page(<Window />));
    type("Note", "case:1:note"); type("Rally", "event");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “case:1:note”?");
    answer("Discard changes");
    expect(moved).not.toHaveBeenCalled();
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “event”?");
    answer("Discard changes");
    expect(moved).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["that cannot say what is typed", () => { throw new Error("no fields"); }],
    ["whose words cannot be compared", () => { const loop = {}; loop.self = loop; return loop; }],
  ])("sends the save of a form %s", async (_what, read) => {
    const work = vi.fn(async () => "stored");
    const answered = vi.fn();
    function Odd() {
      const { save } = useKeptForm("odd", { read, restore: () => {}, label: () => "it", reset: () => {} });
      return <button onClick={() => { void save(work).then(answered); }}>Send</button>;
    }
    render(page(<Odd />));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(answered).toHaveBeenCalledWith("stored"));
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("lets the browser ask before a reload only while something is unsaved", () => {
    const { rerender } = render(page(<Note />));
    const reload = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    expect(reload()).toBe(false);
    type("Words");
    expect(reload()).toBe(true);
    rerender(page(<p>Messages</p>));
    expect(reload()).toBe(true);
  });

  it("forgets words that were saved after the person left, also when they came back first", async () => {
    for (const back of [false, true]) {
      const sent = later();
      const { rerender, unmount } = render(page(<Note save={() => sent.promise} />));
      type("Sent words");
      fireEvent.click(screen.getByRole("button", { name: "Save note" }));
      rerender(page(<p>Messages</p>));
      if (back) { rerender(page(<Note />)); expect(box()).toHaveValue("Sent words"); }
      await act(async () => { sent.done(); });
      if (!back) rerender(page(<Note />));
      expect(box()).toHaveValue("");
      unmount();
    }
  });

  it("keeps newer words when an older text is saved, and every word when the save is refused", async () => {
    const sent = later(), refused = later();
    const { rerender } = render(page(<Note save={() => sent.promise} />));
    type("Old");
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    rerender(page(<p>Messages</p>));
    rerender(page(<Note save={() => refused.promise} />));
    type("Old and new");
    await act(async () => { sent.done(); });
    expect(box()).toHaveValue("Old and new");
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    rerender(page(<p>Messages</p>));
    await act(async () => { refused.fail(new Error("refused")); });
    rerender(page(<Note />));
    expect(box()).toHaveValue("Old and new");
  });
});

// Deleted or archived: nothing typed about it is left, whatever a save before did.
describe("a record that was deleted, and one that was saved,", () => {
  let save;
  const refused = async () => { throw new Error("refused"); };
  const send = kept => kept.save(() => save()).then(() => kept.forget(), () => {});
  const buttons = kept => <><button onClick={() => send(kept)}>Save</button><button onClick={() => kept.gone()}>Delete</button></>;
  function Edit() {
    const [form, setForm] = useState({ title: "Old" });
    const kept = useKeptEdit("x:1", form, setForm, () => "x");
    return <><textarea aria-label="note" value={form.title} onChange={event => setForm({ title: event.target.value })} />{buttons(kept)}</>;
  }
  function Plain() {
    const [text, setText] = useState("Old");
    const kept = useKeptForm("x:2", { read: () => (text === "Old" ? null : text), restore: setText, label: () => "x", reset: () => setText("Old") });
    return <><textarea aria-label="note" value={text} onChange={event => setText(event.target.value)} />{buttons(kept)}</>;
  }
  const press = name => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
  it.each([["an edit", Edit, false], ["an edit whose save was refused before", Edit, true], ["a plain form", Plain, false], ["a plain form whose save was refused before", Plain, true]])("%s leaves nothing to ask about", async (_name, Form, first) => {
    save = refused;
    const { rerender } = render(<App><Form /></App>);
    type("Mine");
    if (first) await press("Save");
    type("Mine, longer");
    await press("Delete");
    expect(move(true).allowed).toBe(true);
    rerender(<App><p>Messages</p></App>);
    expect(move(true).allowed).toBe(true);
    rerender(<App><Form /></App>);
    expect(box()).toHaveValue("Old");
  });

  it.each([["an edit", Edit], ["a plain form", Plain]])("while %s saved after a refusal keeps what was typed since", async (_name, Form) => {
    save = refused;
    const { rerender } = render(<App><Form /></App>);
    type("Mine");
    await press("Save");
    type("Mine, longer");
    const sent = later();
    save = () => sent.promise;
    await press("Save");
    type("Mine, longer still");
    await act(async () => { sent.done(); });
    expect(move(true).allowed).toBe(false);
    answer("Cancel");
    rerender(<App><p>Messages</p></App>);
    rerender(<App><Form /></App>);
    expect(box()).toHaveValue("Mine, longer still");
  });
});

it("discarding a restored edit returns to the record read since, not the blank loading form", () => {
  let keeper;
  function Edit({ saved }) {
    const [form, setForm] = useState({ title: "" });
    useKeptEdit("saved", form, setForm, () => "the meeting", { saved });
    return <input aria-label="note" value={form.title} onChange={event => setForm({ title: event.target.value })} />;
  }
  const page = title => <App onKeeper={value => { keeper = value; }}><Edit saved={{ title }} /></App>;
  const { rerender } = render(page("Old"));
  type("Mine");
  rerender(<App><p>Messages</p></App>);
  rerender(page("New"));
  expect(box()).toHaveValue("Mine");
  act(() => keeper.discardRestored());
  answer("Discard changes");
  expect(box()).toHaveValue("New");
  expect(move(true).allowed).toBe(true);
});

describe("Meetings", () => {
  const events = ["Night shift meeting", "Bargaining update"].map((title, i) => ({ id: `e${i}`, title, startsAt: "2099-11-18T18:00:00Z", location: "Hall", summary: "Plan.", checkInCode: "SG-TAMAR", agenda: "" }));
  const view = (api, props) => <App><EventAuthoringCard events={events} api={api} onNotice={vi.fn()} reload={vi.fn()} chapterName="Tamarack campaign" {...props} /></App>;
  const away = <App><p>Messages</p></App>;
  const title = () => screen.queryByRole("textbox", { name: /^Title/ });
  const newEvent = () => fireEvent.click(screen.getByRole("button", { name: "New meeting" }));
  const edit = i => fireEvent.click(screen.getAllByText("Edit", { selector: "button" })[i]);

  it("closes an untouched form at once, and asks before Cancel or another form drops words", async () => {
    render(view({}));
    newEvent();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(question()).toBeNull();
    expect(title()).toBeNull();
    newEvent();
    fireEvent.change(title(), { target: { value: "Rally" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Rally”?");
    answer("Cancel");
    expect(title()).toHaveValue("Rally");
    edit(1);
    answer("Discard changes");
    expect(title()).toHaveValue("Bargaining update");
    edit(0);
    expect(question()).toBeNull();
    newEvent();
    fireEvent.change(title(), { target: { value: "Rally" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    answer("Discard changes");
    await act(async () => {}); // the agreed move has ended
    newEvent();
    fireEvent.change(title(), { target: { value: "Rally" } });
    expect(move(true).allowed).toBe(false);
  });

  it("brings an edit back with the event and its saved text, so undoing it asks nothing", () => {
    const { rerender } = render(view({}));
    edit(0);
    fireEvent.change(title(), { target: { value: "Night shift rally" } });
    rerender(away);
    rerender(view({}));
    expect(title()).toHaveValue("Night shift rally");
    fireEvent.change(title(), { target: { value: "Night shift meeting" } });
    expect(move(true).allowed).toBe(true);
  });

  // A page, or the other site view, that has the same form and takes the place of this one at once.
  it("brings the words over when another page with the same form replaces this one in one step", () => {
    const at = place => <App><EventAuthoringCard key={place} events={events} api={{}} onNotice={vi.fn()} reload={vi.fn()} chapterName="Tamarack campaign" /></App>;
    const { rerender } = render(at("desk"));
    newEvent();
    fireEvent.change(title(), { target: { value: "Rally" } });
    rerender(at("admin"));
    expect(title()).toHaveValue("Rally");
    expect(move(true).allowed).toBe(false);
  });

  it("names the event, not a new one, in the question about an edit whose title was emptied", () => {
    render(view({}));
    const named = events[0].title;
    edit(0);
    fireEvent.change(title(), { target: { value: "" } });
    move(true);
    expect(question()).toHaveAccessibleName(`Discard unsaved changes to “${named}”?`);
  });

  it("asks nothing before the other site view, but a panel outside the keeper still may", () => {
    render(view({}));
    edit(0);
    fireEvent.change(title(), { target: { value: "Rally" } });
    const asked = vi.fn();
    window.addEventListener("sg:before-navigate", asked);
    let allowed;
    act(() => { allowed = allowWorkspaceNavigation("/m/x", { scopeChange: true, keepsForms: true }); });
    window.removeEventListener("sg:before-navigate", asked);
    expect(allowed).toBe(true);
    expect(asked.mock.calls[0][0].detail.scopeChange).toBe(true);
    expect(move(true).allowed).toBe(false);
  });

  it("empties a form that stays on screen for another hat or campaign", () => {
    const page = scope => <App scope={scope}><EventAuthoringCard events={events} api={{}} onNotice={vi.fn()} reload={vi.fn()} chapterName="Tamarack campaign" /></App>;
    const { rerender } = render(page("steward"));
    newEvent();
    fireEvent.change(title(), { target: { value: "Rally" } });
    rerender(page("advisor"));
    expect(title()).toBeNull();
    newEvent();
    expect(title()).toHaveValue("");
    rerender(page("steward"));
    expect(document.body.innerHTML).not.toContain("Rally");
  });

  it("brings an agenda and a reason for cancelling back, and names them", () => {
    const { rerender } = render(view({ setEventAgenda: vi.fn() }));
    fireEvent.click(screen.getAllByText("Add agenda", { selector: "button" })[0]);
    fireEvent.change(document.querySelector("textarea"), { target: { value: "1. Overtime" } });
    rerender(away);
    move(true);
    expect(question()).toHaveAccessibleName("Discard unsaved changes to your agenda?");
    answer("Cancel");
    rerender(view({ setEventAgenda: vi.fn() }));
    expect(document.querySelector("textarea")).toHaveValue("1. Overtime");
  });

  const chapter = () => { let moved; act(() => { moved = agreeToNavigation("/m/organize", { scopeChange: true, waitsForSaves: true }); }); return moved; };
  const draftButton = () => screen.findByRole("button", { name: "Save as staff-only draft" });
  const draftApi = saveEventDraft => ({ saveEventDraft, listEventDrafts: async () => [], archiveEventDraft: vi.fn(), listArchivedEventDrafts: async () => ({ items: [] }), restoreEventDraft: vi.fn() });

  // Only the two saves App fences (New event, staff-only draft) hold the switch.
  it("asks nothing before a campaign switch that waits for the save, but asks about words typed since and before any other move", async () => {
    const write = later();
    render(view(draftApi(() => write.promise)));
    newEvent();
    fireEvent.change(title(), { target: { value: "Rally" } });
    fireEvent.click(await draftButton());
    expect(await chapter()).toBe(true);
    expect(move(true).allowed).toBe(false);
    answer("Cancel");
    fireEvent.change(title(), { target: { value: "Rally at six" } });
    void chapter();
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Rally at six”?");
    answer("Cancel");
    await act(async () => { write.done({ id: "d" }); });
  });

  it("reports waited-for save outcomes through takeWaitedSaves so a refused save stops the chapter switch", async () => {
    let keeper;
    const refusedWrite = later();
    const acceptedWrite = later();
    const saveEventDraft = vi.fn().mockImplementationOnce(() => refusedWrite.promise).mockImplementationOnce(() => acceptedWrite.promise);
    render(<App onKeeper={k => { keeper = k; }}><EventAuthoringCard events={events} api={draftApi(saveEventDraft)} onNotice={vi.fn()} reload={vi.fn()} chapterName="Tamarack campaign" /></App>);
    newEvent();
    fireEvent.change(title(), { target: { value: "Rally" } });
    fireEvent.click(await draftButton());
    expect(await chapter()).toBe(true);
    const waitedRefusal = keeper.takeWaitedSaves();
    expect(waitedRefusal).toHaveLength(1);
    await act(async () => { refusedWrite.fail(Object.assign(new Error("too many event drafts"), { code: "22023" })); });
    expect(await Promise.all(waitedRefusal)).toEqual([false]);
    expect(title()).toHaveValue("Rally");
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Retry succeeds: takeWaitedSaves resolves true so the chapter switch can continue.
    fireEvent.click(await draftButton());
    expect(await chapter()).toBe(true);
    const waitedSuccess = keeper.takeWaitedSaves();
    expect(waitedSuccess).toHaveLength(1);
    await act(async () => { acceptedWrite.done({ id: "d" }); });
    expect(await Promise.all(waitedSuccess)).toEqual([true]);
  });

  it("keeps chapter-clock times when Create meeting turns into an edit across different time zones and a clock change", async () => {
    // Pick a DST-observing chapter zone that differs from the browser zone;
    // 2099-03-07 is standard time (PST UTC-8 / EST UTC-5) and 2099-03-09 is
    // after the US spring-forward clock change on 2099-03-08 (PDT UTC-7 / EDT UTC-4).
    const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const chapterZone = browserZone === "America/Los_Angeles" ? "America/New_York" : "America/Los_Angeles";
    const standardOffset = chapterZone === "America/Los_Angeles" ? 8 : 5;
    const daylightOffset = chapterZone === "America/Los_Angeles" ? 7 : 4;
    const utcIso = (day, hour, minute, offset) => new Date(Date.UTC(2099, 2, day, hour + offset, minute)).toISOString();
    const zoneContext = {
      zones: { released: true, organization: { timeZone: chapterZone }, chapters: [{ chapterId: "a", timeZone: chapterZone }], units: [] },
      ready: true, readFailed: false,
    };
    const createWrite = later();
    const createEvent = vi.fn(() => createWrite.promise);
    const updateEvent = vi.fn(async () => ({ updated: true, version: 2 }));
    render(
      <GroupTimeZonesProvider value={zoneContext}>
        <App><EventAuthoringCard events={events} api={{ createEvent, updateEvent }} onNotice={vi.fn()} reload={vi.fn()} chapterName="West campaign" chapterId="a" /></App>
      </GroupTimeZonesProvider>,
    );
    newEvent();
    fireEvent.change(title(), { target: { value: "Spring rally" } });
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2099-03-07T18:00" } });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2099-03-07T19:00" } });
    fireEvent.change(screen.getByLabelText(/^Location/), { target: { value: "Union hall" } });
    fireEvent.change(screen.getByLabelText(/^Summary/), { target: { value: "Bring notes" } });
    fireEvent.submit(title().closest("form"));
    expect(createEvent).toHaveBeenCalledTimes(1);
    expect(createEvent.mock.calls[0][0].startsAt).toBe(utcIso(7, 18, 0, standardOffset));
    expect(createEvent.mock.calls[0][0].endsAt).toBe(utcIso(7, 19, 0, standardOffset));

    // Edit start & end times across the spring-forward clock change (on the chapter clock)
    // while Create event is still in flight.
    const editedStartIso = utcIso(9, 19, 0, daylightOffset);
    const editedEndIso = utcIso(9, 20, 30, daylightOffset);
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2099-03-09T19:00" } });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2099-03-09T20:30" } });
    await act(async () => { createWrite.done({ id: "spring-rally", created: true }); });

    // Create and edit both show the times entered on the chapter clock
    // and saving updates with the exact chapter-clock instants across the DST boundary.
    expect(screen.queryByLabelText(/^Web name/)).toBeNull();
    expect(screen.getByLabelText(/^Starts/)).toHaveValue("2099-03-09T19:00");
    expect(screen.getByLabelText(/^Ends/)).toHaveValue("2099-03-09T20:30");
    fireEvent.submit(title().closest("form"));
    await waitFor(() => expect(updateEvent).toHaveBeenCalledTimes(1));
    expect(updateEvent.mock.calls[0][0]).toBe("spring-rally");
    expect(updateEvent.mock.calls[0][1].startsAt).toBe(editedStartIso);
    expect(updateEvent.mock.calls[0][1].schedule.startsAt).toBe(editedStartIso);
    expect(updateEvent.mock.calls[0][1].schedule.endsAt).toBe(editedEndIso);

    // Second check: when only Title changes during Create event (times untouched),
    // the converted edit form does not falsely treat the times as rescheduled.
    const createWrite2 = later();
    createEvent.mockImplementationOnce(() => createWrite2.promise);
    newEvent();
    fireEvent.change(title(), { target: { value: "Second rally" } });
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2099-03-07T18:00" } });
    fireEvent.change(screen.getByLabelText(/^Location/), { target: { value: "Union hall" } });
    fireEvent.change(screen.getByLabelText(/^Summary/), { target: { value: "Agenda" } });
    fireEvent.submit(title().closest("form"));
    fireEvent.change(title(), { target: { value: "Second rally updated" } });
    await act(async () => { createWrite2.done({ id: "second-rally", created: true }); });
    expect(screen.getByLabelText(/^Starts/)).toHaveValue("2099-03-07T18:00");
    fireEvent.submit(title().closest("form"));
    await waitFor(() => expect(updateEvent).toHaveBeenCalledTimes(2));
    expect(updateEvent.mock.calls[1][1].startsAt).toBeNull();
    expect(updateEvent.mock.calls[1][1].schedule).toBeNull();
    expect(updateEvent.mock.calls[1][1].title).toBe("Second rally updated");
  });

  it("keeps the cursor through creation and reload, and refuses a skipped chapter hour before updating", async () => {
    const create = later();
    const api = { createEvent: vi.fn(() => create.promise), updateEvent: vi.fn(async () => ({ updated: true })) };
    const zones = { released: true, organization: { timeZone: "Europe/Berlin" }, chapters: [{ chapterId: "a", timeZone: "America/Los_Angeles" }], units: [] };
    const desk = rows => <GroupTimeZonesProvider value={{ zones, ready: true }}>{view(api, { events: rows, chapterId: "a" })}</GroupTimeZonesProvider>;
    const { rerender } = render(desk(events));
    newEvent();
    fireEvent.change(title(), { target: { value: "Spring rally" } });
    const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    change(/^Starts/, "2099-03-07T18:00");
    change(/^Location/, "Union hall");
    change(/^Summary/, "Agenda");
    fireEvent.submit(title().closest("form"));
    change(/^Starts/, "2099-03-08T02:30");
    const summary = screen.getByLabelText(/^Summary/);
    summary.focus();
    change(/^Summary/, "More agenda");
    summary.setSelectionRange(3, 3);
    await act(async () => { create.done({ id: "spring-rally" }); });
    expect(summary).toHaveFocus();
    rerender(desk([...events, { ...events[0], id: "spring-rally", version: 4 }]));
    expect(summary).toHaveFocus();
    expect(summary.selectionStart).toBe(3);
    expect(screen.getByLabelText(/^Starts/)).toHaveValue("2099-03-08T02:30");
    fireEvent.submit(title().closest("form"));
    expect(screen.getByLabelText(/^Starts/)).toHaveFocus();
    expect(screen.getByLabelText(/^Starts/)).toHaveAttribute("aria-invalid", "true");
    expect(api.updateEvent).not.toHaveBeenCalled();
    change(/^Starts/, "2099-03-08T03:30");
    fireEvent.submit(title().closest("form"));
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledWith("spring-rally", expect.objectContaining({
      startsAt: "2099-03-08T10:30:00.000Z", summary: "More agenda", expectedVersion: 4,
    })));
  });

  it("narrows the saved audience and reverts the schedule when newer words follow an RSVP switch", async () => {
    const switched = later();
    const api = { updateEvent: vi.fn(async () => ({ version: 2 })), setEventRsvpOpen: vi.fn(() => switched.promise) };
    render(view(api, { events: [{ ...events[0], version: 1, checkInCode: "" }] }));
    edit(0);
    const agency = screen.getByRole("checkbox", { name: "Share with every campaign in this agency" });
    const start = screen.getByLabelText(/^Starts/);
    const savedStart = start.value;
    const code = screen.getByLabelText(/^Check-in code/);
    fireEvent.click(agency);
    fireEvent.change(start, { target: { value: "2099-11-20T12:00" } });
    fireEvent.change(code, { target: { value: "SG-TAMAR" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Collect RSVPs" }));
    fireEvent.submit(title().closest("form"));
    await waitFor(() => expect(api.setEventRsvpOpen).toHaveBeenCalledWith("e0", false, 2));
    expect(api.updateEvent).toHaveBeenCalledWith("e0", expect.objectContaining({ expectedVersion: 1, isPublic: true }));
    fireEvent.click(agency);
    fireEvent.change(start, { target: { value: savedStart } });
    fireEvent.change(code, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/^Summary/), { target: { value: "For this campaign only" } });
    await act(async () => { switched.done({ version: 3 }); });
    fireEvent.submit(title().closest("form"));
    await waitFor(() => expect(title()).toBeNull());
    expect(api.updateEvent).toHaveBeenLastCalledWith("e0", expect.objectContaining({
      expectedVersion: 3, summary: "For this campaign only", isPublic: false,
      startsAt: new Date(events[0].startsAt).toISOString(), removeCheckInCode: true,
    }));
    expect(api.setEventRsvpOpen).toHaveBeenCalledTimes(1);
  });

  it("compares against the saved organization audience and times even when the RSVP step fails", async () => {
    const switched = later();
    const api = {
      updateEvent: vi.fn(async () => ({ version: 2 })),
      setEventRsvpOpen: vi.fn().mockReturnValueOnce(switched.promise).mockResolvedValue({ version: 3 }),
    };
    render(view(api));
    edit(0);
    const all = screen.getByLabelText("Share with the whole organization");
    fireEvent.click(all);
    fireEvent.click(screen.getByRole("button", { name: "Yes, share with the whole organization" }));
    fireEvent.change(screen.getByLabelText(/^Starts/), { target: { value: "2099-11-20T12:00" } });
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "2099-11-20T14:00" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Collect RSVPs" }));
    fireEvent.submit(title().closest("form"));
    await waitFor(() => expect(api.setEventRsvpOpen).toHaveBeenCalledTimes(1));
    fireEvent.click(all);
    fireEvent.change(screen.getByLabelText(/^Ends/), { target: { value: "" } });
    await act(async () => { switched.fail(new Error("refused")); });
    fireEvent.submit(title().closest("form"));
    await waitFor(() => expect(title()).toBeNull());
    expect(api.updateEvent).toHaveBeenLastCalledWith("e0", expect.objectContaining({
      expectedVersion: 2, isPublicAcrossAgencies: false, isPublic: null,
      startsAt: null, eventModelRequired: true,
      schedule: expect.objectContaining({ startsAt: "2099-11-20T17:00:00.000Z", endsAt: null }),
    }));
  });

  it("asks before a campaign switch that does not wait for the edit being saved", async () => {
    const write = later();
    render(view({ updateEvent: () => write.promise }));
    edit(0);
    fireEvent.change(title(), { target: { value: "Night shift rally" } });
    fireEvent.submit(title().closest("form"));
    void chapter();
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Night shift rally”?");
    answer("Cancel");
    await act(async () => { write.done({ updated: true }); });
  });

  it("shows Save busy when the form comes back while its save still runs, and sends nothing twice", async () => {
    for (const saved of [true, false]) {
      const write = later();
      const send = vi.fn(() => write.promise);
      const api = draftApi(send);
      const { rerender, unmount } = render(view(api));
      newEvent();
      fireEvent.change(title(), { target: { value: "Rally" } });
      fireEvent.click(await draftButton());
      rerender(away);
      rerender(view(api));
      expect(title()).toHaveValue("Rally");
      expect(await draftButton()).toHaveAttribute("aria-busy", "true");
      fireEvent.click(await draftButton());
      expect(send).toHaveBeenCalledTimes(1);
      await act(async () => { if (saved) write.done({ id: "d" }); else write.fail(new Error("offline")); });
      if (saved) await waitFor(() => expect(title()).toBeNull());
      else {
        expect(title()).toHaveValue("Rally");
        await waitFor(async () => expect(await draftButton()).not.toHaveAttribute("aria-busy", "true"));
        fireEvent.click(await draftButton());
        expect(send).toHaveBeenCalledTimes(2);
        await act(async () => {});
      }
      unmount();
    }
  });

  it("forgets an edit saved after the person left and keeps one that was refused", async () => {
    for (const saved of [true, false]) {
      const write = later();
      const api = { updateEvent: vi.fn(() => write.promise) };
      const reload = vi.fn();
      const { rerender, unmount } = render(view(api, { reload }));
      edit(0);
      fireEvent.change(title(), { target: { value: "Night shift rally" } });
      fireEvent.submit(title().closest("form"));
      await waitFor(() => expect(api.updateEvent).toHaveBeenCalledTimes(1));
      rerender(away);
      await act(async () => { if (saved) write.done({ updated: true }); else write.fail(Object.assign(new Error("no"), { code: "42501" })); });
      rerender(view(api));
      if (saved) expect(title()).toBeNull(); else expect(title()).toHaveValue("Night shift rally");
      unmount();
    }
  });
  it("reads the list again for an event that was saved after the person left and came back", async () => {
    const write = later();
    const api = { updateEvent: vi.fn(() => write.promise) };
    const reload = vi.fn();
    const { rerender } = render(view(api, { reload }));
    edit(0);
    fireEvent.change(title(), { target: { value: "Night shift rally" } });
    fireEvent.submit(title().closest("form"));
    await waitFor(() => expect(api.updateEvent).toHaveBeenCalledTimes(1));
    rerender(away);
    rerender(view(api, { reload }));
    expect(reload).not.toHaveBeenCalled();
    await act(async () => { write.done({ updated: true }); });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(title()).toBeNull();
  });
});

describe("Invite people", () => {
  const chapters = [{ id: "a", name: "Alder Chapter" }];
  const page = (api, shown = true) => <App><main>{shown ? <PresidentInvitations api={api} /> : <p>Messages</p>}</main></App>;
  const name = () => screen.findByRole("textbox", { name: "Full name" });
  it("keeps starting access and a unit before the Advisor types a name or email", async () => {
    const api = { load: async () => ({ chapter: chapters[0], chapters, items: [] }), listUnits: async () => [{ id: "u", name: "Garage", chapterId: "a" }] };
    const invite = <App><PresidentInvitations mode="advisor" api={api} /></App>;
    const { rerender } = render(invite);
    const role = () => screen.findByLabelText("Starting access");
    fireEvent.change(await role(), { target: { value: "steward" } });
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: "u" } });
    rerender(page(api, false));
    rerender(invite);
    expect(await role()).toHaveValue("steward");
    expect(screen.getByLabelText("Unit")).toHaveValue("u");
    fireEvent.change(await role(), { target: { value: "" } });
    expect(move(true).allowed).toBe(true);
  });
  it("keeps a refused invitation over a menu press and forgets a sent one", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("refused")).mockResolvedValue({});
    const api = { load: async () => ({ chapter: chapters[0], chapters, items: [] }), inviteMember: send };
    const { rerender } = render(page(api));
    fireEvent.change(await name(), { target: { value: "Casey Rivera" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: "casey@example.test" } });
    const submit = async count => { fireEvent.submit((await name()).closest("form")); await waitFor(() => expect(send).toHaveBeenCalledTimes(count)); await act(async () => {}); };
    await submit(1);
    rerender(page(api, false));
    rerender(page(api));
    expect(await name()).toHaveValue("Casey Rivera");
    expect(screen.getByRole("textbox", { name: "Email address" })).toHaveValue("casey@example.test");
    await submit(2);
    rerender(page(api, false));
    expect(move(true).allowed).toBe(true);
    rerender(page(api));
    expect(await name()).toHaveValue("");
  });
  it("shows Send busy when the page opens again while an invitation is still being sent", async () => {
    const write = later();
    const send = vi.fn(() => write.promise);
    const api = { load: async () => ({ chapter: chapters[0], chapters, items: [] }), inviteMember: send };
    const { rerender } = render(page(api));
    fireEvent.change(await name(), { target: { value: "Casey Rivera" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), { target: { value: "casey@example.test" } });
    fireEvent.submit((await name()).closest("form"));
    rerender(page(api, false));
    rerender(page(api));
    expect(await name()).toHaveValue("Casey Rivera");
    fireEvent.submit((await name()).closest("form"));
    await act(async () => {});
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { write.done({}); });
    await waitFor(async () => expect(await name()).toHaveValue(""));
    expect((await name()).closest("form").querySelector("button[type=submit]")).not.toHaveAttribute("aria-busy", "true");
  });
});

it("a save without a rule of its own forgets the words it sent, not newer ones, and a deleted record everything", async () => {
  let sent;
  function Plain() {
    const [text, setText] = useState("");
    const kept = useKeptForm("plain", { read: () => text || null, restore: setText, label: () => "x", reset: () => setText("") });
    return <><textarea aria-label="note" value={text} onChange={event => setText(event.target.value)} />
      <button onClick={async () => { await kept.save(() => { sent = later(); return sent.promise; }); kept.forget(); }}>Save</button>
      <button onClick={() => kept.forget()}>Delete</button></>;
  }
  const { rerender } = render(<App><Plain /></App>);
  const leave = () => { rerender(<App><p>Messages</p></App>); rerender(<App><Plain /></App>); };
  type("One");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  leave();
  type("One and more");
  await act(async () => { sent.done(); });
  leave();
  expect(box()).toHaveValue("One and more");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  leave();
  await act(async () => { sent.done(); });
  expect(box()).toHaveValue("");
  type("Two");
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  leave();
  expect(box()).toHaveValue("");
});
it("a form on the keeper can be drawn as plain markup", () => {
  expect(renderToStaticMarkup(<App><Note /></App>)).toContain("textarea");
});

describe("Broadcasts", () => {
  const desk = { queue: [], threads: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 0, awaitingReply: 0, broadcasts30d: 0 } };
  const setup = (publish, more) => {
    const api = { ...more, loadDesk: vi.fn(async () => { if (desk.loads) { desk.loads.asked = true; await desk.loads.promise; } return desk; }), listEmailIntakes: vi.fn().mockResolvedValue([]), publish };
    const onNotice = vi.fn();
    const at = (path, scope) => {
      window.history.replaceState({}, "", path);
      return <App scope={scope}><WorkspacePages view="steward" hat="steward" location={path} navigate={vi.fn()}>
        <StewardView data={{ member: { id: "actor-a", initials: "SO", chapterId: "chapter-a" } }} api={api} onNotice={onNotice} /></WorkspacePages></App>;
    };
    return { at, onNotice };
  };
  const form = async () => (await screen.findByRole("button", { name: /^(Publish broadcast|Publishing)/ })).closest("form");
  const write = async () => {
    const { elements } = await form();
    fireEvent.change(elements.title, { target: { value: "Weekly reminder" } });
    fireEvent.change(elements.body, { target: { value: "Polls open at noon." } });
    fireEvent.change(elements.locale, { target: { value: "en" } });
  };
  const send = async () => {
    fireEvent.submit(await form());
    const dialog = await screen.findByTestId("broadcast-publish-confirm");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Publish in English now and write the Spanish version next" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish in English" }));
  };
  const OTHER = "/m/steward/requests", HERE = "/m/steward/broadcasts";
  const leave = async (rerender, at) => { rerender(at(OTHER)); await waitFor(() => expect(screen.queryByRole("button", { name: /^(Publish broadcast|Publishing)/ })).toBeNull()); };

  // The notice may be posted already: a new key would post it twice.
  it("brings the words back with their key after an answer that never came", async () => {
    const publish = vi.fn().mockRejectedValue(Object.assign(new Error("TypeError: Failed to fetch"), { code: "" }));
    const { at, onNotice } = setup(publish);
    const { rerender } = render(at(HERE));
    await write(); await send();
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    await leave(rerender, at);
    rerender(at(HERE));
    expect((await form()).elements.title).toHaveValue("Weekly reminder");
    expect((await form()).elements.body).toHaveValue("Polls open at noon.");
    await send();
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(publish.mock.calls[1][4]).toBe(publish.mock.calls[0][4]);
  });

  it("starts empty once the notice was posted while the committee member was away, back early or not", async () => {
    for (const early of [false, true]) {
      const sent = later();
      const { at } = setup(() => sent.promise);
      const { rerender, unmount } = render(at(HERE));
      await write(); await send();
      rerender(at(OTHER));
      await waitFor(() => expect(screen.queryByRole("button", { name: /^(Publish broadcast|Publishing)/ })).toBeNull());
      if (early) { rerender(at(HERE)); expect((await form()).elements.title).toHaveValue("Weekly reminder"); }
      await act(async () => { sent.done({ broadcastId: "b1" }); });
      if (!early) rerender(at(HERE));
      const { elements } = await form();
      await waitFor(() => expect(elements.title).toHaveValue(""));
      expect(elements.body).toHaveValue("");
      unmount();
    }
  });

  it("empties the composer when it stays on screen for another campaign", async () => {
    const { at } = setup(vi.fn());
    const { rerender } = render(at(HERE));
    await write();
    rerender(at(HERE, "two"));
    expect((await form()).elements.title).toHaveValue("");
    expect((await form()).elements.body).toHaveValue("");
  });

  it("does not bring a posted notice back when the committee member leaves while the list is read again", async () => {
    const { at } = setup(vi.fn().mockResolvedValue({ broadcastId: "b1" }));
    const { rerender } = render(at(HERE));
    await write();
    desk.loads = later();
    await send();
    await waitFor(() => expect(desk.loads.asked).toBe(true));
    await leave(rerender, at);
    desk.loads = null;
    rerender(at(HERE));
    expect((await form()).elements.title).toHaveValue("");
    expect((await form()).elements.body).toHaveValue("");
  });

  it("asks before a saved draft replaces typed words, and not before it replaces another draft", async () => {
    const drafts = ["Picnic", "Meeting moved"].map((title, i) => ({ id: `d${i}`, title, body: "From the event." }));
    const { at } = setup(vi.fn(), { listDrafts: async () => drafts });
    render(at(HERE));
    const use = async i => fireEvent.click((await screen.findAllByRole("button", { name: /Use/ }))[i]);
    await use(0);
    expect((await form()).elements.title).toHaveValue("Picnic");
    await use(1);
    expect(question()).toBeNull();
    expect((await form()).elements.title).toHaveValue("Meeting moved");
    await write();
    await use(0);
    expect(question()).toHaveAccessibleName("Discard unsaved changes to “Weekly reminder”?");
    answer("Cancel");
    expect((await form()).elements.title).toHaveValue("Weekly reminder");
    await use(0);
    answer("Discard changes");
    expect((await form()).elements.title).toHaveValue("Picnic");
    await act(async () => {});
    expect(move(true).allowed).toBe(true);
  });

  it("asks nothing about the published text it left for the translation", async () => {
    const { at, onNotice } = setup(vi.fn().mockResolvedValue({ broadcastId: "b1" }));
    render(at(HERE));
    await write(); await send();
    await waitFor(() => expect(onNotice).toHaveBeenCalledTimes(1));
    expect((await form()).elements.title).toHaveValue("Weekly reminder");
    expect(move(true).allowed).toBe(true);
    fireEvent.change((await form()).elements.title, { target: { value: "Recordatorio" } });
    expect(move(true).allowed).toBe(false);
  });
});

// Each question answers only for what it names (the gate's finding on #15816).
describe("a Compass plan and a kept form together", () => {
  const rpc = async (_name, args) => ({ data: { plans: [], id: args?.p_action === "list" ? null : "p" } });
  const planAccess = { client: async () => ({ rpc }), chapter: "chap", organization: "org", temporary: false };
  const messages = [{ id: "11111111-1111-4111-8111-111111111111", role: "assistant", body: "Article 9 sets the deadline.", sources: [] }];
  const both = async forward => {
    render(<App><Note name="event" /><Assistant hat="steward" staffScope="chapter" onClose={vi.fn()} planAccess={planAccess}
      answerActions={{ forward, forwardTargets: ["message"], pin: vi.fn(), pinnedIds: new Set() }} threads={[{ id: "t", title: "Deadlines", messages }]} /></App>);
    fireEvent.click(document.querySelector(".assistant__tools button"));
    fireEvent.click(screen.getByRole("button", { name: "Plan an action", hidden: true }));
    fireEvent.change(document.querySelector(".action-planner textarea"), { target: { value: "Ask nights" } });
    fireEvent.click(screen.getByRole("button", { name: "Back to Guide", hidden: true }));
    fireEvent.change(document.querySelector("textarea[aria-label=event]"), { target: { value: "Rally" } });
    await act(async () => {});
  };

  it("names both when one move ends both", async () => {
    await both(vi.fn());
    const { retry } = move(true);
    const name = question().getAttribute("aria-label") ?? document.getElementById(question().getAttribute("aria-labelledby")).textContent;
    expect(name).toMatch(/“event”/);
    expect(name).toMatch(/your new plan/);
    answer("Discard changes");
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("still asks about the form after a yes about the plan", async () => {
    const moved = vi.fn();
    const forward = vi.fn(async () => { await Promise.resolve(); if (allowWorkspaceNavigation("/m/messages", { scopeChange: true, retry: moved })) moved(); });
    await both(forward);
    fireEvent.click(screen.getByRole("button", { name: "Forward", hidden: true }));
    fireEvent.click(document.querySelector(".compass-actions .dialog-primary, .dialog-primary"));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(question()).toHaveAccessibleName("Discard unsaved changes to “event”?"));
    expect(moved).not.toHaveBeenCalled();
    answer("Discard changes");
    expect(moved).toHaveBeenCalledTimes(1);
  });
});

// Notes that somebody also writes on their phone: what is saved is known when
// the form is drawn.
function Notes({ saved }) {
  const [text, setText] = useState(saved);
  const [before, setBefore] = useState(null);
  useKeptForm("notes:1", { read: () => (text === saved ? null : text), restore: setText, label: () => "your notes", reset: () => setText(saved), over: saved, changed: setBefore });
  return <><textarea aria-label="Notes" value={text} onChange={event => setText(event.target.value)} />{before !== null && <p>changed since: {before}</p>}<output>{saved}</output></>;
}

describe("words written over a saved text", () => {
  const notes = () => screen.getByLabelText("Notes");
  const at = saved => <App scope="one"><Notes key="n" saved={saved} /></App>;
  const elsewhere = <App scope="one"><p>Messages</p></App>;
  it("come back quietly over the same text, and say so over a newer one, also the second time", () => {
    const { rerender } = render(at("old"));
    fireEvent.change(notes(), { target: { value: "old and more" } });
    rerender(elsewhere); rerender(at("old"));
    expect(notes()).toHaveValue("old and more");
    expect(screen.queryByText(/changed since/)).toBeNull();
    rerender(elsewhere); rerender(at("newer, from the phone"));
    expect(notes()).toHaveValue("old and more");
    expect(screen.getByText("changed since: old")).toBeVisible();
    rerender(elsewhere); rerender(at("newer, from the phone"));
    expect(screen.getByText("changed since: old")).toBeVisible();
  });
  it("count from the first typed word, not from the last read of the page", () => {
    const { rerender } = render(at("old"));
    fireEvent.change(notes(), { target: { value: "old and more" } });
    rerender(at("newer, from the phone")); // the page read it again under the words
    rerender(elsewhere); rerender(at("newer, from the phone"));
    expect(screen.getByText("changed since: old")).toBeVisible();
  });
});
