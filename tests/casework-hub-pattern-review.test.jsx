import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// #15493: saving a retaliation pattern review reset the form to the values it
// opened with. After a failed reload the next save wrote that old status and
// an empty disposition over the finding that had just been saved. The form must
// keep showing what was saved, and a later save must send that.
// #15526: a save also names the review the person last saw, by the exact text of
// its reviewed_at, and the database refuses it when another one is stored.

const savedReview = {
  id: "pt1", status: "substantiated", disposition: "Two of three share a shift", reviewed_at: "2026-12-23T08:00:00.123456+00:00",
};
const hub = {
  workspaces: [], drafts: [], templates: [],
  patterns: [{
    id: "pt1", subject_label: "Supervisor X", report_count: 3, status: "flagged", disposition: "",
    casework_retaliation_pattern_notes: [{ id: "note-1", body: "Earlier note" }],
  }],
};
const offline = () => new TypeError("Failed to fetch");

const languages = [
  ["en", {
    status: "Review status", disposition: "Disposition", note: "Investigation note (optional)",
    save: "Save review", saved: "Issue work hub updated.",
    stale: "The issue work hub could not be read again. What you see here may be out of date.",
    substantiated: "Substantiated", dismissed: "Dismissed",
    changed: "Somebody changed this first. The hub was read again; check it and try again. Your text is still here.",
    changedNotRead: "Somebody changed this first. Read the hub again before you save. Your text is still here.",
    savedVersion: "The version saved now. Saving yours replaces it.",
    already: "Your review was already saved.",
  }],
  ["es", {
    status: "Estado de revisión", disposition: "Disposición", note: "Nota de investigación (opcional)",
    save: "Guardar revisión", saved: "Centro de seguimiento de asuntos actualizado.",
    stale: "No se pudo volver a cargar el centro de asuntos. Lo que ves aquí puede no estar al día.",
    substantiated: "Sustanciado", dismissed: "Desestimado",
    changed: "Alguien lo cambió antes. Se volvió a cargar el centro de asuntos; revísalo e inténtalo de nuevo. Tu texto sigue aquí.",
    changedNotRead: "Alguien lo cambió antes. Vuelve a cargar el centro de asuntos antes de guardar. Tu texto sigue aquí.",
    savedVersion: "La versión guardada ahora. Si guardas la tuya, la reemplaza.",
    already: "Tu revisión ya estaba guardada.",
  }],
];

function hubApi() {
  return {
    loadCaseworkHub: vi.fn().mockResolvedValue(hub),
    reviewRetaliationPattern: vi.fn().mockResolvedValue(savedReview),
    scanRetaliationPatterns: vi.fn().mockResolvedValue({}),
  };
}

describe.each(languages)("a saved retaliation pattern review stays on the form (%s)", (lang, words) => {
  const onNotice = vi.fn();

  async function open(api = hubApi()) {
    onNotice.mockReset();
    render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="chapter-a" viewerId="coordinator-me" api={api} onNotice={onNotice} /></LanguageProvider>);
    await screen.findByText("Supervisor X", { exact: false });
    return api;
  }
  const review = () => screen.getByRole("heading", { name: /retaliation|represalias/i }).closest("article");
  const field = (label) => within(review()).getByLabelText(label, { selector: "input, textarea" });
  const choice = () => within(review()).getByLabelText(words.status, { selector: "select" });

  it("shows the saved status and disposition after a reload that fails, and the next save sends them", async () => {
    const api = await open();
    fireEvent.change(choice(), { target: { value: "substantiated" } });
    fireEvent.change(field(words.disposition), { target: { value: "Two of three share a shift" } });
    fireEvent.change(field(words.note), { target: { value: "Ask for the schedule" } });
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    fireEvent.submit(choice().closest("form"));

    expect(await screen.findByRole("alert")).toHaveTextContent(words.stale);
    await waitFor(() => expect(api.reviewRetaliationPattern).toHaveBeenCalledExactlyOnceWith(
      "pt1", "substantiated", "Two of three share a shift", "Ask for the schedule", null,
    ));
    expect(choice()).toHaveValue("substantiated");
    expect(within(choice()).getByRole("option", { selected: true })).toHaveTextContent(words.substantiated);
    expect(field(words.disposition)).toHaveValue("Two of three share a shift");
    // Only the note is a one-time entry; it is cleared once it is saved.
    expect(field(words.note)).toHaveValue("");
    expect(within(review()).getByText("Earlier note")).toBeVisible();

    fireEvent.change(field(words.note), { target: { value: "The schedule arrived" } });
    fireEvent.submit(choice().closest("form"));
    await waitFor(() => expect(api.reviewRetaliationPattern).toHaveBeenLastCalledWith(
      "pt1", "substantiated", "Two of three share a shift", "The schedule arrived", "2026-12-23T08:00:00.123456+00:00",
    ));
    expect(choice()).toHaveValue("substantiated");
    expect(field(words.disposition)).toHaveValue("Two of three share a shift");
    expect(field(words.note)).toHaveValue("");
  });

  it("keeps the saved review when the save's reply does not carry the row", async () => {
    const api = hubApi();
    api.reviewRetaliationPattern.mockResolvedValue(null);
    await open(api);
    fireEvent.change(choice(), { target: { value: "substantiated" } });
    fireEvent.change(field(words.disposition), { target: { value: "  Two of three share a shift  " } });
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    fireEvent.submit(choice().closest("form"));
    await screen.findByRole("alert");
    expect(choice()).toHaveValue("substantiated");
    expect(field(words.disposition)).toHaveValue("Two of three share a shift");
  });

  it("keeps what is typed after a save when the next read brings that saved review", async () => {
    const api = await open();
    fireEvent.change(choice(), { target: { value: "substantiated" } });
    fireEvent.change(field(words.disposition), { target: { value: "Two of three share a shift" } });
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    fireEvent.submit(choice().closest("form"));
    await screen.findByRole("alert");
    // The line above the fields says what was saved too.
    expect(within(review()).getByText("Supervisor X", { exact: false }).closest("p")).toHaveTextContent(words.substantiated);

    fireEvent.change(choice(), { target: { value: "dismissed" } });
    fireEvent.change(field(words.disposition), { target: { value: "Two of three share a shift, one moved" } });
    fireEvent.change(field(words.note), { target: { value: "Still writing" } });
    api.loadCaseworkHub.mockResolvedValueOnce({ ...hub, patterns: [{ ...hub.patterns[0], ...savedReview }] });
    fireEvent.click(screen.getByRole("button", { name: /try again|intentar de nuevo/i }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await waitFor(() => expect(screen.queryByText(words.stale)).toBeNull());
    expect(choice()).toHaveValue("dismissed");
    expect(field(words.disposition)).toHaveValue("Two of three share a shift, one moved");
    expect(field(words.note)).toHaveValue("Still writing");
  });

  it("keeps a typed disposition when another coordinator only added a note", async () => {
    const api = await open();
    fireEvent.change(field(words.disposition), { target: { value: "Two of three share a shift" } });
    api.loadCaseworkHub.mockResolvedValueOnce({
      ...hub, patterns: [{ ...hub.patterns[0], casework_retaliation_pattern_notes: [{ id: "note-1", body: "Earlier note" }, { id: "note-2", body: "Another coordinator's note" }] }],
    });
    fireEvent.click(screen.getAllByRole("button", { name: /^(refresh|actualizar)$/i })[0]);
    expect(await within(review()).findByText("Another coordinator's note")).toBeVisible();
    expect(field(words.disposition)).toHaveValue("Two of three share a shift");
  });

  it("keeps the whole form when the save is refused or fails", async () => {
    const api = await open();
    for (const error of [Object.assign(new Error("not authorized"), { code: "42501" }), offline()]) {
      fireEvent.change(choice(), { target: { value: "substantiated" } });
      fireEvent.change(field(words.disposition), { target: { value: "Two of three share a shift" } });
      fireEvent.change(field(words.note), { target: { value: "Ask for the schedule" } });
      api.reviewRetaliationPattern.mockRejectedValueOnce(error);
      onNotice.mockClear();
      fireEvent.submit(choice().closest("form"));
      await waitFor(() => expect(onNotice).toHaveBeenCalledOnce());
      expect(choice()).toHaveValue("substantiated");
      expect(field(words.disposition)).toHaveValue("Two of three share a shift");
      expect(field(words.note)).toHaveValue("Ask for the schedule");
    }
  });

  it("shows a newer review that arrives on the next read, and a note typed while it was loading", async () => {
    const api = await open();
    fireEvent.change(choice(), { target: { value: "substantiated" } });
    fireEvent.change(field(words.disposition), { target: { value: "Two of three share a shift" } });
    api.loadCaseworkHub.mockRejectedValueOnce(offline());
    fireEvent.submit(choice().closest("form"));
    await screen.findByRole("alert");

    api.loadCaseworkHub.mockResolvedValueOnce({
      ...hub,
      patterns: [{
        ...hub.patterns[0], status: "dismissed", disposition: "Reviewed and set aside", reviewed_at: "2026-12-23T09:00:00.000Z",
        casework_retaliation_pattern_notes: [
          ...hub.patterns[0].casework_retaliation_pattern_notes,
          { id: "note-2", body: "Another coordinator's note" },
        ],
      }],
    });
    fireEvent.change(field(words.note), { target: { value: "Still writing" } });
    fireEvent.click(screen.getByRole("button", { name: /try again|intentar de nuevo/i }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(within(review()).getByText("Another coordinator's note")).toBeVisible();
    expect(choice()).toHaveValue("dismissed");
    expect(field(words.disposition)).toHaveValue("Reviewed and set aside");
    expect(field(words.note)).toHaveValue("Still writing");
  });

  // #15526: two coordinators with the hub open, and the other one saves first.
  const changed = () => Object.assign(new Error("someone else has changed this since"), { code: "PT409", details: "pattern_review_changed" });
  const theirs = (values = {}) => ({
    ...hub, patterns: [{ ...hub.patterns[0], status: "dismissed", disposition: "Reviewed and set aside", reviewed_at: "2026-12-23T09:00:00.654321+00:00", ...values }],
  });
  function typeReview() {
    fireEvent.change(choice(), { target: { value: "substantiated" } });
    fireEvent.change(field(words.disposition), { target: { value: "Two of three share a shift" } });
    fireEvent.change(field(words.note), { target: { value: "Ask for the schedule" } });
  }
  function expectTyped() {
    expect(choice()).toHaveValue("substantiated");
    expect(field(words.disposition)).toHaveValue("Two of three share a shift");
    expect(field(words.note)).toHaveValue("Ask for the schedule");
  }

  it("shows the review somebody else saved first, keeps the typed one, and can then save it", async () => {
    const api = await open();
    typeReview();
    api.reviewRetaliationPattern.mockRejectedValueOnce(changed());
    api.loadCaseworkHub.mockResolvedValueOnce(theirs());
    fireEvent.submit(choice().closest("form"));

    expect(await within(review()).findByText(words.savedVersion, { exact: false })).toHaveTextContent(`${words.savedVersion}${words.dismissed}Reviewed and set aside`);
    expect(within(review()).getByRole("alert")).toHaveTextContent(words.changed);
    expectTyped();
    expect(onNotice).not.toHaveBeenCalled();

    // A Refresh changes neither what was typed nor what is shown.
    await waitFor(() => expect(within(review()).getByRole("button", { name: words.save })).toBeEnabled());
    api.loadCaseworkHub.mockResolvedValueOnce(theirs());
    fireEvent.click(screen.getAllByRole("button", { name: /^(refresh|actualizar)$/i })[0]);
    await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(3));
    expectTyped();

    api.loadCaseworkHub.mockResolvedValueOnce(theirs(savedReview));
    fireEvent.submit(choice().closest("form"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(words.saved));
    expect(api.reviewRetaliationPattern.mock.calls).toEqual([
      ["pt1", "substantiated", "Two of three share a shift", "Ask for the schedule", null],
      ["pt1", "substantiated", "Two of three share a shift", "Ask for the schedule", "2026-12-23T09:00:00.654321+00:00"],
    ]);
    expect(within(review()).queryByRole("alert")).toBeNull();
    expect(within(review()).queryByText(words.savedVersion, { exact: false })).toBeNull();
    expect(field(words.note)).toHaveValue("");
  });

  // The first save went through and only its answer was lost, so the second is refused.
  const mine = { status: "substantiated", disposition: "Two of three share a shift", reviewed_by: "coordinator-me", casework_retaliation_pattern_notes: [{ id: "note-2", body: "Ask for the schedule" }] };
  it("says a review was already saved when the stored one is the person's own", async () => {
    const api = await open();
    typeReview();
    api.reviewRetaliationPattern.mockRejectedValueOnce(offline()).mockRejectedValueOnce(changed());
    fireEvent.submit(choice().closest("form"));
    await waitFor(() => expect(onNotice).toHaveBeenCalledOnce());
    await waitFor(() => expect(within(review()).getByRole("button", { name: words.save })).toBeEnabled());
    api.loadCaseworkHub.mockResolvedValueOnce(theirs(mine));
    fireEvent.submit(choice().closest("form"));

    expect(await within(review()).findByText(words.already)).toBeVisible();
    expect(within(review()).queryByRole("alert")).toBeNull();
    expect(within(review()).queryByText(words.savedVersion, { exact: false })).toBeNull();
    expect(choice()).toHaveValue("substantiated");
    // The note is stored: a next save must not store it twice.
    expect(field(words.note)).toHaveValue("");
    fireEvent.change(field(words.note), { target: { value: "The schedule arrived" } });
    expect(within(review()).queryByText(words.already)).toBeNull();
    await waitFor(() => expect(within(review()).getByRole("button", { name: words.save })).toBeEnabled());
    fireEvent.submit(choice().closest("form"));
    await waitFor(() => expect(api.reviewRetaliationPattern).toHaveBeenLastCalledWith(
      "pt1", "substantiated", "Two of three share a shift", "The schedule arrived", "2026-12-23T09:00:00.654321+00:00",
    ));
  });

  it.each([
    ["somebody else saved the same review", { reviewed_by: "coordinator-other" }],
    ["their own stored review says something else", { disposition: "Reviewed and set aside" }],
    ["the typed note is not stored", { casework_retaliation_pattern_notes: [] }],
  ])("keeps the typed review and shows the stored one when %s", async (_case, stored) => {
    const api = await open();
    typeReview();
    api.reviewRetaliationPattern.mockRejectedValueOnce(changed());
    api.loadCaseworkHub.mockResolvedValueOnce(theirs({ ...mine, ...stored }));
    fireEvent.submit(choice().closest("form"));
    expect(await within(review()).findByText(words.savedVersion, { exact: false })).toBeVisible();
    expect(within(review()).queryByText(words.already)).toBeNull();
    expectTyped();
  });

  it("does not show or replace their review until the hub has been read again", async () => {
    const api = await open();
    typeReview();
    api.reviewRetaliationPattern.mockRejectedValue(changed());
    api.loadCaseworkHub.mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline());
    for (const attempt of [1, 2]) {
      fireEvent.submit(choice().closest("form"));
      await waitFor(() => expect(api.reviewRetaliationPattern).toHaveBeenCalledTimes(attempt));
      await screen.findByText(words.stale);
      expect(within(review()).getByRole("alert")).toHaveTextContent(words.changedNotRead);
      expect(api.reviewRetaliationPattern.mock.lastCall[4]).toBeNull();
      expectTyped();
      await waitFor(() => expect(within(review()).getByRole("button", { name: words.save })).toBeEnabled());
    }
    api.loadCaseworkHub.mockResolvedValueOnce(theirs());
    fireEvent.click(screen.getByRole("button", { name: /try again|intentar de nuevo/i }));
    expect(await within(review()).findByText(words.savedVersion, { exact: false })).toHaveTextContent("Reviewed and set aside");
    expect(within(review()).getByRole("alert")).toHaveTextContent(words.changed);
    expectTyped();
  });

  it("keeps what was sent when a read during the save brings another review", async () => {
    const api = await open();
    typeReview();
    let refresh;
    let refuse;
    api.loadCaseworkHub.mockReturnValueOnce(new Promise((resolve) => { refresh = resolve; })).mockResolvedValueOnce(theirs());
    api.reviewRetaliationPattern.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    fireEvent.click(screen.getAllByRole("button", { name: /^(refresh|actualizar)$/i })[0]);
    fireEvent.submit(choice().closest("form"));
    await waitFor(() => expect(api.reviewRetaliationPattern).toHaveBeenCalledOnce());
    refresh(theirs());
    // Since #16739 that read no longer takes the typed review off the form.
    expect(await within(review()).findByText(words.savedVersion, { exact: false })).toHaveTextContent("Reviewed and set aside");
    expectTyped();
    refuse(changed());
    await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(3));
    expect(await within(review()).findByText(words.savedVersion, { exact: false })).toHaveTextContent("Reviewed and set aside");
    expectTyped();
  });

  it("names the newest review time when another coordinator only added a note", async () => {
    const api = await open();
    fireEvent.change(field(words.disposition), { target: { value: "Two of three share a shift" } });
    api.loadCaseworkHub.mockResolvedValueOnce(theirs({ status: "flagged", disposition: "", casework_retaliation_pattern_notes: [{ id: "note-2", body: "Another coordinator's note" }] }));
    fireEvent.click(screen.getAllByRole("button", { name: /^(refresh|actualizar)$/i })[0]);
    await within(review()).findByText("Another coordinator's note");
    fireEvent.submit(choice().closest("form"));
    await waitFor(() => expect(api.reviewRetaliationPattern).toHaveBeenCalledExactlyOnceWith(
      "pt1", "flagged", "Two of three share a shift", "", "2026-12-23T09:00:00.654321+00:00",
    ));
  });
});

// #15526: an adapter that dropped the review time would send null, and every
// save over an existing review would be refused.
it("passes the review time last seen through both of the app's casework adapters", () => {
  const app = readFileSync("src/App.jsx", "utf8");
  const adapters = app.match(/reviewRetaliationPattern: .*/g);
  expect(adapters).toHaveLength(2);
  for (const adapter of adapters) expect(adapter).toMatch(/note, expectedReviewedAt\) => .*note, expectedReviewedAt\),$/);
});
