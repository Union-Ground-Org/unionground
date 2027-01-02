// UX-UNIONGROUND-AUDIT-WEB-LONG-LISTS-NO-PAGING-20261207 (#12795, U01-35,
// U01-R2-1, U01-R2-5): 188 settings ran 22,000 px with no section index, and
// the intelligence group listed the six chapter matching weights row by row
// between the issue-signal switches. An index of the shown sections (with
// counts) now heads the list, each section ends with a way back to it, section
// headings stay in view, and the intelligence rows sit in three headed runs.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminSecurityConfiguration } from "../src/components/AdminSecurityConfiguration.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

afterEach(cleanup);

const row = (key, category, kind = "integer") => ({
  key, kind, category, label: key, description: "Fictional.", value: kind === "boolean" ? true : 5, defaultValue: kind === "boolean" ? true : 5,
  minimum: kind === "boolean" ? null : 0, maximum: kind === "boolean" ? null : 100, allowedValues: null, overridden: false, updatedAt: null, lastChange: null,
});

// The intelligence rows in the interleaved order the audit saw.
const settings = [
  row("security.failed_login_alert_threshold", "security"),
  row("limits.casework.deadline_red_days", "casework"),
  row("limits.casework.deadline_amber_days", "casework"),
  row("limits.intelligence.connection_weight_location", "intelligence"),
  row("features.intelligence.issue_signals_contract_rights_family", "intelligence", "boolean"),
  row("limits.intelligence.connection_weight_sector", "intelligence"),
  row("features.intelligence.weekly_digest", "intelligence", "boolean"),
  row("features.intelligence.issue_signals_retaliation_family", "intelligence", "boolean"),
  row("limits.intelligence.connection_weight_issues", "intelligence"),
  row("limits.intelligence.issue_signal_min_segment", "intelligence"),
];

function renderConfig(lang = "en") {
  return render(<LanguageProvider lang={lang}><AdminSecurityConfiguration configuration={{ settings, labelKeys: [], labelOverrides: {} }} failedLoginInbox={null} api={{ updateOrganizationSetting: vi.fn() }} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
}

describe("the settings list's section index (#12795)", () => {
  it("lists every shown section with its count and jumps to it", () => {
    renderConfig();
    const index = screen.getByRole("navigation", { name: "Settings sections" });
    const links = within(index).getAllByRole("button");
    expect(links.map((node) => node.getAttribute("aria-label"))).toEqual(["Security and sign-in 1 setting", "Issue work 2 settings", "Issue intelligence 7 settings"]);
    expect(links).toHaveLength(3);
    expect(links.map((node) => node.querySelector(".xus-config-index__count").textContent)).toEqual(["1", "2", "7"]);
    fireEvent.click(links[2]);
    expect(document.activeElement).toHaveAttribute("id", "admin-config-group-intelligence");
    const back = screen.getAllByRole("button", { name: /^Back to the section list from / });
    expect(back).toHaveLength(3);
    fireEvent.click(back[2]);
    expect(index).toHaveFocus();
  });

  it("has no index for a single section", () => {
    render(<LanguageProvider lang="en"><AdminSecurityConfiguration configuration={{ settings: settings.slice(1, 3), labelKeys: [], labelOverrides: {} }} failedLoginInbox={null} api={{ updateOrganizationSetting: vi.fn() }} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Back to the section list/ })).toBeNull();
  });

  it("puts the intelligence rows in three headed runs: matching weights, issue signals, the rest", () => {
    const { container } = renderConfig();
    const group = container.querySelector("[aria-labelledby='admin-config-group-intelligence']");
    const sequence = [...group.querySelectorAll("h4.xus-config-subgroup, [data-setting-key]")].map((node) => node.tagName === "H4" ? `# ${node.textContent}` : node.getAttribute("data-setting-key"));
    expect(sequence).toEqual([
      "# Campaign matching weights",
      "limits.intelligence.connection_weight_location",
      "limits.intelligence.connection_weight_sector",
      "limits.intelligence.connection_weight_issues",
      "# Issue signals",
      "features.intelligence.issue_signals_contract_rights_family",
      "features.intelligence.issue_signals_retaliation_family",
      "limits.intelligence.issue_signal_min_segment",
      "# Maps, digests and sources",
      "features.intelligence.weekly_digest",
    ]);
    // Other groups keep their order and have no sub-headings.
    expect(container.querySelector("[aria-labelledby='admin-config-group-casework'] h4")).toBeNull();
  });

  it("speaks Spanish", () => {
    renderConfig("es");
    expect(screen.getByRole("navigation", { name: "Secciones de la configuración" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 4, name: "Pesos para relacionar campañas" })).toBeInTheDocument();
  });

  it("keeps the section headings in view from the card's own lazy sheet", () => {
    const sheet = readFileSync("src/components/AdminSecurityConfiguration.css", "utf8");
    expect(sheet).toMatch(/\.xus-config-group__title \{ position: sticky; top: 0;[^}]*background: var\(--card\);/u);
    expect(readFileSync("src/styles.css", "utf8")).not.toContain("xus-config-index");
  });
});

// Ledger 1557 (#12795, standards 3.3 and W4): the index alone left about 188
// settings on one page. Past thirty settings the default view folds its
// sections: the first is open, a heading or the index opens one, and a search
// shows every match unfolded.
describe("the long settings list folds its sections (#12795)", () => {
  const many = [
    ...Array.from({ length: 12 }, (_, index) => row(`security.fictional_limit_${index}`, "security")),
    ...Array.from({ length: 14 }, (_, index) => row(`limits.casework.fictional_${index}`, "casework")),
    ...Array.from({ length: 10 }, (_, index) => row(`limits.intelligence.connection_fictional_${index}`, "intelligence")),
  ];
  const renderMany = (lang = "en") => render(<LanguageProvider lang={lang}><AdminSecurityConfiguration configuration={{ settings: many, labelKeys: [], labelOverrides: {} }} failedLoginInbox={null} api={{ updateOrganizationSetting: vi.fn() }} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
  const rowsIn = (container, category) => container.querySelectorAll(`[aria-labelledby='admin-config-group-${category}'] [data-setting-key]`).length;

  it("opens on the first section only, and a heading opens or closes its own", () => {
    const { container } = renderMany();
    expect([rowsIn(container, "security"), rowsIn(container, "casework"), rowsIn(container, "intelligence")]).toEqual([12, 0, 0]);
    const casework = screen.getByRole("button", { name: "Issue work 14 settings", expanded: false });
    expect(casework).toHaveAttribute("aria-controls", "admin-config-rows-casework");
    fireEvent.click(casework);
    expect(casework).toHaveAttribute("aria-expanded", "true");
    expect(rowsIn(container, "casework")).toBe(14);
    fireEvent.click(screen.getByRole("button", { name: "Security and sign-in 12 settings", expanded: true }));
    expect(rowsIn(container, "security")).toBe(0);
  });

  it("opens the section the index jumps to and focuses its heading", () => {
    const { container } = renderMany();
    const index = screen.getByRole("navigation", { name: "Settings sections" });
    fireEvent.click(within(index).getByRole("button", { name: "Issue intelligence 10 settings" }));
    expect(rowsIn(container, "intelligence")).toBe(10);
    expect(document.activeElement).toHaveAttribute("id", "admin-config-group-intelligence");
  });

  it("keeps a section open while it holds a setting whose save failed", async () => {
    const { container } = render(<LanguageProvider lang="en"><AdminSecurityConfiguration configuration={{ settings: many, labelKeys: [], labelOverrides: {} }} failedLoginInbox={null}
      api={{ setOrganizationSetting: vi.fn().mockRejectedValue(new Error("fictional refusal")) }} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
    const settingRow = container.querySelector("[data-setting-key='security.fictional_limit_0']");
    fireEvent.change(within(settingRow).getByRole("spinbutton"), { target: { value: "7" } });
    fireEvent.click(within(settingRow).getByRole("button", { name: /^Save / }));
    expect(await within(container.querySelector("[data-setting-key='security.fictional_limit_0']")).findByText("The setting could not be saved.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Security and sign-in 12 settings", expanded: true }));
    expect(rowsIn(container, "security")).toBe(12);
    expect(rowsIn(container, "casework")).toBe(0);
  });

  it("shows every match unfolded while searching", () => {
    const { container } = renderMany();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "fictional" } });
    expect([rowsIn(container, "security"), rowsIn(container, "casework"), rowsIn(container, "intelligence")]).toEqual([12, 14, 10]);
    expect(container.querySelector(".xus-config-group__toggle")).toBeNull();
  });

  it("names a heading's toggle in Spanish, with the singular for one", () => {
    const one = [...many.slice(0, 26), ...Array.from({ length: 5 }, (_, index) => row(`limits.casework.extra_${index}`, "casework")), row("limits.intelligence.connection_lone", "intelligence")];
    render(<LanguageProvider lang="es"><AdminSecurityConfiguration configuration={{ settings: one, labelKeys: [], labelOverrides: {} }} failedLoginInbox={null} api={{ updateOrganizationSetting: vi.fn() }} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
    expect(screen.getByRole("button", { name: "Seguridad e inicio de sesión 12 ajustes", expanded: true })).toBeInTheDocument();
    const lone = screen.getAllByRole("button", { name: /1 ajuste$/u, expanded: false });
    expect(lone).toHaveLength(1);
  });

  it("keeps a heading clear of the phone shell's sticky top bar and the alternate shell's header", () => {
    const sheet = readFileSync("src/components/AdminSecurityConfiguration.css", "utf8");
    expect(sheet).toContain(".sg-app:not(.sg-app--desktop, .sg-app--tablet) .xus-config-group__title { position: static; }");
    expect(sheet).toContain(".ugalt .xus-config-group__title { top: var(--ug-top-clear, 0px); }");
  });
});
