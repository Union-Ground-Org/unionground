// REQ-UNIONGROUND-CHAPTER-ROSTER-DELEGATE-20261217 (#14531): the roster
// officer on the website. Held means invisible: nothing renders or is offered
// while the switch is off. Administrators name and remove one (removal asks
// first, destructive); the officer sends roster invitations into their one
// chapter with the sender's limits. English and Spanish.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { offeredChapterOfficeRoles, rosterOfficeEnabled, ROSTER_OFFICE_SWITCH } from "../src/lib/chapterOfficeRoles.js";
import { ChapterOfficeRoleChoice } from "../src/features/chapterAccess/ChapterOfficeRoleChoice.jsx";
import { RosterOfficeGrants, RosterOfficeSend, rosterOfficeRefusalKey } from "../src/features/chapterAccess/RosterOffice.jsx";
import { explicitHatAllowsView } from "../src/App.jsx";
import { highestOfficeKey, ROLE_LABEL_KEYS } from "../src/lib/staffPlaneStyles.js";
import { catalogue } from "../src/lib/i18n.js";
import { LearningPeriodProvider } from "../src/features/learningPeriod/LearningPeriod.jsx";
import { announceLearningUndone } from "../src/features/learningPeriod/undoneSignal.js";
import { mergeSelectedMembershipRoles } from "../src/lib/memberApi.js";

const ON = { switches: { [ROSTER_OFFICE_SWITCH]: true } };
const OFF = { switches: { [ROSTER_OFFICE_SWITCH]: false } };
const CHAPTER = "hbr-main";

function officeClient({ holders = [], members = [], refuse = null, enabled = true } = {}) {
  const state = { holders: [...holders], members: [...members] };
  const rpc = vi.fn(async (name, fields) => {
    if (name === "get_chapter_roster_office") {
      const needle = String(fields.p_query || "").toLowerCase();
      return { data: { chapterId: fields.p_chapter_id, enabled, holders: state.holders, members: enabled ? state.members.filter((row) => row.name.toLowerCase().includes(needle)) : [] }, error: null };
    }
    if (name === "set_member_chapter_role") {
      if (refuse) return { data: null, error: refuse };
      const person = [...state.holders, ...state.members].find((row) => row.userId === fields.p_user_id);
      if (fields.p_enabled) {
        state.members = state.members.filter((row) => row.userId !== person.userId);
        state.holders = [...state.holders, person];
      } else {
        state.holders = state.holders.filter((row) => row.userId !== person.userId);
        state.members = [...state.members, person];
      }
      return { data: { role: "roster", enabled: fields.p_enabled }, error: null };
    }
    throw new Error(`unexpected ${name}`);
  });
  return { rpc };
}

const wrap = (lang, node) => <LanguageProvider lang={lang}>{node}</LanguageProvider>;

describe("roster officer switch and role", () => {
  it("offers the office only while its switch is on, as a limited chapter office", () => {
    expect(rosterOfficeEnabled(ON)).toBe(true);
    expect(rosterOfficeEnabled(OFF)).toBe(false);
    expect(rosterOfficeEnabled(null)).toBe(false);
    expect(offeredChapterOfficeRoles(["roster", "secretary"], OFF)).toEqual(["secretary"]);
    expect(offeredChapterOfficeRoles(["roster", "secretary"], ON)).toEqual(["roster", "secretary"]);
    expect(explicitHatAllowsView("roster", "hub", false, ["roster"], false, "/m/organize/record")).toBe(true);
    for (const view of ["admin", "tasks", "cases", "analytics", "coordinator"]) expect(explicitHatAllowsView("roster", view, false, ["roster"])).toBe(false);
    expect(ROLE_LABEL_KEYS.roster).toBe("access.role.roster");
    expect(highestOfficeKey(null, ["roster", "steward"])).toBe("access.role.roster");
  });

  it("labels the office and the grievance coordinator in both languages", () => {
    expect(catalogue.en["access.role.roster"]).toBe("Roster officer");
    expect(catalogue.es["access.role.roster"]).toBe("Encargado/a de la lista");
    expect(catalogue.en["access.role.coordinator"]).toBe("Campaign lead");
    expect(catalogue.es["access.role.coordinator"]).toBe("Líder de campaña");
    for (const key of Object.keys(catalogue.en).filter((item) => item.startsWith("rosterOffice.") || item === "roster.officeLimits" || item === "roster.limit.senderHourly")) {
      expect(catalogue.es[key], key).toBeTruthy();
      expect(catalogue.es[key], key).not.toBe(catalogue.en[key]);
    }
  });

  it("hides the office from the acting role choice while held", () => {
    const select = vi.fn();
    const view = render(wrap("en", <ChapterOfficeRoleChoice roles={["roster"]} selectedHat="member" onSelect={select} configuration={OFF} />));
    expect(screen.queryByRole("combobox")).toBeNull();
    view.rerender(wrap("es", <ChapterOfficeRoleChoice roles={["roster"]} selectedHat="member" onSelect={select} configuration={ON} />));
    fireEvent.change(screen.getByLabelText("Rol activo"), { target: { value: "roster" } });
    expect(select).toHaveBeenCalledWith("roster");
    expect(screen.getByRole("option", { name: "Encargado/a de la lista" })).toBeInTheDocument();
  });

  it("says what each refusal means, and that nothing changed", () => {
    expect(rosterOfficeRefusalKey({ code: "42501", message: "Set role: second factor required" })).toBe("rosterOffice.stepUp");
    expect(rosterOfficeRefusalKey({ code: "42501", message: "step-up required" })).toBe("rosterOffice.stepUp");
    expect(rosterOfficeRefusalKey({ code: "22023", message: "active chapter membership required" })).toBe("rosterOffice.notMember");
    expect(rosterOfficeRefusalKey({ code: "42501", message: "chapter outside admin scope" })).toBe("rosterOffice.refused");
    expect(rosterOfficeRefusalKey({ code: "55000", message: "not now" })).toBe("rosterOffice.failed");
    // A lost connection proves nothing, so it never says that nothing changed (#15804).
    expect(rosterOfficeRefusalKey({ code: "08006", message: "connection lost" })).toBe("offline.unconfirmed");
    for (const key of ["rosterOffice.stepUp", "rosterOffice.notMember", "rosterOffice.refused", "rosterOffice.failed"]) {
      expect(catalogue.en[key]).toContain("Nothing was changed.");
      expect(catalogue.es[key]).toContain("No se cambió nada.");
    }
  });
});

describe("administrators name and remove the roster officer", () => {
  it("names a member by name, then removes them only after a destructive confirmation", async () => {
    const client = officeClient({ members: [{ userId: "u-marta", name: "Marta Lista" }, { userId: "u-otto", name: "Otto Socio" }] });
    render(wrap("en", <RosterOfficeGrants client={client} chapterId={CHAPTER} />));
    expect(await screen.findByText("No one is roster officer in this campaign yet.")).toBeInTheDocument();
    const grant = screen.getByRole("button", { name: "Make roster officer" });
    expect(grant).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Choose a worker first.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Worker"), { target: { value: "u-marta" } });
    fireEvent.click(screen.getByRole("button", { name: "Make roster officer" }));
    expect(await screen.findByText("Marta Lista is now roster officer. Nothing else about their access changed.")).toHaveAttribute("aria-live", "polite");
    expect(client.rpc).toHaveBeenCalledWith("set_member_chapter_role", { p_user_id: "u-marta", p_chapter_id: CHAPTER, p_role: "roster", p_enabled: true });
    const holders = await screen.findByRole("list");
    expect(within(holders).getByText(/Marta Lista/)).toBeInTheDocument();

    fireEvent.click(within(holders).getByRole("button", { name: "Remove" }));
    const dialog = await screen.findByTestId("confirm-action");
    expect(within(dialog).getByText("Marta Lista can no longer send roster invitations or read or export this campaign's directory.")).toBeInTheDocument();
    const confirm = within(dialog).getByRole("button", { name: "Remove roster officer" });
    expect(confirm.className).toContain("dialog-primary--destructive");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(client.rpc).not.toHaveBeenCalledWith("set_member_chapter_role", expect.objectContaining({ p_enabled: false }));
    fireEvent.click(within(holders).getByRole("button", { name: "Remove" }));
    fireEvent.click(within(await screen.findByTestId("confirm-action")).getByRole("button", { name: "Remove roster officer" }));
    expect(await screen.findByText("Marta Lista is no longer roster officer.")).toBeInTheDocument();
  });

  it("keeps the choice and says why when the server refuses, in Spanish", async () => {
    const client = officeClient({ members: [{ userId: "u-marta", name: "Marta Lista" }], refuse: { code: "42501", message: "second factor required" } });
    render(wrap("es", <RosterOfficeGrants client={client} chapterId={CHAPTER} />));
    fireEvent.change(await screen.findByLabelText("Trabajador"), { target: { value: "u-marta" } });
    fireEvent.click(screen.getByRole("button", { name: "Nombrar encargado/a de la lista" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Vuelve a iniciar sesión con tu segundo paso para cambiar quién se encarga de la lista. No se cambió nada.");
    expect(screen.getByLabelText("Trabajador")).toHaveValue("u-marta");
  });

  it("says a search found no one and clears it, and offers Try again when the list fails", async () => {
    const client = officeClient({ members: [{ userId: "u-marta", name: "Marta Lista" }] });
    render(wrap("en", <RosterOfficeGrants client={client} chapterId={CHAPTER} />));
    await screen.findByLabelText("Worker");
    fireEvent.change(screen.getByLabelText("Find a worker by name"), { target: { value: "Zed" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("No worker of this campaign matches that name.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByLabelText("Worker")).toBeInTheDocument();

    const failing = { rpc: vi.fn(async () => ({ data: null, error: { code: "08006", message: "offline" } })) };
    render(wrap("en", <RosterOfficeGrants client={failing} chapterId={CHAPTER} />));
    expect(await screen.findByText("Roster officers could not be loaded. Nothing was changed.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("the roster office after naming and when switched off", () => {
  it("opens the practice history, where Undo is, after naming during the learning period, and reads again after an Undo", async () => {
    const openHistory = vi.fn();
    const client = officeClient({ members: [{ userId: "u-marta", name: "Marta Lista" }] });
    render(wrap("en", <LearningPeriodProvider value={{ running: true, openHistory }}><RosterOfficeGrants client={client} chapterId={CHAPTER} /></LearningPeriodProvider>));
    fireEvent.change(await screen.findByLabelText("Worker"), { target: { value: "u-marta" } });
    fireEvent.click(screen.getByRole("button", { name: "Make roster officer" }));
    fireEvent.click(await screen.findByRole("button", { name: "Your practice history" }));
    expect(openHistory).toHaveBeenCalledTimes(1);
    const reads = client.rpc.mock.calls.filter(([name]) => name === "get_chapter_roster_office").length;
    announceLearningUndone(["chapter_role_grant"]);
    await waitFor(() => expect(client.rpc.mock.calls.filter(([name]) => name === "get_chapter_roster_office").length).toBe(reads + 1));
    expect(screen.queryByRole("button", { name: "Your practice history" })).toBeNull();
  });

  it("offers no practice history outside the learning period", async () => {
    const client = officeClient({ members: [{ userId: "u-marta", name: "Marta Lista" }] });
    render(wrap("en", <RosterOfficeGrants client={client} chapterId={CHAPTER} />));
    fireEvent.change(await screen.findByLabelText("Worker"), { target: { value: "u-marta" } });
    fireEvent.click(screen.getByRole("button", { name: "Make roster officer" }));
    await screen.findByText(/is now roster officer/);
    expect(screen.queryByRole("button", { name: "Your practice history" })).toBeNull();
  });

  it("switched off, lists only people still holding the office, to remove them, in both languages", async () => {
    const client = officeClient({ enabled: false, holders: [{ userId: "u-rita", name: "Rita Lista" }], members: [{ userId: "u-otto", name: "Otto Socio" }] });
    const view = render(wrap("es", <RosterOfficeGrants client={client} chapterId={CHAPTER} switchOn={false} />));
    expect(await screen.findByText(/está desactivada en tu organización/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Trabajador")).toBeNull();
    expect(screen.queryByRole("button", { name: "Nombrar encargado/a de la lista" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Quitar" }));
    fireEvent.click(within(await screen.findByTestId("confirm-action")).getByRole("button", { name: "Quitar encargado/a de la lista" }));
    expect(await screen.findByText("Rita Lista ya no se encarga de la lista.")).toBeInTheDocument();
    expect(client.rpc).toHaveBeenCalledWith("set_member_chapter_role", { p_user_id: "u-rita", p_chapter_id: CHAPTER, p_role: "roster", p_enabled: false });
    expect(screen.queryByText("Todavía nadie se encarga de la lista en esta campaña.")).toBeNull();
    view.unmount();
  });

  it("switched off with no one holding it, or unreadable, shows nothing at all", async () => {
    const empty = officeClient({ enabled: false });
    const { container } = render(wrap("en", <RosterOfficeGrants client={empty} chapterId={CHAPTER} switchOn={false} />));
    await waitFor(() => expect(empty.rpc).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    const failing = { rpc: vi.fn(async () => ({ data: null, error: { code: "42501", message: "second factor required" } })) };
    const second = render(wrap("en", <RosterOfficeGrants client={failing} chapterId={CHAPTER} switchOn={false} />));
    await waitFor(() => expect(failing.rpc).toHaveBeenCalled());
    expect(second.container).toBeEmptyDOMElement();
  });

  it("asks for the second step, not a retry, when the list is refused for it", async () => {
    const stepUp = { rpc: vi.fn(async () => ({ data: null, error: { code: "42501", message: "second factor required" } })) };
    render(wrap("en", <RosterOfficeGrants client={stepUp} chapterId={CHAPTER} />));
    expect(await screen.findByText("Sign in again with your second step to see and change the roster officer. Nothing was changed.")).toBeInTheDocument();
    expect(screen.queryByText("Roster officers could not be loaded. Nothing was changed.")).toBeNull();
  });

  it("drops a leftover roster role from member.chapterRoles too, so no office is named", () => {
    expect(highestOfficeKey({ chapterRoles: ["roster"] }, [])).toBe("access.role.roster");
    expect(highestOfficeKey({ chapterRoles: offeredChapterOfficeRoles(["roster"], OFF) }, [])).toBeNull();
    const loader = readFileSync("src/lib/memberApi.js", "utf8");
    expect(loader).toContain("? offeredChapterOfficeRoles(selectedOrganizationMembership.chapterRoles, organizationConfiguration)");
    expect(loader).toContain("const roles = staffMfaBlocked ? [] : offeredChapterOfficeRoles(grantedRoles, organizationConfiguration);");
  });

  it("drops a leftover roster role from the account's roles unless the switch is on", () => {
    // The member loader passes the merged roles through offeredChapterOfficeRoles.
    const merged = mergeSelectedMembershipRoles([], [{ selected: true, organizationId: "org", roles: ["roster", "steward"] }]);
    expect(offeredChapterOfficeRoles(merged, OFF)).toEqual(["steward"]);
    expect(offeredChapterOfficeRoles(merged, null)).toEqual(["steward"]);
    expect(highestOfficeKey(null, offeredChapterOfficeRoles(merged, OFF))).toBe("demo.hatSteward");
    expect(explicitHatAllowsView("roster", "hub", false, offeredChapterOfficeRoles(merged, OFF), false, "/m/organize/record")).toBe(false);
  });
});

describe("the roster officer sends into their own campaign", () => {
  const csv = "email,full_name\nana@example.invalid,Ana Prueba\nbea@example.invalid,Bea Prueba\n";
  const file = () => new File([csv], "roster.csv", { type: "text/csv" });

  it("locks the chapter, states the sender's limits, and names the sender's hourly stop", async () => {
    const inviteMember = vi.fn()
      .mockResolvedValueOnce({ accepted: true })
      .mockRejectedValueOnce(Object.assign(new Error("limited"), { code: "rate-limited", limit: "limits.security.invitation_roster_admin_hourly", retryAt: "2026-12-19T15:00:00.000Z" }));
    render(wrap("en", <RosterOfficeSend inviteMember={inviteMember} chapterId={CHAPTER} chapterName="Main Branch" />));
    expect(screen.getByText(/send plain worker invitations into Main Branch only/)).toBeInTheDocument();
    // The officer's own limits, every row counting.
    expect(screen.getByText(/you have your own limits: by default 100 invitations an hour and 500 a day/)).toBeInTheDocument();
    expect(screen.getByText(/including people who are already workers or already invited/)).toBeInTheDocument();
    const chapter = screen.getByLabelText("Campaign for CSV invitations");
    expect(within(chapter).getAllByRole("option").map((option) => option.textContent)).toEqual(["Main Branch"]);
    fireEvent.change(screen.getByLabelText(/Roster CSV/), { target: { files: [file()] } });
    fireEvent.click(await screen.findByRole("button", { name: /Send 2/ }));
    await waitFor(() => expect(inviteMember).toHaveBeenCalledTimes(2));
    expect(inviteMember).toHaveBeenCalledWith(expect.objectContaining({ chapterId: CHAPTER, initialRole: null, source: "roster", office: true }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sending paused: you reached your hourly roster-import limit.");
  });

  it("names the officer's own daily stop, not the chapter's", async () => {
    const inviteMember = vi.fn().mockRejectedValueOnce(Object.assign(new Error("limited"), { code: "rate-limited", limit: "limits.security.invitation_roster_chapter_daily", retryAt: "2026-12-19T15:00:00.000Z" }));
    render(wrap("es", <RosterOfficeSend inviteMember={inviteMember} chapterId={CHAPTER} chapterName="Main Branch" />));
    fireEvent.change(screen.getByLabelText(/Lista CSV/), { target: { files: [file()] } });
    fireEvent.click(await screen.findByRole("button", { name: /Enviar 2/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Envío en pausa: alcanzaste tu límite diario de importación de listas.");
  });

  it("renders nothing without a campaign or a sender", () => {
    const { container } = render(wrap("en", <RosterOfficeSend inviteMember={null} chapterId={CHAPTER} />));
    expect(container).toBeEmptyDOMElement();
  });
});
