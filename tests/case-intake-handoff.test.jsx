import { StrictMode, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { StewardCaseIntake } from "../src/features/caseIntake/StewardCaseIntake.jsx";
import { useCaseIntakeDeskScope } from "../src/features/caseIntake/useCaseIntakeScope.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { endFormDraftSession } from "../src/lib/formDraftSessions.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { listMyFiledCases } from "../src/features/caseIntake/api.js";
import { catalogue, t } from "../src/lib/i18n.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const member = { userId: "verified-member", fullName: "Pat Example" };
const draft = { id: "draft-1", revision: 4, case_id: null, payload: { title: "Schedule change", notes: "The shift changed on Monday." } };
const hubData = (row = draft) => ({ drafts: [row], workspaces: [], patterns: [] });
const subjectData = { ...fallbackData, member: { ...fallbackData.member, id: "staff-id", chapterId: "chapter-a" } };
const openAsCase = { name: "Open as issue", exact: true };
const apiForIntake = () => ({ searchCaseMembers: vi.fn(), openCaseForMember: vi.fn().mockResolvedValue({ caseId: "case-1" }) });

afterEach(() => {
  cleanup();
  clearDeviceParityState();
  window.history.replaceState({}, "", "/");
});

function WorkspaceVisit({ view, children, paths = {} }) {
  const [location, setLocation] = useState(window.location.pathname);
  const navigate = (_view, path) => {
    window.history.pushState({}, "", path);
    setLocation(path);
  };
  return <>
    {Object.entries(paths).map(([label, path]) => <button key={path} type="button" onClick={() => navigate(view, path)}>{label}</button>)}
    <WorkspacePages view={view} hat={view} location={location} menu={false} explainer={false} navigate={navigate}>{children}</WorkspacePages>
  </>;
}

it.each([["en", "Open as issue"], ["es", "Abrir como asunto"]])("hands off a saved draft without changing it (%s)", async (lang, label) => {
  const onPromoteDraft = vi.fn();
  const api = { loadCaseworkHub: vi.fn().mockResolvedValue(hubData()), saveIntakeDraft: vi.fn(), deleteIntakeDraft: vi.fn() };
  render(<LanguageProvider lang={lang}><CaseworkHubPanel chapterId="chapter-a" api={api} onPromoteDraft={onPromoteDraft} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: label }));
  expect(onPromoteDraft).toHaveBeenCalledExactlyOnceWith({ ...draft.payload, draftId: draft.id });
  expect(screen.getByDisplayValue(draft.payload.notes)).toBeVisible();
  expect(api.saveIntakeDraft).not.toHaveBeenCalled();
  expect(api.deleteIntakeDraft).not.toHaveBeenCalled();
});

it("does not offer to promote a draft already linked to an issue", async () => {
  const api = { loadCaseworkHub: vi.fn().mockResolvedValue(hubData({ ...draft, case_id: "case-1" })), saveIntakeDraft: vi.fn() };
  render(<CaseworkHubPanel chapterId="chapter-a" api={api} onPromoteDraft={vi.fn()} />);
  await screen.findByDisplayValue(draft.payload.title);
  expect(screen.queryByRole("button", openAsCase)).not.toBeInTheDocument();
});

it.each([
  ["steward", StewardView, "/m/steward/caseload"],
  ["coordinator", CoordinatorView, "/m/coordinator/cases"],
])("opens intake from the focused %s hub", async (role, Desk, target) => {
  window.history.replaceState({}, "", `/m/${role}/casework-hub`);
  const api = {
    ...apiForIntake(),
    loadDesk: vi.fn().mockResolvedValue(role === "steward" ? fallbackData.stewardDesk : fallbackData.coordinatorDesk),
    loadCaseworkHub: vi.fn().mockResolvedValue(hubData()), saveIntakeDraft: vi.fn(),
  };
  render(<LanguageProvider lang="en"><WorkspaceVisit view={role}><Desk data={subjectData} api={api} /></WorkspaceVisit></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", openAsCase));
  expect(await screen.findByLabelText("Title")).toHaveValue(draft.payload.title);
  expect(screen.getByLabelText("What happened")).toHaveValue(draft.payload.notes);
  expect(window.location.pathname).toBe(target);
  const panel = screen.getByText("Open an issue for a worker").closest("section, details");
  if (role === "coordinator") expect(panel).toHaveAttribute("open");
  await waitFor(() => expect(panel).toHaveFocus());
  expect(api.saveIntakeDraft).not.toHaveBeenCalled();
  expect(api.openCaseForMember).not.toHaveBeenCalled();
});

it("moves a pay pattern from Steward Home to group intake without selecting a reporter", async () => {
  window.history.replaceState({}, "", "/m/steward");
  const api = { ...apiForIntake(), loadDesk: vi.fn().mockResolvedValue(fallbackData.stewardDesk) };
  const client = { rpc: vi.fn(async (name) => ({ data: name === "get_issue_intelligence_signals"
    ? { enabled: true, viewer: "staff", signals: [{ family: "same_shift_pay_spread", title: "Private", userId: "secret" }] }
    : { enabled: false } })) };
  render(<WorkspaceVisit view="steward"><StewardView data={subjectData} api={api} issueSignals={{ client }} /></WorkspaceVisit>);
  fireEvent.click(await screen.findByRole("button", { name: "Start a group issue" }));
  expect(await screen.findByLabelText("Title")).toHaveValue("Group issue: different pay for the same shift");
  expect(screen.getByLabelText("What happened").value).toMatch(/group’s pay terms/);
  expect(window.location.pathname).toBe("/m/steward/caseload");
  expect(screen.queryByText(/Opening for/)).not.toBeInTheDocument();
  expect(api.openCaseForMember).not.toHaveBeenCalled();
  expect(api.searchCaseMembers).not.toHaveBeenCalled();
});

function renderRequest({ status = "requested", userId = member.userId, linked = false, canOpen = true,
  lang = "en", caseloadTruncated = false, activeCaseloadTruncated } = {}) {
  window.history.replaceState({}, "", "/m/steward/requests");
  const queue = [{ id: "request-1", userId, memberName: member.fullName, lessonLabel: "Schedule change", status }];
  const caseload = linked ? [{ id: "case-1", subjectUserId: userId, status: "active", reference: "GR-01" }] : [];
  const api = {
    ...apiForIntake(),
    loadDesk: vi.fn().mockResolvedValue({ ...fallbackData.stewardDesk, queue, caseload, caseloadTruncated, activeCaseloadTruncated }),
    triage: vi.fn(),
  };
  if (!canOpen) delete api.openCaseForMember;
  render(<LanguageProvider lang={lang}><WorkspaceVisit view="steward"><StewardView data={subjectData} api={api} /></WorkspaceVisit></LanguageProvider>);
  return api;
}

async function openRequest() {
  fireEvent.click(await screen.findByRole("button", { name: member.fullName }));
  return within(await screen.findByRole("dialog", { name: member.fullName }));
}

it("takes the verified requester and topic to intake for review before opening", async () => {
  const api = renderRequest();
  const dialog = await openRequest();
  fireEvent.click(dialog.getByRole("button", { name: "Open issue", exact: true }));
  expect(screen.queryByRole("dialog", { name: member.fullName })).not.toBeInTheDocument();
  expect(await screen.findByText(`Opening for ${member.fullName}`)).toBeVisible();
  expect(screen.getByLabelText("Title")).toHaveValue("Schedule change");
  expect(api.searchCaseMembers).not.toHaveBeenCalled();
  expect(api.openCaseForMember).not.toHaveBeenCalled();
  expect(api.triage).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Issue type"), { target: { value: "Scheduling" } });
  fireEvent.click(screen.getByRole("button", { name: "Open the issue" }));
  await waitFor(() => expect(api.openCaseForMember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ memberId: member.userId, title: "Schedule change" })));
});

it.each([
  ["linked to a case in a partial caseload", { linked: true, caseloadTruncated: true, activeCaseloadTruncated: true }],
  ["closed", { status: "closed" }],
  ["missing an ID", { userId: null }],
  ["without case intake", { canOpen: false }],
])("does not offer a new case when the request is %s", async (_reason, options) => {
  renderRequest(options);
  const dialog = await openRequest();
  expect(dialog.queryByRole("button", { name: "Open issue", exact: true })).not.toBeInTheDocument();
  if (options.linked) expect(dialog.getByRole("button", { name: "Open issue GR-01" })).toBeVisible();
});

it.each([
  ["en", "Open issue", "Not all active issues are shown here. Check the full issue list before opening an issue to avoid a duplicate."],
  ["es", "Abrir asunto", "Aquí no se muestran todos los asuntos activos. Consulta la lista completa antes de abrir un asunto para evitar duplicados."],
])("blocks intake and explains why when the active caseload is partial (%s)", async (lang, name, reason) => {
  const api = renderRequest({ lang, caseloadTruncated: true, activeCaseloadTruncated: true });
  const dialog = await openRequest();
  const button = dialog.getByRole("button", { name, exact: true });
  expect(button).toBeDisabled();
  expect(button).toHaveAccessibleDescription(reason);
  expect(dialog.getByText(reason)).toBeVisible();
  fireEvent.click(button);
  expect(window.location.pathname).toBe("/m/steward/requests");
  expect(api.openCaseForMember).not.toHaveBeenCalled();
});

// #15812: a caseload that could not be read again stays on screen, and can lack
// the case just opened for this member.
it.each([["en", "Open issue"], ["es", "Abrir asunto"]].flatMap(([lang, name]) => ["caseload", "whole desk"].map((part) => [lang, name, part])))("blocks intake from a caseload that could not be read again (%s, %s, %s)", async (lang, name, part) => {
  const api = renderRequest({ lang });
  await screen.findByRole("button", { name: member.fullName });
  const good = await api.loadDesk.mock.results[0].value;
  if (part === "caseload") api.loadDesk.mockResolvedValue({ ...good, caseload: [], caseloadUnavailable: true });
  else api.loadDesk.mockRejectedValue(Object.assign(new Error("Steward session: soft deadline exceeded"), { code: "57014" }));
  api.triage.mockResolvedValue({});
  let dialog = await openRequest();
  expect(dialog.getByRole("button", { name, exact: true })).toBeEnabled();
  fireEvent.click(dialog.getByRole("button", { name: catalogue[lang]["steward.acknowledge"] }));
  await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
  await screen.findByText(catalogue[lang][part === "caseload" ? "toast.reloadFailed" : "steward.deskLoadFailed"]);
  if (!screen.queryByRole("dialog", { name: member.fullName })) await openRequest();
  dialog = within(screen.getByRole("dialog", { name: member.fullName }));
  expect(dialog.getByRole("button", { name, exact: true })).toBeDisabled();
  expect(dialog.getByText(catalogue[lang]["caseIntake.requestActiveCaseloadPartial"])).toBeVisible();
  // Try again takes the error away before it has read anything: the caseload is
  // still the old one until its answer is in.
  const reading = Promise.withResolvers();
  api.loadDesk.mockReturnValue(reading.promise);
  fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["steward.tryAgain"], hidden: true }));
  await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(3));
  const openCase = () => within(screen.getByRole("dialog", { name: member.fullName })).getByRole("button", { name, exact: true });
  expect(openCase()).toBeDisabled();
  await act(async () => { reading.resolve(good); });
  await waitFor(() => expect(openCase()).toBeEnabled());
});

it("allows intake when only the resolved cases are truncated", async () => {
  renderRequest({ caseloadTruncated: true, activeCaseloadTruncated: false });
  expect((await openRequest()).getByRole("button", { name: "Open issue", exact: true })).toBeEnabled();
});

for (const lang of ["en", "es"]) {
  it.each([
    ["steward", false],
    ["steward", true],
    ["coordinator", false],
    ["coordinator", true],
  ])(`confirms a saved case without inferring assignment in ${lang} (%s, hidden: %s)`, async (role, hidden) => {
    const steward = role === "steward";
    const Desk = steward ? StewardView : CoordinatorView;
    window.history.replaceState({}, "", steward ? "/m/steward/caseload" : "/m/coordinator/cases");
    const chapterId = "chapter-a";
    const organizationId = "org-a";
    const data = { ...subjectData, member: { ...subjectData.member, organizationId } };
    const reference = "GR-2026-01234";
    const row = { id: "filed", user_id: member.userId, reference, status: "active", title: "Shift change", case_type: "Scheduling" };
    const pending = Promise.withResolvers();
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(), limit: vi.fn(() => pending.promise),
    };
    const verifyIntakeChapter = vi.fn().mockResolvedValue(true);
    const onNotice = vi.fn();
    const api = {
      ...deskApi(role), caseIntakeScope: { chapterId, organizationId },
      searchCaseMembers: vi.fn().mockResolvedValue({ candidates: [{ ...member, is_ambiguous: false }], has_more: false }),
      getIntakeDeadlineConfig: vi.fn().mockResolvedValue(null),
      openCaseForMember: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      listMemberCases: vi.fn((...args) => listMyFiledCases({ from: () => query }, ...args)),
      readIntakeCase: vi.fn().mockResolvedValue({ id: row.id, userId: member.userId, chapterId, organizationId }),
      addCaseFile: vi.fn(), scopedIntakeInstalled: async () => true, listIntakeStewards: vi.fn(), assignIntakeSteward: vi.fn(),
    };
    const desk = (away) => <div hidden={away}><LanguageProvider lang={lang}><WorkspaceVisit view={role}>
      <Desk data={data} api={api} onNotice={onNotice} verifyIntakeChapter={verifyIntakeChapter} />
    </WorkspaceVisit></LanguageProvider></div>;
    const view = render(desk(false));
    const label = (key) => t(lang, "caseIntake." + key);
    const heading = await screen.findByText(label("openForMemberTitle"));
    if (!steward) fireEvent.click(heading);
    const panel = within(heading.closest("section, details"));
    fireEvent.change(panel.getByRole("searchbox"), { target: { value: "Pat" } });
    fireEvent.click(panel.getByRole("button", { name: label("memberSearchButton") }));
    fireEvent.click(await panel.findByRole("button", { name: member.fullName }));
    fireEvent.change(panel.getByLabelText(label("title")), { target: { value: row.title } });
    fireEvent.change(panel.getByLabelText(t(lang, "cases.caseType")), { target: { value: row.case_type } });
    fireEvent.click(panel.getByRole("button", { name: label("open") }));
    fireEvent.click(await panel.findByRole("button", { name: label("openAgainAnyway") }));
    await waitFor(() => expect(query.limit).toHaveBeenCalledOnce());
    if (hidden && steward) view.rerender(desk(true));
    if (hidden && !steward) fireEvent.click(heading);
    const filed = { ...row, created_at: new Date().toISOString() };
    const columns = query.select.mock.calls[0][0].split(",");
    const projected = Object.fromEntries(columns.map((key) => [key, filed[key] ?? null]));
    await act(async () => pending.resolve({ data: [projected] }));
    expect(api.openCaseForMember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actingRole: role, assignSelf: steward, expectedChapterId: chapterId, memberId: member.userId,
    }));
    expect(api.listMemberCases).toHaveBeenCalledExactlyOnceWith(member.userId, chapterId, expect.any(String));
    const saved = lang === "en" ? "Issue GR-2026-01234 is saved" : "El asunto GR-2026-01234 está guardado";
    if (hidden) {
      expect(onNotice).toHaveBeenCalledExactlyOnceWith(saved);
      if (steward) return;
      fireEvent.click(heading);
    } else expect(onNotice).not.toHaveBeenCalled();
    expect(panel.getByText(reference, { exact: false }).textContent).toBe(saved);
    expect(panel.queryByText(label("followUp.unassigned"))).not.toBeInTheDocument();
    const instructions = label(steward ? "openForMemberNote" : "openWithoutStewardNote");
    expect(panel.queryByText(instructions)).not.toBeInTheDocument();
    if (!steward) {
      expect(await panel.findByRole("button", { name: label("followUp.choose") })).toBeVisible();
      expect(verifyIntakeChapter).toHaveBeenCalledExactlyOnceWith(chapterId);
      expect(api.readIntakeCase).toHaveBeenCalledExactlyOnceWith(row.id, expect.anything());
      expect(api.assignIntakeSteward).not.toHaveBeenCalled();
      fireEvent.click(panel.getByRole("button", { name: label("followUp.done") }));
    } else {
      expect(api.readIntakeCase).not.toHaveBeenCalled();
      fireEvent.change(panel.getByRole("searchbox"), { target: { value: "Pat" } });
    }
    expect(panel.getByText(instructions)).toBeVisible();
  });
}

function deskIntake(role, Desk, api) {
  const target = role === "steward" ? "/m/steward/caseload" : "/m/coordinator/cases";
  const paths = { "Visit intake": target, "Visit hub": `/m/${role}/casework-hub` };
  window.history.replaceState({}, "", target);
  const tree = (props = {}) => <StrictMode><LanguageProvider lang="en"><WorkspaceVisit view={role} paths={paths}>
    <Desk data={subjectData} accessActor="actor-a" api={api} {...props} />
  </WorkspaceVisit></LanguageProvider></StrictMode>;
  const view = render(tree());
  return { rerender: (props) => view.rerender(tree(props)) };
}

const deskApi = (role) => ({
  ...apiForIntake(),
  loadDesk: vi.fn().mockResolvedValue(role === "steward" ? fallbackData.stewardDesk : fallbackData.coordinatorDesk),
  loadCaseworkHub: vi.fn().mockResolvedValue(hubData()),
  saveIntakeDraft: vi.fn(),
});
const original = {
  title: "Original issue", description: "Unsaved account", caseType: "Safety", incidentDate: "2026-11-20",
  remedySought: "Restore the shift", filingStatus: "informal", deadline: "2026-12-20",
};
const visit = (page) => fireEvent.click(screen.getByRole("button", { name: `Visit ${page}` }));
const intakeSubmit = () => screen.getByRole("button", { name: "Open the issue" });

async function fillIntake() {
  const title = await screen.findByLabelText("Title");
  const { form } = title;
  const details = title.closest("details");
  if (details && !details.open) fireEvent.click(details.querySelector("summary"));
  for (const [name, value] of Object.entries(original)) {
    fireEvent.change(form.elements.namedItem(name), { target: { value } });
  }
  fireEvent.change(within(title.closest(".cwk-panel")).getByRole("searchbox"), { target: { value: "Pat" } });
  fireEvent.click(screen.getByRole("button", { name: "Find" }));
  fireEvent.click(await screen.findByRole("button", { name: member.fullName }));
  return form;
}

it.each([["steward", StewardView], ["coordinator", CoordinatorView]])("retains every %s intake field through a focused page switch before handling a handoff", async (role, Desk) => {
  const api = deskApi(role);
  api.searchCaseMembers.mockResolvedValue([member]);
  deskIntake(role, Desk, api);
  const originalForm = await fillIntake();
  visit("hub");
  expect(originalForm).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", openAsCase));
  const form = (await screen.findByLabelText("Title")).form;
  expect(form).not.toBe(originalForm);
  expect(await screen.findByText(/Replace your current issue draft/)).toBeVisible();
  expect(Object.fromEntries(new FormData(form))).toEqual(original);
  expect(screen.getByText(`Opening for ${member.fullName}`)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Keep current draft" }));
  expect(Object.fromEntries(new FormData(form))).toEqual(original);
  expect(api.openCaseForMember).not.toHaveBeenCalled();
});

it.each(["before leaving", "while away", "after returning"])("keeps the retry lock when the write becomes unconfirmed %s", async (settles) => {
  const api = deskApi("steward");
  api.searchCaseMembers.mockResolvedValue([member]);
  let resolveWrite;
  api.openCaseForMember.mockReturnValueOnce(new Promise((resolve) => { resolveWrite = resolve; }));
  deskIntake("steward", StewardView, api);
  const form = await fillIntake();
  fireEvent.click(intakeSubmit());
  if (settles === "before leaving") await act(async () => resolveWrite({}));
  visit("hub");
  expect(form).not.toBeInTheDocument();
  if (settles === "while away") await act(async () => resolveWrite({}));
  fireEvent.click(await screen.findByRole("button", openAsCase));
  if (settles === "after returning") {
    const pending = await screen.findByRole("button", { name: "Opening…" });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    fireEvent.submit(pending.form);
    expect(api.openCaseForMember).toHaveBeenCalledOnce();
    await act(async () => resolveWrite({}));
  }
  expect(await screen.findByRole("button", { name: "Open again anyway" })).toBeVisible();
  const submit = intakeSubmit();
  expect(submit).toBeDisabled();
  expect(screen.queryByText(/The current case action is still running/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Replace draft" })).not.toBeInTheDocument();
  expect(Object.fromEntries(new FormData(submit.form))).toEqual(original);
  fireEvent.submit(submit.form);
  expect(api.openCaseForMember).toHaveBeenCalledOnce();
});

it("clears a confirmed retry that settles while the form is unmounted", async () => {
  const api = deskApi("steward");
  api.searchCaseMembers.mockResolvedValue([member]);
  let resolveRetry;
  api.openCaseForMember.mockResolvedValueOnce({})
    .mockReturnValueOnce(new Promise((resolve) => { resolveRetry = resolve; }));
  deskIntake("steward", StewardView, api);
  await fillIntake();
  fireEvent.click(intakeSubmit());
  fireEvent.click(await screen.findByRole("button", { name: "Open again anyway" }));
  visit("hub");
  await act(async () => resolveRetry({ caseId: "case-1" }));
  fireEvent.click(await screen.findByRole("button", openAsCase));
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue(draft.payload.title));
  expect(intakeSubmit()).toBeEnabled();
  expect(api.openCaseForMember).toHaveBeenCalledTimes(2);
});

it.each(["session", "actor", "organization", "chapter", "chapter transition"])("clears the retained draft and lock when the %s changes", async (change) => {
  const api = deskApi("steward");
  api.searchCaseMembers.mockResolvedValue([member]);
  api.openCaseForMember.mockResolvedValueOnce({});
  const view = deskIntake("steward", StewardView, api);
  await fillIntake();
  fireEvent.click(intakeSubmit());
  await screen.findByRole("button", { name: "Open again anyway" });
  visit("hub");
  const props = {
    session: {},
    actor: { accessActor: "actor-b" },
    organization: { data: { ...subjectData, member: { ...subjectData.member, organizationId: "organization-b" } } },
    chapter: { data: { ...subjectData, member: { ...subjectData.member, chapterId: "chapter-b" } } },
    "chapter transition": { chapterTransition: "loading" },
  }[change];
  if (change === "session") endFormDraftSession();
  view.rerender(props);
  view.rerender();
  visit("intake");
  expect(await screen.findByLabelText("Title")).toHaveValue("");
  expect(screen.queryByText(`Opening for ${member.fullName}`)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open again anyway" })).not.toBeInTheDocument();
});

function ScopedDeskVisit({
  Desk, role, api, lang = "en", onBoard = false, onNotice, isAccessCurrent, blocked, chapterEpoch = 0,
  sessionGeneration = 1, sessionLineage = "login-a", userId = "actor-a", hat = role,
  mode = "shared-sample", member: scopeMember = subjectData.member,
}) {
  const caseIntakeScope = useCaseIntakeDeskScope({
    sessionGeneration, sessionLineage, userId, member: scopeMember, hat, chapterEpoch, mode, blocked, isAccessCurrent,
  });
  return onBoard ? <h1>Issue Board</h1> : <LanguageProvider lang={lang}><WorkspaceVisit view={role}>
    <Desk data={{ ...subjectData, member: scopeMember }} api={api} onNotice={onNotice} caseIntakeScope={caseIntakeScope} />
  </WorkspaceVisit></LanguageProvider>;
}

it.each([["steward", StewardView, "/m/steward/caseload"], ["coordinator", CoordinatorView, "/m/coordinator/cases"]])(
  "keeps the %s draft and lock when a language change rebuilds the API wrapper", async (role, Desk, path) => {
    const api = deskApi(role);
    api.searchCaseMembers.mockResolvedValue([member]);
    api.openCaseForMember.mockResolvedValueOnce({});
    window.history.replaceState({}, "", path);
    const tree = (props = {}) => <StrictMode><ScopedDeskVisit role={role} Desk={Desk} api={api} {...props} /></StrictMode>;
    const view = render(tree());
    await fillIntake();
    fireEvent.click(intakeSubmit());
    await screen.findByRole("button", { name: "Open again anyway" });

    const translatedApi = { ...api };
    view.rerender(tree({ api: translatedApi, lang: "es" }));
    expect(await screen.findByDisplayValue(original.title)).toBeInTheDocument();
    // Return to English so the same retry assertion works for both desks.
    view.rerender(tree({ api: translatedApi }));
    expect(await screen.findByRole("button", { name: "Open again anyway" })).toBeInTheDocument();
    const submit = intakeSubmit();
    expect(submit).toBeDisabled();
    expect(Object.fromEntries(new FormData(submit.form))).toEqual(original);
    fireEvent.submit(submit.form);
    expect(api.openCaseForMember).toHaveBeenCalledOnce();
  },
);

it.each([
  ["sign-out and back in", { userId: null, blocked: true }],
  ["session generation", { sessionGeneration: 2 }],
  ["session lineage", { sessionLineage: "login-b" }],
  ["demo persona", { userId: "actor-b" }],
  ["member", { member: { ...subjectData.member, id: "staff-b" } }],
  ["organization", { member: { ...subjectData.member, organizationId: "org-b" } }],
  ["chapter", { member: { ...subjectData.member, chapterId: "chapter-b" } }],
  ["chapter switch returning to the same campaign", { chapterEpoch: 1 }],
  ["mode", { mode: "live" }],
  ["hat", { hat: "coordinator" }],
])("forgets the draft and lock after a change of %s while the desk is absent", async (_change, scope) => {
  const api = deskApi("steward");
  api.searchCaseMembers.mockResolvedValue([member]);
  api.openCaseForMember.mockResolvedValueOnce({});
  window.history.replaceState({}, "", "/m/steward/caseload");
  const tree = (props = {}) => <ScopedDeskVisit role="steward" Desk={StewardView} api={api} {...props} />;
  const view = render(tree());
  await fillIntake();
  fireEvent.click(intakeSubmit());
  await screen.findByRole("button", { name: "Open again anyway" });

  view.rerender(tree({ onBoard: true }));
  view.rerender(tree({ onBoard: true, ...scope }));
  view.rerender(tree({ onBoard: true }));
  view.rerender(tree());
  expect(await screen.findByLabelText("Title")).toHaveValue("");
  expect(screen.queryByText(`Opening for ${member.fullName}`)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open again anyway" })).not.toBeInTheDocument();
  expect(intakeSubmit()).toBeEnabled();
});

it("ignores a receipt at chapter switch start and retires the draft even if the chapter stays the same", async () => {
  const api = deskApi("steward");
  const receipt = Promise.withResolvers();
  const onNotice = vi.fn();
  let switching = false;
  const isAccessCurrent = () => !switching;
  api.searchCaseMembers.mockResolvedValue([member]);
  api.openCaseForMember.mockReturnValueOnce(receipt.promise);
  window.history.replaceState({}, "", "/m/steward/caseload");
  const tree = (props = {}) => <ScopedDeskVisit role="steward" Desk={StewardView} api={api}
    onNotice={onNotice} isAccessCurrent={isAccessCurrent} {...props} />;
  const view = render(tree());
  await fillIntake();
  fireEvent.click(intakeSubmit());
  view.rerender(tree({ onBoard: true }));
  switching = true;
  await act(async () => receipt.resolve({ reference: "GR-OLD", assigned: true }));
  expect(onNotice).not.toHaveBeenCalled();
  // A refused switch can paint only the new epoch, never an interim loading state.
  switching = false;
  view.rerender(tree({ chapterEpoch: 1 }));
  expect(await screen.findByLabelText("Title")).toHaveValue("");
  expect(intakeSubmit()).toBeEnabled();
});

it.each(["confirmed retry", "discard"])("clears the retained draft and lock after %s", async (action) => {
  const api = deskApi("steward");
  api.searchCaseMembers.mockResolvedValue([member]);
  api.openCaseForMember.mockResolvedValueOnce({});
  deskIntake("steward", StewardView, api);
  await fillIntake();
  fireEvent.click(intakeSubmit());
  const retry = await screen.findByRole("button", { name: "Open again anyway" });
  fireEvent.click(action === "discard" ? screen.getByRole("button", { name: "Discard draft" }) : retry);
  if (action === "discard") fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue(""));
  visit("hub");
  fireEvent.click(await screen.findByRole("button", openAsCase));
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue(draft.payload.title));
  expect(screen.queryByText(`Opening for ${member.fullName}`)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Open again anyway" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Replace draft" })).not.toBeInTheDocument();
  expect(api.openCaseForMember).toHaveBeenCalledTimes(action === "discard" ? 1 : 2);
});

it("asks before replacing typed intake text and leaves it intact when declined", () => {
  const api = apiForIntake();
  const tree = (prefill) => <StewardCaseIntake api={api} prefill={prefill} />;
  const view = render(tree());
  fireEvent.change(screen.getByLabelText("What happened"), { target: { value: "Unsaved account" } });
  const handoff = { member, title: draft.payload.title, description: draft.payload.notes };
  view.rerender(tree({ ...handoff, key: 1 }));
  expect(screen.getByLabelText("What happened")).toHaveValue("Unsaved account");
  fireEvent.click(screen.getByRole("button", { name: "Keep current draft" }));
  expect(screen.getByLabelText("What happened")).toHaveValue("Unsaved account");
  expect(screen.queryByText(`Opening for ${member.fullName}`)).not.toBeInTheDocument();
  view.rerender(tree({ ...handoff, key: 2 }));
  fireEvent.click(screen.getByRole("button", { name: "Replace draft" }));
  expect(screen.getByLabelText("Title")).toHaveValue(draft.payload.title);
  expect(screen.getByLabelText("What happened")).toHaveValue(draft.payload.notes);
  expect(screen.getByText(`Opening for ${member.fullName}`)).toBeVisible();
});

it("keeps the unconfirmed draft and retry lock when a new handoff arrives", async () => {
  const api = apiForIntake();
  api.openCaseForMember.mockResolvedValue({});
  const tree = (prefill) => <StewardCaseIntake api={api} prefill={prefill} />;
  const view = render(tree({ key: 1, member, title: "Original issue" }));
  fireEvent.change(screen.getByLabelText("Issue type"), { target: { value: "Pay" } });
  const submit = screen.getByRole("button", { name: "Open the issue" });
  fireEvent.click(submit);
  await screen.findByRole("button", { name: "Open again anyway" });
  view.rerender(tree({ key: 2, title: draft.payload.title }));
  expect(screen.getByLabelText("Title")).toHaveValue("Original issue");
  expect(screen.getByText(/Your current draft was kept/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Replace draft" })).not.toBeInTheDocument();
  expect(submit).toBeDisabled();
  expect(api.openCaseForMember).toHaveBeenCalledOnce();
});

it("does not replay a prefill key after a campaign or session change", () => {
  const api = apiForIntake();
  const handoff = { key: 1, member, title: "Chapter An issue" };
  const tree = (scopeKey, prefill = handoff) => <StewardCaseIntake api={api} scopeKey={scopeKey} prefill={prefill} />;
  const view = render(tree("chapter-a"));
  expect(screen.getByLabelText("Title")).toHaveValue(handoff.title);
  view.rerender(tree("chapter-b"));
  expect(screen.getByLabelText("Title")).toHaveValue("");
  expect(screen.queryByText(`Opening for ${member.fullName}`)).not.toBeInTheDocument();
  const next = { key: 2, title: "Chapter B issue" };
  view.rerender(tree("chapter-b", next));
  expect(screen.getByLabelText("Title")).toHaveValue(next.title);
  endFormDraftSession();
  view.rerender(tree("chapter-b", next));
  expect(screen.getByLabelText("Title")).toHaveValue("");
});

it("retains oversized saved notes and requires shortening before filing", async () => {
  const api = apiForIntake();
  const description = "x".repeat(10001);
  render(<StrictMode><StewardCaseIntake api={api} prefill={{ key: 1, member, title: draft.payload.title, description }} /></StrictMode>);
  const notes = screen.getByLabelText("What happened");
  expect(notes).toHaveValue(description);
  fireEvent.change(screen.getByLabelText("Issue type"), { target: { value: "Pay" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Shorten the description");
  const submit = screen.getByRole("button", { name: "Open the issue" });
  fireEvent.click(submit);
  expect(api.openCaseForMember).not.toHaveBeenCalled();
  fireEvent.change(notes, { target: { value: "Shortened notes" } });
  fireEvent.click(submit);
  await waitFor(() => expect(api.openCaseForMember).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ description: "Shortened notes" })));
});
