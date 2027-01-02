import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemberReportExplanation } from "../src/features/analytics/ui/MemberReportExplanation.jsx";
import { afterRenderingUpdate, enableFocusFixup } from "./helpers/focusFixup.js";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { NumbersView } from "../src/views/NumbersView.jsx";

const first = { locked: false, readAt: "2026-12-11T01:00:00Z", participationCount: 3, followThroughCount: 1,
  events: [{ id: "a".repeat(64), eventType: "authorized_contact", occurredAt: "2026-12-10T02:30:00Z", participation: true, followThrough: true }],
  nextCursor: { occurredAt: "2026-12-10T02:30:00Z", id: "a".repeat(64) } };
function clientWith(...results) {
  const rpc = vi.fn();
  results.forEach((data) => rpc.mockResolvedValueOnce(data instanceof Error ? { error: data } : { data }));
  return { rpc };
}
function view(client, overrides = {}) {
  return <MemberReportExplanation client={client} organizationId="org-a" memberId="member-a" sessionKey="session-a" {...overrides} />;
}
async function open() {
  fireEvent.click(screen.getByRole("button", { name: "How is this counted?" }));
}

describe("the complete personal score explanation", () => {
  it("reads only on request, shows the whole rule, and paginates server totals without guessing from the page", async () => {
    const client = clientWith(first, { ...first, events: [{ ...first.events[0], id: "b".repeat(64), eventType: "poll_vote", followThrough: false }], nextCursor: null });
    render(view(client));
    expect(client.rpc).not.toHaveBeenCalled();
    await open();
    await screen.findByText("Committee member contact about you");
    expect(client.rpc).toHaveBeenNthCalledWith(1, "get_my_analytics_counted_events", {
      p_expected_organization_id: "org-a", p_page_size: 25, p_before_at: null, p_before_id: null,
    });
    expect(screen.getByText(/10 points.*180 days.*100/u)).toBeVisible();
    expect(screen.getByText(/20 points.*90 days.*100/u)).toBeVisible();
    expect(screen.getByText(/50 points.*two characters.*50 points/u)).toBeVisible();
    expect(screen.getByText(/equal average.*rounded/u)).toBeVisible();
    expect(screen.getByText(/No score.*no counted meeting/u)).toBeVisible();
    expect(screen.getByText("3 participation events; 1 also counts for follow-through.")).toBeVisible();
    expect(screen.queryByText(first.events[0].id)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load older meetings" }));
    await screen.findByText("Vote");
    expect(client.rpc.mock.calls[1][1]).toMatchObject({ p_expected_organization_id: "org-a", p_before_at: first.nextCursor.occurredAt, p_before_id: first.nextCursor.id });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Load older meetings" })).not.toBeInTheDocument();
  });

  it("keeps loaded rows after a failed next page and retries that page", async () => {
    const client = clientWith(first, new Error("network fetch failed"), { ...first, events: [], nextCursor: null });
    render(view(client));
    await open();
    await screen.findByText("Committee member contact about you");
    const older = screen.getByRole("button", { name: "Load older meetings" });
    older.focus();
    fireEvent.click(older);
    expect(await screen.findByRole("alert")).toHaveTextContent(/connection/u);
    expect(screen.getByText("Committee member contact about you")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(3));
    expect(client.rpc.mock.calls[2][1]).toEqual(client.rpc.mock.calls[1][1]);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  // #8477: a browser takes focus off a button that becomes disabled, so the
  // place a keyboard reader had was lost as soon as the next page was asked for.
  it.each([
    ["Try again, with the alert, when the page fails", { error: new Error("network fetch failed") }, () => screen.queryByRole("alert"), () => screen.getByRole("button", { name: "Try again" })],
    ["the list's heading when the last page arrives", { data: { ...first, events: [{ ...first.events[0], id: "b".repeat(64), eventType: "poll_vote" }], nextCursor: null } },
      () => screen.queryByText("Vote"), () => screen.getByRole("heading", { name: "What counted for you" })],
  ])("keeps focus on Load older events while it loads, then moves it to %s", async (_place, answer, shown, target) => {
    enableFocusFixup();
    let settle;
    const client = { rpc: vi.fn().mockResolvedValueOnce({ data: first }).mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; })) };
    render(view(client));
    await open();
    await screen.findByText("Committee member contact about you");
    const older = screen.getByRole("button", { name: "Load older meetings" });
    older.focus();
    fireEvent.click(older);
    await afterRenderingUpdate();
    expect(older).toHaveFocus();
    expect(older).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(older);
    expect(client.rpc).toHaveBeenCalledTimes(2);
    // Read where focus is at the moment the answer is on the page, not later.
    let focused = null;
    const observer = new MutationObserver(() => { if (!focused && shown()) focused = document.activeElement; });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    settle(answer);
    await waitFor(() => expect(shown()).not.toBeNull());
    observer.disconnect();
    expect(focused).toBe(target());
    await afterRenderingUpdate();
    expect(target()).toHaveFocus();
  });

  // The same loss on the other two buttons: pressing either took it off the page.
  describe("keeps a keyboard reader's place through Try again and Refresh events, as a browser moves focus", () => {
    const last = { ...first, events: [{ ...first.events[0], id: "b".repeat(64), eventType: "poll_vote" }], nextCursor: null };
    const more = { ...last, nextCursor: { occurredAt: last.events[0].occurredAt, id: last.events[0].id } };
    const down = () => ({ error: new Error("network fetch failed") });
    const button = (name) => screen.getByRole("button", { name });
    const heading = () => screen.getByRole("heading", { name: "What counted for you" });
    const alert = () => screen.queryByRole("alert");
    const row = (name) => () => screen.queryByText(name);

    // Every read is answered by hand; the first `answers` are given on opening.
    async function opened(...answers) {
      enableFocusFixup();
      const waiting = [];
      const client = { rpc: vi.fn(() => new Promise((resolve) => { waiting.push(resolve); })) };
      render(view(client));
      await open();
      const settle = async (answer) => { await act(async () => { waiting.shift()(answer); }); await afterRenderingUpdate(); };
      for (const answer of answers) {
        await settle(answer);
        if (answer !== answers.at(-1)) fireEvent.click(button("Load older meetings"));
      }
      // Press a button, prove it keeps focus while it loads, answer, and give
      // back where focus was at the moment `shown` first came onto the page.
      return async function press(name, answer, shown) {
        const pressed = button(name);
        pressed.focus();
        fireEvent.click(pressed);
        await afterRenderingUpdate();
        expect(alert()).toBeNull();
        expect(pressed).toHaveFocus();
        expect(pressed).toHaveAttribute("aria-disabled", "true");
        const reads = client.rpc.mock.calls.length;
        fireEvent.click(pressed);
        expect(client.rpc).toHaveBeenCalledTimes(reads);
        let focused = null;
        const observer = new MutationObserver(() => { if (!focused && shown()) focused = document.activeElement; });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        waiting.shift()(answer);
        await waitFor(() => expect(shown()).not.toBeNull());
        observer.disconnect();
        await afterRenderingUpdate();
        expect(document.activeElement).toBe(focused);
        return focused;
      };
    }

    it("stays on Try again when the page fails again, then moves to the next Load older events", async () => {
      const press = await opened({ data: first }, down());
      expect(await press("Try again", down(), alert)).toBe(button("Try again"));
      expect(await press("Try again", { data: more }, row("Vote"))).toBe(button("Load older meetings"));
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    });

    it("moves from Try again to the list's heading when there is nothing more to load", async () => {
      const press = await opened({ data: first }, down());
      expect(await press("Try again", { data: last }, row("Vote"))).toBe(heading());
    });

    it("moves from Try again to the list's heading when the first read comes through", async () => {
      const press = await opened(down());
      expect(await press("Try again", down(), alert)).toBe(button("Try again"));
      expect(await press("Try again", { data: first }, row("Committee member contact about you"))).toBe(heading());
    });

    it("stays on Refresh events when it succeeds, and moves to Try again when it fails", async () => {
      const press = await opened({ data: first });
      expect(await press("Refresh meetings", { data: last }, row("Vote"))).toBe(button("Refresh meetings"));
      expect(await press("Refresh meetings", down(), alert)).toBe(button("Try again"));
      expect(screen.queryByRole("button", { name: "Refresh meetings" })).toBeNull();
    });

    // Refresh events can be reached while another read is under way.
    it.each([
      ["the next page arrives", { data: last }, "Refresh meetings"],
      ["the next page fails", down(), "Refresh meetings"],
      ["the refusal takes the list and its buttons away", { error: Object.assign(new Error("refused"), { code: "42501" }) }, "Try again"],
    ])("lets a reader who tabbed on to Refresh events keep it while it is there: %s", async (_how, answer, place) => {
      enableFocusFixup();
      const waiting = [];
      render(view({ rpc: vi.fn(() => new Promise((resolve) => { waiting.push(resolve); })) }));
      await open();
      await act(async () => { waiting.shift()({ data: first }); });
      button("Load older meetings").focus();
      fireEvent.click(button("Load older meetings"));
      button("Refresh meetings").focus();
      await act(async () => { waiting.shift()(answer); });
      await afterRenderingUpdate();
      expect(button(place)).toHaveFocus();
    });

    it("leaves focus alone when the reader has moved on while it loads", async () => {
      const waiting = [];
      enableFocusFixup();
      render(view({ rpc: vi.fn(() => new Promise((resolve) => { waiting.push(resolve); })) }));
      await open();
      await act(async () => { waiting.shift()({ data: first }); });
      const elsewhere = button("How is this counted?");
      for (const [name, answer] of [["Refresh meetings", down()], ["Try again", { data: first }], ["Load older meetings", down()]]) {
        button(name).focus();
        fireEvent.click(button(name));
        elsewhere.focus();
        await act(async () => { waiting.shift()(answer); });
        await afterRenderingUpdate();
        expect(elsewhere).toHaveFocus();
      }
    });
  });

  it.each([{ code: "42501" }, { code: "22023" }, { name: "WriterSessionChanged" }])("discards rows after a refused or invalid continuation (%o)", async (reason) => {
    const failure = Object.assign(new Error("refused continuation"), reason);
    const client = clientWith(first, failure, { ...first, nextCursor: null });
    render(view(client));
    await open();
    await screen.findByText("Committee member contact about you");
    fireEvent.click(screen.getByRole("button", { name: "Load older meetings" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("Committee member contact about you")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Committee member contact about you");
    expect(client.rpc.mock.calls[2][1]).toMatchObject({ p_before_at: null, p_before_id: null });
  });

  it.each([false, true])("is connected to the scoped reader in My reports (alternate layout: %s)", async (alt) => {
    const client = clientWith(first);
    render(<LanguageProvider lang="en"><NumbersView alt={alt} data={{ member: { id: "member-a", organizationId: "org-a" } }} reportClient={client} reportSessionKey="session-a" /></LanguageProvider>);
    await open();
    await screen.findByText("Committee member contact about you");
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it("distinguishes empty, quarterly lock, malformed reply and transport failure", async () => {
    const client = clientWith({ ...first, events: [], participationCount: 0, followThroughCount: 0, nextCursor: null },
      { locked: true, events: [], participationCount: null, followThroughCount: null, nextCursor: null },
      { events: [] }, new Error("network fetch failed"));
    render(view(client));
    await open();
    await screen.findByText("No counted meetings in the last 180 days.");
    fireEvent.click(screen.getByRole("button", { name: "Refresh meetings" }));
    await screen.findByText(/Answer this quarter's survey/u);
    expect(screen.queryByText(/3 participation meetings/u)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh meetings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/incomplete/u);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/connection/u);
  });

  it.each(["organizationId", "memberId", "sessionKey"])("discards an in-flight answer immediately when %s changes", async (field) => {
    let finish;
    const client = { rpc: vi.fn(() => new Promise((resolve) => { finish = resolve; })) };
    const { rerender } = render(view(client));
    await open();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    rerender(view(client, { [field]: "new-scope" }));
    await act(async () => { finish({ data: first }); });
    expect(screen.queryByText("Committee member contact about you")).not.toBeInTheDocument();
    expect(screen.queryByText(/3 participation meetings/u)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "How is this counted?" })).toHaveAttribute("aria-expanded", "false");
  });

  it("aborts its request on close and starts a fresh read when reopened", async () => {
    let finish;
    const abortSignal = vi.fn((signal) => { signal.addEventListener("abort", () => finish({ data: first })); return new Promise((resolve) => { finish = resolve; }); });
    const client = { rpc: vi.fn(() => ({ abortSignal })) };
    render(view(client));
    await open();
    fireEvent.click(screen.getByRole("button", { name: "How is this counted?" }));
    await act(async () => {});
    expect(abortSignal.mock.calls[0][0].aborted).toBe(true);
    expect(screen.queryByText("Committee member contact about you")).not.toBeInTheDocument();
    await open();
    expect(client.rpc).toHaveBeenCalledTimes(2);
  });

  it("does not render an empty answer when the selected session is unavailable", async () => {
    render(view(null));
    await open();
    expect(await screen.findByRole("alert")).toHaveTextContent(/signed-in organization/u);
    expect(screen.queryByText("No counted meetings in the last 180 days.")).not.toBeInTheDocument();
  });

  it("resets a repeating cursor without showing unknown event payloads", async () => {
    const unknown = { ...first, events: [{ ...first.events[0], eventType: "private payload", notes: "private note" }] };
    const client = clientWith(unknown, first);
    render(view(client));
    await open();
    await screen.findByText("Other recorded participation");
    expect(screen.queryByText(/private payload|private note/u)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load older meetings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/list changed/u);
    expect(screen.queryByText("Other recorded participation")).not.toBeInTheDocument();
  });

  it("keeps focus on the events heading when the last load-more control disappears", async () => {
    const client = clientWith(first, { ...first, events: [], nextCursor: null });
    render(view(client));
    await open();
    const older = await screen.findByRole("button", { name: "Load older meetings" });
    older.focus();
    fireEvent.click(older);
    await waitFor(() => expect(screen.getByRole("heading", { name: "What counted for you" })).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Load older meetings" })).not.toBeInTheDocument();
  });

  it("renders Spanish rules, real event kinds and the selected audience", async () => {
    render(view(clientWith(first), { lang: "es" }));
    fireEvent.click(screen.getByRole("button", { name: "¿Cómo se calcula?" }));
    await screen.findByText("Contacto de miembro del comité sobre ti");
    expect(screen.getByText(/alguna campaña activa a la que perteneces tiene 25 trabajadores activos o menos.*sin importar qué campaña tengas seleccionada/u)).toBeVisible();
    expect(screen.getByText(/^Participación:.*180 días/u)).toBeVisible();
    expect(screen.getByText(/asunto.*puntuación/u)).toBeVisible();
  });

  it("clarifies in English that any qualifying active chapter membership can expose the organization score regardless of selected chapter", async () => {
    render(view(clientWith(first), { lang: "en" }));
    await open();
    await screen.findByText("Committee member contact about you");
    expect(screen.getByText(/any active campaign you belong to has 25 or fewer active workers, regardless of which campaign you have selected\./u)).toBeVisible();
  });

  it("formats event dates in the person's group zone and handles an infinite event date honestly", async () => {
    const client = clientWith({ ...first, nextCursor: null, events: [...first.events, { ...first.events[0], id: "b".repeat(64), occurredAt: "infinity" }] });
    render(<GroupTimeZonesProvider value={{ zones: { released: true, personTimeZone: "Pacific/Honolulu" }, ready: true }}>{view(client)}</GroupTimeZonesProvider>);
    await open();
    await screen.findByText("No finite date recorded");
    expect(screen.getByText(/Dec 9, 2026/u)).toBeVisible();
  });
});
