import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgreementRequestsPanel, refusalKey } from "../src/features/agreementRequests/AgreementRequestsPanel.jsx";
import { createAgreementRequestsApi } from "../src/features/agreementRequests/api.js";
import { createMemberSessionLoader } from "../src/lib/memberSessionLoader.js";
import { agreementRequestsCatalogue } from "../src/lib/i18n/agreementRequests.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

// REQ-UNIONGROUND-PRESIDENT-STARTS-INTER-LOCAL-AGREEMENT-REQUEST-20261218 (#14681).
const request = (overrides = {}) => ({
  id: "r1", chapterId: "ch-1", partnerOrgId: "u-2", partnerName: "Partner Local 22", title: "Staffing campaign",
  purpose: "Coordinate a joint staffing petition", dataScope: "docs_only", status: "pending", requestedAt: "2026-12-18T15:00:00Z",
  requestedByName: "Pat President", byYou: true, decidedAt: null, decidedByName: null, decisionNote: null, handshakeId: null, ...overrides,
});
const partners = [{ id: "u-2", name: "Partner Local 22", city: "Albany", state: "NY" }];
function fakeApi(overrides = {}) {
  return {
    list: vi.fn(async () => ({ canRequest: true, canDecide: false, requests: [request()] })),
    partners: vi.fn(async () => partners),
    submit: vi.fn(async () => request({ id: "r2" })),
    decide: vi.fn(async () => request({ status: "approved" })),
    ...overrides,
  };
}
const tr = (lang, key, vars) => t(lang, key, vars);
const renderPanel = (api, lang = "en", mode = "president") => render(<LanguageProvider lang={lang}><AgreementRequestsPanel api={api} mode={mode} /></LanguageProvider>);
async function fill(lang = "en") {
  await waitFor(() => expect(screen.getByRole("option", { name: /Partner Local 22/ })).toBeInTheDocument());
  fireEvent.change(screen.getByLabelText(tr(lang, "agreementRequests.partner")), { target: { value: "u-2" } });
  fireEvent.change(screen.getByLabelText(tr(lang, "agreementRequests.requestTitle")), { target: { value: "Joint petition" } });
  fireEvent.change(screen.getByLabelText(tr(lang, "agreementRequests.purpose")), { target: { value: "Share the petition text" } });
}
const send = (lang = "en") => fireEvent.click(screen.getByRole("button", { name: tr(lang, "agreementRequests.submit") }));

afterEach(() => cleanup());

describe("the agreement requests API", () => {
  it("calls the three routines and reads the verified partner locals once each", async () => {
    const rows = [{ chapter_id: "ch-9", ...partners[0] }, { chapter_id: "ch-8", ...partners[0] }, { chapter_id: "ch-7", id: null }];
    const client = { rpc: vi.fn(async (name) => name === "list_verified_partner_chapters"
      ? { data: rows, error: null }
      : { data: { canRequest: true, canDecide: "yes", requests: null }, error: null }) };
    const api = createAgreementRequestsApi(client);
    expect(await api.list()).toEqual({ canRequest: true, canDecide: false, requests: [], chapterId: null, limit: null });
    expect(client.rpc).toHaveBeenLastCalledWith("list_chapter_handshake_requests", {});
    expect(await api.partners()).toEqual(partners);
    expect(client.rpc).toHaveBeenCalledWith("list_verified_partner_chapters");
    await api.submit({ partnerOrgId: "u-2", title: " T ", purpose: " P ", dataScope: "docs_only", idempotencyKey: "k" });
    expect(client.rpc).toHaveBeenLastCalledWith("submit_chapter_handshake_request", { p_partner_org_id: "u-2", p_title: "T", p_purpose: "P", p_data_scope: "docs_only", p_idempotency_key: "k" });
    await api.decide("r1", "decline", "  Not now ");
    expect(client.rpc).toHaveBeenLastCalledWith("decide_chapter_handshake_request", { p_request_id: "r1", p_decision: "decline", p_note: "Not now" });
    await api.decide("r1", "approve", "");
    expect(client.rpc).toHaveBeenLastCalledWith("decide_chapter_handshake_request", { p_request_id: "r1", p_decision: "approve", p_note: null });
    expect(createAgreementRequestsApi(null)).toBeNull();
  });

  it("reads the list's chapter and limit, and leaves the caller's own bound local out of the partners (#14814 follow-up)", async () => {
    const own = { chapter_id: "ch-1", id: "u-own", name: "Our Local 412", city: "Boston", state: "MA" };
    const rows = [own, { chapter_id: "ch-9", ...partners[0] }];
    const client = { rpc: vi.fn(async (name) => name === "list_verified_partner_chapters"
      ? { data: rows, error: null }
      : { data: { canRequest: true, canDecide: false, requests: [], chapterId: "ch-1", limit: 100 }, error: null }) };
    const api = createAgreementRequestsApi(client);
    expect(await api.list()).toEqual({ canRequest: true, canDecide: false, requests: [], chapterId: "ch-1", limit: 100 });
    expect(await api.partners("ch-1")).toEqual(partners);
    expect((await api.partners()).map((org) => org.id)).toEqual(["u-own", "u-2"]);
  });

  it("reads the binding table when the partner function is not on the database yet", async () => {
    const rows = [{ chapter_id: "ch-9", union_orgs: partners[0] }, { chapter_id: "ch-7", union_orgs: null }];
    const query = { select: vi.fn(() => query), eq: vi.fn(() => query), limit: vi.fn(async () => ({ data: rows, error: null })) };
    const client = {
      rpc: vi.fn(async () => ({ data: null, error: { code: "PGRST202", message: "not found" } })),
      from: vi.fn(() => query),
    };
    const api = createAgreementRequestsApi(client);
    expect(await api.partners()).toEqual(partners);
    expect(client.from).toHaveBeenCalledWith("chapter_union_org_bindings");
    expect(query.eq).toHaveBeenCalledWith("status", "verified");
  });

  it("reaches chapter_union_org_bindings through createMemberSessionLoader when the partner function is missing on the hub route (#16292 step 1)", async () => {
    const queriedTables = [];
    const client = {
      from(table) {
        queriedTables.push(table);
        let query;
        query = new Proxy({}, {
          get(_target, key) {
            if (key === "then") {
              const answer = table === "member_profiles"
                ? { data: { id: "staff-1", full_name: "Pat Staff", chapter_id: "ch-1", language: "en" }, error: null }
                : table === "chapter_union_org_bindings"
                  ? { data: [{ chapter_id: "ch-9", union_orgs: { ...partners[0], affiliation: "Independent" } }], error: null }
                  : { data: [], error: null };
              return (resolve) => resolve(answer);
            }
            return () => query;
          },
        });
        return query;
      },
      rpc: vi.fn(async (name) => (name === "list_verified_partner_chapters"
        ? { data: null, error: { code: "PGRST202", message: "Could not find the function public.list_verified_partner_chapters" } }
        : { data: [], error: null })),
    };
    const loader = createMemberSessionLoader(client, { id: "staff-1" });
    try {
      const projection = await loader.loadRoute("hub");
      expect(queriedTables).toContain("chapter_union_org_bindings");
      expect(projection.product.partnerOrgs).toEqual([
        { id: "u-2", name: "Partner Local 22", city: "Albany", state: "NY", affiliation: "Independent" },
      ]);
      expect(loader.failuresForResources(["rpc:list_verified_partner_chapters", "table:chapter_union_org_bindings"])).toEqual([]);
      expect(loader.stateForRoute("hub").refreshError).toBe("");
    } finally {
      loader.dispose();
    }
  });

  it("keeps a refusal's code and words", async () => {
    const api = createAgreementRequestsApi({ rpc: vi.fn(async (name) => name === "list_verified_partner_chapters"
      ? { data: null, error: { code: "x", message: "denied" } }
      : { data: null, error: { code: "42501", message: "president role required", hint: null } }) });
    await expect(api.list()).rejects.toMatchObject({ code: "42501", message: "Agreement requests: president role required" });
    await expect(api.partners()).rejects.toMatchObject({ message: "Partner locals: denied" });
  });

  it("names every refusal and has every English key in Spanish", () => {
    expect(Object.keys(agreementRequestsCatalogue.es).sort()).toEqual(Object.keys(agreementRequestsCatalogue.en).sort());
    expect(refusalKey({ code: "42501", hint: "shared-demo-practice-only" }, new Map())).toBe("rpcError.sharedDemoPracticeOnly");
    expect(refusalKey({ message: "Submit agreement request: unknown" }, new Map())).toBeNull();
  });
});

describe("the President's agreement requests", () => {
  it.each(["en", "es"])("shows the request waiting for Admin and sends a new one to Admin (%s)", async (lang) => {
    const api = fakeApi();
    renderPanel(api, lang);
    expect(await screen.findByText("Staffing campaign")).toBeInTheDocument();
    expect(screen.getByText(tr(lang, "agreementRequests.status.pending"))).toBeInTheDocument();
    expect(screen.getByText(tr(lang, "agreementRequests.presidentSub"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: tr(lang, "agreementRequests.approve") })).toBeNull();
    await fill(lang);
    send(lang);
    await waitFor(() => expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({ partnerOrgId: "u-2", title: "Joint petition", purpose: "Share the petition text", dataScope: "docs_only", idempotencyKey: expect.any(String) })));
    expect(await screen.findByText(tr(lang, "agreementRequests.submitted"))).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText(tr(lang, "agreementRequests.requestTitle"))).toHaveValue("");
  });

  it("shows the Admin's decision and note", async () => {
    renderPanel(fakeApi({ list: vi.fn(async () => ({ canRequest: true, canDecide: false, requests: [request({ status: "declined", decidedAt: "2026-12-18T18:00:00Z", decidedByName: "Ada Admin", decisionNote: "Not this quarter" })] })) }));
    expect(await screen.findByText("Declined")).toBeInTheDocument();
    expect(screen.getByText(/Ada Admin decided on/)).toBeInTheDocument();
    expect(screen.getByText(/Not this quarter/)).toBeInTheDocument();
  });

  it("says what is missing, and keeps the draft with the same request on a failed send", async () => {
    const api = fakeApi({ submit: vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(request({ id: "r2" })) });
    renderPanel(api);
    await screen.findByText("Staffing campaign");
    send();
    expect(await screen.findByText("Choose a campaign and fill in the title and what the agreement is for.")).toBeInTheDocument();
    await fill();
    send();
    expect(await screen.findByText(/The request was not sent. What you wrote is kept here/)).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("Joint petition");
    send();
    await waitFor(() => expect(api.submit).toHaveBeenCalledTimes(2));
    expect(api.submit.mock.calls[1][0].idempotencyKey).toBe(api.submit.mock.calls[0][0].idempotencyKey);
  });

  it.each([
    ["president role required", "Only your campaign chair can request an agreement."],
    ["partner is not onboarded for two-sided requests", "That local is not ready for a two-sided agreement"],
  ])("says why a send was refused: %s", async (message, text) => {
    renderPanel(fakeApi({ submit: vi.fn().mockRejectedValue(Object.assign(new Error(`Submit agreement request: ${message}`), { code: "42501" })) }));
    await fill();
    send();
    expect(await screen.findByText(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("Joint petition");
  });

  it("says when no other local is ready, and when the list of locals failed", async () => {
    renderPanel(fakeApi({ partners: vi.fn(async () => []) }));
    expect(await screen.findByText(/No other campaign is ready/)).toBeInTheDocument();
    cleanup();
    renderPanel(fakeApi({ partners: vi.fn(async () => { throw new Error("offline"); }) }));
    expect(await screen.findByText("The list of other campaigns could not be loaded.")).toBeInTheDocument();
  });

  it("reads the list of locals again on Try again, for the caller's own campaign", async () => {
    const api = fakeApi({
      list: vi.fn(async () => ({ canRequest: true, canDecide: false, requests: [], chapterId: "ch-1", limit: 100 })),
      partners: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(partners),
    });
    renderPanel(api);
    const failed = await screen.findByText("The list of other campaigns could not be loaded.");
    fireEvent.click(within(failed.parentElement).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("option", { name: /Partner Local 22/ })).toBeInTheDocument();
    expect(screen.queryByText("The list of other campaigns could not be loaded.")).toBeNull();
    expect(api.partners).toHaveBeenCalledTimes(2);
    expect(api.partners).toHaveBeenLastCalledWith("ch-1");
  });

  it.each(["en", "es"])("says the list shows only the newest requests once it reaches its limit (%s)", async (lang) => {
    const many = Array.from({ length: 3 }, (_, index) => request({ id: `r${index}` }));
    renderPanel(fakeApi({ list: vi.fn(async () => ({ canRequest: true, canDecide: false, requests: many, chapterId: "ch-1", limit: 3 })) }), lang);
    expect(await screen.findByText(tr(lang, "agreementRequests.listLimit", { max: 3 }))).toBeInTheDocument();
    cleanup();
    renderPanel(fakeApi({ list: vi.fn(async () => ({ canRequest: true, canDecide: false, requests: many.slice(0, 2), chapterId: "ch-1", limit: 3 })) }), lang);
    await screen.findAllByText("Staffing campaign");
    expect(screen.queryByText(tr(lang, "agreementRequests.listLimit", { max: 3 }))).toBeNull();
  });

  it("names the send's staff refusal as the Admin's, from an approval on an older database", async () => {
    const staff = Object.assign(new Error("Decide agreement request: staff role required"), { code: "42501" });
    expect(refusalKey(staff, new Map([["staff role required", "agreementRequests.refusedAdmin"]]))).toBe("agreementRequests.refusedAdmin");
    renderPanel(fakeApi({
      list: vi.fn(async () => ({ canRequest: false, canDecide: true, requests: [request({ byYou: false })] })),
      decide: vi.fn(async () => { throw staff; }),
    }), "en", "admin");
    fireEvent.click(await screen.findByRole("button", { name: "Approve and send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only your campaign's Admin can approve or decline a request.");
  });

  it("says a failed read failed with Try again, and shows nothing to a reader who may neither request nor decide", async () => {
    const api = fakeApi({ list: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ canRequest: false, canDecide: false, requests: [] }) });
    const { container } = renderPanel(api);
    expect(await screen.findByText("The agreement requests could not be loaded.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    cleanup();
    expect(renderPanel(null).container).toBeEmptyDOMElement();
  });
});

describe("the Admin's agreement requests", () => {
  const adminApi = (overrides = {}) => fakeApi({ list: vi.fn(async () => ({ canRequest: false, canDecide: true, requests: [request({ byYou: false })] })), ...overrides });

  it.each(["en", "es"])("approves a request, which is then sent (%s)", async (lang) => {
    const api = adminApi();
    renderPanel(api, lang, "admin");
    expect(await screen.findByText(tr(lang, "agreementRequests.adminSub"))).toBeInTheDocument();
    expect(screen.getByText(/Pat President/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: tr(lang, "agreementRequests.submit") })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: tr(lang, "agreementRequests.approve") }));
    await waitFor(() => expect(api.decide).toHaveBeenCalledWith("r1", "approve", ""));
    expect(await screen.findByText(tr(lang, "agreementRequests.approved"))).toBeInTheDocument();
  });

  it("declines only with a note", async () => {
    const api = adminApi();
    renderPanel(api, "en", "admin");
    const decline = await screen.findByRole("button", { name: "Decline" });
    fireEvent.click(decline);
    expect(await screen.findByText("Write a note to your campaign chair before declining.")).toBeInTheDocument();
    expect(api.decide).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Note to your campaign chair"), { target: { value: "Not this quarter" } });
    fireEvent.click(decline);
    await waitFor(() => expect(api.decide).toHaveBeenCalledWith("r1", "decline", "Not this quarter"));
    expect(await screen.findByText("Declined. Your campaign chair can read your note.")).toBeInTheDocument();
  });

  it("says a request was already decided and reads the list again, and says a plain failure failed", async () => {
    const api = adminApi({ decide: vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("Decide agreement request: request already decided"), { code: "PT409" }))
      .mockRejectedValueOnce(new Error("offline")) });
    renderPanel(api, "en", "admin");
    fireEvent.click(await screen.findByRole("button", { name: "Approve and send" }));
    expect(await screen.findByText(/This request was already decided/)).toBeInTheDocument();
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "Approve and send" }));
    expect(await screen.findByText("The decision was not saved. Try again.")).toBeInTheDocument();
  });

  it("offers no decision on a request that is no longer pending", async () => {
    renderPanel(adminApi({ list: vi.fn(async () => ({ canRequest: false, canDecide: true, requests: [request({ status: "approved", byYou: false, requestedByName: null })] })) }), "en", "admin");
    const row = (await screen.findByText("Staffing campaign")).closest("li");
    expect(within(row).getByText("Approved and sent")).toBeInTheDocument();
    expect(within(row).getByText(/someone no longer in this campaign/)).toBeInTheDocument();
    expect(within(row).queryByRole("button")).toBeNull();
  });
});
