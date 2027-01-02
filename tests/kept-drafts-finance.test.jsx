// Finance and budget forms on the keeper of typed text (src/lib/keptDrafts.jsx).
// They hold amounts, so beside the words coming back: nothing is sent by itself
// and nothing is sent twice while it runs.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChapterBudgetPanel } from "../src/components/ChapterBudgetPanel.jsx";
import { ChapterFinancePanel } from "../src/features/finance/ChapterFinancePanel.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { chapterFinanceCatalogue } from "../src/lib/i18n/chapterFinance.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";

vi.mock("../src/lib/chapterFinanceApi.js", () => ({ createChapterFinanceApi: client => client?.finance || null }));

const en = (key, values) => t("en", key, values);
const fin = key => chapterFinanceCatalogue.en[key];
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
function App({ scope = "one", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const page = (node, scope) => <App scope={scope}><div key={scope}>{node}</div></App>;
const away = scope => <App scope={scope}><p>Messages</p></App>;
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const ask = () => { act(() => { allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return question(); };
const answer = name => fireEvent.click(within(question()).getByRole("button", { name }));
const type = (node, value) => fireEvent.change(node, { target: { value } });
const submit = async node => { const form = node.closest("form"); await act(async () => { fireEvent.submit(form); }); };
const lost = () => new TypeError("Failed to fetch");
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("chapter finance", () => {
  const scope = { organizationId: "org", chapterId: "chapter" };
  const workspace = () => ({ organizationId: "org", chapterId: "chapter", canRecords: true, canDocuments: true, canPublish: true, canRoster: true, documents: [], requests: [{ id: "r1", title: "Room hire", kind: "expense", amount: 10, status: "pending", description: "x" }] });
  const api = over => ({ load: vi.fn(async () => workspace()), members: vi.fn(async () => []), saveDocument: vi.fn(async () => {}), submit: vi.fn(async () => {}), decide: vi.fn(async () => {}), ...over });
  const client = finance => ({ finance });
  const request = async () => within((await screen.findByRole("button", { name: fin("finance.submitRequest") })).closest("form"));
  it("says again that a request may have been sent when its words come back", async () => {
    const sent = later();
    const calls = client(api({ submit: vi.fn(() => sent.promise) }));
    const node = <ChapterFinancePanel client={calls} scope={scope} memberId="me" canAuthor />;
    const { rerender } = render(page(node));
    type((await request()).getByLabelText(fin("finance.titleLabel")), "Bus to the rally");
    type((await request()).getByLabelText(/amount/i), "120");
    await submit((await request()).getByLabelText(fin("finance.titleLabel")));
    rerender(away());
    await act(async () => { sent.fail(new Error("gateway")); });
    rerender(page(node));
    expect((await request()).getByLabelText(fin("finance.titleLabel"))).toHaveValue("Bus to the rally");
    expect((await request()).getByRole("alert")).toHaveTextContent(fin("finance.requestUnconfirmed"));
    expect(calls.finance.submit).toHaveBeenCalledTimes(1);
  });
  it("keeps a document and a decision, and opens the document again", async () => {
    const calls = client(api());
    const node = <ChapterFinancePanel client={calls} scope={scope} memberId="me" canAuthor />;
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: fin("finance.newDocument") }));
    type(screen.getByLabelText(fin("finance.body")), "We paid for the hall.");
    type(screen.getByLabelText(fin("finance.decisionNote")), "No receipt");
    rerender(away());
    const dialog = ask();
    expect(dialog.textContent).toContain("your financial document");
    expect(dialog.textContent).toContain("your decision on “Room hire”");
    answer("Cancel");
    rerender(page(node));
    expect(await screen.findByLabelText(fin("finance.body"))).toHaveValue("We paid for the hall.");
    expect(screen.getByLabelText(fin("finance.decisionNote"))).toHaveValue("No receipt");
    await submit(screen.getByLabelText(fin("finance.decisionNote")));
    expect(calls.finance.decide).toHaveBeenCalledTimes(1);
    rerender(away());
    expect(ask().textContent).not.toContain("your decision on");
  });
});

describe("a campaign budget", () => {
  const scope = { organizationId: "org-a", chapterId: "chapter-a" };
  const budget = { id: "b1", revision: 1, title: "October budget", period_start: "2026-10-01", period_end: "2026-10-31", notes: "", items: [{ name: "Room", planned: 125.25, actual: 99.5 }] };
  const client = (rows, save = async () => ({ data: { saved: true }, error: null })) => ({ rpc: vi.fn(async (name, args) => name === "get_chapter_budget_access" ? { data: { canRead: true, canAssign: false, members: [] }, error: null } : name === "list_chapter_budgets" ? { data: rows, error: null } : save(args)) });
  const node = calls => <ChapterBudgetPanel client={calls} scope={scope} />;
  const planned = () => screen.findByLabelText(/Planned/);
  it("comes back with its amounts and the revision it was written over", async () => {
    const saves = vi.fn(async () => ({ data: { saved: true }, error: null }));
    const { rerender } = render(page(node(client([budget]))));
    fireEvent.click(await screen.findByRole("button", { name: /Edit October budget/ }));
    type(await planned(), "140");
    rerender(away());
    expect(ask()).toHaveAccessibleName("Discard unsaved changes to “October budget”?");
    answer("Cancel");
    rerender(page(node(client([{ ...budget, revision: 2 }], saves))));
    expect(await planned()).toHaveValue(140);
    await waitFor(() => expect(screen.getByRole("button", { name: en("budget.save") }).closest("fieldset")).not.toHaveAttribute("aria-disabled", "true"));
    await screen.findByText("October budget");
    await submit(await planned());
    expect(saves).toHaveBeenCalledWith(expect.objectContaining({ p_id: "b1", p_revision: 1, p_items: [expect.objectContaining({ planned: 140 })] }));
    rerender(away());
    expect(ask()).toBeNull();
  });
});

describe("a financial document over a newer one", () => {
  const scope = { organizationId: "org", chapterId: "chapter" };
  it("keeps the newer status, and names the text both changed", async () => {
    let row = { id: "d1", revision: 3, kind: "financial_report", title: "May report", body: "Old", status: "published" };
    const saveDocument = vi.fn(async () => {});
    const finance = { load: async () => ({ organizationId: "org", chapterId: "chapter", canRecords: true, canDocuments: true, canPublish: true, canRoster: true, documents: [row], requests: [] }), members: async () => [], saveDocument };
    const node = <ChapterFinancePanel client={{ finance }} scope={scope} memberId="me" canAuthor />;
    const body = () => screen.queryByLabelText(fin("finance.body"));
    const open = async () => fireEvent.click(await screen.findByRole("button", { name: fin("finance.editDocument") }));
    const { rerender } = render(page(node));
    await open();
    type(body(), "We paid for the hall.");
    row = { ...row, revision: 4, status: "archived", body: "The hall was free." };
    rerender(away());
    rerender(page(node));
    await waitFor(() => expect(body()).toHaveValue("We paid for the hall."));
    expect(screen.getByLabelText(fin("finance.statusLabel"))).toHaveValue("archived");
    expect(screen.getByText(/Your version is still here/)).toHaveTextContent("It is now “The hall was free.”");
    expect(screen.getByText(/That change was kept\.$/)).toHaveTextContent(`“${fin("finance.statusLabel")}”`);
    await submit(body());
    expect(saveDocument.mock.calls[0][0]).toMatchObject({ id: "d1", body: "We paid for the hall.", status: "archived" });
  });
});
