// Record #13252 (REQ-UG-STAFF-DESK-FIGURES-TRENDS-TABLE-20261208):
// the staff desks' figures, trends chart and sortable table, and their
// Component Kit entry with every state, in English and Spanish.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import {
  FigureTiles, SortableTable, StaffDeskFigures, TrendsChart, figureChange, niceMax, sortRows,
} from "../src/components/staffDesk/StaffDeskFigures.jsx";
import { staffDeskFigureKeys, staffDeskT } from "../src/lib/i18n/staffDeskFigures.js";
import { nativeUiText } from "../apps/mobile/src/lib/nativeUiCopy.ts";
// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const history = (values) => values.map((value, index) => ({ label: `P${index + 1}`, value }));
const open = { key: "open", label: "Open cases", unit: "count", goodWhen: "down", value: 46, previous: 42, history: history([30, 34, 42, 46]) };
const rate = { key: "rate", label: "Resolution rate", unit: "percent", goodWhen: "up", value: 47, previous: 48, history: history([50, 49, 48, 47]) };
const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

describe("the change since the last period", () => {
  it("is said in words and toned by whether up is good", () => {
    expect(figureChange(open)).toEqual({ kind: "up", change: 4, tone: "bad" });
    expect(figureChange(rate)).toEqual({ kind: "down", change: 1, tone: "bad" });
    expect(figureChange({ ...open, goodWhen: undefined })).toMatchObject({ kind: "up", tone: "neutral" });
    expect(figureChange({ ...open, previous: 46 })).toEqual({ kind: "same", change: 0 });
    expect(figureChange({ ...open, previous: undefined })).toEqual({ kind: "first" });
    expect(figureChange({ ...open, previous: null })).toEqual({ kind: "previousHidden" });
    expect(figureChange({ ...open, value: null })).toEqual({ kind: "hidden" });
  });

  it.each([
    ["en", "Up 4 since the last period", "Down 1 point since the last period"],
    ["es", "Sube 4 desde el periodo anterior", "Baja 1 punto desde el periodo anterior"],
  ])("reads in %s on the tiles, with the number and its label", (lang, up, down) => {
    wrap(<FigureTiles figures={[open, rate]} />, lang);
    expect(screen.getByText(up)).toBeInTheDocument();
    expect(screen.getByText(down)).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Resolution rate" })).toHaveTextContent("47%");
  });
});

describe("the figure tiles", () => {
  it("say Hidden with the reason under the small-group floor, never 0", () => {
    wrap(<FigureTiles figures={[{ ...open, value: null, previous: null }]} floor={25} />);
    const tile = screen.getByRole("article", { name: "Open cases" });
    expect(within(tile).getByText("Hidden")).toBeInTheDocument();
    expect(within(tile).getByText("Hidden to protect a small group.")).toBeInTheDocument();
    expect(tile).not.toHaveTextContent(/\b0\b/);
  });

  it.each([
    ["en", "Hidden", "Hidden to protect a small group."],
    ["es", "Oculto", "Oculto para proteger a un grupo pequeño."],
  ])("does not claim a protected change from 26 to 27 is below 25 (%s)", (lang, hidden, reason) => {
    // Ledger 1724: native desks keep the same word through their own scoped
    // catalogue key, without importing this whole web catalogue at runtime.
    expect(nativeUiText(lang)('staffDesk.hidden')).toBe(staffDeskT(lang, 'deskFigures.hidden'));
    expect(nativeUiText(lang)('staffDesk.hidden')).toBe(hidden);
    // The server omits 27 after releasing 26. The shared reason cannot tell
    // a protected change apart from a protected small total.
    wrap(<FigureTiles figures={[{ ...open, value: null, previous: 26 }]} />, lang);
    const tile = screen.getByRole("article", { name: "Open cases" });
    expect(within(tile).getByText(hidden)).toBeInTheDocument();
    expect(within(tile).getByText(reason)).toBeInTheDocument();
    expect(tile).not.toHaveTextContent(/25|26|27|fewer|menos/);
    for (const key of ["hiddenReason", "chartAllHidden", "chartWithheld"]) {
      expect(staffDeskT(lang, `deskFigures.${key}`, { floor: 25 })).toBe(reason);
    }
  });

  it.each([["en", "This figure could not be loaded.", "Try again"], ["es", "No se pudo cargar esta cifra.", "Reintentar"]])(
    "say each figure could not load and offer Try again when the read fails (%s)", (lang, failed, retry) => {
      const onRetry = vi.fn();
      wrap(<FigureTiles figures={[open, rate]} status="error" onRetry={onRetry} />, lang);
      const tiles = screen.getAllByRole("article");
      expect(tiles).toHaveLength(2);
      for (const tile of tiles) {
        expect(within(tile).getByRole("alert")).toHaveTextContent(failed);
        expect(tile).not.toHaveTextContent(/\b0\b/);
      }
      fireEvent.click(within(tiles[0]).getByRole("button", { name: retry }));
      expect(onRetry).toHaveBeenCalledOnce();
    });

  it("say they are loading, per figure", () => {
    wrap(<FigureTiles figures={[open]} status="loading" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading this figure");
  });
});

describe("the trends chart", () => {
  it("scales to a round step with room above the largest value", () => {
    expect(niceMax(46)).toBe(60);
    expect(niceMax(9)).toBe(10);
    expect(niceMax(0)).toBe(1);
    expect(niceMax(180)).toBe(200);
  });

  it("draws one line per figure in the series colours in order, named in its summary, with the zone once", () => {
    const { container } = wrap(<TrendsChart series={[open, rate]} zone="ET" />);
    expect(container.querySelector(".ug-desk-trends__s0 .ug-desk-trends__line")).not.toBeNull();
    expect(container.querySelector(".ug-desk-trends__s1 .ug-desk-trends__line")).not.toBeNull();
    expect(screen.getByRole("img")).toHaveAccessibleName("Open cases, Resolution rate over 4 periods, from P1 to P4.");
    expect(screen.getByText("Times in ET")).toBeInTheDocument();
    const css = readFileSync("src/components/staffDesk/staffDeskFigures.css", "utf8");
    expect(css).toContain(".ug-desk-trends__s0 { color: var(--chart-series-1); }");
    expect(css).toContain(".ug-desk-trends__s5 { color: var(--sg-theme-chart-6); }");
  });

  it.each([["en", "Table", "Hidden"], ["es", "Tabla", "Oculto"]])("shows the same values as a table one tap away, a hidden point as Hidden (%s)", (lang, tableLabel, hidden) => {
    wrap(<TrendsChart series={[{ ...open, history: history([30, null, 42, 46]) }]} />, lang);
    fireEvent.click(screen.getByRole("button", { name: tableLabel }));
    expect(screen.getByRole("button", { name: tableLabel })).toHaveAttribute("aria-pressed", "true");
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(5);
    expect(rows[2]).toHaveTextContent(hidden);
    expect(rows[2]).not.toHaveTextContent(/\b0\b/);
  });

  // Ledger 1688: the live desks reach their table from Chart / Table, so that
  // table is the sortable one: periods in time order, figures by value, hidden
  // and unrecorded points last, each still saying why.
  it.each([["en", "Table", "Sort by Open cases", "Sort by Period", "History unavailable", "Hidden"],
    ["es", "Tabla", "Ordenar por Open cases", "Ordenar por Periodo", "Historial no disponible", "Oculto"]])(
    "sorts the trends table from its headers, periods in time order (%s)", (lang, tableLabel, sortOpen, sortPeriod, unavailable, hidden) => {
      const points = [{ label: "Dec", value: 40 }, { label: "Aug", value: null }, { label: "Oct", value: 12 }, { label: "Jan", value: null, reason: "history_unavailable" }];
      wrap(<TrendsChart series={[{ ...open, history: points }]} />, lang);
      fireEvent.click(screen.getByRole("button", { name: tableLabel }));
      const firstCells = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getByRole("rowheader").textContent);
      expect(firstCells()).toEqual(["Dec", "Aug", "Oct", "Jan"]);
      expect(screen.getByRole("button", { name: sortPeriod }).closest("th")).toHaveAttribute("aria-sort", "ascending");

      const byOpen = screen.getByRole("button", { name: sortOpen });
      fireEvent.click(byOpen);
      expect(byOpen.closest("th")).toHaveAttribute("aria-sort", "ascending");
      expect(firstCells().slice(0, 2)).toEqual(["Oct", "Dec"]);
      fireEvent.click(byOpen);
      expect(byOpen.closest("th")).toHaveAttribute("aria-sort", "descending");
      expect(firstCells().slice(0, 2)).toEqual(["Dec", "Oct"]);
      const rows = screen.getAllByRole("row");
      expect(rows.at(-2)).toHaveTextContent(hidden);
      expect(rows.at(-1)).toHaveTextContent(unavailable);

      fireEvent.click(screen.getByRole("button", { name: sortPeriod }));
      fireEvent.click(screen.getByRole("button", { name: sortPeriod }));
      expect(firstCells()).toEqual(["Jan", "Oct", "Aug", "Dec"]);
    });

  it("breaks the line at a hidden point instead of drawing it to zero", () => {
    const { container } = wrap(<TrendsChart series={[{ ...open, history: history([30, 34, null, 46, 48]) }]} />);
    expect(container.querySelectorAll(".ug-desk-trends__line")).toHaveLength(2);
    expect(screen.getByText("Some figures are hidden to protect a small group.")).toBeInTheDocument();
  });

  // #13868: the chosen view is a System B kind (2.17), the
  // green primary, not the fill-only quiet kind.
  it("draws Chart and Table as button system B, the chosen one the primary", () => {
    wrap(<TrendsChart series={[open]} />);
    const chart = screen.getByRole("button", { name: "Chart" });
    const table = screen.getByRole("button", { name: "Table" });
    expect(chart).toHaveClass("sg-button", "sg-button--small", "sg-button--primary");
    expect(table).toHaveClass("sg-button", "sg-button--small", "sg-button--secondary");
    fireEvent.click(table);
    expect(table).toHaveClass("sg-button--primary");
    expect(chart).toHaveClass("sg-button--secondary");
    expect(document.querySelector(".sg-button--quiet")).toBeNull();
  });

  // #13252: a Week / Month / Year switch on the chart
  // card, and every change line names its period.
  it.each([["en", "Show by", ["Week", "Month", "Year"], "Up 4 since last week"], ["es", "Mostrar por", ["Semana", "Mes", "Año"], "Sube 4 desde la semana pasada"]])(
    "offers Week, Month and Year and names the period in the change line (%s)", (lang, legend, units, changeLine) => {
      const onUnitChange = vi.fn();
      wrap(<StaffDeskFigures figures={[open]} unit="week" onUnitChange={onUnitChange} />, lang);
      const group = screen.getByRole("group", { name: legend });
      expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual(units);
      expect(within(group).getByRole("button", { name: units[0] })).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(within(group).getByRole("button", { name: units[2] }));
      expect(onUnitChange).toHaveBeenCalledWith("year");
      expect(screen.getByText(changeLine)).toBeInTheDocument();
    });

  // A period the records cannot prove says so, apart from Hidden.
  it.each([["en", "History unavailable", "The records do not go back to this period.", "Some periods are not on record and read History unavailable."],
    ["es", "Historial no disponible", "Los registros no llegan a este periodo.", "Algunos periodos no constan en los registros y dicen Historial no disponible."]])(
    "says History unavailable, not Hidden, for a period the records cannot prove (%s)", (lang, unavailable, reason, note) => {
      const stewards = { key: "stewards", label: "Stewards", unit: "count", value: null, reason: "history_unavailable", previous: null, previousReason: "history_unavailable",
        history: [{ label: "P1", value: null, reason: "history_unavailable" }, { label: "P2", value: 30 }, { label: "P3", value: 31 }, { label: "P4", value: null, reason: "history_unavailable" }] };
      wrap(<StaffDeskFigures figures={[stewards]} initialView="table" />, lang);
      const tile = screen.getByRole("article", { name: "Stewards" });
      expect(within(tile).getByText(unavailable)).toBeInTheDocument();
      expect(within(tile).getByText(reason)).toBeInTheDocument();
      expect(screen.getAllByRole("row")[1]).toHaveTextContent(unavailable);
      expect(screen.getByText(note)).toBeInTheDocument();
      expect(figureChange({ ...stewards, value: 31 })).toEqual({ kind: "previousUnavailable" });
    });

  it("says Hidden, not nothing yet, when every period is under the floor", () => {
    wrap(<TrendsChart series={[{ ...open, history: history([null, null, null]) }]} />);
    expect(screen.getByText("Hidden to protect a small group.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing to show yet.")).toBeNull();
  });

  it("says when it is withheld, cannot load (with Try again) or has nothing", () => {
    const onRetry = vi.fn();
    const { rerender } = wrap(<TrendsChart series={[open]} withheld />);
    expect(screen.getByText("Hidden to protect a small group.")).toBeInTheDocument();
    rerender(<LanguageProvider lang="en"><TrendsChart series={[open]} status="error" onRetry={onRetry} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
    rerender(<LanguageProvider lang="en"><TrendsChart series={[]} /></LanguageProvider>);
    expect(screen.getByText("Nothing to show yet.")).toBeInTheDocument();
  });
});

// #13832: the plot is measured whenever it is drawn, so a
// chart reached after loading or from the table view fits a narrow column.
describe("the chart's measured width", () => {
  const observers = [];
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); observers.length = 0; });
  function narrowColumn(width) {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function clientWidth() {
      return this.classList.contains("ug-desk-trends__plot") ? width : 0;
    });
    vi.stubGlobal("ResizeObserver", class {
      constructor() { this.observe = vi.fn(); this.disconnect = vi.fn(); observers.push(this); }
    });
  }
  const svgWidth = (container) => container.querySelector("svg.ug-desk-trends__svg")?.getAttribute("width");

  it("fits the column once loading ends", () => {
    narrowColumn(300);
    const { container, rerender } = wrap(<TrendsChart series={[open]} status="loading" />);
    expect(svgWidth(container)).toBeUndefined();
    rerender(<LanguageProvider lang="en"><TrendsChart series={[open]} /></LanguageProvider>);
    expect(svgWidth(container)).toBe("300");
  });

  it("fits the column when it opens on the table and the chart is chosen, and lets go of a detached plot", () => {
    narrowColumn(280);
    const { container } = wrap(<TrendsChart series={[open]} initialView="table" />);
    fireEvent.click(screen.getByRole("button", { name: "Chart" }));
    expect(svgWidth(container)).toBe("280");
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(observers.at(-1).disconnect).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Chart" }));
    expect(svgWidth(container)).toBe("280");
    expect(observers).toHaveLength(2);
  });
});

describe("the sortable table", () => {
  const columns = [{ key: "name", label: "Steward" }, { key: "open", label: "Open", numeric: true }];
  const rows = [{ id: "a", name: "Avery", open: 31 }, { id: "b", name: "Jordan", open: 27 }, { id: "c", name: "Devon", open: null }];

  it("sorts by a column, hidden values last either way", () => {
    expect(sortRows(rows, "open").map((row) => row.id)).toEqual(["b", "a", "c"]);
    expect(sortRows(rows, "open", "descending").map((row) => row.id)).toEqual(["a", "b", "c"]);
    expect(sortRows(rows, "name").map((row) => row.id)).toEqual(["a", "c", "b"]);
  });

  it.each([["en", "Sort by Open", "Sorted by Open, sorted from lowest to highest."], ["es", "Ordenar por Open", "Ordenado por Open, de menor a mayor."]])(
    "sorts from its header buttons with the keyboard, marks aria-sort and says so (%s)", (lang, sortLabel, said) => {
      wrap(<SortableTable caption="Cases by steward" columns={columns} rows={rows} />, lang);
      const header = screen.getByRole("button", { name: sortLabel });
      header.focus();
      expect(header).toHaveFocus();
      fireEvent.click(header);
      expect(header.closest("th")).toHaveAttribute("aria-sort", "ascending");
      expect(screen.getByText(SPOKEN)).toHaveTextContent(said);
      const cells = screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0].textContent);
      expect(cells).toEqual(["Jordan", "Avery", "Devon"]);
      fireEvent.click(header);
      expect(header.closest("th")).toHaveAttribute("aria-sort", "descending");
    });

  it("gives every sort button the 48px target", () => {
    const css = readFileSync("src/components/staffDesk/staffDeskFigures.css", "utf8");
    expect(css).toMatch(/\.ug-desk-sort \{\n {2}min-height: 48px;/);
  });
});

describe("the Kit entry", () => {
  it("declares the same words in English and Spanish", () => {
    expect(staffDeskFigureKeys("es")).toEqual(staffDeskFigureKeys("en"));
  });

  it("adds no animation library and no loop", () => {
    const source = readFileSync("src/components/staffDesk/StaffDeskFigures.jsx", "utf8");
    expect(source).not.toMatch(/from "(framer-motion|motion|react-spring|gsap|recharts|chart\.js)/);
    expect(readFileSync("src/components/staffDesk/staffDeskFigures.css", "utf8")).not.toMatch(/infinite|@keyframes/);
  });
});
