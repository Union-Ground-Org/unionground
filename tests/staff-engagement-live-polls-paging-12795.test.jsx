// UX-UG-AUDIT-WEB-LONG-LISTS-NO-PAGING-20261207 (#12795, U04-2,
// U04-3, U04-5, U04-8, U04-15, U04-R2-1, U04-R2-6): Live polls drew about 100
// full cards in one column (about 31,000 px), closed ones as large as live
// ones, with no status filter and no end. The list now has the Surveys tab's
// status chips, puts open, scheduled and draft polls first, shows a closed
// poll as one row whose card opens on demand, and pages twenty at a time.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);

// 100 fictional polls, stored closed-first the way the demo returns them:
// 94 closed, 2 cancelled, then 2 open, 1 scheduled and 1 draft at the end.
function polls() {
  const rows = [];
  for (let index = 0; index < 96; index += 1) rows.push({ id: `closed-${index}`, title: `Closed poll ${index}`, state: index < 94 ? "closed" : "cancelled", voteCount: 40 + index, attendance: { roster: 50, rsvpYes: 30, checkedIn: 25 }, results: [] });
  rows.push({ id: "open-1", title: "Open poll 1", state: "open", voteCount: 3, attendance: {}, results: [] });
  rows.push({ id: "scheduled-1", title: "Scheduled poll 1", state: "scheduled", voteCount: 0, attendance: {}, results: [] });
  rows.push({ id: "open-2", title: "Open poll 2", state: "open", voteCount: 5, attendance: {}, results: [] });
  rows.push({ id: "draft-1", title: "Draft poll 1", state: "draft", voteCount: 0, attendance: {}, results: [] });
  return rows;
}

function client(livePolls = polls()) {
  return {
    rpc: vi.fn(async (name) => {
      if (name === "get_staff_engagement_snapshot") return { data: { surveys: [], livePolls, pulsePrompts: [], channels: [], members: [], presence: { online: 0 }, delivery: {} }, error: null };
      if (name === "get_member_organization_configuration") return { data: { switches: {} }, error: null };
      return { data: {}, error: null };
    }),
  };
}

async function openPolls(lang = "en", livePolls) {
  render(<LanguageProvider lang={lang}><StaffEngagement client={client(livePolls)} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? "Votaciones en vivo" : "Live polls" }));
  return screen.findByRole("group", { name: lang === "es" ? "Mostrar votaciones" : "Show polls" });
}

const pollTitles = () => screen.getAllByRole("heading", { level: 3 }).map((node) => node.textContent).filter((text) => / poll \d+$/u.test(text));

describe("staff live polls are filtered and paged (#12795)", () => {
  it("puts open, scheduled and draft polls first and shows twenty a page with an end", async () => {
    const filter = await openPolls();
    expect(within(filter).getByRole("button", { name: "All 100" })).toHaveAttribute("aria-pressed", "true");
    expect(within(filter).getByRole("button", { name: "Open 3" })).toBeInTheDocument();
    expect(within(filter).getByRole("button", { name: "Drafts 1" })).toBeInTheDocument();
    expect(within(filter).getByRole("button", { name: "Closed 96" })).toBeInTheDocument();
    const titles = pollTitles();
    expect(titles).toHaveLength(20);
    expect(titles.slice(0, 5)).toEqual(["Open poll 1", "Open poll 2", "Scheduled poll 1", "Draft poll 1", "Closed poll 0"]);
    const pager = screen.getByRole("navigation", { name: "Live poll pages" });
    expect(within(pager).getByText("Showing 1–20 of 100 polls")).toBeInTheDocument();
    fireEvent.click(within(pager).getByRole("button", { name: "Page 5" }));
    expect(pollTitles().at(-1)).toBe("Closed poll 95");
    expect(within(pager).getByText("Showing 81–100 of 100 polls")).toBeInTheDocument();
  });

  it("shows a closed poll as one row whose card opens on demand", async () => {
    await openPolls();
    const row = screen.getByRole("heading", { name: "Closed poll 0" }).closest("article");
    expect(row).toHaveClass("eng-poll-closed");
    expect(within(row).getByText("40 votes")).toBeInTheDocument();
    expect(within(row).queryByText("RSVP yes")).toBeNull();
    const toggle = within(row).getByRole("button", { name: "Show details, Closed poll 0" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(within(row).getByRole("button", { name: "Hide details, Closed poll 0" })).toHaveAttribute("aria-expanded", "true");
    expect(within(row).getByText("RSVP yes")).toBeInTheDocument();
    // An open poll keeps its full card.
    expect(screen.getByRole("heading", { name: "Open poll 1" }).closest("article")).toHaveClass("eng-card");
  });

  it("filters by status, back to page one", async () => {
    const filter = await openPolls();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Live poll pages" })).getByRole("button", { name: "Next" }));
    fireEvent.click(within(filter).getByRole("button", { name: "Open 3" }));
    expect(pollTitles()).toEqual(["Open poll 1", "Open poll 2", "Scheduled poll 1"]);
    expect(screen.getByText("Showing 1–3 of 3 polls")).toBeInTheDocument();
    fireEvent.click(within(filter).getByRole("button", { name: "Closed 96" }));
    expect(pollTitles()[0]).toBe("Closed poll 0");
    expect(pollTitles()).toHaveLength(20);
  });

  it("speaks Spanish", async () => {
    const filter = await openPolls("es");
    expect(within(filter).getByRole("button", { name: "Cerradas 96" })).toBeInTheDocument();
    expect(screen.getByText("Se muestran 1–20 de 100 votaciones")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Ver detalles, Closed poll/u }).length).toBeGreaterThan(0);
  });
});

// Ledger 1557 (#13781 read): closing a poll replaced its card with a row at
// the end of the order, often on another page, and focus fell to the page.
describe("a poll that moves keeps the person's place (#12795)", () => {
  // The rows change when the transition is saved, as the next read returns.
  function movingClient(rows) {
    return {
      rpc: vi.fn(async (name, args) => {
        if (name === "transition_organization_live_poll") {
          const poll = rows.find((item) => item.id === args.p_poll_id);
          poll.state = args.p_action === "close" ? "closed" : args.p_action === "cancel" ? "cancelled" : args.p_action === "open" ? "open" : "scheduled";
          return { data: { ok: true }, error: null };
        }
        if (name === "get_staff_engagement_snapshot") return { data: { surveys: [], livePolls: rows.map((item) => ({ ...item })), pulsePrompts: [], channels: [], members: [], presence: { online: 0 }, delivery: {} }, error: null };
        if (name === "get_member_organization_configuration") return { data: { switches: {} }, error: null };
        return { data: {}, error: null };
      }),
    };
  }
  async function openMoving(rows, lang = "en") {
    render(<LanguageProvider lang={lang}><StaffEngagement client={movingClient(rows)} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: lang === "es" ? "Votaciones en vivo" : "Live polls" }));
    return screen.findByRole("group", { name: lang === "es" ? "Mostrar votaciones" : "Show polls" });
  }
  const closeButtonOf = (title) => within(screen.getByRole("heading", { level: 3, name: title }).closest("article")).getByRole("button", { name: "Close" });

  it("turns to the page a closed poll moved to, focuses its row and says where it went", async () => {
    await openMoving(polls());
    fireEvent.click(closeButtonOf("Open poll 1"));
    const details = await screen.findByRole("button", { name: "Show details, Open poll 1" });
    await vi.waitFor(() => expect(details).toHaveFocus());
    // Closed polls keep the stored order, so it is the last of 100: page 5.
    expect(within(screen.getByRole("navigation", { name: "Live poll pages" })).getByText("Showing 81–100 of 100 polls")).toBeInTheDocument();
    expect(await screen.findByText("Poll closed. It is now on page 5.")).toHaveAttribute("aria-live", "polite");
  });

  it("names the filter that now holds a poll the chosen filter no longer shows, and focuses that chip", async () => {
    const filter = await openMoving(polls());
    fireEvent.click(within(filter).getByRole("button", { name: "Open 3" }));
    fireEvent.click(closeButtonOf("Open poll 2"));
    const closedChip = await within(filter).findByRole("button", { name: "Closed 97" });
    await vi.waitFor(() => expect(closedChip).toHaveFocus());
    expect(await screen.findByText("Poll closed. It is now under Closed.")).toHaveAttribute("aria-live", "polite");
  });

  it("focuses an opened poll's heading where it now sits, without saying its receipt twice", async () => {
    await openMoving(polls());
    const card = screen.getByRole("heading", { level: 3, name: "Draft poll 1" }).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: "Open" }));
    expect(await screen.findByText("It is now on page 1.")).toHaveAttribute("aria-live", "polite");
    await vi.waitFor(() => expect(screen.getByRole("heading", { level: 3, name: "Draft poll 1" })).toHaveFocus());
    expect(screen.getAllByText("Poll opened.")).toHaveLength(1);
  });

  it("says nothing of pages on a one-page list, in Spanish too", async () => {
    const rows = polls().slice(94);
    await openMoving(rows, "es");
    const card = screen.getByRole("heading", { level: 3, name: "Open poll 1" }).closest("article");
    fireEvent.click(within(card).getByRole("button", { name: "Cerrar" }));
    const details = await screen.findByRole("button", { name: "Ver detalles, Open poll 1" });
    await vi.waitFor(() => expect(details).toHaveFocus());
    expect(await screen.findByText("Votación cerrada.")).toHaveAttribute("aria-live", "polite");
  });
});

