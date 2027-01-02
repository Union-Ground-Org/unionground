import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { t } from "../src/lib/i18n.js";
import { StewardView } from "../src/views/StewardView.jsx";

afterEach(cleanup);

const clock = timeZone => ({ ready: true, zones: {
  released: true, organization: { timeZone: "Europe/Berlin" },
  chapters: [{ chapterId: "west", timeZone }], units: [],
  memberClock: { chapterId: "west", timeZone: "Asia/Tokyo" },
} });
const west = clock("America/Los_Angeles");
const east = clock("America/New_York");
const held = { ready: true, zones: { released: false } };
const pending = { ready: false, zones: { released: false } };

function Shell({ api, lang, value }) {
  const keeper = useKeeper("operator:org:west:steward");
  return <LanguageProvider lang={lang}><GroupTimeZonesProvider value={value}>
    <KeptDraftsProvider keeper={keeper}>
      <StewardView canCreateMessageEvent data={{ member: { id: "operator", chapterId: "west", initials: "ES" } }} api={api} onNotice={vi.fn()} />
    </KeptDraftsProvider>
  </GroupTimeZonesProvider></LanguageProvider>;
}

async function mount(lang, initial = west) {
  const thread = {
    id: "conv", memberName: "Example Person", memberInitials: "EP", preview: "Newest", updatedAt: "2026-12-01T09:00:00Z", awaitingReply: true,
    messages: ["A", "B"].map(id => ({ id, conversation_id: "conv", sender_kind: "member", sender_name: "Example Person",
      body: id, created_at: "2026-12-01T09:00:00Z", reactions: [] })),
  };
  const save = vi.fn(async () => ({ created: true }));
  const api = {
    loadDesk: async () => ({ queue: [], threads: [thread], broadcasts: [], formsInbox: [],
      kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 } }),
    createEventFromMessage: save,
    messageAction: async () => ({ canEdit: true, saved: false, reminders: [], reactions: [] }),
  };
  const page = value => <Shell lang={lang} api={api} value={value} />;
  const view = render(page(initial));
  fireEvent.click(await screen.findByText("Newest"));
  const dialog = await screen.findByRole("dialog", { name: "Example Person" });
  const open = index => {
    fireEvent.click(within(dialog).getAllByRole("button", { name: t(lang, "steward.messageToEvent") })[index]);
    return dialog.querySelector(".cwk-event-from-message");
  };
  return { open, save, change: value => view.rerender(page(value)), dialog };
}

const type = (field, value) => fireEvent.change(field, { target: { value } });
const fill = (form, title = "Meeting A", startsAt = "2027-01-20T21:45") => {
  for (const [key, value] of Object.entries({ title, startsAt, id: "meeting", location: "Hall", summary: "Agenda", checkInCode: "SG-ABC123" })) {
    type(form.elements.namedItem(key), value);
  }
};
const submit = async form => act(async () => { fireEvent.click(form.querySelector('button[type="submit"]')); });

describe.each(["en", "es"])("steward message event draft clock (%s)", lang => {
  it.each([["refused Pacific to Eastern", west, east], ["unknown to held", pending, held]])(
    "requires re-entry on restore: %s", async (_, initial, next) => {
      const { open, save, change } = await mount(lang, initial);
      const a = open(0);
      fill(a);
      if (initial === west) save.mockRejectedValueOnce({ code: "23514" });
      await submit(a);
      if (initial === west) expect(save).toHaveBeenCalledExactlyOnceWith("A", expect.objectContaining({ startsAt: "2027-01-21T05:45:00.000Z" }));
      else expect(save).not.toHaveBeenCalled();
      save.mockClear();
      fill(open(1), "Meeting B", "2027-01-22T12:30");
      change(next);
      const restored = open(0);
      const field = restored.elements.startsAt;
      expect(field).toHaveValue("2027-01-20T21:45");
      expect(field.validationMessage).toMatch(lang === "en" ? /enter the time again/ : /vuelve a ingresar la hora/);
      await submit(restored);
      await act(async () => { fireEvent.submit(restored); });
      expect(save).not.toHaveBeenCalled();
      type(field, "2027-03-14T02:30");
      await submit(restored);
      expect(save).not.toHaveBeenCalled();
      type(field, "2027-03-14T03:30");
      await submit(restored);
      expect(save).toHaveBeenCalledExactlyOnceWith("A", expect.objectContaining({ title: "Meeting A", startsAt: "2027-03-14T07:30:00.000Z" }));
      const b = open(1);
      expect(b.elements.title).toHaveValue("Meeting B");
      expect(b.elements.startsAt).toHaveValue("2027-01-22T12:30");
      expect(b.elements.startsAt).toBeInvalid();
      expect(open(0).elements.startsAt).toHaveValue("");
    },
  );

  it("asks before Close when only a time was typed, and starts empty after Discard", async () => {
    const { open, dialog } = await mount(lang);
    const press = (key) => fireEvent.click(screen.getByRole("button", { name: t(lang, key) }));
    type(open(0).elements.startsAt, "2027-01-20T21:45");
    press("dialogs.close");
    expect(await screen.findByText(t(lang, "casework.workspace.discardForm"))).toBeVisible();
    press("casework.workspace.keepEditing");
    expect(dialog.querySelector(".cwk-event-from-message").elements.startsAt).toHaveValue("2027-01-20T21:45");
    press("dialogs.close");
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "casework.workspace.discardAndClose") }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    fireEvent.click(screen.getByText("Newest"));
    const again = await screen.findByRole("dialog", { name: "Example Person" });
    fireEvent.click(within(again).getAllByRole("button", { name: t(lang, "steward.messageToEvent") })[0]);
    const field = again.querySelector(".cwk-event-from-message").elements.startsAt;
    expect(field).toHaveValue("");
    // A time typed and cleared again leaves nothing to ask about.
    type(field, "2027-01-20T21:45");
    type(field, "");
    press("dialogs.close");
    await waitFor(() => expect(again).not.toBeInTheDocument());
  });

  it("retries unchanged on the same chapter clock, then clears only the sent draft", async () => {
    const { open, save, change } = await mount(lang);
    save.mockRejectedValueOnce({ code: "23514" });
    const a = open(0);
    fill(a);
    await submit(a);
    fill(open(1), "Meeting B", "2027-01-22T12:30");
    change(clock("America/Los_Angeles"));
    await submit(open(0));
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]).toEqual(save.mock.calls[0]);
    expect(open(0).elements.startsAt).toHaveValue("");
    expect(open(1).elements.startsAt).toHaveValue("2027-01-22T12:30");
  });

  it.each(["B", "retyped A"])("a late success cannot clear or close %s", async which => {
    const { open, save, dialog } = await mount(lang);
    let done;
    save.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    const a = open(0);
    fill(a);
    await submit(a);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const b = open(1);
    fill(b, "Meeting B", "2027-01-22T12:30");
    const current = which === "B" ? b : open(0);
    if (which !== "B") {
      type(current.elements.startsAt, "2027-01-20T21:30");
      type(current.elements.startsAt, "2027-01-20T21:45");
    }
    await act(async () => { done({ created: true }); });
    expect(dialog.querySelector(".cwk-event-from-message")).toBe(current);
    expect(current.elements.startsAt).toHaveValue(which === "B" ? "2027-01-22T12:30" : "2027-01-20T21:45");
    expect(open(1).elements.title).toHaveValue("Meeting B");
    expect(open(0).elements.startsAt).toHaveValue(which === "B" ? "" : "2027-01-20T21:45");
  });
});
