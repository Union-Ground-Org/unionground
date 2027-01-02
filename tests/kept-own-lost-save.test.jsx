// UX-UNIONGROUND-OWN-LOST-SAVE-IS-CALLED-SOMEBODY-ELSES-CHANGE-20261224: a save
// whose answer was lost made the record newer. When the person is back, a
// coordination form and the editor for minutes say that it went through, not
// that somebody else changed the record.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoordinationForm } from "../src/features/coordination/ui/CoordinationForm.jsx";
import { InstitutionalRecordsPanel } from "../src/features/institutionalRecords/InstitutionalRecordsPanel.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { isOwnSave } from "../src/lib/keptOver.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

const words = {
  en: { own: "Your earlier save went through. Anything you typed after it is not saved yet.", other: "Somebody changed this after you started writing. Your text is kept below. Check it before you save." },
  es: { own: "Lo que guardaste antes sí quedó guardado. Lo que hayas escrito después todavía no está guardado.", other: "Alguien cambió esto después de que empezaste a escribir. Tu texto sigue abajo. Revísalo antes de guardar." },
};
function App({ lang = "en", scope = "one", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const type = (node, value) => fireEvent.change(node, { target: { value } });
const lost = async () => { throw new TypeError("Failed to fetch"); };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("a coordination form", () => {
  function Profile({ saved, save }) {
    const [title, setTitle] = useState(saved.title);
    const [summary, setSummary] = useState(saved.summary);
    const [open, setOpen] = useState(saved.open);
    return <CoordinationForm submitLabel="Save" onSubmit={save} draft={{ name: "coordination:own", version: saved.updatedAt, fields: { title: [title, setTitle], summary: [summary, setSummary], open: [open, setOpen] } }}>
      <input aria-label="Title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <input aria-label="Summary" value={summary} onChange={(event) => setSummary(event.target.value)} />
      <input type="checkbox" aria-label="Open" checked={open} onChange={(event) => setOpen(event.target.checked)} />
    </CoordinationForm>;
  }
  const first = { updatedAt: "1", title: "Harbor", summary: "", open: false };
  const mine = { updatedAt: "2", title: "Harbor local", summary: "", open: false };
  // Types, loses the answer of the save, leaves, and comes back to `now`.
  async function saveAndReturn(now, { lang = "en", more = null, save = vi.fn(lost) } = {}) {
    const page = (node) => <App lang={lang}>{node}</App>;
    const { rerender } = render(page(<Profile saved={first} save={save} />));
    type(screen.getByLabelText("Title"), " Harbor local ");
    await act(async () => { fireEvent.submit(screen.getByLabelText("Title").closest("form")); });
    if (more) type(screen.getByLabelText("Summary"), more);
    rerender(page(<p>Messages</p>));
    rerender(page(<Profile saved={now} save={save} />));
    return { rerender, page, save };
  }
  it.each(["en", "es"])("says that the save went through, also with newer words in the form (%s)", async (lang) => {
    await saveAndReturn(mine, { lang, more: "Night shift" });
    expect(screen.getByText(words[lang].own)).toHaveAttribute("role", "status");
    expect(screen.queryByText(words[lang].other)).toBeNull();
    expect(screen.getByLabelText("Summary")).toHaveValue("Night shift");
  });
  it.each([
    ["somebody else changed another field after it", { ...mine, updatedAt: "3", open: true }],
    ["somebody else changed the same field", { ...first, updatedAt: "2", title: "Harbor office" }],
  ])("still says so when %s", async (_what, now) => {
    await saveAndReturn(now);
    expect(screen.getByText(words.en.other)).toBeVisible();
    expect(screen.queryByText(words.en.own)).toBeNull();
  });
  it("forgets the line and the words when the role changes under the form", async () => {
    const { rerender } = await saveAndReturn(mine, { more: "Night shift" });
    expect(screen.getByText(words.en.own)).toBeVisible();
    rerender(<App scope="two"><Profile saved={mine} save={vi.fn(lost)} /></App>);
    expect(screen.queryByText(words.en.own)).toBeNull();
    expect(screen.getByLabelText("Summary")).toHaveValue("");
  });
  it("says nothing when the save never arrived, and drops the line once the next save has its answer", async () => {
    const save = vi.fn(lost);
    const { rerender, page } = await saveAndReturn(first, { save });
    expect(screen.queryByRole("status", { name: "" })?.textContent ?? "").toBe("");
    rerender(page(<p>Messages</p>));
    rerender(page(<Profile saved={mine} save={save} />));
    expect(screen.getByText(words.en.own)).toBeVisible();
    save.mockImplementation(async (publish) => { publish({ ok: true, key: "coordination.noticeSaved" }); });
    type(screen.getByLabelText("Summary"), "Night shift");
    await act(async () => { fireEvent.submit(screen.getByLabelText("Title").closest("form")); });
    expect(screen.queryByText(words.en.own)).toBeNull();
  });
});

it("a save is the person's own only when every field it sent is there", () => {
  const sent = [{ title: "A ", tags: ["x"], open: false }];
  expect(isOwnSave({ title: "A", tags: ["x"], open: false, more: 1 }, sent)).toBe(true);
  expect(isOwnSave({ title: "A", tags: ["y"], open: false }, sent)).toBe(false);
  expect(isOwnSave({ title: "a", tags: ["x"], open: false }, sent)).toBe(false);
  expect(isOwnSave({ title: "A" }, [])).toBe(false);
});
