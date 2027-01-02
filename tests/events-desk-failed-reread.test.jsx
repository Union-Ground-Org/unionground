// #15939: saving one event reads the event list again. When that read gets no
// answer the Events desk keeps its page, the form being typed and the focus,
// under a notice with Try again. A refusal still closes the desk, and then only
// a good read opens it. The list is read by the desk's own loader; only the
// server is a double.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { catalogue } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadEventsDesk } from "../src/lib/memberApi.js";
import { EventsDeskView } from "../src/views/EventsDeskView.jsx";

const soon = new Date(Date.now() + 7 * 86400000).toISOString();
const GOOD = { data: [{ id: "chapter-meeting", title: "Chapter meeting", startsAt: soon, startsLabel: "Soon", location: "Union hall", summary: "", version: 1, eventKind: "meeting" }], error: null, status: 200 };
const NO_ANSWER = {
  "a server error": { data: null, status: 500, error: { code: "XX000", message: "server trouble" } },
  "a statement time-out": { data: null, status: 500, error: { code: "57014", message: "canceling statement due to statement timeout" } },
  "a dropped connection": { data: null, status: 0, error: { code: "", message: "TypeError: Failed to fetch" } },
};
const REFUSED = {
  "the database's refusal": { data: null, status: 403, error: { code: "42501", message: "permission denied" } },
  "a 401 with no code": { data: null, status: 401, error: { message: "Unauthorized" } },
};

afterEach(() => { cleanup(); clearDeviceParityState(); });

function openDesk(lang, ...answers) {
  const rpc = vi.fn(async () => (answers.length > 1 ? answers.shift() : answers[0]));
  const api = { loadDesk: () => loadEventsDesk({ rpc }, lang), setEventQuorum: vi.fn(async () => ({ version: 2, changed: true })), loadEventQuorum: vi.fn(async () => []) };
  render(<LanguageProvider lang={lang}><EventsDeskView api={api} onNotice={vi.fn()} chapterName="Alder Falls" /></LanguageProvider>);
  return { rpc, copy: catalogue[lang] };
}

async function typeThenSaveAnother(copy) {
  await screen.findByRole("heading", { name: "Chapter meeting" });
  fireEvent.click(screen.getByRole("button", { name: copy["admin.newEvent"] }));
  const title = screen.getByLabelText(copy["admin.fieldTitle"]);
  fireEvent.change(title, { target: { value: "Night shift safety meeting" } });
  const quorum = document.querySelector(".xus-quorum-form");
  fireEvent.change(quorum.querySelector("input"), { target: { value: "12" } });
  title.focus();
  await act(async () => { fireEvent.submit(quorum); });
  return title;
}
const tryAgain = (copy) => act(async () => { fireEvent.click(screen.getByRole("button", { name: copy["app.tryAgain"] })); });

describe.each(["en", "es"])("the Events desk, language=%s", (lang) => {
  it.each(Object.keys(NO_ANSWER))("keeps the typed event through %s on the reread, until a good read", async (kind) => {
    const { rpc, copy } = openDesk(lang, GOOD, NO_ANSWER[kind], NO_ANSWER[kind], GOOD);
    const title = await typeThenSaveAnother(copy);
    const kept = () => {
      expect(title.isConnected).toBe(true);
      expect(title).toHaveValue("Night shift safety meeting");
      expect(screen.getByRole("heading", { name: "Chapter meeting" })).toBeInTheDocument();
    };
    expect(await screen.findByText(copy["toast.reloadFailed"])).toHaveAttribute("role", "alert");
    expect(screen.queryByText(copy["toast.loadFailed"])).not.toBeInTheDocument();
    kept();
    expect(title).toHaveFocus();
    await tryAgain(copy);
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(await screen.findByText(copy["toast.reloadFailed"])).toBeInTheDocument();
    kept();
    await tryAgain(copy);
    await waitFor(() => expect(screen.queryByText(copy["toast.reloadFailed"])).not.toBeInTheDocument());
    kept();
  });

  it.each(Object.keys(REFUSED))("closes on %s, and only a good read opens it again", async (kind) => {
    const { copy } = openDesk(lang, GOOD, REFUSED[kind], NO_ANSWER["a server error"], GOOD);
    const title = await typeThenSaveAnother(copy);
    const closed = async () => {
      expect(await screen.findByText(copy["toast.loadFailed"])).toHaveAttribute("role", "alert");
      expect(title.isConnected).toBe(false);
      expect(screen.queryByRole("heading", { name: "Chapter meeting" })).not.toBeInTheDocument();
    };
    await closed();
    await tryAgain(copy);
    await closed();
    await tryAgain(copy);
    expect(await screen.findByRole("heading", { name: "Chapter meeting" })).toBeInTheDocument();
  });

  it("says that a first load failed and offers Try again", async () => {
    const { copy } = openDesk(lang, NO_ANSWER["a server error"], GOOD);
    const alert = await screen.findByText(copy["toast.loadFailed"]);
    expect(within(alert.parentElement).getByRole("button", { name: copy["app.tryAgain"] })).toBeInTheDocument();
    // Neither an empty list nor one still loading is claimed.
    expect(screen.queryByText(copy["eventsDesk.empty"])).not.toBeInTheDocument();
    expect(screen.queryByText(copy["eventsDesk.loading"])).not.toBeInTheDocument();
    await tryAgain(copy);
    expect(await screen.findByRole("heading", { name: "Chapter meeting" })).toBeInTheDocument();
  });

  it("keeps an event typed before the first read failed, and through a retry that fails too", async () => {
    const waiting = [Promise.withResolvers(), Promise.withResolvers()];
    const { copy } = openDesk(lang, waiting[0].promise, waiting[1].promise, GOOD);
    fireEvent.click(await screen.findByRole("button", { name: copy["admin.newEvent"] }));
    const title = screen.getByLabelText(copy["admin.fieldTitle"]);
    fireEvent.change(title, { target: { value: "Night shift safety meeting" } });
    for (const read of waiting) {
      await act(async () => { read.resolve(NO_ANSWER["a server error"]); });
      expect(await screen.findByText(copy["toast.loadFailed"])).toBeInTheDocument();
      expect(title.isConnected).toBe(true);
      expect(title).toHaveValue("Night shift safety meeting");
      await tryAgain(copy);
    }
    expect(await screen.findByRole("heading", { name: "Chapter meeting" })).toBeInTheDocument();
    expect(title).toHaveValue("Night shift safety meeting");
  });

  it("stays closed while Try again reads after a refusal, and the keyboard goes on from the desk", async () => {
    const waiting = Promise.withResolvers();
    const { copy } = openDesk(lang, REFUSED["the database's refusal"], waiting.promise);
    const retry = await screen.findByRole("button", { name: copy["app.tryAgain"] });
    retry.focus();
    await tryAgain(copy);
    expect(document.querySelector(".screen")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent(copy["eventsDesk.loading"]);
    expect(screen.queryByRole("button", { name: copy["admin.newEvent"] })).not.toBeInTheDocument();
    await act(async () => { waiting.resolve(GOOD); });
    expect(await screen.findByRole("heading", { name: "Chapter meeting" })).toBeInTheDocument();
  });
});
