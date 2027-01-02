// A person gets on a People list (grade 7 of December 24, 2026): the live
// adapter searches the list's chapter, the page adds who was found, says when
// there may be more, and opens the new record. Nothing claims more than the
// answer proves, and focus goes to the answer.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoordinatorPeopleWorkspace } from "../src/features/organizerPeople/CoordinatorPeopleWorkspace.jsx";
import { createCoordinatorPeopleApi } from "../src/features/organizerPeople/api.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SHELL_LOAD_DEADLINE_MS } from "../src/lib/loadDeadline.js";

const list = { id: "list-1", name: "House visits", chapterId: "ch", timeZone: "America/New_York", chapters: [{ value: "ch", label: "Eastgate" }], stages: [{ id: "st", en: "To visit", es: "Por visitar" }] };
const row = (id, name, more = {}) => ({ id, name, chapterId: "ch", chapter: "Eastgate", role: null, stageId: null, lastContactAt: null, nextStep: "", needsFollowUp: false, revision: 1, ...more });
const found = (id, fullName) => ({ userId: id, fullName, chapterName: "Eastgate" });
const TWIN = "00000000-0000-4000-8000-0000000000aa";

// The live adapter over an invented database: `page` is what the list shows.
function people({ page = [], candidates = [], added = (id) => row(id, "x"), answers = {}, lang = "en" } = {}) {
  const reply = {
    list_coordinator_people_lists: () => [list],
    get_coordinator_people_page: () => ({ people: page, filterCounts: null, goal: null, nextCursor: null }),
    search_coordinator_people_candidates: () => candidates,
    add_coordinator_people_member: ({ p_member }) => added(p_member),
    update_coordinator_people_current: () => ({}),
    ...answers,
  };
  const client = { rpc: vi.fn(async (name, args) => {
    const value = await reply[name](args);
    return value?.error ? value : { data: structuredClone(value), error: null };
  }) };
  const api = createCoordinatorPeopleApi(client);
  render(<LanguageProvider lang={lang}><CoordinatorPeopleWorkspace api={api} scopeKey="visit" /></LanguageProvider>);
  return client;
}
const calls = (client, name) => client.rpc.mock.calls.filter(([called]) => called === name).map(([, args]) => args);
async function search(name, field = "Find a worker to add", button = "Search workers") {
  fireEvent.change(await screen.findByLabelText(field), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: button }));
}
afterEach(() => { vi.useRealTimers(); });

describe("adding a person to a People list", () => {
  it("finds a member, adds them and opens their record for the stage, the next step and the contact, also when they are not on this page", async () => {
    const client = people({ page: [row("m-1", "Fictional Ana")], candidates: [found("m-9", "Fictional Zoe")] });
    await search(" Zoe ");
    expect(await screen.findByText("1 worker found.")).toHaveAttribute("role", "status");
    expect(calls(client, "search_coordinator_people_candidates")).toEqual([{ p_list: "list-1", p_query: "Zoe" }]);
    fireEvent.click(screen.getByRole("button", { name: "Add Fictional Zoe" }));
    const answer = await screen.findByText("Added Fictional Zoe to this list.");
    expect(answer).toHaveFocus();
    expect(calls(client, "add_coordinator_people_member")).toEqual([{ p_list: "list-1", p_member: "m-9" }]);
    fireEvent.click(await screen.findByRole("button", { name: "Update Fictional Zoe" }));
    const editor = await screen.findByRole("region", { name: "Update Fictional Zoe" });
    fireEvent.change(within(editor).getByLabelText("Stage"), { target: { value: "st" } });
    fireEvent.change(within(editor).getByLabelText("Next step"), { target: { value: "Visit on Monday" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Record contact now" }));
    expect(await screen.findByText("Contact recorded.")).toHaveFocus();
    expect(calls(client, "update_coordinator_people_current")[0].p_update).toMatchObject({
      listId: "list-1", memberId: "m-9", expectedRevision: 1, changes: { stageId: "st", nextStep: "Visit on Monday", needsFollowUp: false }, recordContact: true,
    });
  });

  it("does not say that somebody was added who was on the list already", async () => {
    const listed = row("m-1", "Fictional Ana");
    const client = people({ page: [listed], candidates: [found("m-1", "Fictional Ana"), found("m-7", "Fictional Anabel")], added: (id) => row(id, "x", { revision: 4, stageId: "st", nextStep: "Call back" }) });
    await search("Ana");
    expect(await screen.findByText(/Already on this list/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add Fictional Ana" })).toBeNull();
    // On another page: the database answers the record they already have.
    fireEvent.click(screen.getByRole("button", { name: "Add Fictional Anabel" }));
    expect(await screen.findByText("Fictional Anabel was already on this list.")).toHaveFocus();
    fireEvent.click(await screen.findByRole("button", { name: "Update Fictional Anabel" }));
    expect(await screen.findByLabelText("Next step")).toHaveValue("Call back");
    expect(calls(client, "add_coordinator_people_member")).toHaveLength(1);
  });

  it("says when only the first 20 are shown, and tells two people of one name apart", async () => {
    const many = Array.from({ length: 18 }, (_, index) => found(`m-${index}`, `Fictional Ana ${index}`));
    const client = people({ candidates: [...many, found(TWIN, "Fictional Ana"), found("00000000-0000-4000-8000-0000000000bb", "fictional ana")] });
    await search("Ana");
    expect(await screen.findByText("The first 20 workers are shown; there may be more. Type more of the name to find somebody else.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add Fictional Ana (Worker ID ending 0000AA)" }));
    expect(await screen.findByText("Added Fictional Ana (Worker ID ending 0000AA) to this list.")).toBeVisible();
    expect(calls(client, "add_coordinator_people_member")[0].p_member).toBe(TWIN);
  });

  it.each([
    ["en", "Find a worker to add", "Search workers", "No worker of Eastgate has that name. Check the spelling and search again.", "Workers of Eastgate can be on this list."],
    ["es", "Buscar un trabajador para añadir", "Buscar trabajadores", "Ningún trabajador de Eastgate tiene ese nombre. Revisa cómo está escrito y busca de nuevo.", "En esta lista pueden estar trabajadores de Eastgate."],
  ])("says who can be on the list and when nobody has that name (%s)", async (lang, field, button, none, who) => {
    people({ lang });
    await search("Zoe", field, button);
    expect(await screen.findByText(none)).toHaveAttribute("role", "status");
    expect(screen.getByLabelText(field)).toHaveAccessibleDescription(who);
  });

  it("keeps the search after a failed or unreadable answer, and ends a search that gets none", async () => {
    let answer = () => ({ error: { code: "XX000", message: "offline" } });
    people({ candidates: [], answers: { search_coordinator_people_candidates: () => answer() } });
    await search("Zoe");
    expect(await screen.findByRole("alert")).toHaveTextContent("Worker search could not reach the service. Try again.");
    answer = () => ({ surprise: true });
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Worker search could not reach the service. Try again."));
    expect(screen.queryByText(/No member of Eastgate/)).toBeNull();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answer = () => new Promise(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Search workers" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await act(async () => { await vi.advanceTimersByTimeAsync(SHELL_LOAD_DEADLINE_MS + 1); });
    expect(screen.getByRole("alert")).toHaveTextContent("Worker search could not reach the service. Try again.");
    expect(screen.getByLabelText("Find a worker to add")).toHaveValue("Zoe");
  });

  it("does not claim that a person was not added when the answer is lost", async () => {
    people({ candidates: [found("m-9", "Fictional Zoe")], answers: { add_coordinator_people_member: () => ({ error: { status: 504, message: "gateway" } }) } });
    await search("Zoe");
    fireEvent.click(await screen.findByRole("button", { name: "Add Fictional Zoe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm that Fictional Zoe was added. Try again; nobody is added twice.");
    expect(screen.getByRole("button", { name: "Add Fictional Zoe" })).toBeEnabled();
  });

  it("clears the list when the search is refused", async () => {
    people({ page: [row("m-1", "Fictional Ana")], answers: { search_coordinator_people_candidates: () => ({ error: { code: "42501", message: "people access refused" } }) } });
    await search("Zoe");
    expect(await screen.findByText("You no longer have access to this list.")).toBeVisible();
    expect(screen.queryByText("Fictional Ana")).toBeNull();
  });

  it("keeps the text of an open update while somebody is added, and reads the page again when it closes", async () => {
    const client = people({ page: [row("m-1", "Fictional Ana")], candidates: [found("m-9", "Fictional Zoe")] });
    fireEvent.click(await screen.findByRole("button", { name: "Update Fictional Ana" }));
    fireEvent.change(await screen.findByLabelText("Next step"), { target: { value: "Half a thought" } });
    await search("Zoe");
    fireEvent.click(await screen.findByRole("button", { name: "Add Fictional Zoe" }));
    await screen.findByText("Added Fictional Zoe to this list.");
    expect(screen.getByLabelText("Next step")).toHaveValue("Half a thought");
    expect(calls(client, "get_coordinator_people_page")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(calls(client, "get_coordinator_people_page")).toHaveLength(2));
    expect(screen.getByLabelText("People list")).toHaveFocus();
  });
});
