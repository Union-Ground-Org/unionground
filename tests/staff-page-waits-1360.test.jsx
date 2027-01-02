import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AnalyticsCoreDesk } from "../src/features/analytics/ui/AnalyticsCoreDesk.jsx";
import { createPreviewAnalyticsViewer } from "../src/features/analytics/index.js";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { VpView } from "../src/views/VpView.jsx";

// Ledger 1360, staff page group (owner's visual audit, Dec 7, 2026): a staff
// page's wait names that page, and a line that depends only on who is viewing
// is drawn while the figures load, so the page does not grow when they land.

function pendingVpApi() {
  return { loadDesk: vi.fn(() => new Promise(() => {})), markReviewed: vi.fn() };
}

describe("staff page waits (ledger 1360)", () => {
  it.each(["en", "es"])("names Campaigns & priorities in the VP wait, not the overview (U04-193, %s)", (lang) => {
    window.history.pushState({}, "", "/m/vp/priorities");
    render(
      <LanguageProvider lang={lang}>
        <WorkspacePages view="vp" location={window.location.href} navigate={vi.fn()} hat="vp" menu={false} explainer={false}>
          <VpView data={{ member: { initials: "TM" } }} api={pendingVpApi()} />
        </WorkspacePages>
      </LanguageProvider>,
    );
    const status = screen.getByRole("status");
    expect(status).not.toHaveTextContent(t(lang, "vp.loading"));
    expect(status.textContent).toBe(t(lang, "vp.loadingPage", { page: t(lang, "vp.prioritiesTitle") }));
    window.history.pushState({}, "", "/");
  });

  it("keeps the overview's own wait on the overview", () => {
    render(<LanguageProvider lang="en"><VpView data={{ member: { initials: "TM" } }} api={pendingVpApi()} /></LanguageProvider>);
    expect(screen.getByRole("status")).toHaveTextContent("Loading the leadership overview…");
  });

  it("draws the export sentence while the figures load for a viewer who may not export (U06-R2-20)", () => {
    const denied = createPreviewAnalyticsViewer({ selectedHat: "steward", roles: ["steward"] });
    const { rerender } = render(<LanguageProvider lang="en"><AnalyticsCoreDesk viewer={denied} status="loading" /></LanguageProvider>);
    expect(screen.getByText(t("en", "analytics.exportDenied"))).toBeInTheDocument();

    const allowed = createPreviewAnalyticsViewer({ selectedHat: "admin", roles: ["admin"] });
    rerender(<LanguageProvider lang="en"><AnalyticsCoreDesk viewer={allowed} status="loading" /></LanguageProvider>);
    expect(screen.queryByText(t("en", "analytics.exportDenied"))).not.toBeInTheDocument();
  });

  // #13842: a failed read keeps the sentence the loading frame
  // drew, so the tabs do not move up when the error arrives.
  it("keeps the export sentence when the figures fail to load", () => {
    const denied = createPreviewAnalyticsViewer({ selectedHat: "steward", roles: ["steward"] });
    render(<LanguageProvider lang="en"><AnalyticsCoreDesk viewer={denied} model={{ state: "error", reason: "timeout" }} /></LanguageProvider>);
    expect(screen.getByText(t("en", "analytics.exportDenied"))).toBeInTheDocument();
  });
});
