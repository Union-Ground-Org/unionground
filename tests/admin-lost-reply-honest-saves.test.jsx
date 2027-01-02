// BUG-UNIONGROUND-ADMIN-SAVE-WITH-A-LOST-REPLY-READS-AS-NOT-SAVED-20261224: an
// Admin's save whose reply is lost is never called "not saved". The page reads
// again and says what is true, or asks the person to check first. Giving and
// removing a role is covered by tests/role-form-asks-first.test.jsx (#15806).
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminSecurityConfiguration } from "../src/components/AdminSecurityConfiguration.jsx";
import { RosterOfficeGrants } from "../src/features/chapterAccess/RosterOffice.jsx";
import { createLearningPeriodApi } from "../src/features/learningPeriod/api.js";
import { LeadershipClaimsPanel } from "../src/features/governance/LeadershipClaimsPanel.jsx";
import { ConversationLegalHoldControls } from "../src/components/ConversationLegalHoldControls.jsx";
import { invitationErrorKey, AdminInvitationError, resendMemberInvitation } from "../src/lib/adminInvitationApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { failedSaveKey, saveMayHaveLanded, settleLostSave } from "../src/lib/lostReply.js";
import { MemberApiError } from "../src/lib/memberApiError.js";
import { certainSettingWrites } from "../src/lib/organizationSettingWrites.js";

const dropped = () => new MemberApiError("Save", { message: "TypeError: Failed to fetch" });
const timedOut = () => new MemberApiError("Save", { message: "TimeoutError: request timed out" });
const refused = (code, message = "refused") => new MemberApiError("Save", { code, message });
const UNCONFIRMED = catalogue.en["offline.unconfirmed"];

describe("what a failed save proves", () => {
  it.each([
    ["a dropped connection", dropped(), true],
    ["a request that ran out of time", timedOut(), true],
    ["a gateway page", new MemberApiError("Save", { message: "<html><h1>502 Bad Gateway</h1></html>" }), true],
    // The hosted gateway's own words, which carry no code (PostgREST's client keeps them as they come).
    ["the gateway's 502", new MemberApiError("Save", { message: "An invalid response was received from the upstream server" }), true],
    ["the gateway's 504", new MemberApiError("Save", { message: "The upstream server is timing out" }), true],
    ["the same as a bare result", { message: "The upstream server is timing out" }, true],
    ["a bare gateway number", new MemberApiError("Save", { message: "error code: 504" }), true],
    ["an empty reply", new MemberApiError("Save", { message: "" }), true],
    ["a connection Safari lost", new MemberApiError("Save", { message: "TypeError: The network connection was lost." }), true],
    ["an aborted request", new DOMException("aborted", "AbortError"), true],
    ["a database that went away", refused("57P01"), true],
    ["a conflict raised as 409", refused("PT409"), false],
    ["a conflict the server sends as 500", Object.assign(refused("40001"), { status: 500 }), false],
    ["a refusal with its own code", refused("55000"), false],
    ["a check of our own that failed", new Error("hold-not-confirmed"), false],
    ["a server error status", Object.assign(new Error("failed"), { status: 503 }), true],
    ["a permission refusal", refused("42501"), false],
    ["a version conflict", refused("40001"), false],
    ["a cancelled statement", refused("57014"), false],
    ["an invalid value", refused("22023"), false],
  ])("%s", (_name, error, landed) => {
    expect(saveMayHaveLanded(error)).toBe(landed);
    expect(failedSaveKey(error, "admin.config.failed")).toBe(landed ? "offline.unconfirmed" : "admin.config.failed");
  });

  it("answers what the second read shows", async () => {
    const lose = async () => { throw dropped(); };
    await expect(settleLostSave(lose, async () => ({ granted: true }))).resolves.toEqual({ granted: true });
    const found = await settleLostSave(lose, async () => false).catch((error) => error);
    expect(failedSaveKey(found, "x")).toBe("offline.checkedNotSaved");
    for (const check of [async () => null, async () => { throw dropped(); }]) {
      const unknown = await settleLostSave(lose, check).catch((error) => error);
      expect(failedSaveKey(unknown, "x")).toBe("offline.unconfirmed");
    }
  });

  it.each([
    ["ran out of time here", timedOut(), "offline.unconfirmed"],
    ["ran out of time at the gateway", new MemberApiError("Save", { message: "The upstream server is timing out" }), "offline.unconfirmed"],
    ["met a 504 page", new MemberApiError("Save", { message: "<html>504 Gateway Time-out</html>" }), "offline.unconfirmed"],
    ["met a 504", Object.assign(new Error("failed"), { status: 504 }), "offline.unconfirmed"],
    ["came back empty", new MemberApiError("Save", { message: "" }), "offline.unconfirmed"],
    ["met a 502", new MemberApiError("Save", { message: "An invalid response was received from the upstream server" }), "offline.checkedNotSaved"],
  ])("after a save that %s, a read that does not show it", async (_name, lost, key) => {
    const error = await settleLostSave(async () => { throw lost; }, async () => false).catch((reason) => reason);
    expect(failedSaveKey(error, "x")).toBe(key);
  });

  it("never reads again after a real refusal", async () => {
    const check = vi.fn();
    await expect(settleLostSave(async () => { throw refused("42501"); }, check)).rejects.toMatchObject({ code: "42501" });
    expect(check).not.toHaveBeenCalled();
  });
});

// A server that keeps settings, checks versions, and can lose a reply.
function settingServer({ value = 90 } = {}) {
  const row = { key: "days", value, defaultValue: 90, overridden: value !== 90, updatedAt: "v1" };
  const labels = {};
  const lose = { write: 0, before: 0, read: 0 };
  let version = 1;
  const save = (next, expected) => {
    if (lose.before > 0) { lose.before -= 1; throw dropped(); }
    if (expected !== row.updatedAt) throw refused("40001", "conflict");
    version += 1;
    Object.assign(row, next, { updatedAt: next.overridden ? `v${version}` : null });
    if (lose.write > 0) { lose.write -= 1; throw dropped(); }
    return { key: row.key, value: row.value, updatedAt: row.updatedAt };
  };
  const calls = {
    set: vi.fn(async (_key, next, expected) => save({ value: next, overridden: true }, expected)),
    reset: vi.fn(async (_key, expected) => save({ value: 90, overridden: false }, expected)),
    label: vi.fn(async (key, next) => { labels[key] = next.trim(); throw dropped(); }),
    read: vi.fn(async () => {
      if (lose.read > 0) { lose.read -= 1; throw dropped(); }
      return { settings: [{ ...row }], labelOverrides: { ...labels } };
    }),
  };
  return { row, lose, calls, writes: certainSettingWrites(calls), elsewhere: (next) => save({ value: next, overridden: true }, row.updatedAt) };
}

describe("settings", () => {
  it("answers a landed save as saved", async () => {
    const server = settingServer();
    server.lose.write = 1;
    await expect(server.writes.set("days", 30, "v1")).resolves.toEqual({ key: "days", value: 30, updatedAt: "v2" });
  });

  it("answers a landed return to the default as done", async () => {
    const server = settingServer({ value: 30 });
    server.lose.write = 1;
    await expect(server.writes.reset("days", "v1")).resolves.toMatchObject({ value: 90, updatedAt: null });
  });

  it("says a save that never arrived was not saved", async () => {
    const server = settingServer();
    server.lose.before = 1;
    const error = await server.writes.set("days", 30, "v1").catch((reason) => reason);
    expect(failedSaveKey(error, "x")).toBe("offline.checkedNotSaved");
    await expect(server.writes.set("days", 30, "v1")).resolves.toMatchObject({ value: 30 });
  });

  it("never blames another Admin for the person's own earlier save", async () => {
    const server = settingServer();
    Object.assign(server.lose, { write: 1, read: 1 });
    const error = await server.writes.set("days", 30, "v1").catch((reason) => reason);
    expect(failedSaveKey(error, "x")).toBe("offline.unconfirmed");
    // The same value again is simply saved; nothing is written twice.
    await expect(server.writes.set("days", 30, "v1")).resolves.toMatchObject({ value: 30, updatedAt: "v2" });
    expect(server.row.updatedAt).toBe("v2");
  });

  it("sends a newer value over the person's own earlier save", async () => {
    const server = settingServer();
    Object.assign(server.lose, { write: 1, read: 1 });
    await server.writes.set("days", 30, "v1").catch(() => {});
    await expect(server.writes.set("days", 45, "v1")).resolves.toMatchObject({ value: 45 });
    expect(server.row.value).toBe(45);
  });

  it("still refuses to replace what another Admin really saved", async () => {
    const server = settingServer();
    Object.assign(server.lose, { write: 1, read: 1 });
    await server.writes.set("days", 30, "v1").catch(() => {});
    server.elsewhere(60);
    await expect(server.writes.set("days", 45, "v1")).rejects.toMatchObject({ code: "40001" });
    expect(server.row.value).toBe(60);
  });

  it("names the conflict when the read after it fails", async () => {
    const server = settingServer();
    Object.assign(server.lose, { write: 1, read: 2 });
    await server.writes.set("days", 30, "v1").catch(() => {});
    await expect(server.writes.set("days", 45, "v1")).rejects.toMatchObject({ code: "40001" });
    await expect(server.writes.set("days", 45, "v1")).resolves.toMatchObject({ value: 45 });
  });

  it("answers a landed name as saved, spaces and all", async () => {
    const server = settingServer();
    await expect(server.writes.label("term.chapter", " Lodge ")).resolves.toEqual({ key: "term.chapter", value: "Lodge" });
  });

  const configuration = { labelKeys: [], labelOverrides: {}, settings: [{
    key: "security.session_window_days", kind: "integer", label: "Session window", description: "Days.", value: 30, defaultValue: 30, minimum: 1, maximum: 90, updatedAt: "v1",
  }] };
  it.each([["en", UNCONFIRMED], ["es", catalogue.es["offline.unconfirmed"]]])("keeps the typed value and asks to check first (%s)", async (lang, sentence) => {
    const api = { setOrganizationSetting: vi.fn().mockRejectedValue(dropped()) };
    render(<LanguageProvider lang={lang}><AdminSecurityConfiguration configuration={configuration} failedLoginInbox={null} api={api} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>);
    const field = document.querySelector('[data-setting-key="security.session_window_days"] input');
    fireEvent.change(field, { target: { value: "45" } });
    fireEvent.click(document.querySelector("[data-setting-save]"));
    expect(await screen.findByTestId("admin-setting-failed")).toHaveTextContent(sentence);
    expect(screen.getByTestId("admin-setting-failed")).toHaveAttribute("role", "alert");
    expect(field).toHaveValue(45);
  });

  it("shows what is saved once a small read answers, and settles the row", async () => {
    const reload = vi.fn();
    const read = vi.fn().mockRejectedValueOnce(dropped()).mockResolvedValue({ settings: [] });
    const api = { setOrganizationSetting: vi.fn().mockRejectedValue(dropped()), readOrganizationSettings: read };
    const view = (current) => <LanguageProvider lang="en"><AdminSecurityConfiguration configuration={current} failedLoginInbox={null} api={api} reload={reload} onNotice={vi.fn()} /></LanguageProvider>;
    const { rerender } = render(view(configuration));
    const field = document.querySelector('[data-setting-key="security.session_window_days"] input');
    const press = () => fireEvent.click(document.querySelector("[data-setting-save]"));
    fireEvent.change(field, { target: { value: "45" } });
    press();
    await screen.findByTestId("admin-setting-failed");
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    // Still no connection: the desk, and what is typed on it, stays as it is.
    expect(reload).not.toHaveBeenCalled();
    press();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    rerender(view({ ...configuration, settings: [{ ...configuration.settings[0], value: 45, updatedAt: "v2" }] }));
    expect(await screen.findByTestId("admin-setting-confirmed")).toBeVisible();
    expect(screen.queryByTestId("admin-setting-failed")).toBeNull();
  });

  it("never calls a lost Use default saved because an earlier lost save shows", async () => {
    const api = { setOrganizationSetting: vi.fn().mockRejectedValue(dropped()), resetOrganizationSetting: vi.fn().mockRejectedValue(dropped()) };
    const view = (row) => <LanguageProvider lang="en"><AdminSecurityConfiguration configuration={{ ...configuration, settings: [{ ...configuration.settings[0], ...row }] }} failedLoginInbox={null} api={api} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>;
    const { rerender } = render(view({}));
    fireEvent.change(document.querySelector('[data-setting-key="security.session_window_days"] input'), { target: { value: "45" } });
    fireEvent.click(document.querySelector("[data-setting-save]"));
    await screen.findByTestId("admin-setting-failed");
    const saved = { value: 45, updatedAt: "v2", overridden: true };
    rerender(view(saved));
    await screen.findByTestId("admin-setting-confirmed");
    // The row moved since it was last seen, so the first press only says so.
    const back = () => fireEvent.click(screen.getByRole("button", { name: "Use default for Session window" }));
    back();
    await screen.findByTestId("admin-setting-moved");
    back();
    expect(api.resetOrganizationSetting).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId("admin-setting-failed")).toHaveTextContent(UNCONFIRMED);
    rerender(view({ ...saved }));
    expect(screen.getByTestId("admin-setting-failed")).toHaveTextContent(UNCONFIRMED);
    expect(screen.queryByTestId("admin-setting-confirmed")).toBeNull();
  });

  it.each([[45, false], [60, true]])("names another Admin only when a later read shows a value nobody here sent (%i)", async (value, named) => {
    const api = { setOrganizationSetting: vi.fn().mockRejectedValue(dropped()) };
    const view = (current) => <LanguageProvider lang="en"><AdminSecurityConfiguration configuration={current} failedLoginInbox={null} api={api} reload={vi.fn()} onNotice={vi.fn()} /></LanguageProvider>;
    const { rerender } = render(view(configuration));
    const field = document.querySelector('[data-setting-key="security.session_window_days"] input');
    fireEvent.change(field, { target: { value: "45" } });
    fireEvent.click(document.querySelector("[data-setting-save]"));
    await screen.findByTestId("admin-setting-failed");
    fireEvent.change(field, { target: { value: "50" } });
    rerender(view({ ...configuration, settings: [{ ...configuration.settings[0], value, updatedAt: "v2" }] }));
    expect(field).toHaveValue(50);
    expect(Boolean(screen.queryByTestId("admin-setting-stale"))).toBe(named);
  });
});

describe("roster officer", () => {
  function office({ holdersAfter, readFails = false }) {
    const hoa = { userId: "hoa", name: "Hoa Dinh" };
    let sent = false;
    return { rpc: vi.fn(async (name, fields) => {
      if (name === "set_member_chapter_role") { sent = true; return { data: null, error: { message: "TypeError: Failed to fetch" } }; }
      if (sent && readFails) return { data: null, error: { message: "TypeError: Failed to fetch" } };
      const holders = sent && holdersAfter ? [hoa] : [];
      return { data: { chapterId: fields.p_chapter_id, enabled: true, holders, members: holders.length ? [] : [hoa] }, error: null };
    }) };
  }
  async function name(client) {
    render(<LanguageProvider lang="en"><RosterOfficeGrants client={client} chapterId="c1" /></LanguageProvider>);
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "hoa" } });
    fireEvent.click(screen.getByRole("button", { name: catalogue.en["rosterOffice.grant"] }));
  }

  it("says the person is roster officer when a second read shows it", async () => {
    await name(office({ holdersAfter: true }));
    expect(await screen.findByText(/Hoa Dinh is now roster officer/u)).toBeVisible();
    expect(screen.queryByText(/Nothing was changed/u)).toBeNull();
  });

  it("never says nothing was changed when it cannot find out", async () => {
    await name(office({ readFails: true }));
    expect(await screen.findByText(UNCONFIRMED)).toHaveAttribute("role", "alert");
    expect(screen.queryByText(/Nothing was changed/u)).toBeNull();
  });
});

describe("a legal hold", () => {
  async function place(api) {
    const onNotice = vi.fn();
    render(<LanguageProvider lang="en"><ConversationLegalHoldControls conversationId="c1" api={api} onNotice={onNotice} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: catalogue.en["steward.legalHoldPlace"] }));
    fireEvent.submit(document.querySelector("form"));
    return onNotice;
  }
  const status = (held) => ({ held, canManage: true, reasonCode: held ? "litigation" : null, placedAt: held ? "2026-12-24T08:00:00Z" : null });

  it("that was placed never leaves Place on the screen", async () => {
    let held = false;
    const onNotice = await place({ loadLegalHold: vi.fn(async () => status(held)), placeLegalHold: vi.fn(async () => { held = true; throw dropped(); }) });
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(catalogue.en["steward.legalHoldPlaced"]));
    expect(await screen.findByRole("button", { name: catalogue.en["steward.legalHoldRelease"] })).toBeVisible();
    expect(screen.queryByRole("button", { name: catalogue.en["steward.legalHoldPlace"] })).toBeNull();
  });

  it("nobody can read again offers neither Place nor Release", async () => {
    const loadLegalHold = vi.fn().mockResolvedValueOnce(status(false)).mockRejectedValue(dropped());
    const onNotice = await place({ loadLegalHold, placeLegalHold: vi.fn().mockRejectedValue(dropped()) });
    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(UNCONFIRMED));
    await waitFor(() => expect(screen.queryByRole("button", { name: catalogue.en["steward.legalHoldPlace"] })).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: catalogue.en["steward.tryAgain"] })).toHaveFocus());
  });
});

describe("practice Undo", () => {
  it.each([["an empty reply", { message: "" }], ["a server page", { message: "Internal Server Error" }]])("does not say that nothing changed after %s", async (_name, error) => {
    const api = createLearningPeriodApi({ rpc: async () => ({ data: null, error }) });
    const lost = await api.undo("e1", 1).catch((reason) => reason);
    expect(failedSaveKey(lost, "learningPeriod.reason.failed")).toBe("offline.unconfirmed");
    const refusing = createLearningPeriodApi({ rpc: async () => ({ data: null, error: { code: "42501", message: "no" } }) });
    expect(failedSaveKey(await refusing.undo("e1", 1).catch((reason) => reason), "learningPeriod.reason.failed")).toBe("learningPeriod.reason.failed");
  });
});

describe("an invitation that a gateway answered", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([502, 504])("a %i that is not our reply leaves the outcome open", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status, json: async () => { throw new Error("a page"); } })));
    await expect(resendMemberInvitation({ access_token: "fixture" }, "i1").catch(invitationErrorKey)).resolves.toBe("admin.invitationUnconfirmed");
  });
});

describe("the other Admin saves", () => {
  it("does not say an invitation did not go through when the reply was lost", () => {
    expect(invitationErrorKey(new TypeError("Failed to fetch"))).toBe("admin.invitationUnconfirmed");
    expect(invitationErrorKey(new AdminInvitationError("service-unavailable", 503))).toBe("admin.invitationRetry");
  });

  it("asks to check a claim whose rejection was not confirmed", async () => {
    const item = { id: "k1", status: "pending", claimantName: "Ana Ruiz", chapterId: "north", chapterName: "North", claimedAt: "2026-12-01T12:00:00Z", effectiveAt: "2026-12-04T12:00:00Z", inactiveLeaderCount: 1 };
    render(<LanguageProvider lang="en"><LeadershipClaimsPanel api={{
      listLeadershipClaims: vi.fn().mockResolvedValue({ enabled: true, inactivityMonths: 6, coolingOffHours: 72, items: [item] }), rejectLeadershipClaim: vi.fn().mockRejectedValue(dropped()),
    }} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: /reject/iu }));
    await waitFor(() => expect(screen.getByText(UNCONFIRMED)).toBeVisible());
  });

  // One line per save that used to answer every failure with "not saved".
  it.each([
    ["components/AdminSecurityConfiguration.jsx", "admin.config.failed"],
    ["components/AdminSecurityConfiguration.jsx", "admin.labels.failed"],
    ["components/AdminSecurityConfiguration.jsx", "admin.loginInbox.failed"],
    ["components/AdminCommandCenter.jsx", "admin.command.chapterError"],
    ["components/AdminCaseTypesCard.jsx", "admin.caseTypes.errorFailed"],
    ["components/AdminWorkloadCategories.jsx", "admin.workloadCategories.failed"],
    ["components/AdminWorkloadConfiguration.jsx", "workload.config.failed"],
    ["components/AdminFormTemplateEditor.jsx", "admin.templates.saveFailed"],
    ["components/AdminFormTemplateEditor.jsx", "admin.templates.actionFailed"],
    ["components/AdminOrganizationHtmlForms.jsx", "orgForms.admin.acceptFailed"],
    ["components/AdminOrganizationHtmlForms.jsx", "orgForms.admin.retireFailed"],
    ["components/ConversationLegalHoldControls.jsx", "steward.legalHoldFailed"],
    ["features/orgSetup/ChapterUnitsCard.jsx", "units.failed"],
    ["features/orgSetup/ChapterUnitsCard.jsx", "units.archiveFailed"],
    ["features/orgSetup/ChapterUnitsCard.jsx", "units.restoreFailed"],
    ["features/orgSetup/ChapterUnitsCard.jsx", "localProfile.failed"],
    ["features/orgSetup/OrganizationRegionalFormatsCard.jsx", "regionalFormats.error"],
    ["features/learningPeriod/LearningPeriod.jsx", "learningPeriod.endEarly.failed"],
    ["features/chapterAccess/RosterOffice.jsx", "rosterOffice.failed"],
    ["views/AdminView.jsx", "admin.mfaResetFailed"],
  ])("%s: %s only after a real answer", (file, key) => {
    const source = readFileSync(`src/${file}`, "utf8");
    const escaped = key.replaceAll(".", "\\.");
    expect(source).toMatch(new RegExp(`failedSaveKey\\(\\w+, (?:rpcRefusalKey\\(\\w+, )?"${escaped}"`, "u"));
  });

  // Saves whose own words are not one catalogue key.
  it.each([
    ["components/ChapterAppointmentsPanel.jsx", /saveMayHaveLanded\(error\) \? \{ error: null, fallbackKey: "offline\.unconfirmed" \}/u],
    ["components/AdministrativeEvidencePanel.jsx", /saveMayHaveLanded\(error\) \? t\("offline\.unconfirmed"\) : c\.failed/u],
    ["features/orgSetup/GroupTimeZonesCard.jsx", /failedSaveKey\(error, `groupTimeZones\./u],
    ["features/organizerPeople/OrganizerPeopleSetup.jsx", /saveMayHaveLanded\(error\) \? "saveUnconfirmed" : "saveFailed"/u],
  ])("%s asks to check first", (file, pattern) => {
    expect(readFileSync(`src/${file}`, "utf8")).toMatch(pattern);
  });
});
