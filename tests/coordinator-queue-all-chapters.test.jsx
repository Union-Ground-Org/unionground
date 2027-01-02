// #16459: the Case queue of a Grievance coordinator over several chapters. A row
// names its case's chapter, the caseload counts one covered chapter at a time,
// the file names the chapter too, and the notice of a new case says where the case is.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { StewardCaseloadPanel } from "../src/features/coordinatorCaseload/StewardCaseloadPanel.jsx";
import { DESK_PRACTICE_READS } from "../src/lib/caseDeskApi.js";
import { CASE_EXPORT_COLUMNS, caseExportColumns, serializeCaseCsv } from "../src/lib/caseExport.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { loadCoordinatorChapterStewards, loadCoordinatorChapters } from "../src/lib/memberApi.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";

beforeEach(() => window.history.replaceState({}, "", "/m/coordinator/cases"));
afterEach(() => { cleanup(); clearDeviceParityState(); window.history.replaceState({}, "", "/"); });

const deskCase = (id, extra = {}) => ({
  id, subjectUserId: `member-${id}`, memberName: `Worker ${id}`, reference: `GR-${id}`, title: `Issue ${id}`, caseType: "Discipline", articles: "",
  step: "Step 1", status: "active", deadline: "2099-01-01", stewardUserId: "", stewardName: "", coordinatorUserId: "", coordinatorName: "",
  chapterId: "cedar", chapterName: "Cedar", overdue: false, updates: [], contacts: [], files: [], openStepDeadlines: [], ...extra,
});
const cedar = deskCase("1", { stewardUserId: "s1", stewardName: "Ana Steward" });
const birch = deskCase("2", { stewardUserId: "s2", stewardName: "Ben Steward", chapterId: "birch", chapterName: "Birch Valley" });
const shared = deskCase("3", { chapterId: "maple", chapterName: "Maple" });
const covered = [{ id: "cedar", name: "Cedar" }, { id: "birch", name: "Birch Valley" }, { id: "dogwood", name: "Dogwood" }];

function desk(cases, extra = {}) {
  const api = {
    loadDesk: vi.fn(async () => ({ kpis: {}, cases: JSON.parse(JSON.stringify(cases)), nextCursor: null })),
    loadCases: vi.fn(async () => ({ cases: [], nextCursor: null })), ...extra,
  };
  render(<LanguageProvider lang="en"><CoordinatorView data={{ member: { id: "me", initials: "JP", chapterId: "cedar", chapterName: "Cedar", organizationId: "org" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
  return api;
}

describe("the rows of the desk", () => {

  it("stay as they were while every case is of the open campaign", async () => {
    desk([cedar]);
    const row = (await screen.findByRole("button", { name: /^Worker 1 GR-1/ })).closest("tr");
    expect(within(row).queryByText("Cedar")).toBeNull();
  });

  it("name each case's chapter as soon as the queue holds one of another campaign", async () => {
    desk([cedar, birch]);
    const row = (await screen.findByRole("button", { name: /^Worker 2 GR-2/ })).closest("tr");
    expect(within(row).getByText("Birch Valley")).toBeVisible();
    // The spoken name of the row holds the chapter too.
    expect(within(row).getByRole("button", { name: /^Worker 2 GR-2 Birch Valley/ })).toBeVisible();
    expect(within(screen.getByRole("button", { name: /^Worker 1 GR-1/ }).closest("tr")).getByText("Cedar")).toBeVisible();
    // So do today's docket and the list of deadlines.
    expect(screen.getAllByRole("button", { name: /Worker 2 · GR-2 · Birch Valley/ })).toHaveLength(2);
    // The open case says it too.
    fireEvent.click(within(row).getByRole("button", { name: /^Worker 2 GR-2/ }));
    await waitFor(() => expect(document.querySelector(".gq-detail")).not.toBeNull());
    expect(within(document.querySelector(".gq-detail")).getByText("Birch Valley")).toBeVisible();
  });
});

describe("the caseload by Steward", () => {
  function Panel(props) {
    const { t, lang } = useLang();
    return <StewardCaseloadPanel t={t} lang={lang} chapterId="cedar" chapterName="Cedar" deskCases={[cedar, birch, shared]} {...props} />;
  }
  const panelApi = (extra = {}) => ({
    loadStaffCandidates: vi.fn(async () => [{ userId: "s1", fullName: "Ana Steward", chapterId: "cedar", roles: ["steward"] }]),
    loadChapterStewards: vi.fn(async () => [{ userId: "s2", fullName: "Ben Steward", chapterId: "birch", roles: ["steward"] }, { userId: "s3", fullName: "Cy Steward", chapterId: "birch", roles: ["steward"] }]),
    loadCoordinatorChapters: vi.fn(async () => covered), ...extra,
  });

  it.each([["en", "Campaign"], ["es", "Campaña"]])("counts another covered chapter when it is chosen, in %s", async (lang, label) => {
    const api = panelApi();
    render(<LanguageProvider lang={lang}><Panel api={api} /></LanguageProvider>);
    const choice = await screen.findByRole("combobox", { name: label });
    // Only covered chapters with a case in the queue: not Dogwood, and not Maple, from which one case is shared.
    expect(within(choice).getAllByRole("option").map((option) => option.textContent)).toEqual(["Cedar", "Birch Valley"]);
    expect(await screen.findByText("Ana Steward")).toBeVisible();
    choice.focus();
    fireEvent.change(choice, { target: { value: "birch" } });
    expect(await screen.findByText("Cy Steward")).toBeVisible();
    expect(screen.getByText("Ben Steward")).toBeVisible();
    expect(screen.queryByText("Ana Steward")).toBeNull();
    expect(api.loadChapterStewards).toHaveBeenCalledExactlyOnceWith("birch");
    expect(screen.getByRole("combobox", { name: label })).toHaveFocus();
  });

  it("offers no choice without another covered chapter, or when the chapters do not load", async () => {
    const { rerender } = render(<LanguageProvider lang="en"><Panel api={panelApi()} deskCases={[cedar, shared]} /></LanguageProvider>);
    expect(await screen.findByText("Ana Steward")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    rerender(<LanguageProvider lang="en"><Panel api={panelApi({ loadCoordinatorChapters: vi.fn(async () => { throw new Error("offline"); }) })} /></LanguageProvider>);
    expect(await screen.findByText("Ana Steward")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("the reads and the file", () => {
  it("ask the two chapter functions, also for a shared demo visitor", async () => {
    const client = { rpc: vi.fn(async () => ({ data: covered, error: null })) };
    expect(await loadCoordinatorChapters(client)).toEqual(covered);
    await loadCoordinatorChapterStewards(client, "birch");
    expect(client.rpc.mock.calls).toEqual([["list_my_coordinator_chapters"], ["list_coordinator_chapter_stewards", { p_chapter_id: "birch" }]]);
    for (const name of ["loadCoordinatorChapters", "loadChapterStewards"]) expect(DESK_PRACTICE_READS.has(name)).toBe(true);
  });

  it("carry the chapter in the file only when the rows name it", () => {
    const t = (key) => key;
    expect(caseExportColumns([{ id: "1" }])).toBe(CASE_EXPORT_COLUMNS);
    const file = serializeCaseCsv([birch], caseExportColumns([birch], { showChapter: true }), t);
    expect(file.split("\r\n")[0]).toContain("caseList.filterChapter");
    expect(file).toContain("Birch Valley");
    expect(serializeCaseCsv([birch], caseExportColumns([birch]), t)).not.toContain("Birch Valley");
  });
});

describe("the notice of a new issue", () => {
  const queue = { en: ["A new issue is in your Issue queue", "Open the Issue queue to see it."], es: ["Hay un asunto nuevo en tu Cola de asuntos", "Abre la Cola de asuntos para verlo."] };
  const switchTo = { en: ["A new issue is in another campaign", "The Issue queue lists it while that campaign is open."], es: ["Hay un asunto nuevo en otra campaña", "La Cola de asuntos lo muestra cuando esa campaña está abierta."] };
  const say = (key, lang, options) => {
    const [title, body] = (key.endsWith("other_chapter") ? switchTo : queue).en;
    const shown = notificationPresentation({ kind: "cases", copy_key: key, title, body, source_chapter_id: "birch" }, { lang, chapterId: "cedar", ...options });
    return [shown.title, shown.body];
  };
  // #16739: whatever the database stored and whether or not the reader has the desk, the
  // words go by the case's chapter alone. They stay true once the queue lists every chapter.
  it.each(["en", "es"].flatMap((lang) => ["case.queue.new", "case.queue.new.other_chapter"].map((key) => [lang, key])))("says where the case is, in %s, from %s", (lang, key) => {
    for (const canOpenDestination of [true, false, undefined]) {
      expect(say(key, lang, { canOpenDestination })).toEqual(switchTo[lang]);
      expect(say(key, lang, { chapterId: "birch", canOpenDestination })).toEqual(queue[lang]);
    }
  });
  it.each(["en", "es"])("is a way to the queue only where the queue lists the case, and is never lost, in %s", (lang) => {
    const onOpenDestination = vi.fn();
    const item = { id: "n1", kind: "cases", copy_key: "case.queue.new", title: queue.en[0], body: queue.en[1], source_chapter_id: "birch", read_at: null, created_at: "2026-12-31T15:00:00Z" };
    const list = (chapterId) => <LanguageProvider lang={lang}><NotificationsDialog notifications={[item]} chapterId={chapterId} onOpenDestination={onOpenDestination} allowsDestinationView={(view) => view === "coordinator"} onReadAll={vi.fn()} onClose={vi.fn()} /></LanguageProvider>;
    const { rerender } = render(list("cedar"));
    expect(screen.getByText(switchTo[lang][0])).toBeVisible();
    expect(screen.getByText(switchTo[lang][1])).toBeVisible();
    expect(screen.queryByText(queue[lang][0])).not.toBeInTheDocument();
    expect(screen.getByText(switchTo[lang][0]).closest("button")).toBeNull();
    rerender(list("birch"));
    fireEvent.click(screen.getByText(queue[lang][0]).closest("button"));
    expect(onOpenDestination).toHaveBeenCalledExactlyOnceWith({ view: "coordinator", path: "/m/coordinator/cases/queue" }, item);
  });
  // #16739: with no chapter on the notice or on the reader, nobody knows whether the queue lists the case.
  const unknown = { en: ["There is a new issue", "The Issue queue lists it while the issue's campaign is open."], es: ["Hay un asunto nuevo", "La Cola de asuntos lo muestra cuando está abierta la campaña del asunto."] };
  it.each(["en", "es"].flatMap((lang) => ["case.queue.new", "case.queue.new.other_chapter"].map((key) => [lang, key])))("says neither here nor elsewhere without a campaign, in %s, from %s", (lang, key) => {
    const [title, body] = (key.endsWith("other_chapter") ? switchTo : queue)[lang === "en" ? "es" : "en"];
    for (const [source_chapter_id, chapterId] of [[null, "cedar"], ["birch", null], [null, null]]) {
      const item = { id: "n1", kind: "cases", copy_key: key, title, body, source_chapter_id, read_at: null, created_at: "2026-12-31T15:00:00Z" };
      render(<LanguageProvider lang={lang}><NotificationsDialog notifications={[item]} chapterId={chapterId} onOpenDestination={vi.fn()} allowsDestinationView={() => true} onReadAll={vi.fn()} onClose={vi.fn()} /></LanguageProvider>);
      expect(screen.getByText(unknown[lang][0]).closest("button")).toBeNull();
      expect(screen.getByText(unknown[lang][1])).toBeVisible();
      cleanup();
    }
  });
  it("keeps words an author wrote under the same key", () => {
    const item = { kind: "cases", copy_key: "case.queue.new", title: "Own title", body: "Own words" };
    expect(notificationPresentation(item, { lang: "es", chapterId: "cedar" })).toEqual({ title: "Own title", body: "Own words" });
  });
});

// #16739: the notice of an assignment carries the open chapter of whoever assigned the
// case, never the case's own, so no chapter it names may turn it into a way to the queue.
describe("the notice of a case assigned in another campaign", () => {
  const words = {
    "case.coordinator.assigned.other_chapter": { en: ["An issue in another campaign was assigned to you", "The Issue queue lists it while that campaign is open."], es: ["Se te asignó un asunto de otra campaña", "La Cola de asuntos lo muestra cuando esa campaña está abierta."] },
    "case.coordinator.several.other_chapter": { en: ["Several of your issues changed hands", "The Issue queue lists each of them while its campaign is open."], es: ["Varios de tus asuntos cambiaron de manos", "La Cola de asuntos muestra cada uno cuando su campaña está abierta."] },
  };
  it.each(["en", "es"].flatMap((lang) => Object.keys(words).map((key) => [lang, key])))("tells where to look and never opens a queue without the case, in %s, from %s", (lang, key) => {
    const onOpenDestination = vi.fn();
    const [title, body] = words[key].en;
    for (const source_chapter_id of ["cedar", "birch", null]) {
      const item = { id: "n1", kind: "cases", copy_key: key, title, body, source_chapter_id, read_at: null, created_at: "2026-12-31T15:00:00Z" };
      render(<LanguageProvider lang={lang}><NotificationsDialog notifications={[item]} chapterId="cedar" onOpenDestination={onOpenDestination} allowsDestinationView={() => true} onReadAll={vi.fn()} onClose={vi.fn()} /></LanguageProvider>);
      fireEvent.click(screen.getByText(words[key][lang][0]));
      expect(onOpenDestination).not.toHaveBeenCalled();
      expect(screen.getByText(words[key][lang][0]).closest("button")).toBeNull();
      expect(screen.getByText(words[key][lang][1])).toBeVisible();
      cleanup();
    }
  });
});
