// Record #13871 (BUG-UNIONGROUND-COLLECTIVE-ACTIONS-WEBSITE-DOES-NOT-SAY-WHO-CAN-EXPORT-BEFORE-JOINING-20261210):
// both Collective actions layouts tell a member who can export the list of
// who joined, once, above the actions and before Join, in English and Spanish,
// with the same meaning as the apps' sentence (standards W2).
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CollectiveActionsView } from "../src/views/CollectiveActionsView.jsx";
import { qaRetaliationGuideOpener } from "../src/features/qa/retaliationGuide.js";

const organizationId = "test-collective-actions-export-readers";
const member = { userId: "member-1", organizationId, selectedHat: "member", organizationRoles: [], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: false };
const hour = 3_600_000;

function clientWith(actions) {
  return { rpc: vi.fn(async (name) => {
    if (name === "get_collective_actions") return { data: { organizationId, actions }, error: null };
    if (name === "get_my_chapter_memberships") return { data: [{ selected: true, organizationId, organizationRoles: [], chapterRoles: [] }], error: null };
    return { data: {}, error: null };
  }) };
}
const openAction = (id, title) => ({
  id, title, summary: "Sign before the bargaining session", kind: "petition", status: "published", targetCount: 200, participantCount: 41,
  startsAt: new Date(Date.now() - hour).toISOString(), endsAt: new Date(Date.now() + 48 * hour).toISOString(), viewerCanJoin: true,
});

// The apps' English sentence, read from the apps so the meaning stays the same.
// The website's Spanish names the campaign chair with its own role word.
const appsSource = readFileSync("apps/mobile/src/features/mi1/OrganizationIntelligenceScreens.tsx", "utf8");
const english = appsSource.match(/const ACTION_PARTICIPATION_READERS = '([^']+)';/)[1];
const phoneSpanish = JSON.parse(readFileSync("apps/mobile/src/lib/nativeUiSpanish.json", "utf8"))[english];
const spanish = "Quienes son líderes de campaña, Administradores/as o tienen la presidencia de campaña de tu organización pueden exportar la lista de quienes se unieron a una acción.";

// The Spanish addresses the member informally (tú), on the website and the
// phones alike (record #14646 area 3, held there by #14724).
it("addresses the worker as tú in the Spanish readers sentence", () => {
  for (const sentence of [spanish, phoneSpanish]) {
    expect(sentence).toContain("de tu organización");
    expect(sentence).not.toMatch(/\bsu organización\b/u);
  }
});
const guide = { id: "retaliation", label: "If you are punished for speaking up" };

describe.each([["classic list", false], ["Campaign page", true]])("the %s", (_layout, alt) => {
  it("omits the guide on an empty action list", async () => {
    render(<CollectiveActionsView actor={member} client={clientWith([])} alt={alt} onOpenRetaliationGuide={vi.fn()} />);
    await screen.findByText("No active actions yet.");
    expect(screen.queryByText(/not legal advice|retaliation/)).toBeNull();
  });

  it.each([
    ["en", english, "Join action", "The rights guide is general information, not legal advice.", "Read what the rights guide says about retaliation"],
    ["es", spanish, "Unirse", "La guía de derechos es información general, no asesoría legal.", "Lee lo que dice la guía de derechos sobre las represalias"],
  ])("opens the loaded guide after the readers notice and before Join (%s)", async (lang, readers, join, disclaimer, linkText) => {
    const open = vi.fn();
    const client = clientWith([openAction("a1", "Safe staffing"), openAction("a2", "Fair schedules")]);
    const opener = qaRetaliationGuideOpener({ lessonRecords: [guide] }, open);
    render(<CollectiveActionsView actor={member} client={client} alt={alt} lang={lang} onOpenRetaliationGuide={opener} />);
    const audience = await screen.findByText(readers);
    const note = screen.getByText(disclaimer);
    const link = screen.getByRole("link", { name: linkText });
    const firstJoin = screen.getAllByRole(alt ? "checkbox" : "button", { name: new RegExp(`^${join}`) })[0];
    for (const [before, after] of [[audience, note], [note, link], [link, firstJoin]]) {
      expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    fireEvent.click(link);
    expect(open).toHaveBeenCalledExactlyOnceWith({ view: "rights", path: "/m/rights", lessonLabel: guide.label });
  });

  it.each([null, { lessonRecords: [guide], bundledLessonsUnavailable: true }])("omits both lines without a usable US guide (%j)", async (rights) => {
    const opener = qaRetaliationGuideOpener(rights, vi.fn());
    render(<CollectiveActionsView actor={member} client={clientWith([openAction("a1", "Safe staffing")])} alt={alt} onOpenRetaliationGuide={opener} />);
    await screen.findByText(english);
    expect(screen.queryByText(/not legal advice/)).toBeNull();
    expect(screen.queryByRole("link", { name: /retaliation/ })).toBeNull();
  });

  it.each([["en", english, "Join action"], ["es", spanish, "Unirse"]])(
    "tells a member who can export the list of who joined, once, above the actions and before Join (%s)", async (lang, sentence, join) => {
      render(<CollectiveActionsView actor={member} client={clientWith([openAction("a1", "Safe staffing petition"), openAction("a2", "Fair schedules petition")])} alt={alt} lang={lang} />);
      // The Campaign page draws Join as a checkbox whose name starts with the Join word.
      const joins = await screen.findAllByRole(alt ? "checkbox" : "button", { name: new RegExp(`^${join}`) });
      expect(joins).toHaveLength(2);
      const said = screen.getAllByText(sentence);
      expect(said).toHaveLength(1);
      for (const button of joins) {
        expect(said[0].compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      expect(said[0].closest("article")).toBeNull();
    });
});
