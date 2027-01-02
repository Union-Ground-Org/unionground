// Phase 2.1 of the grievance upgrade,
// measured in Chromium with the shipped stylesheets: the case tools'
// summary, tabs, opened write forms and unsaved-input question fit a 320 CSS px
// screen with no sideways scroll, the tabs wrap there and sit on one line on a
// desktop, every tab is a 44px target, and tab text keeps its contrast.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { chromium } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { CaseworkOperationsPanel } from "../src/components/CaseworkOperationsPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { BROWSER_HOOK_TIMEOUT } from "./helpers/browser-hook-timeout.js";

const read = (path) => readFile(resolve("src", path), "utf8");
const pageCss = (await Promise.all(["sg-tokens.css", "styles.css", "coordinator-theme.css", "components/CaseHistoryTimeline.css", "components/caseworkWorkspace.css"].map(read))).join("\n");
// Set to a folder to keep a picture of each measured state.
const proofDir = process.env.CASE_TOOLS_TABS_PROOF_DIR || "";

const caseData = {
  scope: { id: "case-1", organization_id: "org-1", chapter_id: "ch-1", title: "Mandated overtime without the 48-hour notice", step: "Step 2", status: "active", is_restricted: true, restriction_reason: "Sensitive witness information" },
  strength: [{ id: "score", score: 72, band: "strong", created_at: "2026-08-28T12:00:00Z" }],
  deadlines: [{ id: "deadline", label: "Step 2 response from the department", due_at: "2026-10-20T16:00:00Z", status: "active", extensions: [{ id: "extension", status: "requested", requested_due_at: "2026-10-27T16:00:00Z" }], escalation: { reason: "critical_deadline", dueHours: 48 } }],
  checklists: [{ id: "list", title: "Filing checklist", step: "Step 2", items: [{ id: "item", label: "Confirm the filing deadline with the member", required: true, completed_at: null }] }],
  transitions: [{ id: "transition", from_step: "Intake", to_step: "Step 2", outcome: "Filed with management", created_at: "2026-08-27T12:00:00Z" }],
  alerts: [{ id: "alert", severity: "critical", status: "open", message: "Filing deadline approaching" }],
  management: [{ id: "entry", occurred_at: "2026-08-26T12:00:00Z", category: "scheduling", summary: "Changed the assignment without notice", casework_management_people: { id: "person", display_name: "Manager One" }, casework_management_addenda: [] }],
  retaliation: [{ id: "report", status: "submitted", management_person: "Manager One", incident_at: "2026-08-28T12:00:00Z", protected_activity: "Filed a grievance", adverse_action: "Schedule changed" }],
  links: [{ id: "link", target_case_id: "case-2", target_kind: "case", relationship: "same manager", note: "Shared facts" }],
  reminders: [{ id: "reminder", title: "Call the member before the meeting", remind_at: "2026-09-01T12:00:00Z", recurrence: "weekly", status: "scheduled" }],
  accessGrants: [{ id: "grant", grantee_user_id: "staff-2" }],
};

function api() {
  const write = () => vi.fn().mockResolvedValue({});
  return {
    loadCaseworkCase: vi.fn().mockResolvedValue(caseData),
    loadCaseHistory: vi.fn().mockResolvedValue({ rows: [], nextCursor: null }),
    loadCaseStewardEmails: vi.fn().mockResolvedValue([{ id: "email", subject: "Schedule for the step 2 meeting", from: "steward@example.org", text: "The department offered Thursday at 10.", receivedAt: "2026-08-29T12:00:00Z" }]),
    loadAccessCandidates: vi.fn().mockResolvedValue([{ userId: "staff-2", fullName: "Staff Two", roles: ["steward"] }]),
    renameCase: write(), scoreCase: write(), setCaseRestriction: write(), grantCaseAccess: write(), revokeCaseAccess: write(),
    createCaseDeadline: write(), requestDeadlineExtension: write(), decideDeadlineExtension: write(), advanceCaseStep: write(),
    createCaseAlert: write(), acknowledgeCaseAlert: write(), createCaseReminder: write(), setReminderStatus: write(),
    setChecklistItem: write(), logManagementBehavior: write(), addManagementAddendum: write(), linkCases: write(),
  };
}

const TABS = {
  en: ["Overview", "Steps", "Evidence", "Signals", "Access"],
  es: ["Resumen", "Pasos", "Evidencia", "Señales", "Acceso"],
};

describe("case tools tabs in a browser", () => {
  let browser;
  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
    if (proofDir) await mkdir(proofDir, { recursive: true });
  }, BROWSER_HOOK_TIMEOUT);
  afterAll(async () => { await browser?.close(); });

  async function measure(markup, width, name) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce", colorScheme: "light" });
    try {
      await page.route("**/*", (route) => route.abort());
      await page.setContent(`<div class="sg-app" data-workspace-theme="union-ground">${markup}</div>`);
      await page.addStyleTag({ content: `${pageCss}\nbody { margin: 0; }` });
      if (proofDir) await page.screenshot({ path: join(proofDir, `${name}.png`), fullPage: true });
      return await page.evaluate(() => {
        const luminance = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number).map((part) => { const n = part / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }).reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
        const contrast = (element) => {
          let surface = element;
          while (surface.parentElement && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") surface = surface.parentElement;
          const values = [luminance(getComputedStyle(element).color), luminance(getComputedStyle(surface).backgroundColor)].sort((a, b) => b - a);
          return (values[0] + 0.05) / (values[1] + 0.05);
        };
        const panel = document.querySelector(".cwk-panel").getBoundingClientRect();
        const box = (element) => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, width: rect.width, height: rect.height }; };
        const tabs = [...document.querySelectorAll('[role="tab"]')];
        const shown = [...document.querySelectorAll(".cwk-workspace__summary, .cwk-workspace__summary dd, .cwk-tabs, .cwk-workspace__guard, .cwk-workspace__guard .cwk-btn, .cwk-workspace__view, .cwk-disclosure__trigger, .cwk-disclosure__body, .cwk-disclosure__body :is(input, select, textarea, .cwk-btn)")];
        return {
          page: document.documentElement.scrollWidth,
          panel: { left: panel.left, right: panel.right },
          tabs: tabs.map((tab) => ({ ...box(tab), contrast: contrast(tab), size: parseFloat(getComputedStyle(tab).fontSize) })),
          outside: shown.map((element) => ({ name: `${element.tagName.toLowerCase()}.${element.className}`, ...box(element) })).filter((item) => item.width > 0 && (item.left < panel.left - 0.5 || item.right > panel.right + 0.5)).map((item) => item.name),
          guard: Boolean(document.querySelector(".cwk-workspace__guard")),
          // Every element against the card or form that holds it: a form that a long line widened is cut off, not scrolled.
          cut: [...document.querySelectorAll(".cwk-workspace__view *")].filter((element) => {
            const holder = element.parentElement.closest("article, .cwk-workspace__view");
            return element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().right > holder.getBoundingClientRect().right + 0.5;
          }).map((element) => `${element.tagName.toLowerCase()}.${element.className}: ${element.textContent.slice(0, 40)}`),
        };
      });
    } finally { await page.close(); }
  }

  it.each(["classic", "alt"])("gives the receipt deadline form full targets and a single theme ring in %s", async (shell) => {
    const service = api();
    service.readOpenedFormCase = async () => ({
      id: "case-1", subjectUserId: "filer", stewardUserId: "steward", status: "active", deadlineState: "missing",
    });
    service.loadCaseworkCase.mockResolvedValue({
      ...caseData, deadlines: [],
      scope: { ...caseData.scope, steward_user_id: "steward", deadline: null, time_zone: "America/Chicago" },
    });
    const view = render(<LanguageProvider lang="en">
      <CaseworkOperationsPanel caseId="case-1" api={service} deadlineStewardId="steward" />
    </LanguageProvider>);
    const label = await screen.findByLabelText("Deadline label");
    expect(label).toHaveFocus();
    const page = await browser.newPage({ viewport: { width: 320, height: 900 } });
    try {
      await page.route("**/*", (route) => route.abort());
      const alt = shell === "alt";
      await page.setContent(`<div class="sg-app ${alt ? "ugalt" : ""}" data-workspace-theme="union-ground">
        <div class="${alt ? "ug-legacy" : ""}">${view.container.innerHTML}</div></div>`);
      await page.addStyleTag({ content: pageCss });
      if (alt) {
        await page.addStyleTag({ content: await read("alt/styles/design.css") });
        await page.addStyleTag({ content: await read("alt/styles/legacy-adapter.css") });
      }
      const form = page.locator('form:has(input[name="dueAt"])');
      const ring = await form.evaluate((element) => {
        const sample = document.createElement("span");
        sample.style.color = "var(--ring)";
        element.append(sample);
        const color = getComputedStyle(sample).color;
        sample.remove();
        return color;
      });
      for (const name of ["label", "kind", "dueAt", "reminderAt"]) {
        const field = form.locator(`[name="${name}"]`);
        await field.focus();
        const result = await field.evaluate((node) => {
          const style = getComputedStyle(node);
          return { height: node.getBoundingClientRect().height, outline: style.outline, offset: style.outlineOffset, shadow: style.boxShadow };
        });
        expect.soft(result.height, name).toBeGreaterThanOrEqual(48);
        expect.soft(result, name).toMatchObject({ outline: `3px solid ${ring}`, offset: "2px", shadow: "none" });
      }
    } finally { await page.close(); }
  });

  it.each([[320, "en"], [320, "es"], [1280, "en"], [1280, "es"]])("fits every tab, opened form and question at %i px (%s)", async (width, lang) => {
    const view = render(<LanguageProvider lang={lang}><CaseworkOperationsPanel caseId="case-1" api={api()} /></LanguageProvider>);
    await screen.findByRole("tablist");
    for (const tab of TABS[lang]) {
      fireEvent.click(screen.getByRole("tab", { name: tab }));
      const shown = screen.getByRole("tabpanel", { name: tab });
      if (tab === TABS[lang][4]) await screen.findByText("Staff Two");
      for (const closed of [...shown.querySelectorAll('.cwk-disclosure__trigger[aria-expanded="false"]')]) fireEvent.click(closed);
      const result = await measure(view.container.innerHTML, width, `${lang}-${width}-${tab}`);
      expect(result.page, `${tab} page width`).toBeLessThanOrEqual(width);
      expect(result.outside, `${tab} outside the panel`).toEqual([]);
      expect(result.tabs).toHaveLength(5);
      for (const item of result.tabs) {
        expect(item.height, tab).toBeGreaterThanOrEqual(44);
        expect(item.width, tab).toBeGreaterThanOrEqual(44);
        expect(item.size, tab).toBeGreaterThanOrEqual(13);
        expect(item.contrast, tab).toBeGreaterThanOrEqual(4.5);
        expect(item.left).toBeGreaterThanOrEqual(result.panel.left);
        expect(item.right).toBeLessThanOrEqual(result.panel.right + 0.5);
      }
      const rows = new Set(result.tabs.map((item) => Math.round(item.top)));
      if (width === 320) expect(rows.size, `${tab} tab rows`).toBeGreaterThan(1);
      else expect(rows.size, `${tab} tab rows`).toBe(1);
    }
    // The held-switch question, asked after typing on the last tab.
    const reason = screen.getByRole("tabpanel").querySelector('textarea[name="grantReason"]');
    fireEvent.change(reason, { target: { value: "Preparing the step 2 meeting" } });
    fireEvent.click(screen.getByRole("tab", { name: TABS[lang][0] }));
    const held = await measure(view.container.innerHTML, width, `${lang}-${width}-question`);
    expect(held.guard).toBe(true);
    expect(held.page).toBeLessThanOrEqual(width);
    expect(held.outside).toEqual([]);
    view.unmount();
  });
});
