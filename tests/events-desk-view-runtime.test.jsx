import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { IDENTITY_WORKSPACE_THEME, usesFernLayout, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { EventsDeskView } from "../src/views/EventsDeskView.jsx";
import { DEFAULT_WORKSPACE_THEME } from "../src/lib/workspaceTheme.js";

const emptyCopy = {
  en: "No campaign meetings yet. To add one, choose New meeting.",
  es: "Aún no hay reuniones de la campaña. Para agregar una, elige Nueva reunión.",
};

describe("events desk runtime", () => {
  it.each([
    ["en", "Meetings desk", "New meeting", "Title"],
    ["es", "Escritorio de reuniones", "Nueva reunión", "Título"],
  ])("points to the event form on the empty Events desk in %s", async (lang, heading, action, titleLabel) => {
    const api = { loadDesk: vi.fn().mockResolvedValue({ events: [] }) };
    render(<LanguageProvider lang={lang}><EventsDeskView api={api} onNotice={vi.fn()} chapterName="Harborview Care United" /></LanguageProvider>);
    expect(screen.getByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
    expect(await screen.findByText(emptyCopy[lang])).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(screen.getByLabelText(titleLabel)).toBeVisible();
    expect(screen.queryByText(emptyCopy[lang])).not.toBeInTheDocument();
  });

  it("shows a loading status instead of the empty copy while loadDesk is pending", async () => {
    let resolve;
    const api = { loadDesk: vi.fn(() => new Promise((done) => { resolve = done; })) };
    render(<LanguageProvider lang="en"><EventsDeskView api={api} onNotice={vi.fn()} chapterName="Harborview Care United" /></LanguageProvider>);
    expect(screen.queryByText(emptyCopy.en)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading meetings");
    expect(screen.getByRole("button", { name: "New meeting" })).toBeInTheDocument();
    resolve({ events: [{ id: "member-meeting", title: "Member meeting", startsLabel: "Aug 14, noon", location: "Union hall" }] });
    expect(await screen.findByText("Member meeting")).toBeInTheDocument();
    expect(screen.queryByText(emptyCopy.en)).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("summarizes the loaded event groups in Fern and keeps an open editor mounted", async () => {
    let resolve;
    const api = { loadDesk: vi.fn(() => new Promise((done) => { resolve = done; })) };
    const onNotice = vi.fn();
    const desk = (theme) => (
      <LanguageProvider lang="es">
        <WorkspaceThemeContext.Provider value={theme}>
          <EventsDeskView api={api} onNotice={onNotice} chapterName="Harborview Care United" />
        </WorkspaceThemeContext.Provider>
      </LanguageProvider>
    );
    const { container, rerender } = render(desk(IDENTITY_WORKSPACE_THEME));
    expect(container.querySelector(".fern-events-desk__stats")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Nueva reunión" }));
    const title = screen.getByLabelText("Título");
    fireEvent.change(title, { target: { value: "Taller" } });
    title.focus();

    resolve({
      events: [
        { id: "recent", title: "Reunión anterior", startsAt: new Date(Date.now() - 86400000).toISOString() },
        { id: "future", title: "Próxima reunión", startsAt: new Date(Date.now() + 86400000).toISOString() },
      ],
    });
    expect(await screen.findByRole("heading", { name: "Próxima reunión" })).toBeInTheDocument();
    const summary = container.querySelector(".fern-events-desk__stats");
    expect(within(summary).getAllByRole("term").map((node) => node.textContent)).toEqual([
      catalogue.es["admin.eventsUpcomingTitle"], catalogue.es["admin.eventsPastTitle"],
    ]);
    expect(within(summary).getAllByRole("definition").map((node) => node.textContent)).toEqual(["1", "1"]);
    expect(title).toHaveValue("Taller");
    expect(title).toHaveFocus();

    // Proxy takes Fern's desk too (record 12758, area 10); only the plain
    // surface, with no workspace theme, drops the summary.
    rerender(desk(null));
    expect(container.querySelector(".fern-events-desk__stats")).toBeNull();
    expect(screen.getByLabelText("Título")).toBe(title);
  });

  it("renders a stable localized load error", async () => {
    const api = { loadDesk: vi.fn().mockRejectedValue(new Error("private provider detail")) };
    render(<LanguageProvider lang="es"><EventsDeskView api={api} onNotice={vi.fn()} /></LanguageProvider>);
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar");
    expect(screen.queryByText(/provider detail/)).not.toBeInTheDocument();
    expect(screen.queryByText(emptyCopy.es)).not.toBeInTheDocument();
    expect(screen.queryByText(emptyCopy.en)).not.toBeInTheDocument();
  });

  it.each([IDENTITY_WORKSPACE_THEME, IDENTITY_WORKSPACE_THEME])("keeps the campaign transition fenced in %s", (theme) => {
    const api = { loadDesk: vi.fn() };
    const onRetryChapter = vi.fn();
    const desk = (chapterTransition) => (
      <LanguageProvider lang="en">
        <WorkspaceThemeContext.Provider value={theme}>
          <EventsDeskView api={api} chapterTransition={chapterTransition} onRetryChapter={onRetryChapter} />
        </WorkspaceThemeContext.Provider>
      </LanguageProvider>
    );
    const { container, rerender } = render(desk("loading"));
    expect(container.querySelector("[data-fern-events-desk]") !== null).toBe(usesFernLayout(theme));
    expect(screen.getByRole("status")).toHaveTextContent(catalogue.en["eventsDesk.loading"]);
    expect(screen.queryByRole("button", { name: "New meeting" })).not.toBeInTheDocument();

    rerender(desk("error"));
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["eventsDesk.chapterRefreshFailed"]);
    fireEvent.click(screen.getByRole("button", { name: catalogue.en["app.tryAgain"] }));
    expect(onRetryChapter).toHaveBeenCalledOnce();
    expect(api.loadDesk).not.toHaveBeenCalled();
  });

  it("renders the translated Events desk subtitle through PlaneHeader in English and Spanish", async () => {
    expect(catalogue.en["eventsDesk.sub"]).not.toBe(catalogue.es["eventsDesk.sub"]);
    const api = { loadDesk: vi.fn().mockResolvedValue({ events: [] }) };
    for (const lang of ["en", "es"]) {
      const expected = catalogue[lang]["eventsDesk.sub"];
      const other = catalogue[lang === "en" ? "es" : "en"]["eventsDesk.sub"];
      render(<LanguageProvider lang={lang}><EventsDeskView api={api} onNotice={vi.fn()} chapterName="Harborview Care United" /></LanguageProvider>);
      expect(await screen.findByRole("heading", { level: 1, name: catalogue[lang]["eventsDesk.navLabel"] })).toBeInTheDocument();
      expect(expected).toEqual(expect.any(String));
      expect(expected).not.toBe("eventsDesk.sub");
      const subtitle = screen.getByText(expected);
      expect(subtitle).toHaveClass("phead__sub");
      expect(subtitle).not.toHaveClass("xus-cardsub");
      expect(screen.queryByText("eventsDesk.sub")).not.toBeInTheDocument();
      expect(screen.queryByText(other)).not.toBeInTheDocument();
      expect(document.querySelector(".xus-cardsub")).toBeNull();
      cleanup();
    }
  });

  it.each([DEFAULT_WORKSPACE_THEME, IDENTITY_WORKSPACE_THEME])("keeps the chapter transition fenced in %s", (theme) => {
    const api = { loadDesk: vi.fn() };
    const onRetryChapter = vi.fn();
    const desk = (chapterTransition) => (
      <LanguageProvider lang="en">
        <WorkspaceThemeContext.Provider value={theme}>
          <EventsDeskView api={api} chapterTransition={chapterTransition} onRetryChapter={onRetryChapter} />
        </WorkspaceThemeContext.Provider>
      </LanguageProvider>
    );
    const { container, rerender } = render(desk("loading"));
    expect(container.querySelector("[data-fern-events-desk]") !== null).toBe(usesFernLayout(theme));
    expect(screen.getByRole("status")).toHaveTextContent(catalogue.en["eventsDesk.loading"]);
    expect(screen.queryByRole("button", { name: "New meeting" })).not.toBeInTheDocument();

    rerender(desk("error"));
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["eventsDesk.chapterRefreshFailed"]);
    fireEvent.click(screen.getByRole("button", { name: catalogue.en["app.tryAgain"] }));
    expect(onRetryChapter).toHaveBeenCalledOnce();
    expect(api.loadDesk).not.toHaveBeenCalled();
  });
});
