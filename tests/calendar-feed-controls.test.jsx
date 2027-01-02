import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogue } from "../src/lib/i18n.js";
import { getCalendarFeedStatus } from "../src/lib/memberApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { EventsView } from "../src/views/EventsView.jsx";
import { SettingsView } from "../src/views/SettingsView.jsx";
import { useLayoutEffect, useRef } from "react";
import { useCalendarFeed } from "../src/lib/useCalendarFeed.js";

// The Events line speaks in the form of SpokenMessage (#17086); the Settings line may still have the status role.
const speaks = (element) => element.getAttribute("role") === "status" || element.getAttribute("aria-live") === "polite";

const data = {
  member: { id: "member-a" },
  events: [{ id: "event-a", title: "Chapter meeting", startsAt: "2026-12-01T15:00:00Z" }],
};

const cases = [
  ["en", "Get calendar link", "Get live calendar link", "Get a new calendar link", "Turn off calendar link", "Calendar link status couldn’t be checked.", "Try again", "Your current link will stop working. Update any calendar apps that use it with the new link."],
  ["es", "Obtener enlace de calendario", "Obtener enlace de calendario en vivo", "Obtener un enlace de calendario nuevo", "Desactivar enlace de calendario", "No se pudo comprobar el estado del enlace de calendario.", "Volver a intentar", "El enlace actual dejará de funcionar. Actualiza con el nuevo enlace las aplicaciones de calendario que lo usen."],
];

afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe.each([SettingsView, EventsView])("%s calendar feed", (View) => {
  it.each(cases)("does not read or expose live feed controls for the shared demo in %s", async (lang, settingsMint, eventsMint, replace, revoke) => {
    const read = vi.fn().mockResolvedValue(true);
    const rotate = vi.fn();
    const turnOff = vi.fn();
    const demoProps = View === SettingsView ? { sharedAccount: true } : { sharedDemoPersona: true };
    render(<LanguageProvider lang={lang}>
      <View data={data} lang={lang} {...demoProps} loadCalendarFeedStatus={read} onCalendarRotate={rotate} onCalendarRevoke={turnOff} />
    </LanguageProvider>);

    expect(read).not.toHaveBeenCalled();
    const notices = screen.getAllByText(catalogue[lang]["rpcError.sharedDemoPracticeOnly"]);
    expect(notices.some(speaks)).toBe(true);
    for (const name of [settingsMint, eventsMint, replace, revoke]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(rotate).not.toHaveBeenCalled();
    expect(turnOff).not.toHaveBeenCalled();
    if (View === EventsView) expect(screen.getByRole("button", { name: catalogue[lang]["mevents.snapshot"] })).toBeInTheDocument();
  });

  it.each(cases)("shows whether a feed exists on a fresh visit in %s", async (lang, settingsMint, eventsMint, replaceLabel, revokeLabel, statusError, retryLabel, replaceWarning) => {
    const mintLabel = View === SettingsView ? settingsMint : eventsMint;
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "offline" } })
      .mockResolvedValue({ data: true, error: null });
    const read = () => getCalendarFeedStatus({ rpc });
    const rotate = vi.fn().mockResolvedValue({ token: "fresh-token" });
    const revoke = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ revoked: true });
    const page = () => (
      <LanguageProvider lang={lang}>
        <View data={data} lang={lang} onCalendarRotate={rotate} onCalendarRevoke={revoke} loadCalendarFeedStatus={read} />
      </LanguageProvider>
    );

    const firstVisit = render(page());
    const mint = await screen.findByRole("button", { name: mintLabel });
    expect(screen.queryByRole("button", { name: revokeLabel })).not.toBeInTheDocument();
    expect(screen.queryByText(replaceWarning)).not.toBeInTheDocument();
    fireEvent.click(mint);
    const url = `${window.location.origin}/api/calendar?token=fresh-token`;
    expect(await screen.findByDisplayValue(url)).toBeInTheDocument();
    firstVisit.unmount();

    const freshVisit = render(page());
    expect(await screen.findByRole("button", { name: revokeLabel })).toBeInTheDocument();
    expect(screen.queryByDisplayValue(url)).not.toBeInTheDocument();
    const replace = screen.getByRole("button", { name: replaceLabel });
    const warning = screen.getByText(replaceWarning);
    expect(warning).toBeVisible();
    expect(replace.getAttribute("aria-describedby").split(" ")).toContain(warning.id);
    fireEvent.click(replace);
    expect(await screen.findByDisplayValue(url)).toBeInTheDocument();
    if (View === EventsView) expect(screen.queryByText(replaceWarning)).not.toBeInTheDocument();
    freshVisit.unmount();

    render(page());
    expect(screen.queryByRole("button", { name: revokeLabel })).not.toBeInTheDocument();
    expect(speaks(await screen.findByText(statusError))).toBe(true);
    expect(screen.queryByRole("button", { name: mintLabel })).not.toBeInTheDocument();
    const retry = screen.getByRole("button", { name: retryLabel });
    retry.focus();
    fireEvent.click(retry);
    const off = await screen.findByRole("button", { name: revokeLabel });
    // The view moves focus in an effect after the button appears (tooling ledger 928).
    await waitFor(() => expect(off).toHaveFocus());
    expect(screen.queryByDisplayValue(url)).not.toBeInTheDocument();
    expect(rpc.mock.calls).toEqual(Array.from({ length: 4 }, () => ["get_calendar_feed_status"]));
    expect(rotate).toHaveBeenCalledTimes(2);

    await act(async () => { fireEvent.click(off); });
    expect(off).toBeInTheDocument();
    expect(off).not.toHaveAttribute("aria-disabled");
    fireEvent.click(off);
    await waitFor(() => expect(revoke).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: mintLabel })).toHaveFocus());
    expect(screen.queryByRole("button", { name: revokeLabel })).not.toBeInTheDocument();
    expect(screen.queryByText(replaceWarning)).not.toBeInTheDocument();
  });

  it("discards a late active read after switching workers", async () => {
    let finishRead;
    const oldRead = () => new Promise((resolve) => { finishRead = resolve; });
    const readInactive = vi.fn().mockResolvedValue(false);
    const rotate = vi.fn();
    const revoke = vi.fn();
    const page = (scope, read) => (
      <View data={data} lang="en" calendarFeedScope={scope} loadCalendarFeedStatus={read} onCalendarRotate={rotate} onCalendarRevoke={revoke} />
    );

    const first = render(page("member-a", oldRead));
    expect(screen.getByText("Checking calendar link status…")).toBeInTheDocument();
    first.rerender(page("member-b", readInactive));
    await screen.findByRole("button", { name: /get (live )?calendar link/i });
    await act(async () => { finishRead(true); });
    expect(screen.queryByRole("button", { name: "Turn off calendar link" })).not.toBeInTheDocument();
  });
});

it("keeps only the calendar snapshot available during a restricted Events session", () => {
  const read = vi.fn().mockResolvedValue(true);
  render(<EventsView data={data} sessionRestricted loadCalendarFeedStatus={read} onCalendarRotate={vi.fn()} onCalendarRevoke={vi.fn()} />);

  expect(screen.getByRole("button", { name: "Download upcoming-meetings snapshot" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Get (live |a new )?calendar link|Turn off calendar link/ })).not.toBeInTheDocument();
  expect(read).not.toHaveBeenCalled();
});

// BUG in useCalendarFeed (#10102, tooling ledger 928): the [status] effect that
// moves focus consumed the pressed control whenever it ran with a status other
// than loading. When Retry was pressed before React had run the effect left
// over from the error render, that stale run (status "error", Retry still on
// the page) cleared the pending control, and when the link then loaded focus
// stayed on the page body. This harness presses Retry from a layout effect of
// the error render, which always runs before that render's passive effect, so
// the order is forced on every run.
function RetryBeforeTheErrorEffect({ loadStatus }) {
  const feed = useCalendarFeed(loadStatus, vi.fn(), vi.fn());
  const retryRef = useRef(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (feed.status !== "error" || pressed.current) return;
    pressed.current = true;
    retryRef.current.focus();
    retryRef.current.click();
  }, [feed.status]);
  if (feed.status === "error") return <button ref={retryRef} type="button" onClick={feed.retry}>Retry</button>;
  if (feed.status === "active") return <button ref={feed.nextActionRef} type="button">Turn off calendar link</button>;
  return <p>Loading</p>;
}

describe("calendar feed focus after Retry (#10102)", () => {
  it("moves focus to the next control even when Retry is pressed before the error render's effect has run", async () => {
    const loadStatus = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(true);
    render(<RetryBeforeTheErrorEffect loadStatus={loadStatus} />);
    const off = await screen.findByRole("button", { name: "Turn off calendar link" });
    await waitFor(() => expect(off).toHaveFocus());
    expect(loadStatus).toHaveBeenCalledTimes(2);
  });

  // The request belongs to its own attempt: a Retry that fails again ends it,
  // so a later, unrelated status change that removes Retry moves nothing.
  it("does not pull focus from the page body after a Retry that failed again", async () => {
    const loadStatus = vi.fn().mockRejectedValue(new Error("offline"));
    const rotate = vi.fn().mockResolvedValue({ token: "fictional-token" });
    function AfterAFailedRetry() {
      const feed = useCalendarFeed(loadStatus, rotate, vi.fn());
      // As the views do, Retry stays on the page while its attempt loads.
      if (feed.status === "error" || feed.retrying) {
        return <>
          <button key="retry" type="button" onClick={feed.retry}>Retry</button>
          <button key="create" type="button" onClick={() => { void feed.mint(); }}>Create calendar link</button>
        </>;
      }
      // Its own key, so React never reuses the Retry node for it (as in the views).
      if (feed.status === "active") return <button key="off" ref={feed.nextActionRef} type="button">Turn off calendar link</button>;
      return <p>Loading</p>;
    }
    render(<AfterAFailedRetry />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    retry.focus();
    fireEvent.click(retry);
    await waitFor(() => expect(loadStatus).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "Retry" })).toBe(retry);
    // The person moves on: focus is on the page body.
    retry.blur();
    expect(document.activeElement).toBe(document.body);
    // A later status change (a new link) removes Retry.
    fireEvent.click(screen.getByRole("button", { name: "Create calendar link" }));
    const off = await screen.findByRole("button", { name: "Turn off calendar link" });
    expect(retry.isConnected).toBe(false);
    await act(async () => {});
    expect(off).not.toHaveFocus();
    expect(document.activeElement).toBe(document.body);
  });
});
