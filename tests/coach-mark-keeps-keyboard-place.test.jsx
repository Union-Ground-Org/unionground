// A11Y-UNIONGROUND-GOT-IT-ON-THE-COACH-MARK-DROPS-THE-KEYBOARDS-PLACE-20270101 (#17259).
// Got it, or Escape on it, takes the tip under the next onboarding step away, and the
// button with it. Keyboard focus fell to the top of the page.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COACH_MARK_ID, MemberCoachMark, useMemberGuideLayers } from "../src/features/onboardingGuideEngine/MemberGuideLayers.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadLanguage } from "../src/lib/i18n.js";
import { readCoachMarksSeen } from "../src/lib/onboardingGuide.js";
import { MemberSupportView } from "../src/views/MemberSupportView.jsx";

// The page reads through the server's door for private content; here the fictional client answers.
vi.mock("../src/lib/sensitiveContentApi.js", async (original) => ({ ...await original(), sensitiveContentRpc: (client, name, args) => client.rpc(name, args) }));

const USER = "11111111-1111-4111-8111-111111111111";
const ORG = "22222222-2222-4222-8222-222222222222";
const ANCHOR = "next-step:step-2";
const MARK = { anchor: ANCHOR, titleKey: "onboardingGuide.spotlight", bodyKey: "onboardingGuide.nextStep", params: { title: "Rights" } };
const model = {
  state: "ready", organizationId: ORG, staff: false, emergencyChecklists: [], accommodations: [],
  accommodationSummary: { total: 0, open: 0, approved: 0, denied: 0, withdrawn: 0 }, hrDirectory: null, hrContacts: [],
  onboardingProgram: [
    { id: "step-1", title: "Welcome", description: "Meet the team", position: 1, active: true },
    { id: "step-2", title: "Rights", description: "Review rights", position: 2, active: true },
  ],
  onboardingPlan: { id: "plan-1", memberUserId: USER, status: "in_progress", completedStepIds: ["step-1"], assignedByLabel: "Sam" },
  onboardingRoster: [], mentorshipPairs: [], mentorshipDirectory: [],
};
const actor = { userId: USER, selectedOrganizationId: ORG, membershipStatus: "active", selectedHat: "member", mfaSatisfied: true };

// The page as App draws it: the tip is there until this device has closed it.
function Page({ client }) {
  const layers = useMemberGuideLayers({ memberId: USER, featureGuidesOn: false, coachMarksOn: true });
  const [hidden, setHidden] = useState(false);
  const coachMark = hidden || layers.coachSeen[ANCHOR] ? null
    : { anchor: ANCHOR, describedBy: COACH_MARK_ID, element: <MemberCoachMark mark={MARK} onShown={layers.markCoachShown} onClose={layers.markCoachSeen} /> };
  return <main><h1>Page</h1><input aria-label="Search the page" /><button type="button" onClick={() => setHidden(true)}>Hide the tip</button>
    <MemberSupportView client={client} actor={actor} coachMark={coachMark} /></main>;
}

const WORDS = { en: { tab: "Onboarding", got: "Got it" }, es: { tab: "Incorporación", got: "Entendido" } };
const tip = () => document.getElementById(COACH_MARK_ID);
const title = () => document.getElementById("member-support-onboarding-title");
const step = () => document.querySelector("[data-guide-anchor=\"next-step\"]");

afterEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); });

describe.each(["en", "es"])("the coach mark under the next onboarding step (%s)", (lang) => {
  const words = WORDS[lang];
  const open = async () => {
    await loadLanguage(lang);
    const client = { from: vi.fn(), rpc: vi.fn(async (name) => ({ data: name === "get_member_support_workspace" ? model : { saved: true }, error: null })) };
    render(<LanguageProvider lang={lang}><Page client={client} /></LanguageProvider>);
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: words.tab }));
    await act(async () => {});
    expect(tip()).not.toBeNull();
    const got = screen.getByRole("button", { name: words.got });
    act(() => { got.focus(); });
    return { client, got };
  };

  it("puts a person who pressed Got it on the name of the part it stood in, and closes it for good", async () => {
    const { client, got } = await open();
    const before = client.rpc.mock.calls.length;
    await act(async () => { fireEvent.click(got); });
    expect(tip()).toBeNull();
    expect(title()).toHaveFocus();
    expect(readCoachMarksSeen(USER)[ANCHOR]).toEqual(expect.any(Number));
    // Not on the button that completes the step: a held Enter would press it.
    expect(step()).not.toHaveFocus();
    expect(client.rpc.mock.calls).toHaveLength(before);
  });

  it("does so for Escape on Got it", async () => {
    const { got } = await open();
    await act(async () => { fireEvent.keyDown(got, { key: "Escape" }); });
    expect(tip()).toBeNull();
    expect(title()).toHaveFocus();
  });

  it.each([
    ["the step's button", step],
    ["a field elsewhere", () => screen.getByRole("textbox", { name: "Search the page" })],
  ])("leaves a person who pressed Escape on %s where they are", async (_name, place) => {
    await open();
    act(() => { place().focus(); });
    await act(async () => { fireEvent.keyDown(place(), { key: "Escape" }); });
    expect(tip()).toBeNull();
    expect(place()).toHaveFocus();
  });

  it("leaves Escape to an open window, and the focus alone when the tip goes for another reason", async () => {
    const { got } = await open();
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    dialog.getClientRects = () => [{ width: 10, height: 10 }];
    document.body.append(dialog);
    await act(async () => { fireEvent.keyDown(got, { key: "Escape" }); });
    dialog.remove();
    expect(tip()).not.toBeNull();
    expect(got).toHaveFocus();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Hide the tip" })); });
    expect(tip()).toBeNull();
    expect(title()).not.toHaveFocus();
  });
});
