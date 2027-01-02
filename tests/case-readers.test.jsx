// @vitest-environment jsdom
// BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: what a member reads about who can open their case, and what an
// Admin reads about a chapter whose setup leaves nobody. Fictional people only.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../src/lib/i18n/allLanguages.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CaseReaderAssignee, CaseReaderNotice } from "../src/features/caseReaders/CaseReaderNotice.jsx";
import { useCaseReaderGaps } from "../src/features/caseReaders/useCaseReaderGaps.js";
import { ChapterCaseReaders } from "../src/features/caseReaders/ChapterCaseReaders.jsx";
import { AdminAttention } from "../src/features/orgSetup/AdminAttention.jsx";
import { launchChecklistSteps } from "../src/features/orgSetup/AdminLaunchChecklist.jsx";
import { caseReaderContact, chapterReaderGaps, readMyCaseReaders } from "../src/lib/caseReaders.js";
import { caseReadersCatalogue } from "../src/lib/i18n/caseReaders.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

afterEach(cleanup);
const show = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
const answers = (value, error = null) => ({ rpc: vi.fn(async () => ({ data: value, error })) });
const admin = { id: "u1", name: "Ana Ruiz", canMessage: true, administrator: true, organizationAdministrator: false };
const gap = (over = {}) => ({ chapterId: "a", chapterName: "Larch", reason: "none", stewardReading: false, ...over });

describe("the worker's own question", () => {
  it("asks for the open chapter or one case, and never takes a missing answer for a yes", async () => {
    const yes = answers({ canOpen: true, stewardMessages: true });
    expect(await readMyCaseReaders(yes, "case-1", vi.fn())).toEqual({ state: "open", contact: null });
    expect(yes.rpc).toHaveBeenCalledExactlyOnceWith("get_my_case_reader_status", { p_case_id: "case-1" });
    for (const client of [answers(null, { code: "42501" }), answers(null, { code: "PGRST202" }), answers({}), answers({ canOpen: "yes" }), { rpc: vi.fn(async () => { throw new Error("offline"); }) }]) {
      expect(await readMyCaseReaders(client, null, vi.fn())).toEqual({ state: "unknown", contact: null });
    }
  });

  it("names a Steward, else an Admin the worker may write to, else nobody", async () => {
    const leadership = vi.fn(async () => ({ people: [{ ...admin, canMessage: false }, { ...admin, id: "u2", name: "Bo Lee" }] }));
    expect((await readMyCaseReaders(answers({ canOpen: false, stewardMessages: true }), null, leadership)).contact).toEqual({ kind: "steward" });
    expect(leadership).not.toHaveBeenCalled();
    expect((await readMyCaseReaders(answers({ canOpen: false, stewardMessages: false }), null, leadership)).contact).toEqual({ kind: "administrator", person: { id: "u2", name: "Bo Lee" } });
    expect(await readMyCaseReaders(answers({ canOpen: false, stewardMessages: false }), null, async () => { throw new Error("no"); })).toEqual({ state: "nobody", contact: null });
    expect(caseReaderContact(false, [{ ...admin, administrator: false }])).toBeNull();
    expect(caseReaderContact(false, [{ ...admin, administrator: false, organizationAdministrator: true }]).kind).toBe("organizationAdministrator");
  });
});

describe("what the worker reads", () => {
  it("rechecks an unassigned case without remounting and retires a late answer", async () => {
    const open = { state: "open", contact: null };
    const nobody = { state: "nobody", contact: null };
    let late;
    const read = vi.fn().mockResolvedValueOnce(open).mockResolvedValueOnce(nobody)
      .mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }))
      .mockResolvedValueOnce(open).mockRejectedValueOnce(new Error("offline"));
    const sameCase = () => <LanguageProvider lang="en"><CaseReaderAssignee read={read} caseId="case-1" detail={{ id: "case-1" }} /></LanguageProvider>;
    const { rerender, container } = render(sameCase());
    await screen.findByText(/issue work team can open/);
    rerender(sameCase());
    expect(container.textContent).toBe("Not yet assigned.");
    await screen.findByText(/Nobody in your campaign/);
    rerender(sameCase());
    await waitFor(() => expect(late).toBeDefined());
    rerender(sameCase());
    await screen.findByText(/issue work team can open/);
    await act(async () => late(nobody));
    expect(container.textContent).toContain("issue work team can open");
    fireEvent.focus(window);
    expect(container.textContent).not.toContain("issue work team can open");
    await screen.findByText(/couldn't check/);
  });

  it.each([null, "case-1"])("updates a retained review or receipt on return (%s)", async (caseId) => {
    const read = vi.fn().mockResolvedValueOnce({ state: "nobody" }).mockResolvedValueOnce({ state: "open" });
    show(<CaseReaderNotice read={read} caseId={caseId} />);
    await screen.findByText(SPOKEN);
    fireEvent.focus(window);
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(read).toHaveBeenLastCalledWith(caseId);
    expect(screen.queryByText(SPOKEN)).toBeNull();
  });

  it("while filing: nothing when somebody can open it, the true sentence when nobody can, in both languages", async () => {
    show(<CaseReaderNotice read={async () => ({ state: "open", contact: null })} />);
    await Promise.resolve();
    expect(screen.queryByText(SPOKEN)).toBeNull();
    cleanup();
    show(<CaseReaderNotice read={async () => ({ state: "nobody", contact: { kind: "steward" } })} />);
    expect((await screen.findByText(SPOKEN)).textContent).toBe("Nobody in your campaign can open this issue yet. Your contract's deadlines still run, so write to a committee member in Messages now.");
    // Before sending there is no way out of the draft.
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    show(<CaseReaderNotice read={async () => ({ state: "nobody", contact: null })} />, "es");
    expect((await screen.findByText(SPOKEN)).textContent).toBe("Nadie en tu campaña puede abrir este asunto todavía. Los plazos de tu contrato siguen corriendo. Habla ahora en persona con alguien de tu sindicato.");
    cleanup();
    show(<CaseReaderNotice read={async () => { throw new Error("offline"); }} />);
    expect((await screen.findByText(SPOKEN)).textContent).toBe("We couldn't check who can open this issue. Your contract's deadlines still run.");
  });

  it("on the case: the link opens the chat with that Admin", async () => {
    const onMessageOfficer = vi.fn();
    const person = { id: "u1", name: "Ana Ruiz" };
    show(<CaseReaderAssignee read={async () => ({ state: "nobody", contact: { kind: "administrator", person } })} caseId="case-1" onMessageOfficer={onMessageOfficer} />);
    fireEvent.click(await screen.findByRole("button", { name: "your campaign's Admin" }));
    expect(onMessageOfficer).toHaveBeenCalledExactlyOnceWith(person);
    cleanup();
    const { container } = show(<CaseReaderAssignee read={async () => ({ state: "open", contact: null })} caseId="case-1" />);
    expect(container.textContent).toBe("Not yet assigned.");
    await waitFor(() => expect(container.textContent).toBe("Not yet assigned. Your campaign's issue work team can open it."));
  });
});

describe("what the Admin reads", () => {
  it("refuses a malformed list instead of showing it as empty", () => {
    expect(chapterReaderGaps({ data: [], error: null })).toEqual([]);
    for (const bad of [null, { data: null, error: { code: "42501" } }, { data: {}, error: null }, { data: [{ chapterId: "a", reason: "later" }], error: null }]) expect(chapterReaderGaps(bad)).toBeNull();
  });

  it("Needs your attention names the chapter and the way out, and says when it could not check", () => {
    const { container } = show(<AdminAttention desk={{}} caseReaderGaps={[gap(), gap({ chapterId: "b", chapterName: "Alder", reason: "two_step" }), gap({ chapterId: "c", chapterName: "Oak", reason: "single" })]} chapterId="a" />);
    expect([...container.querySelectorAll('[data-attention="caseReaders"]')].map((row) => row.textContent)).toEqual([
      "Nobody is set up to open issues in Larch. Name a campaign lead, or let committee members read issues.",
      "Your campaign lead in Alder still has to turn on two-step sign-in. Until then nobody can open workers' issues. Open that campaign first to change it.",
    ]);
    cleanup();
    show(<AdminAttention desk={{}} caseReaderGaps={null} chapterId="a" />);
    expect(screen.getByText(SPOKEN).textContent).toContain("We couldn't check who can open workers' issues here.");
    cleanup();
    show(<AdminAttention desk={{}} caseReaderGaps={["a", "b", "c", "d"].map((id) => gap({ chapterId: id, chapterName: id.toUpperCase() }))} chapterId="a" />, "es");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("listitem").textContent).toContain("en 4 campañas: A, B, C y D");
  });

  it("never says that nothing is waiting before the answer is there", () => {
    const nothing = "Nothing on this desk is waiting for you.";
    const { container, rerender } = show(<AdminAttention desk={{}} checking />);
    expect(container.textContent).not.toContain(nothing);
    expect(screen.getByRole("status").textContent).toBe("Checking what is waiting for you…");
    rerender(<LanguageProvider lang="en"><AdminAttention desk={{}} caseReaderGaps={[gap()]} /></LanguageProvider>);
    expect(container.textContent).toContain("Nobody is set up to open issues in Larch");
    rerender(<LanguageProvider lang="en"><AdminAttention desk={{}} caseReaderGaps={[]} /></LanguageProvider>);
    expect(container.textContent).toContain(nothing);
    // The sample, where nothing is asked.
    rerender(<LanguageProvider lang="en"><AdminAttention desk={{}} /></LanguageProvider>);
    expect(container.textContent).toContain(nothing);
  });

  it("does not suggest enabling Steward reading when all affected chapters already allow it", () => {
    const gaps = ["A", "B", "C", "D"].map((chapterId) => gap({ chapterId, chapterName: chapterId, stewardReading: true }));
    show(<AdminAttention desk={{}} caseReaderGaps={gaps} />);
    expect(screen.getByRole("listitem").textContent).toContain("Name a campaign lead in each.");
    expect(screen.queryByText(/let committee members read/)).toBeNull();
  });

  it("the checklist step is open while there is a gap, done without one and unknown without an answer", () => {
    const step = (caseReaderGaps) => launchChecklistSteps({ desk: {}, caseReaderGaps }).find(({ key }) => key === "caseReaders").done;
    expect([step([gap()]), step([gap({ reason: "single" })]), step([]), step(null)]).toEqual([false, true, true, null]);
  });

  it("reads it after the desk, so that the Admin's Home never waits for it, and again with the desk", async () => {
    const sample = { at: 0 }; let answer; const load = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const { result, rerender } = renderHook(({ desk }) => useCaseReaderGaps(load, desk), { initialProps: { desk: null } });
    expect(load).not.toHaveBeenCalled();
    rerender({ desk: { at: 1 } });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    expect(result.current).toEqual({ gaps: undefined, checking: true });
    await act(async () => answer([gap()]));
    expect(result.current).toEqual({ gaps: [gap()], checking: false });
    load.mockRejectedValueOnce(new Error("offline"));
    rerender({ desk: { at: 2 } });
    await waitFor(() => expect(result.current).toEqual({ gaps: null, checking: false }));
    // The sample has nothing to ask.
    expect(renderHook(() => useCaseReaderGaps(undefined, sample)).result.current).toEqual({ gaps: undefined, checking: false });
  });

  it("Chapter access says it for the chapter on the page; a reader without backup gets a tip", async () => {
    const { container, rerender } = show(<ChapterCaseReaders client={answers([gap({ stewardReading: true }), gap({ chapterId: "b" })])} chapterId="a" revision={0} />);
    await waitFor(() => expect(container.textContent).toBe("Nobody is set up to open issues in Larch. Name a campaign lead."));
    rerender(<LanguageProvider lang="en"><ChapterCaseReaders client={answers([gap({ reason: "single" })])} chapterId="a" revision={1} /></LanguageProvider>);
    await waitFor(() => expect(container.querySelector('[data-case-reader-gap="single"]')?.textContent).toBe("Anyone who handles issues needs someone else to open their own. Name another campaign lead to cover them."));
    expect(screen.queryByText(SPOKEN)).toBeNull();
  });

  it("says everything in both languages", () => {
    expect(Object.keys(caseReadersCatalogue.es)).toEqual(Object.keys(caseReadersCatalogue.en));
  });
});
