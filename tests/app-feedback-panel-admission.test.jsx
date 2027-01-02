import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { AppFeedbackPanel } from "../src/features/operations/AppFeedbackPanel.jsx";
vi.mock("../src/features/appFeedback/appFeedbackSender.js", () => ({
  webFeedbackRpc: (client, action, args) => client.rpc(action, args),
}));

const row = { id: "edbf6831-75c3-441b-8cc4-cf843681fd69", body: "Fictional feedback", screen: "Member voice", platform: "web", appVersion: "1", device: "Desktop", system: "Linux", browser: "Firefox", language: "en", role: "member", union: "Fictional Workers", demo: false, createdAt: "2026-12-10T20:00:00Z", readAt: null, replyName: null, replyEmail: null };
const ready = (hasOlder = false) => ({ data: { released: true, rows: [row], hasOlder } });
const view = client => <LanguageProvider lang="en"><AppFeedbackPanel client={client} /></LanguageProvider>;

it.each(["XX000", "42501", "PGRST202"])("keeps an initial %s failure invisible before release is confirmed", async code => {
  const client = { rpc: vi.fn(async () => ({ error: { code } })) };
  const mounted = render(view(client));
  await act(async () => {});
  expect(client.rpc).toHaveBeenCalledTimes(1);
  expect(mounted.container).toBeEmptyDOMElement();
});

it("keeps the admitted shell and refresh button mounted and focused through pending and failure", async () => {
  let finish;
  const client = { rpc: vi.fn().mockResolvedValueOnce(ready()).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })) };
  render(view(client));
  const newest = await screen.findByRole("button", { name: "Newest feedback" });
  const shell = newest.closest("article");
  newest.focus(); fireEvent.click(newest);
  expect(shell.isConnected).toBe(true);
  expect(document.querySelector("#admin-app-feedback")).toBe(shell);
  expect(newest).toHaveFocus();
  expect(shell).toHaveAttribute("aria-busy", "true");
  expect(screen.getByRole("status")).toHaveTextContent("Reading app feedback");
  await act(async () => finish({ error: { code: "XX000" } }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not read app feedback");
  expect(newest).toHaveFocus();
  expect(screen.queryByText(row.body)).toBeNull();
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
});

it("restores paging focus to a usable control when that page has no Older button", async () => {
  let finish;
  const client = { rpc: vi.fn().mockResolvedValueOnce(ready(true)).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })) };
  render(view(client));
  const older = await screen.findByRole("button", { name: "Older feedback" });
  const shell = older.closest("article");
  older.focus(); fireEvent.click(older);
  expect(shell.isConnected).toBe(true);
  expect(shell).toHaveFocus();
  await act(async () => finish(ready()));
  await waitFor(() => expect(screen.getByRole("button", { name: "Newest feedback" })).toHaveFocus());
});

it("does not carry release confirmation into a different client's failed initial read", async () => {
  const mounted = render(view({ rpc: vi.fn(async () => ready()) }));
  await screen.findByText(row.body);
  mounted.rerender(view({ rpc: vi.fn(async () => ({ error: { code: "XX000" } })) }));
  await act(async () => {});
  expect(mounted.container).toBeEmptyDOMElement();
});

it("keeps focus where a person moved it while paging was pending", async () => {
  let finish;
  const client = { rpc: vi.fn().mockResolvedValueOnce(ready(true)).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })) };
  render(<><button>Another tool</button>{view(client)}</>);
  const older = await screen.findByRole("button", { name: "Older feedback" });
  older.focus(); fireEvent.click(older);
  const other = screen.getByRole("button", { name: "Another tool" });
  other.focus();
  await act(async () => finish(ready()));
  expect(other).toHaveFocus();
});

it("revokes admission when the switch turns off and does not show a later failure", async () => {
  const client = { rpc: vi.fn().mockResolvedValueOnce(ready()).mockResolvedValueOnce({ data: { released: false } }) };
  const mounted = render(view(client));
  fireEvent.click(await screen.findByRole("button", { name: "Newest feedback" }));
  await waitFor(() => expect(mounted.container).toBeEmptyDOMElement());
});
