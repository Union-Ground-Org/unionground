// The update of a person on a People list stays over a menu press and another
// list (#15831; grader 7, fault 7), and never overwrites somebody else's change.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CoordinatorPeopleWorkspace } from "../src/features/organizerPeople/CoordinatorPeopleWorkspace.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";

afterEach(cleanup);
const stages = [{ id: "contacted", en: "Contacted", es: "Contactado" }, { id: "invited", en: "Invited", es: "Invitado" }];
const lists = ["one", "two"].map(id => ({ id, name: `List ${id}`, chapters: [{ value: "north", label: "North" }], stages }));
const amina = { id: "m1", name: "Amina Reed", chapter: "North", stageId: "contacted", revision: 4, nextStep: "Arrange a meeting", needsFollowUp: false };
const api = more => ({ loadLists: vi.fn(async () => lists), loadPerson: vi.fn(async () => amina), saveCurrent: vi.fn(async () => ({})),
  loadPage: vi.fn(async ({ listId }) => ({ people: listId === "one" ? [amina, { ...amina, id: "m2", name: "Ben Ito" }] : [amina], filterCounts: null, goal: null, nextCursor: null })), ...more });
function App({ scope = "one", lang = "en", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const page = (service, scope) => <App scope={scope}><CoordinatorPeopleWorkspace api={service} scopeKey={scope ?? "one"} /></App>;
const away = scope => <App scope={scope}><p>Messages</p></App>;
const step = () => screen.findByLabelText("Next step");
const update = async (name = "Amina Reed") => fireEvent.click(await screen.findByRole("button", { name: `Update ${name}` }));
const write = async text => { await update(); fireEvent.change(await step(), { target: { value: text } }); fireEvent.click(screen.getByRole("checkbox", { name: "Needs follow-up" })); };
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const ask = () => act(() => { allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); });

it("opens the person again with the update after a menu press, asks before a change of scope and is gone there", async () => {
  const service = api();
  const { rerender } = render(page(service));
  await write("Ask about nights");
  rerender(away());
  ask();
  expect(question()).toHaveAccessibleName("Discard unsaved changes to your update for Amina Reed?");
  fireEvent.click(within(question()).getByRole("button", { name: "Cancel" }));
  rerender(page(service));
  expect(await step()).toHaveValue("Ask about nights");
  expect(screen.getByRole("checkbox", { name: "Needs follow-up" })).toBeChecked();
  rerender(page(service, "two"));
  await update();
  expect(await step()).toHaveValue("Arrange a meeting");
});

// #16383: the contact stays with the unfinished update it belongs to. Thrown
// away with it, the next one is a new contact and is recorded.
it.each([["finished", 1], ["thrown away", 2], ["left with the stored words typed back", 1]])("records a contact again only when the reopened update is %s", async (what, contacts) => {
  let revision = 4, last = null, recorded = 0, keeper = null;
  // The first save is stored and its answer lost; the next one never arrives.
  const losing = ["answer", "request"];
  const saveCurrent = vi.fn(async ({ expectedRevision, requestId, recordContact }) => {
    if (last === requestId) return { ...amina, revision };
    if (revision !== expectedRevision) throw { code: "PT409" };
    const lost = losing.shift();
    if (lost === "request") throw new Error("connection lost");
    if (recordContact) recorded += 1;
    revision += 1; last = requestId;
    if (lost) throw new Error("connection lost");
    return { ...amina, revision };
  });
  const service = api({ saveCurrent });
  const Held = ({ children }) => {
    keeper = useKeeper("one");
    return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
  };
  const shown = <Held><CoordinatorPeopleWorkspace api={service} scopeKey="one" /></Held>;
  const press = async (text) => {
    fireEvent.change(await step(), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
  };
  const { rerender } = render(shown);
  await update();
  await press("Met");
  await screen.findByRole("alert");
  await press("Met today");
  await waitFor(() => expect(losing).toEqual([]));
  await screen.findByRole("alert");
  // Words that match the stored save again are still part of this update (#15889).
  const left = what.startsWith("left") ? "Met" : "Met today";
  fireEvent.change(await step(), { target: { value: left } });
  rerender(<Held><p>Messages</p></Held>);
  rerender(shown);
  expect(await step()).toHaveValue(left);
  if (what === "thrown away") {
    act(() => keeper.discardRestored());
    fireEvent.click(within(question()).getByRole("button", { name: /^Discard/ }));
    await waitFor(() => expect(screen.getByLabelText("Next step")).not.toHaveValue("Met today"));
  }
  await press("Met again on Friday");
  expect(await screen.findByText("Contact recorded.")).toBeTruthy();
  expect(recorded).toBe(contacts);
});

// #16383: a contact sent without any words is an update too while its answer is
// missing. After Reload the record is seen as it is, so once the page was left
// the next contact is a new one.
it.each([
  ["a contact without words lost its answer", 1, 1], ["a contact without words never arrived", 0, 1],
  ["the record was reloaded after two lost answers", 1, 2],
])("records contacts right when %s and the page was left", async (what, before, after) => {
  const reloads = what.startsWith("the record");
  let revision = 4, nextStep = amina.nextStep, last = null, recorded = 0;
  const losing = what.endsWith("never arrived") ? ["request"] : reloads ? ["answer", "answer"] : ["answer"];
  const now = () => ({ ...amina, revision, nextStep });
  const saveCurrent = vi.fn(async ({ expectedRevision, requestId, recordContact, changes }) => {
    if (last === requestId) return now();
    if (revision !== expectedRevision) throw { code: "PT409" };
    const lost = losing.shift();
    if (lost === "request") throw new Error("connection lost");
    if (recordContact) recorded += 1;
    revision += 1; last = requestId; nextStep = changes.nextStep;
    if (lost) throw new Error("connection lost");
    return now();
  });
  const service = api({ saveCurrent, loadPerson: vi.fn(async () => now()), loadPage: vi.fn(async () => ({ people: [now()], filterCounts: null, goal: null, nextCursor: null })) });
  const contact = async () => { await step(); fireEvent.click(await screen.findByRole("button", { name: "Record contact now" })); };
  const { rerender } = render(page(service));
  await update();
  if (reloads) {
    for (const text of ["Met", "Met today"]) {
      fireEvent.change(await step(), { target: { value: text } });
      await contact();
      await screen.findByText(/could not reach the service/);
      await waitFor(() => expect(screen.getByRole("button", { name: "Record contact now" })).toBeEnabled());
    }
    revision += 1; last = "colleague"; nextStep = "Bring the flyer";
    await contact();
    fireEvent.click(await screen.findByRole("button", { name: "Reload current record" }));
    await waitFor(async () => expect(await step()).toHaveValue("Bring the flyer"));
  } else {
    await contact();
    await screen.findByText(/could not reach the service/);
  }
  expect(recorded).toBe(before);
  rerender(away());
  rerender(page(service));
  // An unfinished update comes back by itself; otherwise the person is opened again.
  await screen.findByRole("button", { name: "Update Amina Reed" });
  if (!screen.queryByLabelText("Next step")) await update();
  await contact();
  await screen.findByText("Contact recorded.");
  expect(recorded).toBe(after);
});

// The answer is lost only after the page was left: with the first press, or with
// the retry that had just found the first one stored.
it.each([["en", 0], ["es", 0], ["en", 1], ["es", 1]])("records one contact when its answer is lost after the page was left (%s, after %s lost before)", async (lang, lostBefore) => {
  const [open, nextStep, contact, lostText, done] = lang === "en"
    ? ["Update Amina Reed", "Next step", "Record contact now", /could not reach the service/, "Contact recorded."]
    : ["Actualizar a Amina Reed", "Próximo paso", "Registrar contacto ahora", /no pudo llegar al servicio/, "Contacto registrado."];
  let revision = 4, words = amina.nextStep, last = null, recorded = 0, stored = 0, drop = null;
  const now = () => ({ ...amina, revision, nextStep: words });
  const saveCurrent = vi.fn(async ({ expectedRevision, requestId, recordContact, changes }) => {
    if (last === requestId) return now();
    if (revision !== expectedRevision) throw { code: "PT409" };
    if (recordContact) recorded += 1;
    revision += 1; last = requestId; words = changes.nextStep; stored += 1;
    if (stored <= lostBefore) throw new Error("connection lost");
    if (stored === lostBefore + 1) await new Promise((_, reject) => { drop = () => reject(new Error("connection lost")); });
    return now();
  });
  const service = api({ saveCurrent, loadPerson: vi.fn(async () => now()), loadPage: vi.fn(async () => ({ people: [now()], filterCounts: null, goal: null, nextCursor: null })) });
  const shown = <App lang={lang}><CoordinatorPeopleWorkspace api={service} scopeKey="one" /></App>;
  const press = async () => { await screen.findByLabelText(nextStep); fireEvent.click(screen.getByRole("button", { name: contact })); };
  const { rerender } = render(shown);
  fireEvent.click(await screen.findByRole("button", { name: open }));
  await press();
  if (lostBefore) {
    await screen.findByText(lostText);
    fireEvent.change(screen.getByLabelText(nextStep), { target: { value: "Met" } });
    await press();
  }
  await waitFor(() => expect(drop).toBeTypeOf("function"));
  rerender(<App lang={lang}><p>Messages</p></App>);
  await act(async () => drop());
  rerender(shown);
  await screen.findByRole("button", { name: open });
  if (!screen.queryByLabelText(nextStep)) fireEvent.click(screen.getByRole("button", { name: open }));
  await waitFor(() => expect(screen.getByRole("button", { name: contact })).toBeEnabled());
  await press();
  await screen.findByText(done);
  expect(recorded).toBe(1);
  expect(words).toBe(lostBefore ? "Met" : amina.nextStep);
});

it("gives two contacts in a row with the same words their own requests", async () => {
  let revision = 4;
  const now = () => ({ ...amina, revision });
  const saveCurrent = vi.fn(async ({ expectedRevision }) => { if (revision !== expectedRevision) throw { code: "PT409" }; revision += 1; return now(); });
  render(page(api({ saveCurrent, loadPage: vi.fn(async () => ({ people: [now()], filterCounts: null, goal: null, nextCursor: null })) })));
  for (const times of [1, 2]) {
    await update();
    await step();
    fireEvent.click(screen.getByRole("button", { name: "Record contact now" }));
    await waitFor(() => expect(saveCurrent).toHaveBeenCalledTimes(times));
    await waitFor(() => expect(screen.queryByLabelText("Next step")).toBeNull());
  }
  const sent = saveCurrent.mock.calls.map(([entry]) => entry);
  expect(sent.map((entry) => entry.recordContact)).toEqual([true, true]);
  expect(sent[0].requestId).not.toBe(sent[1].requestId);
});

it("keeps the words with their list and person", async () => {
  render(page(api()));
  await write("For list one");
  fireEvent.change(screen.getByLabelText("People list"), { target: { value: "two" } });
  await waitFor(() => expect(screen.queryByLabelText("Next step")).toBeNull());
  await update();
  expect(await step()).toHaveValue("Arrange a meeting");
  fireEvent.change(screen.getByLabelText("People list"), { target: { value: "one" } });
  await waitFor(() => expect(screen.queryByLabelText("Next step")).toBeNull());
  await update("Ben Ito");
  expect(await step()).toHaveValue("Arrange a meeting");
  await update();
  expect(await step()).toHaveValue("For list one");
});

it("meets the conflict question when somebody changed the record meanwhile, and overwrites nothing", async () => {
  let current = amina;
  const service = api({
    loadPage: vi.fn(async () => ({ people: [current], filterCounts: null, goal: null, nextCursor: null })), loadPerson: vi.fn(async () => current),
    saveCurrent: vi.fn(async ({ expectedRevision }) => { if (expectedRevision !== current.revision) throw { code: "PT409" }; return {}; }),
  });
  const { rerender } = render(page(service));
  await write("Mine");
  rerender(away());
  current = { ...amina, revision: 5, nextStep: "Theirs" };
  rerender(page(service));
  expect(await step()).toHaveValue("Mine");
  fireEvent.click(screen.getByRole("button", { name: "Save update" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/This record changed/);
  // Still a conflict after another menu press; the draft stands beside theirs.
  rerender(away());
  rerender(page(service));
  fireEvent.click(await screen.findByRole("button", { name: "Reload current record" }));
  await waitFor(async () => expect(await step()).toHaveValue("Theirs"));
  expect(within(screen.getByRole("complementary", { name: "Your unsaved draft" })).getByText("Mine")).toBeVisible();
});

it("asks before Cancel, only when something changed, and forgets a saved update", async () => {
  const service = api();
  const { rerender } = render(page(service));
  await update();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(question()).toBeNull();
  await write("Ask about nights");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(question()).not.toBeNull();
  fireEvent.click(within(question()).getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Save update" }));
  rerender(away());
  await act(async () => {});
  expect(service.saveCurrent).toHaveBeenCalledTimes(1);
  ask();
  expect(question()).toBeNull();
});

it("drops the words about a member when access to the list ends", async () => {
  const service = api({ saveCurrent: vi.fn(async () => { throw { code: "42501" }; }) });
  const { rerender } = render(page(service));
  await write("Private about Amina");
  fireEvent.click(screen.getByRole("button", { name: "Save update" }));
  await waitFor(() => expect(screen.queryByLabelText("Next step")).toBeNull());
  rerender(away());
  ask();
  expect(question()).toBeNull();
  rerender(page(service));
  await update();
  expect(await step()).toHaveValue("Arrange a meeting");
});

it.each(["a menu press", "another list"])("an update stored after %s closes the form that came back, and the next one is no conflict", async (how) => {
  let current = amina, stored;
  const sent = new Promise(resolve => { stored = resolve; });
  const saveCurrent = vi.fn(async ({ expectedRevision, changes }) => {
    if (saveCurrent.mock.calls.length === 1) await sent;
    if (expectedRevision !== current.revision) throw { code: "PT409" };
    current = { ...current, ...changes, revision: current.revision + 1 };
    return {};
  });
  const service = api({ loadPage: vi.fn(async () => ({ people: [current], filterCounts: null, goal: null, nextCursor: null })), loadPerson: vi.fn(async () => current), saveCurrent });
  const { rerender } = render(page(service));
  await write("Ask about nights");
  fireEvent.click(screen.getByRole("button", { name: "Save update" }));
  if (how === "a menu press") { rerender(away()); rerender(page(service)); } else {
    for (const value of ["two", "one"]) { fireEvent.change(screen.getByLabelText("People list"), { target: { value } }); await waitFor(() => expect(screen.queryByLabelText("Next step")).toBeNull()); await screen.findByRole("button", { name: "Update Amina Reed" }); }
    await update();
  }
  expect(await step()).toHaveValue("Ask about nights");
  expect(screen.getByRole("button", { name: "Save update" })).toHaveAttribute("aria-disabled", "true");
  await act(async () => { stored(); });
  await waitFor(() => expect(screen.queryByLabelText("Next step")).toBeNull());
  expect(screen.getByText("Update saved.")).toBeVisible();
  await update();
  expect(await step()).toHaveValue("Ask about nights");
  fireEvent.change(await step(), { target: { value: "Ask about nights and weekends" } });
  fireEvent.click(screen.getByRole("button", { name: "Save update" }));
  await waitFor(() => expect(current.nextStep).toBe("Ask about nights and weekends"));
  expect(screen.queryByRole("alert")).toBeNull();
});

// A save whose answer was lost turns out to be stored; the next one fails.
// What is typed from then on stands over the stored values (#15889).
it.each([["en", "Update Amina Reed", "Next step", "Save update"], ["es", "Actualizar a Amina Reed", "Próximo paso", "Guardar actualización"]])(
  "keeps the older words typed again after a lost save proved stored (%s)", async (lang, open, nextStep, save) => {
  let row = amina;
  const saveCurrent = vi.fn()
    .mockImplementationOnce(async () => { row = { ...amina, nextStep: "Call Tuesday", revision: amina.revision + 1 }; throw new Error("dropped"); })
    .mockRejectedValueOnce({ code: "PT409" })
    .mockImplementationOnce(async () => ({ revision: amina.revision + 1 }))
    .mockRejectedValue(new Error("dropped"));
  const service = api({ saveCurrent, loadPage: vi.fn(async () => ({ people: [row], filterCounts: null, goal: null, nextCursor: null })) });
  const page = () => <App lang={lang}><CoordinatorPeopleWorkspace api={service} scopeKey="one" /></App>;
  const { rerender } = render(page());
  fireEvent.click(await screen.findByRole("button", { name: open }));
  const type = (value) => fireEvent.change(screen.getByLabelText(nextStep), { target: { value } });
  for (const [words, calls] of [["Call Tuesday", 1], ["Call Tuesday morning", 4]]) {
    type(words);
    fireEvent.click(screen.getByRole("button", { name: save }));
    await waitFor(() => expect(saveCurrent).toHaveBeenCalledTimes(calls));
    await screen.findByRole("alert");
  }
  type(amina.nextStep);
  rerender(<App lang={lang}><p>Messages</p></App>);
  rerender(page());
  expect(await screen.findByLabelText(nextStep)).toHaveValue(amina.nextStep);
});

// UX-UNIONGROUND-UPDATE-OF-A-PERSON-ON-A-LATER-PAGE-DOES-NOT-REOPEN-20261224
const zara = { id: "m9", name: "Zara Quill", chapter: "North", stageId: "contacted", revision: 7, nextStep: "Send the form", needsFollowUp: false };
// As the server answers for one person: without a name.
const record = ({ id, stageId, revision, nextStep, needsFollowUp }) => ({ id, stageId, revision, nextStep, needsFollowUp });
const twoPages = more => api({ loadPerson: vi.fn(async () => record(zara)), loadPage: vi.fn(async ({ cursor }) => ({ people: cursor ? [zara] : [amina], filterCounts: null, goal: null, nextCursor: cursor ? null : "next" })), ...more });
const people = (service, lang = "en") => <App lang={lang}><CoordinatorPeopleWorkspace api={service} scopeKey="one" /></App>;
const writeForZara = async (lang = "en") => {
  fireEvent.click(await screen.findByRole("button", { name: lang === "en" ? "Next people" : "Personas siguientes" }));
  fireEvent.click(await screen.findByRole("button", { name: lang === "en" ? "Update Zara Quill" : "Actualizar a Zara Quill" }));
  fireEvent.change(await screen.findByLabelText(lang === "en" ? "Next step" : "Próximo paso"), { target: { value: "Ask about nights" } });
};

it.each([
  ["en", "Stage", "Next step", "Save update", "Your unsaved update is open again. Zara Quill is on another page of this list."],
  ["es", "Etapa", "Próximo paso", "Guardar actualización", "Tu actualización sin guardar está abierta de nuevo. Zara Quill está en otra página de esta lista."],
])("opens the update of somebody on the second page again, says so and saves it (%s)", async (lang, stage, nextStep, saveButton, words) => {
  const service = twoPages();
  const { rerender } = render(people(service, lang));
  await writeForZara(lang);
  rerender(<App lang={lang}><p>Messages</p></App>);
  rerender(people(service, lang));
  expect(await screen.findByLabelText(nextStep)).toHaveValue("Ask about nights");
  expect(service.loadPerson).toHaveBeenCalledWith({ listId: "one", memberId: "m9" });
  // Said beside the form and read with its first field, which has the focus.
  expect(screen.getByText(words)).toBeVisible();
  const first = screen.getByRole("combobox", { name: stage });
  expect(first).toHaveFocus();
  expect(first).toHaveAccessibleDescription(words);
  fireEvent.click(screen.getByRole("button", { name: saveButton }));
  await waitFor(() => expect(service.saveCurrent).toHaveBeenCalledWith(expect.objectContaining({ memberId: "m9", expectedRevision: 7, changes: { stageId: "contacted", nextStep: "Ask about nights", needsFollowUp: false } })));
  await waitFor(() => expect(screen.queryByLabelText(nextStep)).toBeNull());
  ask();
  expect(question()).toBeNull();
});

it("says nothing of the kind for somebody on the first page, or opened by hand", async () => {
  const service = twoPages();
  const { rerender } = render(people(service));
  await write("Ask about nights");
  rerender(away());
  rerender(people(service));
  expect(await step()).toHaveValue("Ask about nights");
  expect(screen.queryByText(/open again/)).toBeNull();
  expect(service.loadPerson).not.toHaveBeenCalled();
});

it.each([
  ["en", "You have an unsaved update for Zara Quill, who is on another page of this list. It could not be opened. Your text is still here; try again."],
  ["es", "Tienes una actualización sin guardar de Zara Quill, que está en otra página de esta lista. No se pudo abrir. Tu texto sigue aquí; inténtalo de nuevo."],
])("says whose update waits when the record cannot be read, and opens it with one press (%s)", async (lang, words) => {
  const loadPerson = vi.fn(async () => { throw new Error("offline"); });
  const service = twoPages({ loadPerson });
  const { rerender } = render(people(service, lang));
  await writeForZara(lang);
  rerender(<App lang={lang}><p>Messages</p></App>);
  rerender(people(service, lang));
  const said = await screen.findByText(words);
  expect(said).toHaveFocus();
  loadPerson.mockImplementation(async () => record(zara));
  fireEvent.click(within(said.parentElement).getByRole("button", { name: lang === "en" ? "Update Zara Quill" : "Actualizar a Zara Quill" }));
  expect(await screen.findByLabelText(lang === "en" ? "Next step" : "Próximo paso")).toHaveValue("Ask about nights");
  expect(screen.queryByText(words)).toBeNull();
});

it.each(["person", "list"])("says that the text is erased when the %s is gone, and never asks about it again", async (gone) => {
  const service = twoPages();
  const { rerender } = render(people(service));
  await writeForZara();
  rerender(away());
  if (gone === "person") service.loadPerson.mockImplementation(async () => { throw { code: "42501" }; });
  else service.loadLists.mockImplementation(async () => [lists[1]]);
  rerender(people(service));
  const said = await screen.findByText("The person your unsaved update was for is no longer on a list you can open, so your text was erased.");
  expect(said).not.toHaveTextContent("Zara");
  // The rest of the page is there.
  expect(await screen.findByRole("button", { name: "Update Amina Reed" })).toBeVisible();
  ask();
  expect(question()).toBeNull();
});

it("does not open a form for an update that was stored while the page loaded", async () => {
  let stored, answer;
  const sent = new Promise(resolve => { stored = resolve; });
  const service = twoPages({ saveCurrent: vi.fn(async () => { await sent; return {}; }) });
  const { rerender } = render(people(service));
  await writeForZara();
  fireEvent.click(screen.getByRole("button", { name: "Save update" }));
  rerender(away());
  service.loadPerson.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
  rerender(people(service));
  await waitFor(() => expect(answer).toBeTypeOf("function"));
  await act(async () => { stored(); });
  await act(async () => { answer(record(zara)); });
  expect(await screen.findByRole("button", { name: "Update Amina Reed" })).toBeVisible();
  expect(screen.queryByLabelText("Next step")).toBeNull();
  expect(screen.queryByText(/open again/)).toBeNull();
});
