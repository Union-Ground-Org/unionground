// REQ-UNIONGROUND-ADVISOR-MANAGES-THE-WHOLE-LOCAL-20261218 (#14661), the website part:
// "Roles in the local" on the Advisor desk,
// "Your local" and one-sentence refusals that keep the
// entry. The database parts are 20261218279000 and 20261220202500.
import { readFileSync } from "node:fs";
import { confirmChange } from "./helpers/confirmChange.js";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { ChapterAccessPanel } from "../src/features/chapterAccess/ChapterAccessPanel.jsx";
import { AdvisorLocalCard, AdvisorRoles, advisorInvitations, advisorRoleChapters } from "../src/features/advisorLocal/AdvisorLocal.jsx";
import { PresidentInvitations, advisorStartingRoles } from "../src/components/PresidentInvitations.jsx";
import { AdvisorChapterPage } from "../src/features/advisorLocal/AdvisorChapterPage.jsx";
import { AdvisorView } from "../src/views/AdvisorView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { localChapterHealthRows } from "../src/features/analytics/parity.js";

vi.mock("../src/lib/chapterAccessApi.js", async (original) => ({ ...(await original()), createChapterAccessApi: (client) => client?.access || null }));
vi.mock("../src/lib/unitSettings.js", async (original) => ({ ...(await original()), createUnitSettingsApi: (client) => client?.unitSettings || null }));

const wrap = (node, lang = "en") => <LanguageProvider lang={lang}>{node}</LanguageProvider>;
const SELF = "advisor-self";
afterEach(() => window.history.replaceState({}, "", "/"));
function chooseGrant(form) {
  for (const [name, value] of [["member", "m"], ["role", "coordinator"], ["scope", "chapter"]]) fireEvent.change(form.elements[name], { target: { value } });
}
const advisorWorkspace = () => ({
  policy: { steward_grievances: false, steward_breadth: "chapter" },
  members: [{ id: SELF, name: "Fictional Ada" }, { id: "m", name: "Fictional Mira" }],
  units: [{ id: "u", name: "Garage", members: ["m"] }],
  committees: [{ id: "c", name: "Safety", purpose: "Review safety", starts_on: "2026-10-01", ends_on: "", grievance_access: false }],
  grants: [{ userId: SELF, role: "advisor" }, { userId: "m", role: "coordinator" }, { userId: "p", name: "Fictional Pat", role: "vp" }],
  roles: [{ role: "secretary", capability: "records" }], settings: [],
  grantableRoles: ["advisor", "coordinator", "steward"], hasMoreMembers: false, hasMoreUnits: false, hasMoreCommittees: false,
});
const accessApi = (workspace = advisorWorkspace()) => ({
  load: vi.fn(async () => workspace), setPolicy: vi.fn(), setRole: vi.fn(async () => {}), setMember: vi.fn(), saveCommittee: vi.fn(), setCapability: vi.fn(),
});

describe("the Chapter access panel in its advisor mode", () => {

  it.each([
    ["an Advisor cannot change their own roles", "You can't change your own roles. Ask another Advisor or an Admin."],
    ["chapter outside admin scope", "That campaign is outside the campaigns you manage."],
  ])("says why in one sentence and keeps the choice when the server refuses (%s)", async (detail, sentence) => {
    const api = accessApi();
    api.setRole.mockRejectedValueOnce(Object.assign(new Error(`set_member_access_role: ${detail}`), { code: "42501", label: "set_member_access_role" }));
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" mode="advisor" selfId={SELF} />));
    const role = await screen.findByLabelText("Access role");
    const form = role.closest("form");
    chooseGrant(form);
    fireEvent.submit(form);
    confirmChange();
    expect(await within(form).findByRole("alert")).toHaveTextContent(sentence);
    expect(role).toHaveValue("coordinator");
  });

  // #15226: these messages have more than one cause, so they
  // never claim the chapter is outside the Advisor's reach.
  it.each(["chapter leadership required", "admin required for a new steward grant"])("keeps the general sentence for %s", async (detail) => {
    const api = accessApi();
    api.setRole.mockRejectedValueOnce(Object.assign(new Error(`set_member_access_role: ${detail}`), { code: "42501", label: "set_member_access_role" }));
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" mode="advisor" selfId={SELF} />));
    const role = await screen.findByLabelText("Access role");
    const form = role.closest("form");
    chooseGrant(form);
    fireEvent.submit(form);
    confirmChange();
    const alert = await within(form).findByRole("alert");
    expect(alert.textContent).not.toMatch(/outside the chapters you manage/u);
    expect(alert.textContent.trim()).not.toBe("");
  });

  // Same record: a person who is also an Admin reads the Admin's list; the
  // advisor mode still offers only the three roles (W18).
  it("offers only the three roles when the read lists an Admin's roles", async () => {
    const api = accessApi({ ...advisorWorkspace(), grantableRoles: ["admin", "advisor", "coordinator", "secretary", "steward", "vp"] });
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" mode="advisor" selfId={SELF} />));
    const role = await screen.findByLabelText("Access role");
    expect([...role.options].map((option) => option.value)).toEqual(["", "advisor", "coordinator", "steward"]);
    expect(role).toHaveValue("");
  });

  it("keeps the leadership panel as it was", async () => {
    const api = accessApi({ ...advisorWorkspace(), grantableRoles: ["records", "secretary"] });
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" />));
    expect(await screen.findByRole("button", { name: /new committee/iu })).toBeInTheDocument();
    expect(screen.queryByText(/As an Advisor/u)).not.toBeInTheDocument();
    expect([...screen.getByLabelText("Access role").options].map((option) => option.value)).toEqual(["", "records", "secretary"]);
  });
  it("shows the worker, unit and grant parts with the three roles, and nothing for the Advisor's own roles", async () => {
    const api = accessApi();
    render(wrap(<ChapterAccessPanel client={{ access: api }} chapterId="ch" mode="advisor" selfId={SELF} />));
    expect(await screen.findByText(/As an Advisor you give and remove committee member, campaign lead and Advisor/u)).toBeInTheDocument();
    // No policy, capability, membership or committee controls.
    expect(screen.queryByRole("heading", { name: "Issue visibility" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Committees" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Roles, units and committees" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /new committee/iu })).not.toBeInTheDocument();
    const role = screen.getByLabelText("Access role");
    expect([...role.options].map((option) => option.value)).toEqual(["", "advisor", "coordinator", "steward"]);
    expect(role).toHaveValue("");
    const member = screen.getByLabelText("Worker");
    expect([...member.options].map((option) => option.value)).toEqual(["", "m"]);
    expect(member).toHaveValue("");
    // Remove shows for Mira's Grievance coordinator grant, not for the
    // Advisor's own grant or a President grant.
    const grants = screen.getAllByRole("listitem").filter((item) => /·/u.test(item.textContent));
    const own = grants.find((item) => item.textContent.startsWith("Fictional Ada"));
    const mira = grants.find((item) => item.textContent.startsWith("Fictional Mira"));
    const pat = grants.find((item) => item.textContent.startsWith("Fictional Pat"));
    expect(within(own).queryByRole("button")).toBeNull();
    expect(within(pat).queryByRole("button")).toBeNull();
    fireEvent.click(within(mira).getByRole("button", { name: "Remove access: Campaign lead, Fictional Mira (Worker ID ending M)" }));
    confirmChange();
    await waitFor(() => expect(api.setRole).toHaveBeenCalledWith("ch", "m", "coordinator", {}, false));
  });
});

describe("Roles in the organization", () => {
  it("lists only the chapters the Advisor manages roles in", () => {
    const read = { chapters: [
      { id: "a", name: "A", grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
      { id: "b", name: "B", grantsAccess: false, grantableRoles: [] },
      { id: "c", name: "C", grantsAccess: true, grantableRoles: null },
    ] };
    expect(advisorRoleChapters(read, { organizationWide: true }).map((chapter) => chapter.id)).toEqual(["a", "c"]);
    expect(advisorRoleChapters(null, { organizationWide: true })).toEqual([]);
  });

  // BUG-UNIONGROUND-ADVISOR-ROLES-PAGE-OFFERS-ANOTHER-HATS-CHAPTERS-AND-ROLES-20261221:
  // a chapter Advisor who is also an Admin of another chapter sees only the
  // selected chapter on the Advisor desk.
  it("keeps a campaign Advisor to the selected campaign", async () => {
    const read = { chapters: [
      { id: "a", name: "Admin Chapter", grantsAccess: true, grantableRoles: null },
      { id: "b", name: "Advisor Chapter", grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
    ] };
    expect(advisorRoleChapters(read, { organizationWide: false, chapterId: "b" }).map((chapter) => chapter.id)).toEqual(["b"]);
    expect(advisorRoleChapters(read, { organizationWide: false, chapterId: "z" })).toEqual([]);
    expect(advisorRoleChapters(read)).toEqual([]);
    const api = accessApi();
    const rpc = vi.fn(async () => ({ data: { chapter: read.chapters[1], ...read, items: [] }, error: null }));
    render(wrap(<AdvisorRoles client={{ rpc, access: api }} selfId={SELF} lang="en" scope={{ organizationWide: false, chapterId: "b" }} />));
    expect(await screen.findByText("Campaign: Advisor Chapter")).toBeInTheDocument();
    expect(screen.queryByText(/Admin Chapter/u)).not.toBeInTheDocument();
    await waitFor(() => expect(api.load).toHaveBeenCalledWith("b", expect.anything(), ""));
    expect(api.load).not.toHaveBeenCalledWith("a", expect.anything(), expect.anything());
  });

  it("opens the panel for the picked campaign", async () => {
    const api = accessApi();
    const rpc = vi.fn(async (name) => name === "get_member_invitations"
      ? { data: { chapter: { id: "a", name: "Harbor Local" }, chapters: [
        { id: "a", name: "Harbor Local", grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
        { id: "b", name: "HHS Chapter", grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
      ], items: [] }, error: null }
      : { data: null, error: { message: "unexpected" } });
    render(wrap(<AdvisorRoles client={{ rpc, access: api }} selfId={SELF} lang="en" scope={{ organizationWide: true }} />));
    const chapter = await screen.findByLabelText("Campaign");
    await waitFor(() => expect(api.load).toHaveBeenCalledWith("a", expect.anything(), ""));
    fireEvent.change(chapter, { target: { value: "b" } });
    await waitFor(() => expect(api.load).toHaveBeenCalledWith("b", expect.anything(), ""));
  });
});

// The phones' card still reads these rows (apps/mobile/src/features/advisorAccess.ts).
describe("Your campaign's rows on the phones", () => {
  const workspace = (rows, floor = 25) => ({ chapterHealthFloor: floor, chapterHealth: rows });
  const row = (id, name, memberCount, score) => ({ organizationId: "org", chapterId: id, chapterName: name, memberCount, score });

  it("hides a campaign's figures under 25 members and refuses a response computed below the floor", () => {
    const rows = localChapterHealthRows(workspace([row("b", "HHS Chapter", 40, 71.6), row("a", "Harbor Local", 12, 90)]), "org");
    expect(rows.map((item) => [item.chapterName, item.memberCount, item.protected])).toEqual([["Harbor Local", null, true], ["HHS Chapter", 40, false]]);
    expect(localChapterHealthRows(workspace([row("a", "Harbor Local", 40, 70)], 10), "org")).toBeNull();
    // A row of another organization never shows.
    expect(localChapterHealthRows(workspace([{ ...row("a", "Other", 40, 70), organizationId: "elsewhere" }]), "org")).toEqual([]);
  });

  it("hides a campaign under an organization's higher floor", () => {
    const rows = localChapterHealthRows(workspace([row("a", "Harbor Local", 32, 70), row("b", "HHS Chapter", 45, 60)], 40), "org");
    expect(rows.map((item) => [item.chapterName, item.memberCount, item.protected])).toEqual([["Harbor Local", null, true], ["HHS Chapter", 45, false]]);
  });
});

describe("Your organization", () => {
  const chapter = (id, name, extra = {}) => ({ id, name, hidden: false, memberCount: 40, hasOverdueCases: false, noSteward: false, score: 71, measuredOn: "2026-11-01", latestVote: null, ...extra });
  const answer = (chapters, extra = {}) => ({ data: { organizationId: "org", floor: 25, chapters, ...extra }, error: null });
  const client = (...answers) => {
    const rpc = vi.fn();
    for (const value of answers.slice(0, -1)) rpc.mockImplementationOnce(async () => value);
    return { rpc: rpc.mockImplementation(async () => answers.at(-1)) };
  };
  const small = { hidden: true, memberCount: null, hasOverdueCases: null, score: null, measuredOn: null };
  const names = () => screen.getAllByRole("listitem").map((item) => within(item).getByRole("link").textContent);

  it("adds the latest vote's turnout to a campaign's line", async () => {
    render(wrap(<AdvisorLocalCard client={client(answer([chapter("a", "Alder", { latestVote: { votes: 213, quorumTarget: 300, closedOn: "2026-11-03", wholeUnion: false } })]))} />, "es"));
    await screen.findByRole("link", { name: "Alder" });
    expect(screen.getByRole("listitem")).toHaveTextContent("Trabajadores: 40 · Puntuación de salud: 71 · Última votación: 71% del quórum");
  });

  // Only true or false is an answer. A number,
  // or nothing, says it could not be checked, and is never shown or ordered by.
  it("never shows a number of cases, or calls a campaign clear, when the answer is not yes or no", async () => {
    render(wrap(<AdvisorLocalCard client={client(answer([chapter("a", "Alder", { hasOverdueCases: 30 }), chapter("b", "Birch", { hasOverdueCases: undefined, overdueCases: 1 })]))} />));
    await screen.findByRole("link", { name: "Alder" });
    expect(names()).toEqual(["Alder", "Birch"]);
    for (const item of screen.getAllByRole("listitem")) {
      expect(item).toHaveTextContent("Couldn't check for overdue issues");
      expect(item).not.toHaveTextContent(/No overdue issues|30|Has overdue/u);
    }
  });

  // Under the floor nothing is said about overdue cases, whatever came: no yes,
  // no "clear" and no "could not check". Only a missing Steward puts it first.
  it.each([null, true, false, 3])("keeps a small chapter's overdue cases hidden, and lists it first only without a Steward (%s)", async (hasOverdueCases) => {
    render(wrap(<AdvisorLocalCard client={client(answer([
      chapter("a", "Alder"), chapter("b", "Birch", { ...small, hasOverdueCases }), chapter("c", "Cedar", { ...small, hasOverdueCases, noSteward: true }),
    ]))} />));
    await screen.findByRole("link", { name: "Birch" });
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "CedarToo few workers: figures hiddenNo committee member", "AlderWorkers: 40 · Health score: 71No overdue issues", "BirchToo few workers: figures hidden",
    ]);
    expect(screen.getByText(/health score, turnout/u)).toHaveTextContent(/workers, health score, turnout and overdue issues/iu);
  });

  it("says so when the figures cannot be read, and reads again when asked", async () => {
    const api = client({ data: null, error: { code: "42501", message: "refused" } }, answer([chapter("a", "Alder")]));
    render(wrap(<AdvisorLocalCard client={api} />, "es"));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar las campañas de tu organización, así que no pudimos comprobar si hay asuntos vencidos.");
    expect(screen.queryByText("Sin asuntos vencidos")).toBeNull();
    // Reading does not take the focus from the page; the pressed button gives it to the title.
    expect(document.body).toHaveFocus();
    screen.getByRole("button", { name: "Reintentar" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("link", { name: "Alder" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tu organización" })).toHaveFocus();
  });

  it("keeps the focus on a campaign's page after Try again", async () => {
    const api = client({ data: null, error: { code: "42501", message: "refused" } }, answer([chapter("c", "Cedar")], { workload: { enoughData: false, reason: "anonymity_floor", minSubmitters: 25 } }));
    render(wrap(<AdvisorChapterPage client={api} chapterId="c" ownChapterName="Alder" loadSettlements={async () => []} />));
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(document.body).toHaveFocus();
    again.focus(); fireEvent.click(again);
    expect(await screen.findByRole("heading", { level: 1, name: "Cedar" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Cedar" })).toHaveFocus();
  });

  describe("a campaign's page", () => {
    const page = (api, props = {}, lang = "en") => render(wrap(<AdvisorChapterPage client={api} chapterId="c" ownChapterName="Alder" {...props} />, lang));
    const workload = { enoughData: false, reason: "anonymity_floor", minSubmitters: 25 };

    // Nobody follows them up where there is no Steward, so the page does not say so.
    it.each([["en", "This campaign has overdue issues."], ["es", "Esta campaña tiene asuntos vencidos."]])("promises no Steward's help in a campaign without one (%s)", async (lang, words) => {
      page(client(answer([chapter("c", "Cedar", { hasOverdueCases: true, noSteward: true })], { workload })), {}, lang);
      const note = await screen.findByText(words, { exact: false });
      expect(note.textContent).toBe(words);
      expect(document.querySelectorAll("#advisor-risks .ach-risk--clear")).toHaveLength(0);
    });

    it("says it could not check when a campaign's answer is not yes or no", async () => {
      page(client(answer([chapter("c", "Cedar", { hasOverdueCases: null })], { workload })));
      expect(await screen.findByText("We couldn't check for overdue issues.")).toBeInTheDocument();
      expect(screen.queryByText("Too few workers: figures hidden")).toBeNull();
      expect(screen.queryByText("No risk flags right now.")).toBeNull();
      expect(screen.queryByText("No overdue issues")).toBeNull();
    });

    it.each([null, true, false])("shows a small chapter's members, score, turnout, and overdue issues nowhere (%s)", async (hasOverdueCases) => {
      page(client(answer([chapter("c", "Cedar", { ...small, hasOverdueCases })], { workload })));
      expect(await screen.findByText("This campaign has too few workers to show its workers, health score, turnout and overdue issues without identifying people.")).toBeInTheDocument();
      expect(document.querySelector("#advisor-risks").textContent).toBe("At-risk signalsLive flags from issues and coverage."
        + "Overdue issuesToo few workers: figures hiddenCommittee members in placeWorkers have a committee member to turn to. This does not count issues that wait for one.");
      expect(screen.queryByText("No risk flags right now.")).toBeNull();
      expect(screen.queryByText("No overdue issues")).toBeNull();
      expect(screen.queryByText("Latest vote turnout")).toBeNull();
    });

    it.each([
      [{ votes: 213, quorumTarget: 300, closedOn: "2026-11-03", wholeUnion: false }, "Latest vote turnout71% of quorum213 of 300 votes needed for quorumClosed Nov 3, 2026"],
      [{ votes: 41, quorumTarget: null, closedOn: null, wholeUnion: true }, "Latest vote turnout41 votes castA vote of the whole organization, not of this campaign alone"],
      [null, "Latest vote turnout—No closed vote yet"],
    ])("shows the latest vote's turnout as one figure (%#)", async (latestVote, words) => {
      page(client(answer([chapter("c", "Cedar", { latestVote })], { workload })));
      expect((await screen.findByText("Latest vote turnout")).closest(".ach-tile").textContent).toBe(words);
    });

    it("says so when the chapter has none", async () => {
      page(client(answer([chapter("c", "Cedar")], { workload })), {}, "es");
      expect(await screen.findByText("Sin asuntos vencidos")).toBeInTheDocument();
    });

    it("names no chapter it was refused, and offers another try and the way back", async () => {
      page(client({ data: null, error: { code: "42501", message: "refused" } }), {}, "es");
      expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar esta campaña, así que no pudimos comprobar si hay asuntos vencidos.");
      expect(screen.getByRole("heading", { level: 1, name: "Campaña de tu organización" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Volver a tu organización" })).toBeInTheDocument();
    });

    it("says that chapter has overdue cases, without a number, that nobody joins it, and leads to its roles and invitations", async () => {
      const api = client(answer([chapter("c", "Cedar", { hasOverdueCases: true })], { workload }));
      page(api);
      expect(await screen.findByRole("heading", { level: 1, name: "Cedar" })).toBeInTheDocument();
      expect(api.rpc.mock.calls).toEqual([["get_advisor_local_overview", { p_chapter_id: "c" }]]);
      expect(screen.getByText("This page covers one campaign. You do not join it, and your own campaign stays Alder.")).toBeInTheDocument();
      expect(document.querySelector("#advisor-risks").textContent).toBe("At-risk signalsLive flags from issues and coverage."
        + "Overdue issuesThis campaign has overdue issues. Their committee members and the campaign lead follow them up in Issue work."
        + "Committee members in placeWorkers have a committee member to turn to. This does not count issues that wait for one.");
      expect(screen.getByText("Committee members in place")).toBeInTheDocument();
      expect(screen.getByText(/at least 25 workers have logged/u)).toBeInTheDocument();
      expect(screen.getByText(/Measured/u)).toHaveTextContent("2026");
      expect(screen.getByRole("link", { name: "Roles in this campaign" })).toHaveAttribute("href", "/m/advisor/roles?chapter=c");
      expect(screen.getByRole("link", { name: "Invite people to this campaign" })).toHaveAttribute("href", "/m/advisor/invite?chapter=c");
      expect(screen.getByRole("link", { name: "Back to your organization" })).toHaveAttribute("href", "/m/advisor");
    });
});

  it("opens a campaign's page, or picks it for roles, only for an Advisor of the whole local", async () => {
    const view = (path, organizationRoles) => {
      window.history.replaceState({}, "", path);
      const rpc = vi.fn(async (name) => name === "get_advisor_local_overview" ? answer([chapter("c", "Cedar")])
        : { data: { chapter: { id: "a", name: "Alder" }, chapters: ["a", "c"].map((id) => ({ id, name: id, grantsAccess: false, grantableRoles: ["advisor"] })), items: [] }, error: null });
      const access = accessApi();
      const result = render(wrap(<WorkspacePages view="advisor" hat="advisor" location={path} navigate={vi.fn()}>
        <AdvisorView data={{ member: { id: SELF, initials: "FA", chapterId: "a", chapterName: "Alder", organizationId: "org", organizationRoles }, roles: ["advisor"] }}
          api={{ loadDesk: vi.fn(() => new Promise(() => {})) }} accessClient={{ rpc, access }} localClient={{ rpc }} />
      </WorkspacePages>));
      return { ...result, rpc, access };
    };
    const whole = view("/m/advisor?chapter=c", ["advisor"]);
    expect(await screen.findByRole("heading", { level: 1, name: "Cedar" })).toBeInTheDocument();
    whole.unmount();
    const own = view("/m/advisor?chapter=c", []);
    expect(await screen.findByText("Loading campaign health…")).toBeInTheDocument();
    expect(own.rpc).not.toHaveBeenCalled();
    own.unmount();
    const roles = view("/m/advisor/roles?chapter=c", ["advisor"]);
    await waitFor(() => expect(roles.access.load).toHaveBeenCalledWith("c", expect.anything(), ""));
    expect(roles.access.load).not.toHaveBeenCalledWith("a", expect.anything(), expect.anything());
  });

  // #16373: in the shared demo tour (sharedPersonaSession), accessClient is
  // null so AdvisorRoles performs no live writes, while localClient keeps the
  // read-only "Your local" card and chapter pages working (with retry on read
  // failure).
  it("shows Your campaign and chapter pages via localClient while Roles stays read-only without accessClient (#16373)", async () => {
    const desk = (path, { localClient, accessClient = null }) => {
      window.history.replaceState({}, "", path);
      return render(wrap(<WorkspacePages view="advisor" hat="advisor" location={path} navigate={vi.fn()}>
        <AdvisorView
          data={{ member: { id: SELF, initials: "NB", chapterId: "a", chapterName: "Alder", organizationId: "org", organizationRoles: ["advisor"] }, roles: ["advisor"] }}
          api={{ loadDesk: vi.fn(async () => ({ overview: {}, workload: null, roster: [] })) }}
          accessClient={accessClient}
          localClient={localClient}
        />
      </WorkspacePages>));
    };

    // Home renders #advisor-local and keeps its retryable error state if the read fails.
    const homeClient = client(
      { data: null, error: { code: "42501", message: "refused" } },
      answer([chapter("a", "Alder"), chapter("c", "Cedar", { hasOverdueCases: true })]),
    );
    const home = desk("/m/advisor", { localClient: homeClient });
    const localCard = await screen.findByRole("heading", { name: "Your organization" });
    expect(localCard.closest("#advisor-local")).not.toBeNull();
    const retry = await within(localCard.closest("#advisor-local")).findByRole("button", { name: "Try again" });
    fireEvent.click(retry);
    expect(await screen.findByRole("link", { name: "Cedar" })).toHaveAttribute("href", "/m/advisor?chapter=c");
    home.unmount();

    // Opening a chapter page uses localClient even when accessClient is null.
    const chapterClient = client(answer([chapter("c", "Cedar", { hasOverdueCases: true })]));
    const page = desk("/m/advisor?chapter=c", { localClient: chapterClient });
    expect(await screen.findByRole("heading", { level: 1, name: "Cedar" })).toBeInTheDocument();
    expect(chapterClient.rpc).toHaveBeenCalledWith("get_advisor_local_overview", { p_chapter_id: "c" });
    page.unmount();

    // Roles in the local still refuses live writes when accessClient is null.
    const rolesClient = client(answer([chapter("c", "Cedar")]));
    const roles = desk("/m/advisor/roles?chapter=c", { localClient: rolesClient, accessClient: null });
    expect(await screen.findByText("Roles can't be changed in this preview.")).toBeInTheDocument();
    expect(rolesClient.rpc).not.toHaveBeenCalled();
    roles.unmount();

    // Passing accessClient without localClient never mounts Your local or chapter pages.
    const accessOnly = client(answer([chapter("c", "Cedar")]));
    const noLocal = desk("/m/advisor", { localClient: null, accessClient: accessOnly });
    await screen.findByText("Workers and issues you can see in this campaign.");
    expect(document.querySelector("#advisor-local")).toBeNull();
    expect(accessOnly.rpc).not.toHaveBeenCalled();
    noLocal.unmount();
  });

  it("wires localClient separately from accessClient in src/App.jsx so shared demo tours keep Your campaign (#16373)", () => {
    const app = readFileSync(`${process.cwd()}/src/App.jsx`, "utf8");
    const advisorLine = app.split("\n").find((line) => line.includes("accessClient=") && line.includes("advisorInvitationApi"));
    expect(advisorLine).toBeDefined();
    expect(advisorLine).toContain("accessClient={fixtureDemo || sharedPersonaSession ? null : sessionDataClient}");
    expect(advisorLine).toContain("localClient={fixtureDemo ? null : sessionDataClient}");
  });

  it("lists every chapter, those that need attention first, each opening its own page, with no number of issues", async () => {
    const api = client(answer([
      chapter("a", "Alder"), chapter("b", "Birch", small),
      chapter("c", "Cedar", { hasOverdueCases: true }), chapter("d", "Dogwood", { noSteward: true, score: null }),
    ]));
    render(wrap(<AdvisorLocalCard client={api} />));
    await screen.findByRole("link", { name: "Cedar" });
    expect(api.rpc.mock.calls).toEqual([["get_advisor_local_overview", { p_chapter_id: null }]]);
    expect(names()).toEqual(["Cedar", "Dogwood", "Alder", "Birch"]);
    const [cedar, dogwood, alder, birch] = screen.getAllByRole("listitem");
    expect(birch.textContent).toBe("BirchToo few workers: figures hidden");
    expect(cedar.textContent).toBe("CedarWorkers: 40 · Health score: 71Has overdue issues");
    expect(dogwood.textContent).toBe("DogwoodWorkers: 40No committee member");
    expect(alder.textContent).toBe("AlderWorkers: 40 · Health score: 71No overdue issues");
    expect(within(cedar).getByRole("link")).toHaveAttribute("href", "/m/advisor?chapter=c");
    expect(screen.getByRole("link", { name: "Open in Analytics" })).toHaveAttribute("href", "/m/analytics");
  });
});

describe("Invite people", () => {
  const chapters = [
    { id: "a", name: "Harbor Local", grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
    { id: "b", name: "HHS Chapter", grantsAccess: false, grantableRoles: ["steward", "coordinator", "advisor"] },
    { id: "p", name: "Presided Chapter", grantsAccess: false, grantableRoles: [] },
  ];
  const inviteApi = () => ({
    load: vi.fn(async () => advisorInvitations({ chapter: { id: "a", name: "Harbor Local" }, chapters, items: [] }, { organizationWide: true })),
    inviteMember: vi.fn(async () => ({ accepted: true })),
    resendInvitation: vi.fn(), revokeInvitation: vi.fn(),
    listUnits: vi.fn(async () => [{ id: "u1", chapterId: "a", name: "Garage" }, { id: "u2", chapterId: "b", name: "Clinic" }]),
  });
  const fill = () => {
    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Fictional Rae" } });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "rae@example.test" } });
  };

  it("keeps only the chapters the Advisor manages, and offers the roles each one lists", async () => {
    expect(advisorStartingRoles(chapters[0])).toEqual(["", "steward", "coordinator", "advisor"]);
    expect(advisorStartingRoles({ id: "y", grantsAccess: false, grantableRoles: ["coordinator"] })).toEqual(["", "coordinator"]);
    expect(advisorStartingRoles(undefined)).toEqual([""]);
    // An Admin's chapter lists any role; the advisor mode still offers three.
    expect(advisorStartingRoles({ id: "x", grantsAccess: true, grantableRoles: null })).toEqual(["", "steward", "coordinator", "advisor"]);
    const api = inviteApi();
    render(wrap(<PresidentInvitations api={api} mode="advisor" />));
    const chapter = await screen.findByLabelText("Campaign");
    expect([...chapter.options].map((option) => option.value)).toEqual(["a", "b"]);
    const role = screen.getByLabelText("Starting access");
    expect([...role.options].map((option) => option.textContent)).toEqual(["Worker", "Committee member", "Campaign lead", "Advisor"]);
    // A chapter the Advisor only presides over (no roles listed) is left out.
    expect(screen.queryByRole("option", { name: "Presided Chapter" })).not.toBeInTheDocument();
  });

  it("starts with the chapter its address names, and falls back when that one is out of reach", async () => {
    const first = render(wrap(<PresidentInvitations api={inviteApi()} mode="advisor" initialChapterId="b" />));
    expect(await screen.findByLabelText("Campaign")).toHaveValue("b");
    first.unmount();
    render(wrap(<PresidentInvitations api={inviteApi()} mode="advisor" initialChapterId="elsewhere" />));
    expect(await screen.findByLabelText("Campaign")).toHaveValue("a");
  });

  it("sends a Steward start with one unit of the chapter, and says so when no unit is chosen", async () => {
    const api = inviteApi();
    render(wrap(<PresidentInvitations api={api} mode="advisor" />));
    await screen.findByLabelText("Campaign");
    fill();
    fireEvent.change(screen.getByLabelText("Starting access"), { target: { value: "steward" } });
    const unit = await screen.findByLabelText("Unit");
    await waitFor(() => expect([...unit.options].map((option) => option.value)).toEqual(["", "u1"]));
    const form = unit.closest("form");
    fireEvent.submit(form);
    expect(await within(form).findByRole("alert")).toHaveTextContent("A committee member starts with one unit of the campaign.");
    expect(api.inviteMember).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Full name")).toHaveValue("Fictional Rae");
    fireEvent.change(unit, { target: { value: "u1" } });
    fireEvent.submit(form);
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith({
      fullName: "Fictional Rae", email: "rae@example.test", chapterId: "a", initialRole: "steward", locale: "en", formerMember: false, unitId: "u1",
    }));
  });

  it("sends a Member invitation with no starting access, in Spanish too", async () => {
    const api = inviteApi();
    render(wrap(<PresidentInvitations api={api} mode="advisor" />, "es"));
    expect(await screen.findByText(/Invita a personas a las campañas que administras/u)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Nombre completo"), { target: { value: "Fictional Rae" } });
    fireEvent.change(screen.getByLabelText("Correo electrónico"), { target: { value: "rae@example.test" } });
    expect(screen.getByLabelText("Acceso inicial")).toHaveValue("");
    fireEvent.submit(screen.getByLabelText("Acceso inicial").closest("form"));
    await waitFor(() => expect(api.inviteMember).toHaveBeenCalledWith({
      fullName: "Fictional Rae", email: "rae@example.test", chapterId: "a", initialRole: null, locale: "es", formerMember: false,
    }));
  });

  // #15237: an Admin or office invitation (the account
  // may also be an Admin there) never shows on the Advisor desk, so it cannot
  // be resent or revoked from it.
  it("shows only Member and the three roles' invitations, in the chapters in reach", () => {
    const row = (id, chapterId, initialRole, kind = "provision") => ({ id, chapterId, initialRole, kind, fullName: id, status: "pending" });
    const read = advisorInvitations({ chapter: chapters[0], chapters: [...chapters, { id: "x", name: "Admin only", grantsAccess: true, grantableRoles: null }], items: [
      row("member", "a", null), row("steward", "a", "steward"), row("president", "a", "vp"), row("admin", "a", "admin"),
      row("secretary", "a", "secretary"), row("advisor", "b", "advisor"), row("presided", "p", null), row("elsewhere", "x", null),
      // A former member's reactivation is the Admin's, with no starting role.
      row("reactivation", "a", null, "reactivation"), row("no-kind", "a", null, null),
    ] }, { organizationWide: false, chapterId: "a" });
    expect(read.chapters.map((chapter) => chapter.id)).toEqual(["a"]);
    expect(read.items.map((item) => item.id)).toEqual(["member", "steward"]);
  });

  it("leaves the President's card as it was: no starting access and no unit read", async () => {
    const api = inviteApi();
    render(wrap(<PresidentInvitations api={api} />));
    await screen.findByLabelText("Campaign");
    expect(screen.queryByLabelText("Starting access")).not.toBeInTheDocument();
    expect(api.listUnits).not.toHaveBeenCalled();
  });
});
