// BUG-UG-PRESIDENT-INVITATIONS-LIST-ADVISED-CHAPTERS-20261221 (#15250):
// since 20261218279000 the invitation read also lists the chapters the caller
// reaches as an Advisor, with their Steward, Grievance coordinator and Advisor
// invitations. The President desk keeps to the chapters the caller presides
// over ('presides', 20261220216000), with plain-member invitations only; Admin
// or Advisor rights alone never put a chapter there.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PresidentInvitations } from "../src/components/PresidentInvitations.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { presidentInvitationsScope } from "../src/lib/presidentInvitationScope.js";

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

const chapter = (id, name, { grantsAccess = false, grantableRoles = [], presides } = {}) => ({ id, name, grantsAccess, grantableRoles, ...(presides === undefined ? {} : { presides }) });
const row = (id, chapterId, initialRole = null, kind = "provision") => ({
  id, chapterId, chapterName: chapterId, kind, initialRole, fullName: `Invitee ${id}`, normalizedEmail: `${id}@example.test`,
  status: "pending", createdAt: "2026-12-20T12:00:00Z", expiresAt: "2099-12-27T12:00:00Z",
});
const THREE = ["steward", "coordinator", "advisor"];

// One caller holding every overlap: presides over and advises "both",
// presides over and administers "own-admin", only administers "admin",
// only advises "advised", only presides over "presided".
const read = {
  chapter: chapter("presided", "Presided Chapter", { presides: true }),
  chapters: [
    chapter("own-admin", "Own and administered", { grantsAccess: true, grantableRoles: null, presides: true }),
    chapter("admin", "Administered only", { grantsAccess: true, grantableRoles: null, presides: false }),
    chapter("both", "Presided and advised", { grantableRoles: THREE, presides: true }),
    chapter("advised", "Advised only", { grantableRoles: THREE, presides: false }),
    chapter("presided", "Presided Chapter", { presides: true }),
  ],
  items: [
    row("p-member", "presided"), row("both-member", "both"), row("both-steward", "both", "steward"),
    row("own-member", "own-admin"), row("own-vp", "own-admin", "vp"), row("own-reactivation", "own-admin", null, "reactivation"),
    row("admin-member", "admin"), row("advised-member", "advised"), row("advised-steward", "advised", "advisor"),
  ],
};

describe("the President desk's invitation scope", () => {
  it("keeps the chapters the caller presides over, whatever else they hold there, and only plain-member invitations", () => {
    const scoped = presidentInvitationsScope(read);
    expect(scoped.chapters.map((item) => item.id)).toEqual(["own-admin", "both", "presided"]);
    expect(scoped.items.map((item) => item.id)).toEqual(["p-member", "both-member", "own-member"]);
  });

  it("fails closed on a read without the flag: only chapters listed with no starting roles", () => {
    const old = { ...read, chapters: read.chapters.map(({ presides: _presides, ...rest }) => rest) };
    const scoped = presidentInvitationsScope(old);
    expect(scoped.chapters.map((item) => item.id)).toEqual(["presided"]);
    expect(scoped.items.map((item) => item.id)).toEqual(["p-member"]);
    expect(presidentInvitationsScope(null)).toBeNull();
    expect(presidentInvitationsScope({ chapters: "x", items: null })).toEqual({ chapters: [], items: [] });
  });

  function renderCard(location) {
    window.history.replaceState({}, "", location);
    const api = {
      load: vi.fn(async () => presidentInvitationsScope(read)),
      inviteMember: vi.fn(), resendInvitation: vi.fn(async () => ({ accepted: true })), revokeInvitation: vi.fn(),
    };
    render(<LanguageProvider lang="en">
      <WorkspacePages view="vp" hat="vp" location={location} navigate={vi.fn()} menu={false}>
        <PresidentInvitations api={api} />
      </WorkspacePages>
    </LanguageProvider>);
    return api;
  }

  it("shows only presided chapters and their plain-member invitations on the full page, with actions only for those", async () => {
    const api = renderCard("/m/vp/invitations");
    const region = await screen.findByRole("region", { name: "Invite a worker" });
    const picker = await within(region).findByLabelText("Campaign");
    expect([...picker.options].map((option) => option.value)).toEqual(["own-admin", "both", "presided"]);
    expect(within(region).getByText("Invitee p-member")).toBeInTheDocument();
    for (const [pick, shownName, hidden] of [["both", "Invitee both-member", "Invitee both-steward"], ["own-admin", "Invitee own-member", "Invitee own-vp"]]) {
      fireEvent.change(picker, { target: { value: pick } });
      expect(within(region).getByText(shownName)).toBeInTheDocument();
      expect(within(region).queryByText(hidden)).not.toBeInTheDocument();
    }
    expect(within(region).queryByText("Invitee own-reactivation")).not.toBeInTheDocument();
    fireEvent.click(within(region).getByRole("button", { name: "Resend" }));
    await waitFor(() => expect(api.resendInvitation).toHaveBeenCalledWith("own-member"));
    expect(api.resendInvitation).toHaveBeenCalledTimes(1);
  });

  it("keeps advised-only and administered-only chapters off the overview summary too", async () => {
    renderCard("/m/vp");
    const region = await screen.findByRole("region", { name: "Invitations" });
    await waitFor(() => expect(within(region).getByText("Invitee p-member")).toBeInTheDocument());
    for (const hidden of ["Invitee advised-member", "Invitee advised-steward", "Invitee admin-member", "Invitee both-steward"]) {
      expect(within(region).queryByText(hidden)).not.toBeInTheDocument();
    }
  });

  // The Advisor desk (#15237) shares the President's writes but not its read:
  // it lists the chapters the worn Advisor hat reaches (advisorInvitations).
  it("leaves the Advisor desk on its own, unscoped read", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    const start = app.indexOf("const advisorInvitationApi = useMemo(");
    const block = app.slice(start, app.indexOf("}), [presidentInvitationApi", start));
    expect(start).toBeGreaterThan(0);
    expect(block).toMatch(/load: \(options\) => loadMemberInvitations\(supabase, lang, options\)/);
    expect(block).not.toContain("presidentInvitationsScope");
  });
});
