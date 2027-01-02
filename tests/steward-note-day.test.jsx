// #16739: a Steward's note carries the day it happened. Its key outlives an empty box, so a
// remembered note must not bring an earlier day back.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StewardCaseNoteForm } from "../src/features/caseNotes/StewardCaseNotes.jsx";
import { KeptDraftsProvider, useDropForms, useFormDoubts, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
afterEach(() => { cleanup(); vi.useRealTimers(); });
const start = () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 30, 23, 50));
  const onAdd = vi.fn().mockRejectedValueOnce(Object.assign(new TypeError("Failed to fetch"), { keyless: false })).mockResolvedValue({});
  function Page({ open }) {
    const keeper = useKeeper("s1:org-a:ch-1:steward");
    return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{open && <StewardCaseNoteForm caseId="c1" onAdd={onAdd} />}</KeptDraftsProvider></LanguageProvider>;
  }
  const view = render(<Page open />);
  const box = () => view.container.querySelector("textarea[name=note]");
  const day = () => view.container.querySelector("input[name=occurredOn]");
  const type = (words) => fireEvent.change(box(), { target: { value: words } });
  const press = () => act(async () => { fireEvent.submit(box().closest("form")); });
  const visit = (open) => view.rerender(<Page open={open} />);
  return { onAdd, box, day, type, press, visit };
};
// #16739: a note without an answer may be stored. Entered again it keeps its key, also
// after another note and after the case was left with an empty box.
it.each([["another note was saved", true], ["its words were taken out", false]])("goes out under its first key again after the case was left because %s", async (_how, another) => {
  const onAdd = vi.fn().mockRejectedValueOnce(Object.assign(new TypeError("Failed to fetch"), { keyless: false })).mockResolvedValue({});
  function Page({ open }) {
    const keeper = useKeeper("s1:org-a:ch-1:steward");
    return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{open && <StewardCaseNoteForm caseId="c1" onAdd={onAdd} />}</KeptDraftsProvider></LanguageProvider>;
  }
  const { rerender, container } = render(<Page open />);
  const box = () => container.querySelector("textarea[name=note]");
  const save = async (words) => { fireEvent.change(box(), { target: { value: words } }); await act(async () => { fireEvent.submit(box().closest("form")); }); };
  await save("Asked for the roster");
  if (another) await save("Asked for the schedule");
  else fireEvent.change(box(), { target: { value: "" } });
  rerender(<Page open={false} />);
  rerender(<Page open />);
  expect(box()).toHaveValue("");
  await save("Asked for the roster");
  await save("Asked for the roster");
  const keys = onAdd.mock.calls.map((call) => call[3]);
  expect(keys.at(-2)).toBe(keys[0]);
  expect(keys.at(-1)).not.toBe(keys[0]);
});

it("leaves nothing of the note in memory once access to its case has ended", async () => {
  let doubts, drop;
  function Page() {
    doubts = useFormDoubts("case:c1:note"); drop = useDropForms();
    return null;
  }
  function Shell() { return <KeptDraftsProvider keeper={useKeeper("s1:org-a:ch-1:steward")}><Page /></KeptDraftsProvider>; }
  render(<LanguageProvider lang="en"><Shell /></LanguageProvider>);
  doubts.current = { key: "k", words: JSON.stringify(["Called, nobody answered"]) };
  act(() => drop("case:c2:"));
  expect(doubts.current).not.toBeNull();
  act(() => drop("case:c1:"));
  expect(doubts.current).toBeNull();
});

describe("the day of a Steward's note entered again", () => {
  it.each([["left", true], ["only emptied", false]])("goes out for the day the form shows, once the box was emptied (%s)", async (_how, leave) => {
    const { onAdd, day, type, press, visit } = start();
    type("Called, nobody answered"); await press();
    type("");
    if (leave) visit(false);
    vi.setSystemTime(new Date(2026, 11, 31, 10, 0));
    if (leave) visit(true);
    type("Called, nobody answered");
    const shown = day().value;
    await press();
    const [first, second] = onAdd.mock.calls;
    expect({ shown, sent: second[2], newNote: second[3] !== first[3] }).toEqual({ shown: "2026-12-31", sent: "2026-12-31", newNote: true });
  });
  it("keeps the key and the day of the first try while the words stay in the box over midnight", async () => {
    const { onAdd, type, press } = start();
    type("Called, nobody answered"); await press();
    vi.setSystemTime(new Date(2026, 11, 31, 0, 5));
    await press();
    const [first, second] = onAdd.mock.calls;
    expect(second.slice(1)).toEqual(first.slice(1));
  });
  it("keeps the key on the same day after the box was emptied", async () => {
    const { onAdd, type, press, visit } = start();
    type("Called, nobody answered"); await press();
    type(""); visit(false); visit(true);
    type("Called, nobody answered"); await press();
    const [first, second] = onAdd.mock.calls;
    expect(second.slice(1)).toEqual(first.slice(1));
  });
});
