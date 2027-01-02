import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PresidentChapterHistory } from "../src/components/PresidentChapterHistory.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { VpView } from "../src/views/VpView.jsx";

const member = { id: "president", organizationId: "org", chapterId: "a", initials: "CP" };
const entries = Array.from({ length: 7 }, (_, n) => ({ id: String(n), title: "Charter " + n, effective_on: "2020-02-01" }));
const clientFor = read => ({ rpc: vi.fn((name, args) => ({ abortSignal: signal => read(args, signal) })) });
const click = name => fireEvent.click(screen.getByRole("button", { name }));
afterEach(() => window.history.replaceState({}, "", "/"));

it("reads only the requested section of the President's page and pages back through its chapter", async () => {
  const client = clientFor(async ({ p_kind, p_offset }) => ({ data: p_kind === "leadership_term"
    ? [{ ...entries[0], title: "Treasurer", ended_on: "2022-12-31", detail: "First term", source_label: "Minutes" }]
    : entries.slice(p_offset) }));
  const api = { loadDesk: async () => ({ overview: { attentionTotal: 1 } }) };
  const navigate = vi.fn();
  const tree = () => <LanguageProvider lang="en">
    <WorkspacePages view="vp" hat="vp" location={window.location.href} navigate={navigate}>
      <VpView data={{ member }} api={api} directoryClient={client} />
    </WorkspacePages>
  </LanguageProvider>;
  window.history.replaceState({}, "", "/m/vp");
  const view = render(tree());
  const resources = await screen.findByRole("region", { name: "Union Ground resources" });
  fireEvent.click(within(resources).getByRole("link", { name: /Campaign library/ }));
  expect(navigate.mock.calls.at(-1).slice(0, 2)).toEqual(["hub", "/m/organize/library"]);
  expect(client.rpc).not.toHaveBeenCalled();
  const history = within(document.querySelector('[data-home-card="vp-home-pages"]')).getByRole("link", { name: /Campaign history/ });
  fireEvent.click(history);
  expect(navigate.mock.calls.at(-1).slice(0, 2)).toEqual(["vp", "/m/vp/history"]);
  window.history.replaceState({}, "", history.href);
  view.rerender(tree());
  expect(await screen.findByText("Charter 5")).toBeVisible();
  expect(screen.queryByText("Charter 6")).toBeNull();
  click("Older entries");
  expect(await screen.findByText("Charter 6")).toBeVisible();
  expect(client.rpc).toHaveBeenLastCalledWith("list_vp_chapter_history", {
    p_expected_organization: "org", p_expected_chapter: "a", p_kind: "milestone", p_offset: 6,
  });
  click("Newer entries");
  await screen.findByText("Charter 0");
  click("Officers over time");
  expect(await screen.findByText("First term")).toBeVisible();
  expect(screen.getByText("Source: Minutes")).toBeVisible();
  expect(screen.getByText(/Feb 1, 2020.*Dec 31, 2022/)).toBeVisible();

  // Leaving history for the sharing page must not keep the term or
  // the history controls mounted beside the agreement workflow.
  window.history.replaceState({}, "", "/m/vp/handshake-documents");
  view.rerender(tree());
  expect(document.querySelector("#vp-handshake-documents")).toBeTruthy();
  expect(screen.queryByText("First term")).toBeNull();
  expect(screen.queryByRole("button", { name: "Older entries" })).toBeNull();
  window.history.replaceState({}, "", "/m/vp/attention");
  view.rerender(tree());
  expect(screen.getByText("No issue is past its own date. Deadlines of single steps are not counted here yet.")).toBeVisible();
  expect(screen.queryByText("First term")).toBeNull();
});

it("distinguishes empty, refused and malformed reads in Spanish and retries the same category", async () => {
  const read = vi.fn().mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ error: { code: "42501" } })
    .mockResolvedValueOnce({ data: {} }).mockResolvedValue({ data: [{ id: "1", title: "Convenio" }] });
  const client = clientFor(read);
  render(<LanguageProvider lang="es"><PresidentChapterHistory client={client} member={member} /></LanguageProvider>);
  await screen.findByText(/No hay entradas publicadas/);
  click("Convenios");
  expect(await screen.findByRole("alert")).toHaveTextContent(/confirmar tu acceso/);
  click("Reintentar");
  expect(await screen.findByRole("alert")).toHaveTextContent(/No se cargó/);
  click("Reintentar");
  await screen.findByText("Convenio");
  expect(screen.getByText("Fecha sin registrar")).toBeVisible();
  expect(read.mock.calls.slice(1).every(([params]) => params.p_kind === "contract")).toBe(true);
});

it("discards an old chapter's pending decision when changing chapters", async () => {
  let finish;
  const client = clientFor(async ({ p_kind, p_expected_chapter }) => p_kind === "decision"
    ? new Promise(resolve => { finish = resolve; }) : { data: [{ id: "1", title: "Chapter " + p_expected_chapter }] });
  const retry = vi.fn();
  const tree = (chapterId, transition) => <LanguageProvider lang="en">
    <PresidentChapterHistory client={client} member={{ ...member, chapterId }} transition={transition} onRetryChapter={retry} />
  </LanguageProvider>;
  const view = render(tree("a"));
  await screen.findByText("Chapter a");
  click("Major outcomes");
  view.rerender(tree("a", "error"));
  click("Try again");
  expect(retry).toHaveBeenCalledOnce();
  view.rerender(tree("b"));
  await screen.findByText("Chapter b");
  await act(async () => finish({ data: [{ id: "1", title: "Old decision" }] }));
  expect(screen.queryByText("Old decision")).toBeNull();
});
