import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PresidentInvitations } from "../src/components/PresidentInvitations.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadMemberInvitations } from "../src/lib/memberApi.js";
import { invitationPersonRows } from "../src/lib/invitationGroups.js";
import { chain, invite, north, south } from "./helpers/invitationExpansion.js";

afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });
const older = () => screen.getByRole("button", { name: "Load older invitations" });
const pick = (id) => fireEvent.change(screen.getByLabelText("Campaign"), { target: { value: id } });
const card = (id) => screen.getByText("Person " + id).closest(".xus-row");
async function desk(rows = chain()) {
  const state = { rows, chapters: [north, south], requests: [], wait: null };
  const client = { rpc: async (name, args) => {
    if (name === "get_group_time_zones") return { data: { released: false } };
    expect(name).toBe("get_member_invitations");
    state.requests.push(args.p_limit);
    const seen = new Map();
    const items = state.rows.filter(item => {
      const count = (seen.get(item.chapterId) ?? 0) + 1;
      seen.set(item.chapterId, count);
      return count <= args.p_limit || ["pending", "delivery_failed", "accepting"].includes(item.status);
    });
    const result = { data: { chapter: north, chapters: state.chapters, items } };
    if (state.wait) await state.wait;
    return result;
  }};
  const api = { load: options => loadMemberInvitations(client, "en", options),
    resendInvitation: vi.fn(), revokeInvitation: vi.fn() };
  const location = "/m/vp/invitations";
  window.history.replaceState({}, "", location);
  render(<LanguageProvider lang="en"><WorkspacePages view="vp" hat="vp" location={location} navigate={vi.fn()} menu={false}>
    <PresidentInvitations api={api} />
  </WorkspacePages></LanguageProvider>);
  await waitFor(() => expect(document.querySelector(".xus-row")).toBeVisible());
  return { state, api };
}

it("merges the bridge on expansion, drops a stale confirmation and acts on the current id", async () => {
  const { state, api } = await desk();
  const details = card("current").querySelector("details");
  details.open = true;
  expect(details.querySelectorAll("li")).toHaveLength(1);
  fireEvent.click(within(card("old")).getByText("Revoke invitation"));
  expect(card("old").querySelector(".xus-confirm")).toBeVisible();
  await act(async () => fireEvent.click(older()));
  expect(state.requests).toEqual([50, 100]);
  expect(document.querySelectorAll(".xus-confirm")).toHaveLength(0);
  expect(screen.queryByText("Person old")).toBeNull();
  expect(details.open).toBe(true);
  expect([...details.querySelectorAll("li small:first-child")].map(n => n.textContent)).toEqual([
    " NEW@EXAMPLE.TEST ", "middle@example.test", "original@example.test",
  ]);
  expect(details.querySelector("button")).toBeNull();
  expect(screen.getAllByText("Resend")).toHaveLength(1);
  await act(async () => fireEvent.click(within(card("current")).getByText("Resend")));
  expect(api.resendInvitation).toHaveBeenCalledExactlyOnceWith("current");
  expect(state.requests).toEqual([50, 100, 100]);
});

it("keeps the chapter picked during expansion, never the prior open history", async () => {
  const { state } = await desk();
  card("current").querySelector("details").open = true;
  const gate = Promise.withResolvers();
  state.wait = gate.promise;
  fireEvent.click(older());
  pick(south.id);
  await act(async () => gate.resolve());
  expect(card("foreign")).toBeVisible();
  expect(document.querySelector("details")).toBeNull();
  expect(screen.queryByText("Person current")).toBeNull();
  pick(north.id);
  expect(card("current").querySelector("details").open).toBe(false);
});

it("keeps stable reader order for unlinked ties but puts a tied replacement before its predecessor", async () => {
  const prior = invite("a", "expired", 1);
  const current = invite("b", "accepted", 1, "changed", "a");
  const separate = invite("c", "accepted", 1);
  expect(invitationPersonRows([prior, current, invite("d", "revoked", 1, "last", "b")])[0].earlierInvitations.map(row => row.id)).toEqual(["b", "a"]);
  expect(invitationPersonRows([{ ...prior, normalizedEmail: current.normalizedEmail }, { ...current, replacesId: null }])[0].id).toBe("a");
  await desk([prior, current, separate]);
  expect(card("b").querySelector("[data-status]")).toHaveAttribute("data-status", "accepted");
  expect(screen.queryByText("Resend")).toBeNull();
});

it("retires the predecessor when the equal-time successor arrives at rank 51", async () => {
  const filler = Array.from({ length: 49 }, (_, i) => invite("f" + i, "accepted", i, "filler"));
  const { state } = await desk([...filler, invite("a", "expired", 50), invite("b", "accepted", 50, "other", "a")]);
  expect(within(card("a")).getByText("Send a new invitation")).toBeVisible();
  await act(async () => fireEvent.click(older()));
  expect(state.requests).toEqual([50, 100]);
  expect(card("b").querySelector("[data-status]")).toHaveAttribute("data-status", "accepted");
  expect(screen.queryByText("Send a new invitation")).toBeNull();
});

it("replaces an open page and its lead without moving disclosure or actions to the new head", async () => {
  const { state } = await desk();
  const previous = card("current").querySelector("details");
  previous.open = true;
  state.rows = [invite("replacement", "accepted", 0, "last", "current"), ...chain()];
  await act(async () => fireEvent.click(older()));
  expect(previous.isConnected).toBe(false);
  expect(card("replacement").querySelector("details").open).toBe(false);
  expect(card("replacement").querySelectorAll("details li")).toHaveLength(4);
  expect(document.querySelector(".xus-rowact")).toBeNull();
});

it("does not revive a chapter pick dropped by the larger read", async () => {
  const { state } = await desk();
  const gate = Promise.withResolvers();
  state.wait = gate.promise;
  state.chapters = [north];
  state.rows = chain().filter(row => row.chapterId === north.id);
  fireEvent.click(older());
  pick(south.id);
  await act(async () => gate.resolve());
  expect(card("current")).toBeVisible();
  expect(screen.queryByText("Person foreign")).toBeNull();
  state.rows = chain();
  state.chapters = [north,south];
  await act(async () => fireEvent.click(within(card("current")).getByText("Resend")));
  expect(screen.getByLabelText("Campaign")).toHaveValue(north.id);
  expect(screen.queryByText("Person foreign")).toBeNull();
});
