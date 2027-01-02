// UX-UG-CHAPTER-SCOPED-STEWARD-COORDINATOR-HATS-OPEN-CAMPAIGNS-ENGAGEMENT-THEN-EVERY-STAFF-RPC-20260921
//
// A chapter-only steward is refused the organization-wide staff snapshot
// (42501) but may run its own chapter's weekly selection.
// Campaigns -> Engagement then shows only the Weekly pool tab instead of the
// "not authorized" alert.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { StaffEngagement } from "../src/features/engagement/StaffEngagement.jsx";
import { engagementApi } from "../src/features/engagement/api.js";
import { MemberApiError } from "../src/lib/memberApi.js";
import { t } from "../src/lib/i18n.js";

const refused = () => new MemberApiError("Engagement operations", { code: "42501", message: "not authorized" });
const workspace = {
  organizationId: "00000000-0000-4000-a000-000000000001",
  chapterId: "wor",
  policy: { enabled: false, cadence_days: 7, minimum_pool_size: 3, selection_count: 1, priority_rule: "support_then_oldest" },
  items: [{ id: "q-1", body: "Harborview weekly prompt", options: ["Yes", "No"], editorialState: "submitted", score: 0 }],
  nextCursor: null,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("staff engagement for a chapter-only steward", () => {
  it("shows only the weekly pool when the snapshot is refused but the weekly workspace loads", async () => {
    vi.spyOn(engagementApi, "loadStaff").mockRejectedValue(refused());
    vi.spyOn(engagementApi, "loadWeeklySelection").mockResolvedValue(workspace);
    vi.spyOn(engagementApi, "loadWeeklySelectionPage").mockResolvedValue({ items: [], nextCursor: null });
    render(<StaffEngagement client={{ rpc: vi.fn() }} />);

    expect(await screen.findByTestId("staff-engagement")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Weekly pool" })).toHaveAttribute("aria-pressed", "true");
    for (const name of ["Surveys", "Live polls", "Channels"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(await screen.findByText("Harborview weekly prompt")).toBeInTheDocument();
    expect(screen.queryByText(/not authorized/i)).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Questions to reserve", "Save policy", "Reserve no more questions than the minimum submitted pool."],
    ["es", "Preguntas por reservar", "Guardar política", "No reserves más preguntas que el mínimo de preguntas recibidas."],
  ])("explains the reserve count refusal and keeps the entered count (%s)", async (lang, field, save, message) => {
    chapterOfficer();
    const write = vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockRejectedValue(new MemberApiError("Save weekly selection policy", { code: "22023", message: "invalid weekly selection policy" }));
    atAddress("weekly", lang);
    const count = await screen.findByRole("spinbutton", { name: field });
    fireEvent.change(count, { target: { value: "4" } });
    fireEvent.click(within(count.closest("form")).getByRole("button", { name: save }));
    expect(await within(count.closest("form")).findByRole("alert")).toHaveTextContent(message);
    expect(write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ minimumPoolSize: 3, selectionCount: "4" }));
    expect(count).toHaveValue(4);
  });

  it.each([
    ["en", "Save policy", "Complete two-step sign-in and try again."],
    ["es", "Guardar política", "Completa el inicio de sesión en dos pasos e inténtalo de nuevo."],
  ])("explains a two-step sign-in refusal on the policy form (%s)", async (lang, save, message) => {
    chapterOfficer();
    vi.spyOn(engagementApi, "saveWeeklySelectionPolicy").mockRejectedValue(new MemberApiError("Save weekly selection policy", { code: "42501", message: "mfa required" }));
    atAddress("weekly", lang);
    const button = await screen.findByRole("button", { name: save });
    fireEvent.click(button);
    expect(await within(button.closest("form")).findByRole("alert")).toHaveTextContent(message);
    expect(button).toBeEnabled();
  });

  it("shows no limit notice to an organization-level officer", async () => {
    vi.spyOn(engagementApi, "loadStaff").mockResolvedValue({ surveys: [], chapters: [], members: [], livePolls: [], pulsePrompts: [], channels: [] });
    vi.spyOn(engagementApi, "loadLivePollMeetings").mockResolvedValue([]);
    atAddress("surveys");
    expect(await screen.findByTestId("staff-engagement")).toBeInTheDocument();
    expect(screen.queryByTestId("engagement-role-limited")).not.toBeInTheDocument();
  });

  it("keeps the refusal when the weekly workspace is refused too", async () => {
    vi.spyOn(engagementApi, "loadStaff").mockRejectedValue(refused());
    vi.spyOn(engagementApi, "loadWeeklySelection").mockRejectedValue(refused());
    render(<StaffEngagement client={{ rpc: vi.fn() }} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Engagement operations are unavailable.");
    expect(screen.queryByTestId("staff-engagement")).not.toBeInTheDocument();
  });

  const atAddress = (page, lang = "en") => {
    window.history.replaceState({}, "", `/m/campaigns/engagement/${page}`);
    return render(<LanguageProvider lang={lang}><WorkspacePages view="campaigns" location={`https://fixture.invalid/m/campaigns/engagement/${page}`} navigate={() => {}}><StaffEngagement client={{ rpc: vi.fn() }} /></WorkspacePages></LanguageProvider>);
  };
  const chapterOfficer = () => {
    vi.spyOn(engagementApi, "loadStaff").mockRejectedValue(refused());
    vi.spyOn(engagementApi, "loadWeeklySelection").mockResolvedValue(workspace);
    vi.spyOn(engagementApi, "loadWeeklySelectionPage").mockResolvedValue({ items: [], nextCursor: null });
  };

  it.each([
    ["en", "not authorized", "Your role does not allow you to open Weekly pool."],
    ["es", "not authorized", "Tu rol no te permite abrir Preguntas semanales."],
    ["en", "chapter context required", "Choose a campaign to open Weekly pool."],
    ["es", "chapter context required", "Elige una campaña para abrir Preguntas semanales."],
  ])("explains a blocked Weekly pool load without suggesting a retry (%s, %s)", async (lang, reply, reason) => {
    chapterOfficer();
    engagementApi.loadWeeklySelection.mockResolvedValueOnce(workspace).mockRejectedValue(new MemberApiError("Weekly question operations", { code: "42501", message: reply }));
    atAddress("weekly", lang);
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(screen.queryByRole("button", { name: t(lang, "app.tryAgain") })).not.toBeInTheDocument();
    expect(screen.queryByText(new RegExp(reply, "i"))).not.toBeInTheDocument();
  });

  it.each([
    ["en", "Complete two-step sign-in and try again."],
    ["es", "Completa el inicio de sesión en dos pasos e inténtalo de nuevo."],
  ])("keeps Weekly pool retry available when two-step sign-in is required (%s)", async (lang, reason) => {
    chapterOfficer();
    engagementApi.loadWeeklySelection.mockResolvedValueOnce(workspace).mockRejectedValueOnce(
      new MemberApiError("Weekly question operations", { code: "42501", message: "mfa required" }),
    );
    atAddress("weekly", lang);
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "app.tryAgain") }));
    expect(await screen.findByText("Harborview weekly prompt")).toBeInTheDocument();
    expect(engagementApi.loadWeeklySelection).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not probe the weekly workspace for other snapshot failures", async () => {
    vi.spyOn(engagementApi, "loadStaff").mockRejectedValue(new MemberApiError("Engagement operations", { code: "57014", message: "canceling statement" }));
    const weekly = vi.spyOn(engagementApi, "loadWeeklySelection");
    render(<StaffEngagement client={{ rpc: vi.fn() }} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Engagement operations are unavailable.");
    expect(weekly).not.toHaveBeenCalled();
  });
});
