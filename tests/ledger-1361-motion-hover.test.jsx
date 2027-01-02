// Ledger 1361: the motion and hover leftovers of the #12831 audit
// (UX-UNIONGROUND-AUDIT-WEB-MOTION-TRANSITIONS-HOVER-20261207) outside its
// area list. Each control now answers the pointer or eases its change, and
// nothing new moves under Reduce Motion.
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { ChapterAppointmentsPanel } from "../src/components/ChapterAppointmentsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

// jsdom draws nothing, so it has no scrollIntoView; each test that needs one
// lends it to the element prototype and this puts things back.
const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
const originalMatchMedia = window.matchMedia;
afterEach(() => { cleanup(); vi.restoreAllMocks(); HTMLElement.prototype.scrollIntoView = originalScrollIntoView; window.matchMedia = originalMatchMedia; });

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
// The rule text inside a reduced-motion "no-preference" block, or "" when the
// sheet has none: every new animation here must sit inside one.
const motionBlocks = (css) => [...css.matchAll(/@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}/gu)].map((match) => match[1]).join("\n");

describe("the casework hub's section links (U10-R2-17)", () => {
  function renderHub() {
    const api = {
      loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], drafts: [], patterns: [] }),
      loadCaseworkHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, page: 0, pageSize: 50 }),
      createChecklistTemplate: vi.fn(),
      bulkUpdateCases: vi.fn(),
    };
    render(<LanguageProvider lang="en"><CaseworkHubPanel chapterId="ch-1" caseOptions={[]} api={api} /></LanguageProvider>);
  }

  it("jumps at once under Reduce Motion", async () => {
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = (options) => scroll(options);
    window.matchMedia = (query) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    renderHub();
    const tools = await screen.findByRole("navigation", { name: "Jump to a tool" });
    fireEvent.click(within(tools).getAllByRole("link")[0]);
    expect(scroll).toHaveBeenCalledWith({ behavior: "auto", block: "start" });
  });

  it("gives the sections room under the top and styles the current link", () => {
    const sheet = read("../src/components/caseworkHubPanel.css");
    expect(sheet).toContain(".cwk-hub-section { scroll-margin-top: 16px; }");
    expect(sheet).toContain('.cwk-hub-tools.workspace-subpages > a[aria-current="location"]');
  });
});

describe("an appointment's Details (U10-R2-7)", () => {
  const row = {
    id: "appointment-1", memberName: "Darnell Foster", appointmentType: "office_hours", durationMinutes: 30,
    startsAt: "2030-08-20T14:00:00Z", endsAt: "2030-08-20T14:30:00Z", status: "confirmed", stewardId: "steward-1", stewardName: "Maria Santos",
  };

  it.each([
    ["en", "Details for Darnell Foster", "Hide details for Darnell Foster", "Details", "Hide"],
    ["es", "Detalles de la reunión individual de Darnell Foster", "Ocultar detalles de la reunión individual de Darnell Foster", "Detalles", "Ocultar"],
  ])("says what the next press does, to the eye and to a screen reader (%s)", async (lang, name, openName, closed, open) => {
    const api = { loadChapterAppointments: vi.fn().mockResolvedValue({ rows: [row], nextCursor: null, total: 1 }), loadChapterAppointmentCandidates: vi.fn(), reassignChapterAppointment: vi.fn() };
    render(<LanguageProvider lang={lang}><ChapterAppointmentsPanel api={api} onNotice={vi.fn()} /></LanguageProvider>);
    const details = await screen.findByRole("button", { name, expanded: false });
    expect(details).toHaveTextContent(new RegExp(`^${closed}$`, "u"));
    fireEvent.click(details);
    expect(details).toHaveAttribute("aria-expanded", "true");
    expect(details).toHaveTextContent(new RegExp(`^${open}$`, "u"));
    // #13824: the name follows the visible label, so a voice user
    // saying "Hide" and a screen reader both meet the action it now takes.
    expect(screen.getByRole("button", { name: openName, expanded: true })).toBe(details);
    fireEvent.click(details);
    expect(details).toHaveTextContent(new RegExp(`^${closed}$`, "u"));
    expect(screen.getByRole("button", { name, expanded: false })).toBe(details);
  });

  it("eases the details in as a tinted sub-row, only without Reduce Motion", () => {
    const sheet = read("../src/components/ChapterAppointmentsPanel.css");
    expect(sheet).toContain(".chapter-appts__meta:not([hidden]) { padding: 8px 12px; border-radius: 10px; background: var(--muted); }");
    expect(motionBlocks(sheet)).toContain("animation: chapter-appts-details-in");
  });
});

describe("hover and motion in the views' own sheets", () => {
  it("lifts a collective action card under the pointer and keyboard focus, in every layout (U10-193)", () => {
    expect(read("../src/features/organizationIntelligence/organization-intelligence.css")).toContain(".sg-app .oi-action-card:is(:hover, :has(:focus-visible)) { border-color: var(--sg-light-brand); box-shadow: var(--sg-shadow-pop); }");
    expect(read("../src/views/fern-campaign-workspaces.css")).toContain(".sg-app[data-fern-layout] [data-fern-campaign-workspace] .oi-action-card:is(:hover, :has(:focus-visible))");
  });

  it("darkens the Forms review label while its row is pointed at or focused (U03-138)", () => {
    expect(read("../src/views/fern-steward-desk.css")).toContain(".cwk-screen--fern .cwk-row--review:is(:hover, :focus-visible) .cwk-btn--green { background: var(--sg-light-brand-deep); }");
  });

  it("grows a settings group open, only without Reduce Motion (U08-R2-24)", () => {
    const sheet = read("../src/components/workspacePages.css");
    expect(motionBlocks(sheet)).toContain("animation: workspace-directory-grow");
    expect(sheet).toContain("@keyframes workspace-directory-grow { from { height: 0; padding-block: 0; opacity: 0; } }");
  });

  it("flashes a workload stepper's number after a press, never on first draw (U10-R2-25)", () => {
    const view = read("../src/views/WorkloadView.jsx");
    expect(view).toContain('data-pressed={presses ? presses % 2 : undefined}');
    const blocks = motionBlocks(read("../src/views/workload-tabs.css"));
    expect(blocks).toContain('.mwl-stepval[data-pressed="0"] { animation: mwl-stepval-flash-a');
    expect(blocks).toContain('.mwl-stepval[data-pressed="1"] { animation: mwl-stepval-flash-b');
  });
});
