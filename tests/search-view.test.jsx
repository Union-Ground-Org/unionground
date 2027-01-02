import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CASE_SEARCH_RPC } from "../src/features/cases/caseSearchApi.js";
import { SearchView } from "../src/views/SearchView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { SEARCH_PAGE_FIELD_ID } from "../src/lib/commandPalette.js";
import { readFileSync } from "node:fs";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function renderSearch(overrides = {}, theme = IDENTITY_WORKSPACE_THEME) {
  const props = {
    data: fallbackData,
    onProfile: vi.fn(),
    onAssistant: vi.fn(),
    onOpenResult: vi.fn(),
    onAskCompass: vi.fn(),
    ...overrides,
  };
  const view = render(
    <LanguageProvider lang={overrides.lang || "en"}>
      <WorkspaceThemeContext.Provider value={theme}>
        <SearchView {...props} />
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>,
  );
  props.unmount = view.unmount;
  return props;
}

describe("SearchView", () => {
  const member = { id: "member-1", organizationId: "org-1", chapterId: "chapter-1" };
  const structure = {
    organizationId: "org-1", chapterId: "chapter-1", charts: [{ chartKind: "union", nodes: [
      { id: "officer-1", nodeKind: "person", label: "Dolores Whitcombe", subtitle: "President", chapterId: "chapter-1" },
    ], edges: [] }],
  };

  // #12804 (U10-206, U10-208): an empty search was a field over a blank page.
  // It now offers the kinds the member has, with counts, and lists one kind on
  // request; typing takes over, and nothing is remembered between visits.
  it.each([
    ["en", IDENTITY_WORKSPACE_THEME, "Browse", "Meetings", "Showing 10 of 12. Type above to narrow them down."],
    ["es", IDENTITY_WORKSPACE_THEME, "Explorar", "Reuniones", "Se muestran 10 de 12. Escribe arriba para acotarlos."],
  ])("browses one kind at a time from an empty search (%s, %s)", (lang, theme, title, eventsLabel, showing) => {
    const events = Array.from({ length: 12 }, (_, index) => ({
      id: `event-${index}`, title: `Steward training ${index + 1}`, eventDate: "2026-12-20", type: "meeting",
    }));
    renderSearch({ lang, data: { ...fallbackData, events } }, theme);
    const browse = screen.getByRole("group", { name: title });
    const eventsChip = within(browse).getByRole("button", { name: new RegExp(`^${eventsLabel} 12$`) });
    expect(eventsChip).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("Steward training 1")).toBeNull();

    fireEvent.click(eventsChip);
    expect(eventsChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2, name: eventsLabel })).toBeInTheDocument();
    expect(screen.getByText("Steward training 1")).toBeInTheDocument();
    expect(screen.getByText(showing)).toBeInTheDocument();

    fireEvent.click(eventsChip);
    expect(eventsChip).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("Steward training 1")).toBeNull();

    fireEvent.click(eventsChip);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "training 3" } });
    expect(screen.queryByRole("group", { name: title })).toBeNull();
    expect(screen.queryByText(showing)).toBeNull();
  });

  it("offers only the kinds the member has, never a kind with nothing in it", () => {
    renderSearch({ lang: "en", data: {} }, IDENTITY_WORKSPACE_THEME);
    const chips = within(screen.getByRole("group", { name: "Browse" })).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).not.toContainEqual(expect.stringMatching(/^(Meetings|Issues) /));
    for (const chip of chips) expect(Number(chip.querySelector(".search-browse__count").textContent)).toBeGreaterThan(0);
  });

  // #12945 (U10-205): the page's field carries the id the top bar focuses on
  // this page, so the page shows one search, not two.
  it("gives its field the id the top bar focuses on the Search page", () => {
    renderSearch({ lang: "en", data: {} }, IDENTITY_WORKSPACE_THEME);
    expect(screen.getByRole("searchbox")).toHaveAttribute("id", SEARCH_PAGE_FIELD_ID);
    const app = readFileSync(`${process.cwd()}/src/App.jsx`, "utf8");
    expect(app).toContain('<FernTopBar focusTargetId={view === "search" ? SEARCH_PAGE_FIELD_ID : null}');
  });

  it.each([["en", "Results shown"], ["es", "Resultados mostrados"]])(
    "counts the displayed results after the per-type cap in %s",
    (lang, label) => {
      const broadcasts = Array.from({ length: 6 }, (_, index) => ({
        id: `juniper-${index}`,
        title: `Juniper ${index} briefing`,
      }));
      const { onOpenResult } = renderSearch({ lang, data: { broadcasts } }, IDENTITY_WORKSPACE_THEME);
      const input = screen.getByRole("searchbox");
      expect(screen.queryByText(label)).toBeNull();

      fireEvent.change(input, { target: { value: "juniper" } });
      expect(screen.getByText(label).previousElementSibling).toHaveTextContent(/^5$/);
      const results = screen.getAllByRole("button", { name: /Juniper [0-9] briefing/ });
      expect(results).toHaveLength(5);
      fireEvent.click(results[0]);
      expect(onOpenResult).toHaveBeenCalledWith(expect.objectContaining({ broadcastId: "juniper-0" }));

      fireEvent.change(input, { target: { value: "" } });
      expect(screen.queryByText(label)).toBeNull();
    },
  );

  it.each([["en", "Campaign committee member"], ["es", "Miembro del comité de la campaña"]])(
    "shows the system notice sender in %s and keeps an authored sender",
    (lang, sender) => {
      const broadcasts = [
        { id: "steward", title: "Juniper shift update", body: "The shift starts at seven.", sender: "Chapter steward" },
        { id: "authored", title: "Juniper committee update", sender: "Safety Committee" },
      ];
      const { onOpenResult } = renderSearch({ lang, data: { broadcasts } });
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "juniper" } });

      const stewardNotice = screen.getByRole("button", { name: /Juniper shift update/ });
      expect(stewardNotice).toHaveTextContent(sender);
      expect(stewardNotice).toHaveTextContent("The shift starts at seven.");
      expect(screen.getByRole("button", { name: /Juniper committee update/ })).toHaveTextContent("Safety Committee");
      fireEvent.click(stewardNotice);
      expect(onOpenResult).toHaveBeenCalledWith({ view: "messages", path: "/m/messages", tab: "broadcasts", broadcastId: "steward" });
    },
  );

  it.each([
    ["en", "A task you watch changed", "task you watch", "A task you watch was updated.", "Open Tasks for the details."],
    ["es", "Cambió una tarea que sigues", "tarea que sigues", "Se actualizó una tarea que sigues.", "Abre Tareas para ver los detalles."],
  ])("shows watched-task notice copy from the Notifications panel in %s", (lang, title, query, body, retiredDirection) => {
    const { onOpenResult } = renderSearch({ lang, data: { notifications: [
      { id: "watched", title, kind: "tasks", body: `${body} ${retiredDirection}` },
    ] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: query } });
    const result = screen.getByRole("button", { name: new RegExp(title) });
    expect(result).toHaveTextContent(body);
    expect(result).not.toHaveTextContent(retiredDirection);
    fireEvent.click(result);
    expect(onOpenResult).toHaveBeenCalledWith({ notifications: true });
  });

  it.each([
    ["en", "Ari mentioned you in a campaign channel", "Open Messages to read it."],
    ["es", "Ari te mencionó en un canal de la campaña", "Abre Mensajes para leerlo."],
  ])("shows the %s channel notice without directions in search", (lang, title, body) => {
    const { onOpenResult } = renderSearch({ lang, data: { notifications: [
      { id: "mention", title, body, kind: "messages", copy_key: "channel.mention" },
    ] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Ari" } });
    const result = screen.getByRole("button", { name: new RegExp(title) });
    expect(result).not.toHaveTextContent(body);
    fireEvent.click(result);
    expect(onOpenResult).toHaveBeenCalledWith({ notifications: true });
  });

  it("shows a same-chapter notification in the reader's language and keeps its original search terms", () => {
    const notice = {
      id: "mention", kind: "messages", copy_key: "channel.mention", source_chapter_id: "chapter-1",
      title: "Ari mentioned you in a campaign channel", body: "Open Messages to read it.",
    };
    const { onOpenResult } = renderSearch({ lang: "es", data: { member, notifications: [
      notice,
      { ...notice, id: "other", source_chapter_id: "chapter-2", title: "Lee mentioned you in a campaign channel" },
      { ...notice, id: "authored", copy_key: null, title: "Safety Committee notice", body: "Meeting at noon." },
    ] } });
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "Ari mentioned" } });
    const result = screen.getByRole("button", { name: /Ari te mencionó en un canal de la campaña/ });
    expect(result).not.toHaveTextContent("Open Messages");
    fireEvent.click(result);
    expect(onOpenResult).toHaveBeenCalledWith({ notifications: true });

    fireEvent.change(search, { target: { value: "menciono" } });
    expect(screen.getByRole("button", { name: /Ari te mencionó/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Lee/ })).toBeNull();
    fireEvent.change(search, { target: { value: "Lee" } });
    expect(screen.getByRole("button", { name: /Lee mentioned you/ })).toBeVisible();
    fireEvent.change(search, { target: { value: "Safety Committee" } });
    expect(screen.getByRole("button", { name: /Safety Committee notice/ })).toHaveTextContent("Meeting at noon.");
  });

  it("shows Spanish fixture notification copy and finds it by its stored English title", () => {
    const notifications = [
      { id: "deadline", title: "Issue deadline", body: "Your Step 2 response deadline needs attention.", fixture_copy_key: "deadline" },
      { id: "archive", title: "Archive notice", body: "Written by the chapter.", fixture_copy_key: "retired" },
    ];
    const { onOpenResult } = renderSearch({ lang: "es", data: { notifications } });
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "Issue deadline" } });
    const result = screen.getByRole("button", { name: /Plazo del asunto/ });
    expect(result).toHaveTextContent("Tu respuesta del Paso 2 requiere atención.");
    fireEvent.click(result);
    expect(onOpenResult).toHaveBeenCalledWith({ notifications: true });

    fireEvent.change(input, { target: { value: "plazo del asunto" } });
    expect(screen.getByRole("button", { name: /Plazo del asunto/ })).toBeVisible();
    fireEvent.change(input, { target: { value: "archive notice" } });
    expect(screen.getByRole("button", { name: /Archive notice/ })).toHaveTextContent("Written by the chapter.");
  });

  it.each([
    ["en", "Tue, Aug 26, 2025", "Fri, Jan 1, 2027", "Fri, Nov 27"],
    ["es", "mar, 26 ago 2025", "vie, 1 ene 2027", "vie, 27 nov"],
  ])("shows the year on event results outside this calendar year (%s)", (lang, past, future, currentDateLabel) => {
    // January in UTC, still December on the existing group clock.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T02:00:00Z") });
    try {
      const events = [
        { id: "past", title: "Overtime archive", dateLabel: "Tue, Aug 26", startsAt: "2025-08-27T01:00:00Z", location: "County Garage" },
        { id: "current", title: "Overtime meeting", dateLabel: currentDateLabel, startsAt: "2026-11-27T16:00:00Z" },
        { id: "future", title: "Overtime deadline", dateLabel: "Fri, Jan 1", eventDate: "2027-01-01" },
        { id: "undated", title: "Overtime planning", dateLabel: "Date pending" },
      ];
      const { onOpenResult } = renderSearch({ lang, data: { events } });
      const search = screen.getByRole("searchbox");
      fireEvent.change(search, { target: { value: "overtime" } });
      const archive = screen.getByRole("button", { name: /Overtime archive/ });
      expect(archive).toHaveTextContent(past);
      expect(archive).toHaveTextContent("County Garage");
      expect(screen.getByRole("button", { name: /Overtime deadline/ })).toHaveTextContent(future);
      const current = screen.getByRole("button", { name: /Overtime meeting/ });
      expect(current).toHaveTextContent(currentDateLabel);
      expect(current).not.toHaveTextContent("2026");
      expect(screen.getByRole("button", { name: /Overtime planning/ })).toHaveTextContent("Date pending");
      fireEvent.change(search, { target: { value: "overtime 2025" } });
      fireEvent.click(screen.getByRole("button", { name: /Overtime archive/ }));
      expect(onOpenResult).toHaveBeenCalledWith({ view: "events", path: "/m/events?event=past" });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["en", "overtime", "Overtime"],
    ["es", "reunion", "Reunión"],
  ])("shows a whole-word excerpt around a late broadcast match in %s", (lang, query, match) => {
    const broadcast = {
      id: "fictional-briefing",
      title: "Fictional chapter briefing",
      body: "Earlier context. ".repeat(20) + "The committee released a summary after the vote. "
        + match + " for the campaign. " + "Later context. ".repeat(20),
    };
    const { onOpenResult } = renderSearch({ lang, data: { broadcasts: [broadcast] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: query } });
    const result = screen.getByRole("button", { name: /Fictional chapter briefing/ });
    const excerpt = within(result).getByText(match, { selector: "mark" }).closest("small");
    expect(excerpt.textContent).toMatch(/^…\S.*\S…$/);
    const words = excerpt.textContent.slice(1, -1);
    const start = broadcast.body.indexOf(words);
    expect(start).toBeGreaterThan(0);
    expect(broadcast.body[start - 1]).toMatch(/\s/);
    expect(broadcast.body[start + words.length]).toMatch(/\s/);
    expect(excerpt).toHaveStyle({ whiteSpace: "normal" });
    fireEvent.click(result);
    expect(onOpenResult).toHaveBeenCalledWith(expect.objectContaining({ broadcastId: broadcast.id }));
  });

  it("caps one oversized token around a late accented match", () => {
    const body = "á".repeat(600) + "Reunión" + "é".repeat(600);
    renderSearch({ data: { broadcasts: [{ id: "long", title: "Long chapter briefing", body }] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "reunion" } });
    const result = screen.getByRole("button", { name: /Long chapter briefing/ });
    const excerpt = result.querySelector("small");
    expect(excerpt.textContent).toMatch(/^…[^…]+…$/);
    expect(Array.from(excerpt.textContent).length).toBeLessThanOrEqual(240);
    expect(excerpt.querySelector("mark")).toHaveTextContent("Reunión");
  });

  it("keeps a short excerpt whole without ellipses", () => {
    const body = "Overtime applies on Saturday.";
    renderSearch({ data: { broadcasts: [{ id: "short", title: "Short chapter briefing", body }] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "overtime" } });
    const excerpt = screen.getByRole("button", { name: /Short chapter briefing/ }).querySelector("small");
    expect(excerpt.textContent).toBe(body);
  });

  it("shows a title-only result without an absent excerpt", () => {
    renderSearch({ data: { broadcasts: [{ id: "missing", title: "Title-only briefing" }] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "briefing" } });
    const result = screen.getByRole("button", { name: "Title-only briefing" });
    expect(result.querySelector("small")).toBeNull();
  });

  it.each([
    ["en", ["Draft", "Submitted", "In review", "Approved", "Returned"]],
    ["es", ["Borrador", "Enviado", "En revisión", "Aprobado", "Devuelto"]],
  ])("shows each form status once in %s", (lang, labels) => {
    const states = ["draft", "submitted", "in_review", "approved", "returned"];
    const forms = states.map(status => ({
      id: status, templateKey: "fictional_grievance", status,
      reviewNote: lang === "es" && status === "submitted" ? status : "",
    }));
    renderSearch({ lang, data: { forms } });
    // The fictional template is not in the catalogue, so its key is never the title.
    const unnamed = lang === "es" ? /Nombre del formulario no disponible/ : /Form name unavailable/;
    for (const [index, status] of states.entries()) {
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: status } });
      const result = screen.getByRole("button", { name: unnamed });
      expect(result).not.toHaveTextContent(/fictional/i);
      expect(within(result).getByText(labels[index], { exact: true })).toBeVisible();
      expect(result.querySelector("small")).toBeNull();
    }
  });

  it("keeps a reviewer’s distinct note next to the form status", () => {
    const form = { id: "fictional-form", templateKey: "fictional_grievance", status: "returned", reviewNote: "Please check the schedule." };
    renderSearch({ data: { forms: [form] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "schedule" } });
    const result = screen.getByRole("button", { name: /Form name unavailable/ });
    expect(within(result).getByText("schedule.", { selector: "mark" })).toBeVisible();
    expect(within(result).getByText("Returned", { exact: true })).toBeVisible();
  });

  it.each([
    ["en", /Form name unavailable/, "Status unavailable"],
    ["es", /Nombre del formulario no disponible/, "Estado no disponible"],
  ])("names an unknown form and status in words in %s, and the key still finds it", (lang, name, statusLabel) => {
    const form = { id: "orphan-form", templateKey: "fictional_retired_intake", status: "escalated_hold", reviewNote: "" };
    renderSearch({ lang, data: { forms: [form] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "retired intake" } });
    const result = screen.getByRole("button", { name });
    expect(within(result).getByText(statusLabel, { exact: true })).toBeVisible();
    expect(result).not.toHaveTextContent(/fictional|escalated|_/i);
  });

  // REQ-UG-INVITATION-SUGGESTIONS-AND-ACCESS-REQUESTS-20261030: the
  // Requests page is a result only where its panel is drawn.
  it("offers the Requests page only when the panel is available", () => {
    const props = renderSearch({ data: { ...fallbackData, member }, memberRequestsAvailable: true });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "suggest an invitation" } });
    fireEvent.click(screen.getByRole("button", { name: /Requests/ }));
    expect(props.onOpenResult).toHaveBeenCalledWith({ view: "settings", path: "/m/settings/requests" });
    props.unmount();
    renderSearch({ data: { ...fallbackData, member } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "suggest an invitation" } });
    expect(screen.queryByRole("button", { name: /Requests/ })).toBeNull();
  });

  it.each([["fails", false], ["arrives", true]])("ignores a people or leadership load that %s after the page closed", async (_label, succeeds) => {
    const people = deferred();
    const leadership = deferred();
    const peopleRpc = vi.fn(() => people.promise);
    const leadershipRpc = vi.fn(() => leadership.promise);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const props = renderSearch({
      data: { ...fallbackData, member },
      organizationStructureClient: { rpc: peopleRpc },
      chapterLeadershipClient: { rpc: leadershipRpc },
    });
    await waitFor(() => expect(peopleRpc).toHaveBeenCalled());
    await waitFor(() => expect(leadershipRpc).toHaveBeenCalled());
    props.unmount();
    if (succeeds) {
      people.resolve({ data: structure, error: null });
      leadership.resolve({ data: [], error: null });
    } else {
      people.reject(new Error("offline"));
      leadership.reject(new Error("offline"));
    }
    await new Promise((settle) => setTimeout(settle, 0));
    // A closed page sets no state, so React reports no update on an unmounted view.
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("opens Voting from a keyboard-accessible page result", () => {
    const props = renderSearch();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "voting" } });
    const result = screen.getByRole("button", { name: /Voting/ });
    result.focus();
    expect(result).toHaveFocus();
    fireEvent.click(result);
    expect(props.onOpenResult).toHaveBeenCalledWith({ view: "voting", path: "/m/voting" });
  });

  // Union Ground has no contract yet: search offers no contract clauses,
  // dues, civic action or union catalog page.
  it.each(["contract clauses", "clauses", "dues", "civic", "find your union", "procedures", "arbitration"])("offers no removed page for %s", (query) => {
    const props = renderSearch();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: query } });
    expect(screen.queryByRole("button", { name: /^(Contract clauses|Cláusulas|Dues|Civic|Find your union|Procedures|Arbitration)/i })).not.toBeInTheDocument();
    for (const button of screen.queryAllByRole("button")) fireEvent.click(button);
    for (const [target] of props.onOpenResult.mock.calls) {
      expect(target.path ?? "").not.toMatch(/^\/m\/(clauses|dues|civic|unions|procedures|arbitration)\b/);
      expect(["clauses", "dues", "civic", "unionCatalog", "procedures"]).not.toContain(target.view);
    }
  });

  it.each([["en", "People"], ["es", "Personas"]])("loads and labels the member-visible officer projection in %s", async (lang, label) => {
    const rpc = vi.fn().mockResolvedValue({ data: structure, error: null });
    const props = renderSearch({ lang, data: { ...fallbackData, member }, organizationStructureClient: { rpc } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dolores" } });
    const result = await screen.findByRole("button", { name: /Dolores Whitcombe/ });
    expect(rpc).toHaveBeenCalledWith("get_member_organization_structure");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: label })).toBeInTheDocument();
    fireEvent.click(result);
    expect(props.onOpenResult).toHaveBeenCalledWith({ view: "orgStructure", path: "/m/org-structure", nodeId: "officer-1" });
  });

  it.each([
    ["en", "Pages", "Searching people visible to you…", "People search could not be completed. Other results are still available."],
    ["es", "Páginas", "Buscando personas visibles para ti…", "No se pudo completar la búsqueda de personas. Los demás resultados siguen disponibles."],
  ])("translates page groups and accessible people loading/error states in %s", async (lang, pages, loading, error) => {
    let failLookup;
    const rpc = vi.fn(() => new Promise((_resolve, reject) => { failLookup = reject; }));
    renderSearch({ lang, data: { ...fallbackData, member }, organizationStructureClient: { rpc } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "vot" } });
    expect(screen.getByRole("heading", { name: pages })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(loading);
    failLookup(new Error("lookup unavailable"));
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    // Ledger 1360 (U10-R2-31): the Fern layout keeps its wait line as one
    // live region in the hero that stays in place; once nothing waits it is
    // empty, so the loading words are gone.
    expect(screen.queryByText(loading)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("keeps page results usable and reports an officer lookup failure without a false empty result", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "lookup unavailable", code: "08006" } });
    renderSearch({ data: { ...fallbackData, member }, organizationStructureClient: { rpc } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dolores" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("People search could not be completed");
    expect(screen.queryByText(/No matches for/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "voting" } });
    expect(screen.getByRole("button", { name: /Voting/ })).toBeEnabled();
  });

  it("retries a failed officer lookup on the next query and clears the error when it succeeds", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { message: "lookup unavailable", code: "08006" } })
      .mockResolvedValueOnce({ data: structure, error: null });
    renderSearch({ data: { ...fallbackData, member }, organizationStructureClient: { rpc } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dolo" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("People search could not be completed");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dolores" } });
    expect(await screen.findByRole("button", { name: /Dolores Whitcombe/ })).toBeEnabled();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // REQ-UG-PAGE-LOADING-STALLS-20261030: a failed officer lookup now
  // offers Try again beside its error, without waiting for a query edit.
  it("retries a failed officer lookup from its Try again button", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { message: "lookup unavailable", code: "08006" } })
      .mockResolvedValueOnce({ data: structure, error: null });
    renderSearch({ data: { ...fallbackData, member }, organizationStructureClient: { rpc } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dolores" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("People search could not be completed");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Dolores Whitcombe/ })).toBeEnabled();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // The complete chapter knowledge index has the same Try again.
  it("retries a failed knowledge index read from its Try again button", async () => {
    let fail = true;
    const knowledgeRpc = vi.fn(() => {
      const builder = {
        abortSignal: () => builder,
        then: (resolve, reject) => Promise.resolve(fail
          ? { data: null, error: { message: "snapshot unavailable", code: "08006" } }
          : { data: [], error: null }).then(resolve, reject),
      };
      return builder;
    });
    renderSearch({ data: { ...fallbackData, member }, knowledgeClient: { rpc: knowledgeRpc }, organizationStructureClient: null });
    expect(await screen.findByText("The complete campaign knowledge index could not be loaded. Reconnect and try again.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument());
    expect(knowledgeRpc).toHaveBeenCalledTimes(2);
  });

  // The complete chapter knowledge index has the same Try again.

  it("discards an old chapter's in-flight officer lookup before rendering another chapter", async () => {
    let finishOld;
    const rpc = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockResolvedValueOnce({ data: { ...structure, chapterId: "chapter-2", charts: [] }, error: null });
    const client = { rpc };
    const props = { data: { ...fallbackData, member }, organizationStructureClient: client, onOpenResult: vi.fn(), onAskCompass: vi.fn() };
    const view = render(<LanguageProvider lang="en"><SearchView {...props} /></LanguageProvider>);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dolores" } });
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    view.rerender(<LanguageProvider lang="en"><SearchView {...props} data={{ ...fallbackData, member: { ...member, chapterId: "chapter-2" } }} /></LanguageProvider>);
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    finishOld({ data: structure, error: null });
    await waitFor(() => expect(screen.getByText(/No matches for/)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /Dolores/ })).not.toBeInTheDocument();
  });
  it("shows the coverage hint until the member types", () => {
    renderSearch();
    expect(screen.getByText(/Search everything you have/)).toBeInTheDocument();
    expect(screen.queryByText(/No matches/)).not.toBeInTheDocument();
  });

  it("shows grouped results and hands the deep-link payload to the parent", () => {
    const props = renderSearch();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "campaign action budget" } });
    // The seeded notification about the open ballot matches.
    expect(screen.getByText("Notifications")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ballot closes soon/ }));
    expect(props.onOpenResult).toHaveBeenCalledWith(expect.objectContaining({ notifications: true }));
  });

  it.each([IDENTITY_WORKSPACE_THEME, IDENTITY_WORKSPACE_THEME])("expands a knowledge-base article inline in %s", (theme) => {
    const props = renderSearch({}, theme);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "non-work time" } });
    const group = screen.getByText("Knowledge base").closest("section");
    const kbResult = within(group).getByRole("button", { name: /You can talk about forming a union/ });
    expect(kbResult).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(kbResult);
    expect(document.querySelector(".search-article")).toHaveTextContent(/cannot legally spy/);
    expect(kbResult).toHaveAttribute("aria-expanded", "true");
    expect(props.onOpenResult).not.toHaveBeenCalledWith(expect.objectContaining({ kb: expect.anything() }));
    // A second tap folds it back up.
    fireEvent.click(kbResult);
    expect(kbResult).toHaveAttribute("aria-expanded", "false");
    expect(document.querySelector(".search-article")).toBeNull();
  });

  it("offers the Union Ground Guide hand-off with the member's query", () => {
    const props = renderSearch();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "telework schedule" } });
    fireEvent.click(screen.getByRole("button", { name: /Ask Union Ground Guide about/ }));
    expect(props.onAskCompass).toHaveBeenCalledWith("telework schedule");
  });

  it("says so when nothing matches", () => {
    renderSearch();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzzznothing" } });
    expect(screen.getByText(/No matches for/)).toBeInTheDocument();
  });

  it("renders fully in Spanish", () => {
    renderSearch({ lang: "es" });
    expect(screen.getByText(/Busca en todo lo tuyo/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "section 7" } });
    expect(screen.getByText("Base de conocimiento")).toBeInTheDocument();
  });

  // #7015: search_member_cases returns the neutral type and step line in title
  // and no articles or headline; the case topic stays in the case record.
  it("merges a server-ranked case, shows it by reference and type, and deep-links with ?case=", async () => {
    const rpc = vi.fn((name) => {
      const builder = {
        abortSignal: vi.fn(() => builder),
        then(resolve, reject) {
          const result = name === CASE_SEARCH_RPC
            ? {
              data: [{
                case_id: "server-case-1",
                reference: "SG-2026-0101",
                title: "Grievance · Intake",
                case_type: "Grievance",
                articles: null,
                step: "Intake",
                status: "active",
                deadline: "2026-07-24",
                rank: 0.9,
                headline: null,
                headline_source: "update",
              }],
              error: null,
            }
            : { data: [], error: null };
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return builder;
    });
    // The member's own case: only own cases open on /m/cases.
    const ownCase = { id: "server-case-1", reference: "SG-2026-0101", title: "Overtime pay withheld", type: "Grievance", step: "Intake", status: "active", updates: [] };
    const props = renderSearch({ caseSearchClient: { rpc }, data: { ...fallbackData, cases: [...fallbackData.cases, ownCase] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "filing" } });
    expect(await screen.findByRole("status")).toHaveTextContent("Searching every issue you can access");
    expect(screen.queryByText(/No matches for/)).not.toBeInTheDocument();
    const result = await screen.findByRole("button", { name: /SG-2026-0101 · Issue/ });
    expect(result.querySelector("mark")).toBeNull();
    expect(screen.queryByText(/Overtime pay withheld/)).not.toBeInTheDocument();
    fireEvent.click(result);
    expect(props.onOpenResult).toHaveBeenCalledWith(expect.objectContaining({
      view: "cases",
      path: "/m/cases?case=server-case-1",
      caseId: "server-case-1",
    }));
  });

  // Until 20261104080000 is applied (a web deploy can land before the
  // database's), the RPC still sends the topic as title and a marked headline.
  // The row is still named by reference and type, and the snippet stays
  // React text and marks, never HTML.
  it("names a row from a not-yet-migrated search by type, and renders its snippet as text marks", async () => {
    const rpc = vi.fn((name) => {
      const builder = {
        abortSignal: vi.fn(() => builder),
        then(resolve, reject) {
          const data = name === CASE_SEARCH_RPC ? [{
            case_id: "legacy-case-1", reference: "SG-2026-0301", title: "Overtime pay withheld",
            case_type: "Discipline", articles: "Article 12 overtime", step: "Step 1", status: "active",
            deadline: null, rank: 0.9, headline: "The steward [[filed]] <b>the</b> paperwork.", headline_source: "update",
          }] : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return builder;
    });
    const ownCase = { id: "legacy-case-1", reference: "SG-2026-0301", title: "Overtime pay withheld", type: "Discipline", step: "Step 1", status: "active", updates: [] };
    renderSearch({ caseSearchClient: { rpc }, data: { ...fallbackData, cases: [...fallbackData.cases, ownCase] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "filing" } });
    const result = await screen.findByRole("button", { name: /SG-2026-0301 · Discipline/ });
    await waitFor(() => expect(result.querySelector("mark")).toHaveTextContent("filed"));
    expect(result.querySelector("b")).toBeNull();
    expect(result).toHaveTextContent("<b>the</b> paperwork.");
    expect(screen.queryByText(/Overtime pay withheld/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Article 12 overtime|Discipline · Step 1/)).not.toBeInTheDocument();
  });

  it("reports a case-search failure without claiming that the query has no matches", async () => {
    const rpc = vi.fn(() => {
      const builder = {
        abortSignal: vi.fn(() => builder),
        then(resolve, reject) {
          return Promise.resolve({ data: null, error: { message: "search unavailable", code: "08006" } }).then(resolve, reject);
        },
      };
      return builder;
    });
    renderSearch({ caseSearchClient: { rpc }, data: { ...fallbackData, cases: [] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "missing grievance" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Issue search could not be completed");
    expect(screen.queryByText(/No matches for/)).not.toBeInTheDocument();
  });

  it("retains local destinations during a case-search failure and recovers without exposing unopenable cases", async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { message: "temporarily unavailable", code: "08006" } })
      .mockResolvedValueOnce({ data: [
        { case_id: "own-contract", reference: "SG-1", title: "Grievance · Intake", case_type: "Grievance", step: "Intake", headline: null, headline_source: "update" },
        { case_id: "other-case", reference: "SG-2", title: "Grievance · Intake", case_type: "Grievance", step: "Intake", headline: null, headline_source: "update" },
      ], error: null });
    const props = renderSearch({ caseSearchClient: { rpc }, data: { ...fallbackData, cases: [
      { id: "own-contract", reference: "SG-1", title: "Contract overtime", type: "Grievance", step: "Intake", updates: [] },
    ] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "contract" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Local results are still available");
    expect(screen.queryByRole("button", { name: /Contract clauses/ })).not.toBeInTheDocument();
    // The owner's own topic still finds the case locally; the row shows only
    // reference and type.
    fireEvent.click(screen.getByRole("button", { name: /SG-1 · Issue/ }));
    expect(props.onOpenResult).toHaveBeenCalledWith(expect.objectContaining({ path: "/m/cases?case=own-contract" }));
    // This stemmed note query cannot match the local snapshot. Recovery must
    // come through the server, and still respect the member destination set.
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "filing" } });
    const recovered = await screen.findByRole("button", { name: /SG-1 · Issue/ });
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /SG-2 ·/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Contract overtime|Grievance · Intake/)).not.toBeInTheDocument();
    fireEvent.click(recovered);
    expect(props.onOpenResult).toHaveBeenLastCalledWith(expect.objectContaining({ path: "/m/cases?case=own-contract" }));
  });

  // BUG-UG-WEB-MEMBER-SEARCH-LISTS-UNOPENABLE-CASES-20261003: a steward
  // on the member hat saw caseload cases that then opened as unavailable,
  // because search_member_cases also returns staff-visible cases.
  it("lists only the member's own server cases, so every listed case opens", async () => {
    const row = (caseId, reference) => ({
      case_id: caseId, reference, title: "Grievance · Intake", case_type: "Grievance", articles: null,
      step: "Intake", status: "active", deadline: null, rank: 0.5,
      headline: null, headline_source: "update",
    });
    const rpc = vi.fn((name) => {
      const builder = {
        abortSignal: vi.fn(() => builder),
        then(resolve, reject) {
          const data = name === CASE_SEARCH_RPC
            // Better-ranked caseload rows come first; the member's own case
            // must still be found behind them.
            ? [row("caseload-case-9", "SG-2026-0909"), row("own-case-1", "SG-2026-0201")]
            : [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return builder;
    });
    const ownCase = { id: "own-case-1", reference: "SG-2026-0201", title: "My overtime claim", type: "Grievance", step: "Intake", status: "active", updates: [] };
    const props = renderSearch({ caseSearchClient: { rpc }, data: { ...fallbackData, cases: [ownCase] } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "overtime" } });
    const own = await screen.findByRole("button", { name: /SG-2026-0201 · Issue/ });
    await waitFor(() => expect(rpc).toHaveBeenCalledWith(CASE_SEARCH_RPC, expect.anything()));
    expect(screen.queryByRole("button", { name: /SG-2026-0909/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/My overtime claim/)).not.toBeInTheDocument();
    // The search asks for the RPC's full 50 rows, so staff rows cannot crowd
    // an own case out of a small page before it is filtered.
    expect(rpc).toHaveBeenCalledWith(CASE_SEARCH_RPC, expect.objectContaining({ p_limit: 50 }));
    fireEvent.click(own);
    expect(props.onOpenResult).toHaveBeenCalledWith(expect.objectContaining({ path: "/m/cases?case=own-case-1", caseId: "own-case-1" }));
  });
});
