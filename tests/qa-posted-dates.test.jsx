import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MemberQaForum } from "../src/features/qa/MemberQaForum.jsx";
import { OfficerQaQueue } from "../src/features/qa/OfficerQaQueue.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const actor = { userId: "u", organizationId: "o", chapterId: "c", organizationStatus: "active", membershipStatus: "active", mfaSatisfied: true, organizationRoles: [], chapterRoles: [] };
const question = { id: "q", title: "Holiday overtime?", body: "When is overtime paid?", status: "open", organizationId: "o", chapterId: "c", createdAt: "2026-12-11T00:30:00Z", replies: [
  { id: "r", kind: "official", body: "The following pay period.", authorDisplayName: "Chapter officer", createdAt: "2026-12-11T01:00:00Z" },
] };
function clock(node, timeZone = "America/Los_Angeles") {
  return <GroupTimeZonesProvider value={{ zones: normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/New_York" }, personTimeZone: timeZone }) }}>{node}</GroupTimeZonesProvider>;
}

describe("Member questions show when each post was written (#13846 website)", () => {
  it("shows the question date in the list on the reader's group clock", () => {
    render(clock(<MemberQaForum actor={actor} questions={[question]} />));
    const row = screen.getByRole("button", { name: /Holiday overtime/ });
    expect(within(row).getByText("Dec 10, 2026, 4:30 PM PST")).toHaveAttribute("datetime", question.createdAt);
  });

  it("shows separate dates for the question and each reply, in Spanish", () => {
    render(clock(<MemberQaForum lang="es" actor={actor} selectedQuestion={question} />));
    expect(screen.getByText("10 dic 2026, 4:30 p. m. PST")).toHaveAttribute("datetime", question.createdAt);
    expect(screen.getByText("10 dic 2026, 5:00 p. m. PST")).toHaveAttribute("datetime", question.replies[0].createdAt);
  });

  it("shows the officer queue's question date and updates with the group clock", () => {
    const queue = <OfficerQaQueue actor={{ ...actor, organizationRoles: ["admin"] }} questions={[question]} />;
    const { rerender } = render(clock(queue));
    expect(screen.getByText("Dec 10, 2026, 4:30 PM PST")).toBeInTheDocument();
    rerender(clock(queue, "Asia/Tokyo"));
    expect(screen.getByText("Dec 11, 2026, 9:30 AM GMT+9")).toBeInTheDocument();
    expect(screen.queryByText(/PST/)).not.toBeInTheDocument();
  });

  it("honors the reader's regional date order and clock and the zone's daylight rules", () => {
    render(clock(<LanguageProvider lang="en" regionalFormats={{ country: "US", dateOrder: "YMD", clock: "h23" }}>
      <MemberQaForum actor={actor} questions={[{ ...question, createdAt: "2026-07-11T00:30:00Z" }]} />
    </LanguageProvider>));
    expect(screen.getByText("2026 Jul 10, 17:30 PDT")).toBeInTheDocument();
  });

  it("does not invent dates for a missing or unreadable timestamp or show deleted replies", () => {
    const { container } = render(clock(<MemberQaForum actor={actor} selectedQuestion={{ ...question, createdAt: null, replies: [
      { ...question.replies[0], createdAt: "unreadable" },
      { ...question.replies[0], id: "removed", deletedAt: "2026-12-12T00:00:00Z" },
    ] }} />));
    expect(container.querySelectorAll("time")).toHaveLength(0);
    expect(screen.getAllByText(question.replies[0].body)).toHaveLength(1);
  });
});
