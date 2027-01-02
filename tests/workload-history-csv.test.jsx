import { NumbersView } from "../src/views/NumbersView.jsx";
import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { workloadConfigurationCatalogue } from "../src/lib/i18n/workloadConfiguration.js";
import { WorkloadView } from "../src/views/WorkloadView.jsx";
import { WORKLOAD_CATEGORY_KEYS } from "../src/lib/workloadCategories.js";
import { defaultWorkloadDefinition } from "../src/lib/workloadConfiguration.js";

const HISTORY_TAB = "History";
const DOWNLOAD_BUTTON = "Download CSV";
const HEADER =
  "date,receipt,priority,pending,unread_docs,todos,referrals,ce_activities,assistance_requests,aged_cases,meta,note,worked_on,hours_worked";

// One entry per escaping case the History export has to survive. Everything the
// member typed reaches the file through csvCell, so a note with a comma, a
// quoted supervisor line or a pasted multi-line incident report must not shift
// or split the columns of the row it belongs to.
const ENTRIES = [
  { id: "csv-plain", receipt: "aaaa1111", note: "Front desk short-staffed" },
  { id: "csv-comma", receipt: "bbbb2222", note: "Intake, triage, coverage" },
  { id: "csv-quote", receipt: "cccc3333", note: 'Supervisor said "no overtime"' },
  { id: "csv-crlf", receipt: "dddd4444", note: "Line one\r\nLine two" },
  { id: "csv-lf", receipt: "eeee5555", note: "Only one\nnewline" },
  { id: "csv-empty", receipt: "ffff6666", note: null },
].map((entry) => ({ ...entry, counts: { ...Object.fromEntries(WORKLOAD_CATEGORY_KEYS.map(key => [key, 0])), priority: 1 }, meta: "full-time", dateLabel: "Jul 6" }));

// #12881 (U10-164): a receipt is named as one, never a bare hash.
const receiptText = (code, lang = "en") => `${lang === "es" ? "Recibo" : "Receipt"} #${code}`;
// #12881 (U10-163): the first history entry's counts, as [label, number] pairs.
const historyCounts = () => [...document.querySelector(".mwl-histcounts").querySelectorAll(".mwl-histcounts__item")]
  .map((item) => [item.querySelector("dt").textContent, item.querySelector("dd").textContent]);

function renderHistory(entries = ENTRIES, { lang = "en", tab = HISTORY_TAB, historyCursor, onLoadHistory } = {}) {
  const data = structuredClone(fallbackData);
  data.workload = { ...data.workload, entries, historyCursor };
  render(
    <LanguageProvider lang={lang}>
      <WorkloadView data={data} onLoadHistory={onLoadHistory} onLogWork={async () => ({})} onSaveReminder={async () => ({})} />
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: tab }));
}

// The download path is a Blob handed to an anchor click; capture the Blob and
// keep jsdom out of an unimplemented navigation.
async function downloadCsvText(button = DOWNLOAD_BUTTON) {
  const createObjectURL = vi.fn(() => "blob:workload-log");
  const revokeObjectURL = vi.fn();
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
  try {
    fireEvent.click(screen.getByRole("button", { name: button }));
    expect(click).toHaveBeenCalledOnce();
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:workload-log");
    const [blob] = createObjectURL.mock.calls[0];
    expect(blob.type).toBe("text/csv;charset=utf-8;");
    return await blob.text();
  } finally {
    click.mockRestore();
    vi.unstubAllGlobals();
  }
}

afterEach(() => {
  clearDeviceParityState();
});

it("loads a member's 101st work log into History and its CSV", async () => {
  const newest = Array.from({ length: 100 }, (_, i) => ({ ...ENTRIES[0], id: `new-${i}`, receipt: `receipt-${i}` }));
  const historyCursor = { id: "new-99", createdAt: "2026-01-01T00:00:00Z" };
  const older = { ...ENTRIES[0], id: "older", receipt: "last-year", note: "December shift handover" };
  const onLoadHistory = vi.fn().mockResolvedValue({ entries: [older], nextCursor: null });
  renderHistory(newest, { historyCursor, onLoadHistory });
  expect(screen.queryByText(older.note)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Load older entries" }));
  expect(await screen.findByText(older.note)).toBeVisible();
  expect(onLoadHistory).toHaveBeenCalledWith(historyCursor);
  expect(screen.queryByRole("button", { name: "Load older entries" })).not.toBeInTheDocument();
  expect(await downloadCsvText()).toContain("December shift handover");
});

it("keeps a late History page out of the next member's list", async () => {
  const [first, second] = ENTRIES;
  const historyCursor = { id: first.id, createdAt: "2026-01-01T00:00:00Z" };
  let reply;
  const onLoadHistory = vi.fn(() => new Promise((resolve) => { reply = resolve; }));
  const page = (id, entry) => <LanguageProvider lang="en">
    <WorkloadView data={{ member: { id }, workload: { entries: [entry], historyCursor } }} onLoadHistory={onLoadHistory} />
  </LanguageProvider>;
  const view = render(page("one", first));
  fireEvent.click(screen.getByRole("button", { name: HISTORY_TAB }));
  fireEvent.click(screen.getByRole("button", { name: "Load older entries" }));
  expect(screen.getByRole("button", { name: "Loading older entries…" })).toHaveAttribute("aria-busy", "true");
  view.rerender(page("two", second));
  await act(async () => reply({ entries: [{ ...first, id: "old", note: "Previous account's earlier log" }], nextCursor: null }));
  expect(screen.getByText(second.note)).toBeVisible();
  expect(screen.queryByText("Previous account's earlier log")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Load older entries" })).toBeEnabled();
});

describe.each([
  ["en", HISTORY_TAB, "The CSV includes the entries shown here.", "Load older entries", "Retry loading older entries", "The service didn’t return the older entries."],
  ["es", "Historial", "El archivo CSV incluye los registros que aparecen aquí.", "Cargar registros anteriores", "Reintentar la carga de registros anteriores", "El servicio no devolvió los registros anteriores."],
])("workload History pages (%s)", (lang, tab, copy, loadLabel, retryLabel, failure) => {
  it.each([false, true])("retries the same page and keeps loaded rows (configured=%s)", async (configured) => {
    const [entry] = ENTRIES;
    const row = configured ? { ...entry, status: "logged", values: { priority: 1 }, configurationSnapshot: { version: 1, definition: defaultWorkloadDefinition() } } : entry;
    const older = { ...row, id: "older", receipt: "older-receipt", note: "Prior work log", values: { priority: 4, note: "Prior work log" } };
    const historyCursor = { id: row.id, createdAt: "2026-01-01T00:00:00Z" };
    const onLoadHistory = vi.fn().mockRejectedValueOnce(new Error("Backend unavailable"))
      .mockResolvedValueOnce({ entries: [row, older], nextCursor: null });
    renderHistory([row], { lang, tab, historyCursor, onLoadHistory });
    expect(screen.getByText((text) => text.startsWith(copy))).toBeVisible();
    if (configured) {
      const explanation = workloadConfigurationCatalogue[lang]["workload.config.summaryRule"];
      expect(screen.getByText(explanation)).toBeVisible();
    }
    fireEvent.click(screen.getByRole("button", { name: loadLabel }));
    expect(await screen.findByRole("alert")).toHaveTextContent(failure);
    expect(screen.getAllByText(receiptText(row.receipt, lang))).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: retryLabel }));
    expect(await screen.findByText(receiptText(older.receipt, lang))).toBeVisible();
    expect(screen.getAllByText(receiptText(row.receipt, lang))).toHaveLength(1);
    expect(onLoadHistory.mock.calls).toEqual([[historyCursor], [historyCursor]]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("workload History CSV export escaping", () => {
  it.each([
    ["en", HISTORY_TAB, "Wed, Dec 31, 2025", "Dec 30, 2025"],
    ["es", "Historial", "mié, 31 dic 2025", "30 dic 2025"],
  ])("shows the prior-year submission day in the group's zone (%s)", (lang, tab, date, worked) => {
    const entry = { ...ENTRIES[0], createdAt: "2026-01-01T06:30:00Z", timeZone: "America/Los_Angeles", workedOn: "2025-12-30" };
    renderHistory([entry], { lang, tab });
    expect(screen.getByText(date)).toBeVisible();
    // #12334: the stored worked day reads as a day, never the stored 2025-12-30.
    expect(screen.getByText(new RegExp(worked))).toBeVisible();
    expect(screen.queryByText(/2025-12-30/)).not.toBeInTheDocument();
  });

  it("exports unknown original counts as blank cells while preserving measured zero", async () => {
    renderHistory([{ id: 'unknown', dateLabel: 'Nov 5', receipt: 'receipt', counts: { priority: 0, pending: null } }]);
    // #12881: each count is its own labelled number; an unknown one reads as a dash.
    expect(historyCounts().slice(0, 2)).toEqual([['Priority', '0'], ['Pending', '—']]);
    const csv = await downloadCsvText();
    expect(csv.split('\r\n')[1].split(',').slice(2, 10)).toEqual(['0', '', '', '', '', '', '', '']);
  });
  it("quotes and escapes every cell the way RFC 4180 readers expect", async () => {
    renderHistory();

    const csv = await downloadCsvText();
    const rows = csv.split("\r\n");

    // Rows join with CRLF, so a naive split sees header + 6 entries + the one
    // split the quoted CRLF note contributes; nothing else breaks a row.
    expect(rows[0]).toBe(HEADER);
    expect(rows).toHaveLength(8);

    // Ordinary value: no quoting at all, for it and for the numeric counts.
    expect(csv).toContain("Jul 6,aaaa1111,1,0,0,0,0,0,0,0,full-time,Front desk short-staffed,,\r\n");
    // Comma: quoted whole, commas untouched inside.
    expect(csv).toContain('Jul 6,bbbb2222,1,0,0,0,0,0,0,0,full-time,"Intake, triage, coverage",,\r\n');
    // Embedded double quote: quoted whole, each inner quote doubled.
    expect(csv).toContain('Jul 6,cccc3333,1,0,0,0,0,0,0,0,full-time,"Supervisor said ""no overtime""",,\r\n');
    // CRLF newline: quoted whole, the break preserved verbatim.
    expect(csv).toContain('Jul 6,dddd4444,1,0,0,0,0,0,0,0,full-time,"Line one\r\nLine two",,\r\n');
    // Bare LF newline: also quoted, and not rewritten to CRLF.
    expect(csv).toContain('Jul 6,eeee5555,1,0,0,0,0,0,0,0,full-time,"Only one\nnewline",,');
    // A null note is an empty unquoted cell, not the string "null".
    // The two worked-day columns are empty when the member gave none.
    expect(csv.endsWith("Jul 6,ffff6666,1,0,0,0,0,0,0,0,full-time,,,")).toBe(true);
  });

  it("exports nothing when the member has no submissions", () => {
    renderHistory([]);

    // The empty History tab has no export button to press at all.
    expect(screen.queryByRole("button", { name: DOWNLOAD_BUTTON })).toBeNull();
  });
});

// #12334: the date column follows the export convention (formatExportMoment):
// a submission with a readable stamp prints on its group clock with the year
// and zone, in the member's language; worked_on stays the stored ISO day; a
// retained log with no stamp keeps the label it arrived with (the rows above).
describe("workload History CSV date column", () => {
  it.each([
    ["en", HISTORY_TAB, DOWNLOAD_BUTTON, '"Dec 31, 2025, 10:30 PM PST"'],
    ["es", "Historial", "Descargar CSV", '"31 dic 2025, 10:30 p. m. PST"'],
  ])("prints the submission on its group clock with the year (%s)", async (lang, tab, button, stamp) => {
    const entry = { ...ENTRIES[0], createdAt: "2026-01-01T06:30:00Z", timeZone: "America/Los_Angeles", workedOn: "2025-12-30", hoursWorked: 2 };
    renderHistory([entry], { lang, tab });
    const csv = await downloadCsvText(button);
    const row = csv.split("\r\n")[1];
    expect(row.startsWith(`${stamp},aaaa1111,`)).toBe(true);
    expect(row.endsWith(",2025-12-30,2")).toBe(true);
  });
});

// Tooling ledger 1049: a downloaded Workload log cannot run a formula. A note
// or meta cell starting with =, +, - or @ (after any spaces) is written with a
// leading apostrophe, as the case export does, so a spreadsheet shows it as
// text; ordinary cells are byte-identical.
describe("workload History CSV formula guard", () => {
  it.each([
    ["=HYPERLINK(\"https://example.test\",\"x\")", '"\'=HYPERLINK(""https://example.test"",""x"")"'],
    ["+1+1", "'+1+1"],
    ["-2+3", "'-2+3"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["  =1+1", "'  =1+1"],
  ])("writes the note %s as text", async (note, cell) => {
    renderHistory([{ ...ENTRIES[0], note }]);
    const row = (await downloadCsvText()).split("\r\n")[1];
    expect(row.endsWith(`,full-time,${cell},,`)).toBe(true);
  });

  it("writes a formula-leading meta cell as text and leaves ordinary cells unchanged", async () => {
    renderHistory([{ ...ENTRIES[0], meta: "=cmd|' /C calc'!A0", note: "Front desk short-staffed" }]);
    const row = (await downloadCsvText()).split("\r\n")[1];
    expect(row.endsWith(",'=cmd|' /C calc'!A0,Front desk short-staffed,,")).toBe(true);
  });
});

it.each([
  ["en", "History", "Load older entries", "Download CSV", "Sep 1, 2026"],
  ["es", "Historial", "Cargar registros anteriores", "Descargar CSV", "1 sept 2026"],
])("uses the selected unit for unzoned submissions in History, My reports and CSV (%s)", async (lang, tab, more, download, day) => {
  const zones = { released: true, organization: { timeZone: "Europe/Berlin" }, chapters: [], units: [],
    memberClock: { chapterId: "coast", timeZone: "Asia/Tokyo" } };
  const entry = { ...ENTRIES[0], createdAt: "2026-08-31T15:01:00Z", workedOn: "2026-08-29" };
  const data = { member: { chapterId: "coast" }, workload: { entries: [entry], historyCursor: { id: entry.id, createdAt: entry.createdAt } } };
  const load = async () => ({ entries: [{ ...entry, id: "prior", receipt: "prior", createdAt: "2026-08-31T15:00:00Z" }], nextCursor: null });
  render(<LanguageProvider lang={lang}><GroupTimeZonesProvider value={{ zones }}>
    <NumbersView data={data} />
    <WorkloadView data={data} onLoadHistory={load} />
  </GroupTimeZonesProvider></LanguageProvider>);
  fireEvent.click(screen.getByRole("button", { name: tab }));
  fireEvent.click(screen.getByRole("button", { name: more }));
  await screen.findByText(receiptText("prior", lang));
  const csv = await downloadCsvText(download);
  expect.soft(csv.match(/GMT\+9/g)).toHaveLength(2);
  expect(csv).toContain("2026-08-29");
  expect.soft([...document.querySelectorAll(".mwl-histwhen")].map(el => el.textContent)).toEqual([expect.stringContaining(day), expect.stringContaining(day)]);
  expect(screen.getByText(/^(Logged workplace conditions|Condiciones registradas en el centro de trabajo|Condiciones laborales registradas)$/).closest(".reports-card").querySelector(".reports-spark__axis")).toHaveTextContent(day);
});
