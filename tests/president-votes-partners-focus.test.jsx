// UX-UG-PRESIDENT-VOTES-PARTNERS-AND-FOCUS-20261224: what a President
// was not told after a vote, an agreement or a shared document, and where
// focus went when the button they pressed was gone.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgreementRequestsPanel } from "../src/features/agreementRequests/AgreementRequestsPanel.jsx";
import { handshakeCounterparty } from "../src/lib/handshakeCounterparty.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CampaignsView } from "../src/views/CampaignsView.jsx";
import { VotingView } from "../src/views/VotingView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { afterRenderingUpdate, enableFocusFixup } from "./helpers/focusFixup.js";

const wrap = (ui, lang = "en") => render(<LanguageProvider lang={lang}>{ui}</LanguageProvider>);
const ballot = {
  id: "ballot-1", kind: "ballot", scope: "chapter", chapterId: "wor", titleEn: "Contract vote", titleEs: "Votación del contrato", bodyEn: "", bodyEs: "",
  closesAt: new Date(Date.now() + 86400000).toISOString(), quorumTarget: 2, state: "draft", active: false,
  options: [{ id: "yes", labelEn: "Yes", labelEs: "Sí", orderIndex: 1 }, { id: "no", labelEn: "No", labelEs: "No", orderIndex: 2 }],
};

afterEach(cleanup);

describe("a closed ballot says whether its quorum was reached", () => {
  it.each([
    ["en", 1, "Quorum not reached. Votes: 1. Needed: 2."], ["en", 5, "Quorum reached. Votes: 5. Needed: 2."],
    ["es", 1, "No se alcanzó el quórum. Votos: 1. Necesarios: 2."], ["es", 5, "Se alcanzó el quórum. Votos: 5. Necesarios: 2."],
  ])("%s, %i votes", async (lang, totalVotes, verdict) => {
    const closed = { ...ballot, state: "closed" };
    const client = { rpc: vi.fn(async () => ({ data: { totalVotes, quorumTarget: 2, options: [{ optionId: "yes", label: "Yes", labelEs: "Sí", votes: totalVotes }] }, error: null })) };
    wrap(<CampaignsView api={{ load: async () => ({ campaigns: [closed], canManageUnion: true }) }} engagementClient={client} />, lang);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "campaigns.viewResultsNamed", { title: lang === "es" ? closed.titleEs : closed.titleEn }) }));
    expect(await screen.findByText(verdict)).toBeInTheDocument();
  });

  it("says nothing about a quorum it could not read", async () => {
    const client = { rpc: vi.fn(async () => ({ data: { totalVotes: null, options: [{ optionId: "yes", label: "Yes", votes: 3 }] }, error: null })) };
    wrap(<CampaignsView api={{ load: async () => ({ campaigns: [{ ...ballot, state: "closed" }], canManageUnion: true }) }} engagementClient={client} />);
    fireEvent.click(await screen.findByRole("button", { name: "View results: Contract vote" }));
    expect(await screen.findByText("Yes")).toBeInTheDocument();
    expect(document.querySelector(".cam-quorum-verdict")).toBeNull();
  });
});

describe("publishing a ballot", () => {
  it.each(["en", "es"])("says so under the list's heading, drops Draft saved and moves focus there (%s)", async (lang) => {
    enableFocusFixup();
    const title = lang === "es" ? ballot.titleEs : ballot.titleEn;
    let state = "draft"; let release;
    const held = new Promise((resolve) => { release = resolve; });
    const api = {
      // The list's read after publishing answers after the window has closed, as it did live.
      load: vi.fn(async () => { if (state === "open") await held; return { campaigns: [{ ...ballot, state }], canManageUnion: true }; }),
      saveDraft: vi.fn(async () => {}), publish: vi.fn(async () => { state = "open"; }), close: vi.fn(), delete: vi.fn(),
    };
    wrap(<CampaignsView api={api} />, lang);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "campaigns.editNamed", { title }) }));
    fireEvent.click(screen.getByRole("button", { name: t(lang, "campaigns.saveDraft") }));
    expect(await screen.findByText(t(lang, "campaigns.saved"))).toBeInTheDocument();
    const publish = screen.getByRole("button", { name: t(lang, "campaigns.publishNamed", { title }) });
    publish.focus();
    fireEvent.click(publish);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: t(lang, "campaigns.confirm.publish.button") }));
    await waitFor(() => expect(api.publish).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => { release(); await afterRenderingUpdate(); });
    const said = await screen.findByText(t(lang, "campaigns.published"));
    expect(screen.queryByText(t(lang, "campaigns.saved"))).toBeNull();
    const registry = said.closest(".cam-registry");
    expect(registry).not.toBeNull();
    expect(said.compareDocumentPosition(registry.querySelector(".cam-list")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("heading", { name: t(lang, "campaigns.registry.heading") })).toHaveFocus());
    // A later window that is cancelled gives focus back to its own button, not
    // to the heading again.
    const close = screen.getByRole("button", { name: t(lang, "campaigns.closeNamed", { title }) });
    close.focus();
    fireEvent.click(close);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: t(lang, "campaigns.cancel") }));
    fireEvent.transitionEnd(document.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(async () => { await afterRenderingUpdate(); });
    expect(close).toHaveFocus();
    expect(api.close).not.toHaveBeenCalled();
  });

  it.each(["en", "es"])("asks for the quorum instead of starting at 1 (%s)", async (lang) => {
    wrap(<CampaignsView api={{ load: async () => ({ campaigns: [], canManageUnion: true }), saveDraft: vi.fn() }} />, lang);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "campaigns.new") }));
    const quorum = screen.getByLabelText(t(lang, "campaigns.quorum"));
    expect(quorum).toHaveValue(null);
    expect(quorum).toBeRequired();
    expect(quorum).toHaveAccessibleDescription(t(lang, "campaigns.quorumHelp"));
  });

  it.each(["en", "es"])("names Close voting by its own words (%s)", (lang) => {
    expect(t(lang, "campaigns.closeNamed", { title: "X" })).toContain(t(lang, "campaigns.close"));
  });
});

describe("the other side of an agreement", () => {
  const row = { title: "Data sharing", chapter_id: "ch-1", receiving_chapter_id: "ch-2", union_orgs: { name: "Local 200" }, requesting_chapter: { name: "Local 100" } };
  it("is the partner for the chapter that asked and the asking chapter for the one that received it", () => {
    expect(handshakeCounterparty(row, "ch-1")).toBe("Local 200");
    expect(handshakeCounterparty(row, "ch-2")).toBe("Local 100");
    expect(handshakeCounterparty({ ...row, requesting_chapter: null }, "ch-2")).toBe("Data sharing");
    expect(handshakeCounterparty({ ...row, receiving_chapter_id: null }, "ch-1")).toBe("Local 200");
  });
});

describe("sending an agreement request", () => {
  it.each(["en", "es"])("keeps the form, the confirmation and focus while the list is read again (%s)", async (lang) => {
    enableFocusFixup();
    let release; let reads = 0;
    const held = new Promise((resolve) => { release = resolve; });
    const answer = { canRequest: true, canDecide: false, requests: [] };
    const api = {
      list: vi.fn(async () => { reads += 1; if (reads > 1) await held; return answer; }),
      partners: vi.fn(async () => [{ id: "u-2", name: "Partner Local 22" }]), submit: vi.fn(async () => ({})), decide: vi.fn(),
    };
    wrap(<AgreementRequestsPanel api={api} mode="president" />, lang);
    await screen.findByRole("option", { name: /Partner Local 22/ });
    fireEvent.change(screen.getByLabelText(t(lang, "agreementRequests.partner")), { target: { value: "u-2" } });
    fireEvent.change(screen.getByLabelText(t(lang, "agreementRequests.requestTitle")), { target: { value: "Joint petition" } });
    fireEvent.change(screen.getByLabelText(t(lang, "agreementRequests.purpose")), { target: { value: "Share the text" } });
    const send = screen.getByRole("button", { name: t(lang, "agreementRequests.submit") });
    send.focus();
    fireEvent.click(send);
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    await act(async () => { await afterRenderingUpdate(); });
    expect(send).toBeInTheDocument();
    expect(send).toHaveFocus();
    expect(screen.getByText(t(lang, "agreementRequests.submitted"))).toBeInTheDocument();
    await act(async () => { release(); await afterRenderingUpdate(); });
    expect(send).toHaveFocus();
  });
});

describe("past votes", () => {
  it("lists the vote that ended last first, by when it really ended", () => {
    const closed = fallbackData.planItems.find((item) => item.kind === "ballot" && item.closed);
    const vote = (id, title, closesAt, endedAt) => ({ ...closed, id, title, closesAt, endedAt, languageSource: undefined });
    const planItems = [
      vote("old", "Oldest vote", "2026-10-01T12:00:00Z", "2026-10-01T12:00:00Z"),
      vote("early", "Closed early", "2026-12-30T12:00:00Z", "2026-11-01T12:00:00Z"),
      vote("new", "Newest vote", "2026-12-01T12:00:00Z", "2026-12-01T12:00:00Z"),
    ];
    const view = wrap(<VotingView data={{ ...fallbackData, planItems }} demo onPlanAction={vi.fn()} onMessageSteward={vi.fn()} onSuggestPoll={vi.fn()} />);
    fireEvent.click([...view.container.querySelectorAll(".voting-tab")][1]);
    const text = view.container.textContent;
    expect(text.indexOf("Newest vote")).toBeLessThan(text.indexOf("Closed early"));
    expect(text.indexOf("Closed early")).toBeLessThan(text.indexOf("Oldest vote"));
  });
});

