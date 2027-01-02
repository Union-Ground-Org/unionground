import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";
import { AccessHistory } from "../src/features/accessHistory/ui/AccessHistory.jsx";
import { presentAccessHistory, presentLoading } from "../src/features/accessHistory/index.js";
import { catalogue } from "../src/lib/i18n.js";

function RangeHarness() {
  const [rangeDays, setRangeDays] = useState(90);
  return (
    <AccessHistory
      rangeDays={rangeDays}
      onRangeChange={setRangeDays}
      presentation={presentAccessHistory({ ok: true, rangeDays, events: [] })}
    />
  );
}

function loggedLines(spy) {
  return spy.mock.calls.map((args) => args.map((part) => String(part)).join(" "));
}

describe("access history UI", () => {
  it("lists staff access events without exposing other members", () => {
    const onRangeChange = vi.fn();
    render(
      <AccessHistory
        rangeDays={90}
        onRangeChange={onRangeChange}
        presentation={presentAccessHistory({
          ok: true,
          rangeDays: 90,
          events: [{
            id: "access-1",
            organizationId: "org-a",
            subjectUserId: "member-a",
            actorUserId: "steward-1",
            actorRole: "steward",
            actorLabel: "Sam",
            action: "viewed_case",
            entityType: "case",
            occurredAt: "2026-08-20T12:00:00.000Z",
          }],
        })}
      />,
    );
    expect(screen.getByRole("heading", { name: "Access history" })).toBeInTheDocument();
    // REQ-UG-ACCESS-HISTORY-PROFILE-VIEWS-20261001: staff profile reads and
    // updates are produced server-side again, so the copy names the profile.
    expect(screen.getAllByText(/viewed or changed your profile or issues/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/a staff list that shows only a summary does not appear here/i).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/chapter-scoped staff role changes/i)).toHaveLength(0);
    expect(screen.getByRole("heading", { name: "Sam viewed your issue" }).closest("ul")).toHaveClass("access-history__events");
    expect(screen.getByText(/Aug 20, 2026/).closest("time")).toHaveAttribute("datetime", "2026-08-20T12:00:00.000Z");
    fireEvent.click(screen.getByRole("button", { name: "Last 30 days" }));
    expect(onRangeChange).toHaveBeenCalledWith(30);
  });

  it("shows the stored access timestamp when it cannot be formatted", () => {
    const occurredAt = "invalid-timestamp";
    const presentation = presentAccessHistory({
      ok: true,
      rangeDays: 90,
      events: [{
        id: "access-1",
        actorLabel: "Sam",
        action: "viewed_case",
        occurredAt,
      }],
    });
    render(<AccessHistory presentation={presentation} />);

    expect(screen.getByText(occurredAt, { selector: "time" })).toHaveAttribute("datetime", occurredAt);
  });

  it("retries in Spanish and falls back when presentation is missing", () => {
    const onRetry = vi.fn();
    render(<AccessHistory lang="es" presentation={{ state: "retry" }} onRetry={onRetry} />);
    expect(screen.getByRole("heading", { name: "Historial de acceso" })).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: "Reintentar" });
    expect(retry).toHaveAttribute("data-access-history-retry");
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalled();
    render(<AccessHistory presentation={null} />);
    expect(screen.getByText("Loading who accessed your records.")).toBeInTheDocument();
  });

  it("renders exactly one loading sentence in the viewer's language", () => {
    const english = "Loading who accessed your records.";
    const spanish = "Cargando el historial de acceso.";
    const { unmount } = render(<AccessHistory lang="en" presentation={presentLoading("en")} />);
    expect(screen.getAllByText(english)).toHaveLength(1);
    expect(screen.queryByText(spanish)).not.toBeInTheDocument();
    unmount();

    render(<AccessHistory lang="es" presentation={presentLoading("es")} />);
    expect(screen.getAllByText(spanish)).toHaveLength(1);
    expect(screen.queryByText(english)).not.toBeInTheDocument();
    expect(screen.queryByText(catalogue.es["accessHistory.loading"])).not.toBeInTheDocument();
  });

  it("exposes the loading sentence as a status region and drops it when ready", () => {
    const { rerender } = render(<AccessHistory presentation={presentLoading()} />);
    const section = screen.getByRole("region", { name: "Access history" });
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Loading who accessed your records.");
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
    expect(section).toHaveAttribute("aria-busy", "true");

    rerender(<AccessHistory presentation={presentAccessHistory({ ok: true, rangeDays: 90, events: [] })} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(section).not.toHaveAttribute("aria-busy");
  });

  it("still renders one non-loading status message", () => {
    const ready = presentAccessHistory({ ok: true, events: [], rangeDays: 90 });
    render(<AccessHistory presentation={ready} />);
    expect(screen.getAllByText(ready.message)).toHaveLength(1);
    expect(screen.queryByText("Loading who accessed your records.")).not.toBeInTheDocument();
  });

  it("moves the pressed-state styling hook without a fontWeight style warning", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      render(<RangeHarness />);
      for (const name of ["Last 30 days", "Last year", "Last 90 days"]) {
        fireEvent.click(screen.getByRole("button", { name }));
        const selected = screen.getByRole("button", { name, pressed: true });
        const resting = screen.getAllByRole("button", { pressed: false });
        expect(resting).toHaveLength(2);
        expect(selected.closest("[role=group]")).toHaveClass("access-history__ranges");
        for (const button of [selected, ...resting]) expect(button).not.toHaveAttribute("style");
      }
      const logged = [...loggedLines(errorSpy), ...loggedLines(warnSpy)];
      expect(logged.filter((line) => /fontWeight/.test(line))).toEqual([]);
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("keeps the pressed range chip heavier and filled at desktop and phone widths", async () => {
    const { container } = render(<RangeHarness />);
    const styles = await Promise.all([
      readFile("src/sg-tokens.css", "utf8"),
      readFile("src/features/accessHistory/ui/accessHistory.css", "utf8"),
    ]);
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent(`<main class="sg-app" data-workspace-theme="union-ground">${container.innerHTML}</main>`);
      await page.addStyleTag({ content: styles.join("\n") });
      for (const width of [1440, 320]) {
        await page.setViewportSize({ width, height: 900 });
        const result = await page.evaluate(() => {
          const ranges = document.querySelector(".access-history__ranges");
          const pressed = getComputedStyle(ranges.querySelector('[aria-pressed="true"]'));
          return {
            pressedWeight: Number(pressed.fontWeight),
            pressedFill: pressed.backgroundColor,
            resting: [...ranges.querySelectorAll('[aria-pressed="false"]')].map((chip) => {
              const style = getComputedStyle(chip);
              return { weight: Number(style.fontWeight), fill: style.backgroundColor };
            }),
            heights: [...ranges.querySelectorAll("button")].map((chip) => chip.getBoundingClientRect().height),
            scrollWidth: document.documentElement.scrollWidth,
          };
        });
        expect(result.pressedWeight).toBe(800);
        for (const chip of result.resting) {
          expect(result.pressedWeight).toBeGreaterThan(chip.weight);
          expect(result.pressedFill).not.toBe(chip.fill);
        }
        expect(Math.min(...result.heights)).toBeGreaterThanOrEqual(48);
        expect(result.scrollWidth).toBeLessThanOrEqual(width);
      }
    } finally {
      await browser.close();
    }
  }, BROWSER_HOOK_TIMEOUT);

  // December 24, 2026: the page named one exception, a list with a summary,
  // so everything else read as recorded. The contact log and the due information
  // requests open to staff without an entry, so do the files an Admin or
  // President downloads (#16131), and so do forms and files opened in a phone
  // build without the entry (#15959). On December 31, 2026 that was every
  // released build, so the line must not blame an "older" version.
  // It names the time before the recording without a date: a range of 90 or 365
  // days reaches back past it, and on the first day some openings do have one.
  it.each([
    ["en", "Staff can also see some things about you without an entry here:", ["only a summary of you", "contact log", "information requests to your employer", "forms and files that staff opened before we started recording those openings, or open in a version of the phone app that does not add an entry here yet", "an Admin or campaign chair downloads"], "There is no record here of staff"],
    ["es", "El personal también puede ver algunas cosas sobre ti sin que queden registradas aquí:", ["solo muestran un resumen", "registro de contactos", "solicitudes de información a tu empleador", "los formularios y archivos que el personal abrió antes de que empezáramos a registrar esas aperturas, o que abre en una versión de la app del teléfono que todavía no deja constancia aquí", "descarga de los registros de la organización"], "Aquí no consta que el personal"],
  ])("lists what staff can see without an entry, and never says that nobody looked, in %s", (lang, lead, items, empty) => {
    render(<AccessHistory lang={lang} rangeDays={90} presentation={presentAccessHistory({ ok: true, rangeDays: 90, events: [] }, lang)} />);
    const rows = [...screen.getByRole("list", { name: lead }).children];
    expect(rows).toHaveLength(items.length);
    items.forEach((words, at) => expect(rows[at]).toHaveTextContent(words));
    expect(screen.getByText(catalogue[lang]["accessHistory.repeatedViews"])).toBeVisible();
    expect(screen.getByText((text) => text.startsWith(empty))).toBeVisible();
  });

  it("renders catalogue Spanish for one event and keeps the English surface on the historical sentences", () => {
    const event = {
      id: "access-1",
      actorLabel: "Sam",
      action: "viewed_case",
      occurredAt: "2026-08-20T12:00:00.000Z",
    };
    const result = { ok: true, rangeDays: 90, events: [event] };
    const englishDisclaimer = catalogue.en["accessHistory.disclaimer"];
    const { unmount } = render(
      <AccessHistory lang="es" rangeDays={90} presentation={presentAccessHistory(result, "es")} />,
    );
    expect(screen.getByRole("heading", { name: "Sam vio tu asunto" })).toBeInTheDocument();
    expect(screen.getByText("Se muestra 1 evento.")).toBeInTheDocument();
    expect(screen.getByText(catalogue.es["accessHistory.disclaimer"])).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("1 event shown.");
    expect(document.body.textContent).not.toContain("viewed your issue");
    expect(document.body.textContent).not.toContain(englishDisclaimer);
    unmount();

    render(<AccessHistory lang="en" rangeDays={90} presentation={presentAccessHistory(result, "en")} />);
    expect(screen.getByRole("heading", { name: "Sam viewed your issue" })).toBeInTheDocument();
    expect(screen.getByText("1 event shown.")).toBeInTheDocument();
    expect(screen.getByText(englishDisclaimer)).toBeInTheDocument();
    expect(screen.getByText("Last 90 days")).toBeInTheDocument();
  });
});
