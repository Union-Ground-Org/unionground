// REQ-UNIONGROUND-BID-RESULTS-AND-SENIORITY-LIST-OPEN-TO-MEMBERS-20261201 (#11243):
// a member saw only their own seniority date and their own bids, so a lost
// bid had no visible reason. These pin the member's view of the chapter list
// (their place, ties, the organization's name style), the bid rounds under
// the organization's timing, what happened to their own bid and why, and the
// steward's reason for an award that passes over a more senior bidder or
// corrects a posted round, in English and Spanish.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { awardNeedsReason, createSeniorityApi, passedOverBidders } from "../src/features/seniority/api.js";
import { SeniorityPanel } from "../src/features/seniority/SeniorityPanel.jsx";
import { BidRoundNoticeCard, MySeniorityCard } from "../src/features/seniority/MySeniorityCard.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { seniorityCatalogue } from "../src/lib/i18n/seniority.js";
import { settingsStrings as settingsEn } from "../src/lib/i18n/locales/en/settings.js";
import { settingsStrings as settingsEs } from "../src/lib/i18n/locales/es/settings.js";

const tEn = (key, vars) => t("en", key, vars);
const NOW = Date.parse("2026-12-01T17:00:00Z");

afterEach(cleanup);

const LIST = {
  chapterId: "c1", chapterName: "Kinsey Central", nameStyle: "full", total: 4,
  me: { place: 3, tied: true, seniorityDate: "2015-03-02", classification: "Operator" },
  items: [
    { key: "e1", isMe: false, name: "Ana Senior", place: 1, tied: false, seniorityDate: "2008-01-15", classification: "Operator" },
    { key: "e2", isMe: false, name: "Ben Middle", place: 2, tied: false, seniorityDate: "2012-06-29", classification: null },
    { key: "e3", isMe: true, name: "Dee Member", place: 3, tied: true, seniorityDate: "2015-03-02", classification: "Operator" },
    { key: "e4", isMe: false, name: "Eli Same", place: 3, tied: true, seniorityDate: "2015-03-02", classification: null },
  ],
  nextCursor: null,
};

const POSTED = {
  id: "w1", subject: "Night shift posts", opensAt: "2026-11-01T12:00:00Z", closesAt: "2026-11-10T12:00:00Z",
  status: "awarded", postedAt: "2026-11-12T15:00:00Z", bidsVisible: true, bidCount: 3,
  mine: {
    choice: "Post 3", place: 3, tied: true, award: null, awardReason: null, postedAward: null, correctedAt: null,
    choiceWentTo: [{ isMe: false, name: "Cy Junior", place: 9, tied: false, awardReason: "Ana and Dee lack the forklift certificate Post 3 requires." }],
  },
  bids: [
    { key: "b1", isMe: false, name: "Ana Senior", place: 1, tied: false, choice: "Post 1", award: "Post 1", awardReason: null, postedAward: "Post 1", correctedAt: null, passedOver: 0 },
    { key: "b2", isMe: true, name: "Dee Member", place: 3, tied: true, choice: "Post 3", award: null, awardReason: null, postedAward: null, correctedAt: null, passedOver: 0 },
    { key: "b3", isMe: false, name: "Cy Junior", place: 9, tied: false, choice: "Post 3", award: "Post 3", awardReason: "Ana and Dee lack the forklift certificate Post 3 requires.", postedAward: "Post 5", correctedAt: "2026-11-13T15:00:00Z", passedOver: 1 },
  ],
};
const OPEN = {
  id: "w2", subject: "Day posts", opensAt: "2026-11-28T12:00:00Z", closesAt: "2026-12-05T12:00:00Z",
  status: "open", postedAt: null, bidsVisible: false, bidCount: 4, mine: { choice: "Post 7", place: 3, tied: true, award: null, choiceWentTo: [] }, bids: [],
};

function memberApi(overrides = {}) {
  return {
    mine: vi.fn(async () => ({ entries: [], bids: [], chapters: [{ chapterId: "c1", chapterName: "Kinsey Central" }] })),
    chapterList: vi.fn(async () => LIST),
    chapterBids: vi.fn(async () => ({ nameStyle: "full", resultsShown: "after_close", total: 2, nextOffset: null, windows: [POSTED, OPEN] })),
    question: vi.fn(async () => ({ status: "open" })),
    ...overrides,
  };
}

describe("a member's view of the chapter list and bids", () => {

  it("focuses the worker's entry in the bidding chapter and never another chapter's form", async () => {
    const entries = ["c2", "c1"].map((chapterId) => ({ id: chapterId, chapterId, chapterName: chapterId, seniorityDate: "2015-03-02" }));
    const api = memberApi({ mine: async () => ({ entries, chapters: [{ chapterId: "c1", chapterName: "Kinsey Central" }] }) });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    const link = await screen.findByRole("link", { name: "Your seniority" });
    expect(link).toHaveAttribute("href", "/m/settings/profile");
    fireEvent.click(link);
    expect(document.activeElement).toContainElement(screen.getAllByRole("textbox")[1]);
    expect(document.activeElement).not.toContainElement(screen.getAllByRole("textbox")[0]);
  });

  it.each([{ ...POSTED.mine, award: "post 3" }, null])("omits lost-bid actions for a win or no bid", async (mine) => {
    const api = memberApi({ chapterBids: async () => ({ windows: [{ ...POSTED, mine }] }) });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    const result = (await screen.findByRole("heading", { name: POSTED.subject })).closest("article");
    expect(within(result).queryByRole("link")).toBeNull();
  });
  it("shows the list in order with the worker's own place and ties, and names as the organization chose", async () => {
    const api = memberApi();
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    expect(await screen.findByText(tEn("seniority.boardYouTied", { place: 3, total: 4 }))).toBeInTheDocument();
    const table = (await screen.findAllByRole("table"))[0];
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("cell")[1].textContent)).toEqual(["Ana Senior", "Ben Middle", "Dee Member (you)", "Eli Same"]);
    expect(rows[2]).toHaveAttribute("aria-current", "true");
    expect(within(rows[3]).getAllByRole("cell")[0]).toHaveTextContent(tEn("seniority.boardPlaceTied", { place: 3 }));
    expect(api.chapterList).toHaveBeenCalledWith("c1", null);
    // Tie-break notes and questions are never part of the member's view.
    expect(document.body.textContent).not.toMatch(/Badge|tie-break note/i);
  });

  it("hides the name column when the organization shows no names, keeping place and date", async () => {
    const api = memberApi({ chapterList: vi.fn(async () => ({ ...LIST, nameStyle: "none", items: LIST.items.map((row) => ({ ...row, name: row.isMe ? row.name : null })) })) });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    const table = (await screen.findAllByRole("table"))[0];
    expect(within(table).queryByRole("columnheader", { name: tEn("seniority.colName") })).toBeNull();
    expect(within(table).getAllByRole("row")[3]).toHaveTextContent(tEn("seniority.boardYouShort"));
  });

  it("says who was given the worker's choice, their place, and the steward's reason when they are lower on the list", async () => {
    render(<LanguageProvider lang="en"><MySeniorityCard api={memberApi()} now={NOW} /></LanguageProvider>);
    const round = (await screen.findByRole("heading", { name: "Night shift posts" })).closest("article");
    expect(within(round).getByText(tEn("seniority.boardYouBid", { choice: "Post 3" }))).toBeInTheDocument();
    expect(within(round).getByText(tEn("seniority.boardYouGotNothing"))).toBeInTheDocument();
    const outcome = within(round).getByText(/went to Cy Junior/);
    expect(outcome).toHaveTextContent(tEn("seniority.boardPlace", { place: 9 }));
    expect(outcome).toHaveTextContent(tEn("seniority.boardBelowYouReason", { reason: "Ana and Dee lack the forklift certificate Post 3 requires." }));
    // The posted award was corrected afterwards: what was posted shows too.
    expect(within(round).getByText(/Posted as: Post 5/)).toBeInTheDocument();
  });

  it("says a higher-placed member was given the choice, and that no reason is recorded when none was", async () => {
    const above = { ...POSTED, mine: { ...POSTED.mine, choiceWentTo: [{ isMe: false, name: "Ana Senior", place: 1, tied: false, awardReason: null }] } };
    const below = { ...POSTED, id: "w3", subject: "Weekend posts", mine: { ...POSTED.mine, choiceWentTo: [{ isMe: false, name: "Cy Junior", place: 9, tied: false, awardReason: null }] } };
    const api = memberApi({ chapterBids: vi.fn(async () => ({ nameStyle: "full", resultsShown: "after_close", total: 2, nextOffset: null, windows: [above, below] })) });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    const first = (await screen.findByRole("heading", { name: "Night shift posts" })).closest("article");
    expect(within(first).getByText(/went to Ana Senior/)).toHaveTextContent(tEn("seniority.boardAboveYou"));
    const second = screen.getByRole("heading", { name: "Weekend posts" }).closest("article");
    expect(within(second).getByText(/went to Cy Junior/)).toHaveTextContent(tEn("seniority.boardBelowYouNoReason"));
  });

  it("says a winner with the same date is a tie for the contract's rule, and makes no comparison when neither is listed", async () => {
    const tied = { ...POSTED, mine: { ...POSTED.mine, choiceWentTo: [{ isMe: false, name: "Eli Same", place: 3, tied: true, awardReason: null }] } };
    const unlisted = { ...POSTED, id: "w3", subject: "Weekend posts", mine: { ...POSTED.mine, place: null, tied: false, choiceWentTo: [{ isMe: false, name: "Off List", place: null, tied: false, awardReason: null }] } };
    const api = memberApi({ chapterBids: vi.fn(async () => ({ nameStyle: "full", resultsShown: "after_close", total: 2, nextOffset: null, windows: [tied, unlisted] })) });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    const first = (await screen.findByRole("heading", { name: "Night shift posts" })).closest("article");
    expect(within(first).getByText(/went to Eli Same/)).toHaveTextContent(tEn("seniority.boardTiedWithYou"));
    const second = screen.getByRole("heading", { name: "Weekend posts" }).closest("article");
    const line = within(second).getByText(/went to Off List/);
    for (const key of ["seniority.boardAboveYou", "seniority.boardBelowYouNoReason", "seniority.boardTiedWithYou"]) expect(line).not.toHaveTextContent(tEn(key));
  });

  it("says how many more members were given the choice than are named, and whether all of them rank higher", async () => {
    // One named winner (Cy, below Dee); three more, all strictly above in the first round, not all in the second (ties).
    const above = { ...POSTED, mine: { ...POSTED.mine, choiceWentToCount: 4, choiceWentToAboveCount: 3 } };
    const mixed = { ...POSTED, id: "w3", subject: "Weekend posts", mine: { ...POSTED.mine, choiceWentToCount: 4, choiceWentToAboveCount: 1 } };
    const api = memberApi({ chapterBids: vi.fn(async () => ({ nameStyle: "full", resultsShown: "after_close", total: 2, nextOffset: null, windows: [above, mixed] })) });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    const first = (await screen.findByRole("heading", { name: "Night shift posts" })).closest("article");
    expect(within(first).getByText(tEn("seniority.boardChoiceWentToMoreAbove.other", { count: 3, choice: "Post 3" }))).toBeInTheDocument();
    const second = screen.getByRole("heading", { name: "Weekend posts" }).closest("article");
    expect(within(second).getByText(tEn("seniority.boardChoiceWentToMore.other", { count: 3, choice: "Post 3" }))).toBeInTheDocument();
  });

  it("keeps other members' bids hidden until the timing the organization chose, and says when they show", async () => {
    render(<LanguageProvider lang="en"><MySeniorityCard api={memberApi()} now={NOW} /></LanguageProvider>);
    const round = (await screen.findByRole("heading", { name: "Day posts" })).closest("article");
    expect(within(round).getByText(tEn("seniority.boardBidsAfterClose"))).toBeInTheDocument();
    expect(within(round).getByText(tEn("seniority.boardNotPostedYet"))).toBeInTheDocument();
    expect(within(round).queryByRole("table")).toBeNull();
  });

  it("shows every posted bid in seniority order with its award, reason and pass-over note", async () => {
    render(<LanguageProvider lang="en"><MySeniorityCard api={memberApi()} now={NOW} /></LanguageProvider>);
    const round = (await screen.findByRole("heading", { name: "Night shift posts" })).closest("article");
    const rows = within(within(round).getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getAllByRole("cell")[1].textContent)).toEqual(["Ana Senior", "Dee Member (you)", "Cy Junior"]);
    expect(rows[1]).toHaveTextContent(tEn("seniority.boardNoAward"));
    expect(rows[2]).toHaveTextContent(tEn("seniority.boardReason", { reason: "Ana and Dee lack the forklift certificate Post 3 requires." }));
  });

  it("reads a large round's bids past the first page in the same order", async () => {
    const big = { ...POSTED, bidCount: 4 };
    const extra = { key: "b4", isMe: false, name: "Gil Later", place: 12, tied: false, choice: "Post 8", award: "Post 8", awardReason: null, postedAward: "Post 8", correctedAt: null, passedOver: 0 };
    const chapterBidPage = vi.fn(async () => ({ windowId: "w1", total: 4, nextOffset: null, bids: [extra] }));
    const api = memberApi({ chapterBids: vi.fn(async () => ({ nameStyle: "full", resultsShown: "after_close", total: 1, nextOffset: null, windows: [big] })), chapterBidPage });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    const round = (await screen.findByRole("heading", { name: "Night shift posts" })).closest("article");
    expect(within(round).getByText(tEn("seniority.bidsShown", { shown: 3, count: 4 }))).toBeInTheDocument();
    fireEvent.click(within(round).getByRole("button", { name: tEn("seniority.bidsMore") }));
    await waitFor(() => expect(within(round).getAllByRole("row")).toHaveLength(5));
    expect(chapterBidPage).toHaveBeenCalledWith("w1", 3, 100);
    expect(within(round).queryByRole("button", { name: tEn("seniority.bidsMore") })).toBeNull();
  });

  it("keeps bids from a campaign the worker has left beside the open boards", async () => {
    const api = memberApi({ mine: vi.fn(async () => ({ entries: [], chapters: [{ chapterId: "c1", chapterName: "Kinsey Central" }],
      bids: [{ id: "x1", chapterId: "c1", subject: "Night shift posts", choice: "Post 3", award: null },
        { id: "x2", chapterId: "c-old", subject: "Old yard posts", choice: "Post 2", award: "Post 2" }] })) });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    expect(await screen.findByText(new RegExp(tEn("seniority.myBid", { subject: "Old yard posts", choice: "Post 2" })))).toBeInTheDocument();
    expect(screen.queryByText(tEn("seniority.myBid", { subject: "Night shift posts", choice: "Post 3" }))).toBeNull();
  });

  it("says a failed read of the list or the bids failed, and tries again", async () => {
    let fail = true;
    const api = memberApi({ chapterList: vi.fn(async () => { if (fail) throw new Error("offline"); return LIST; }) });
    render(<LanguageProvider lang="en"><MySeniorityCard api={api} now={NOW} /></LanguageProvider>);
    expect(await screen.findByText(tEn("seniority.boardListFailed"))).toBeInTheDocument();
    fail = false;
    fireEvent.click(within(screen.getByText(tEn("seniority.boardListFailed")).closest("[role=alert]")).getByRole("button"));
    expect(await screen.findByText(tEn("seniority.boardYouTied", { place: 3, total: 4 }))).toBeInTheDocument();
  });

  it("reads the worker routines by name", async () => {
    const client = { rpc: vi.fn(async () => ({ data: {}, error: null })) };
    const api = createSeniorityApi(client);
    await api.chapterList("c1", { afterDate: "2012-06-29", afterId: "e2" });
    expect(client.rpc).toHaveBeenLastCalledWith("list_member_chapter_seniority", { p_chapter_id: "c1", p_after_date: "2012-06-29", p_after_id: "e2", p_limit: 100 });
    await api.chapterBids("c1", 10);
    expect(client.rpc).toHaveBeenLastCalledWith("list_member_chapter_bid_windows", { p_chapter_id: "c1", p_limit: 10, p_offset: 10 });
    await api.chapterBidPage("w1", 500);
    expect(client.rpc).toHaveBeenLastCalledWith("list_member_chapter_bid_window_bids", { p_window_id: "w1", p_offset: 500, p_limit: 100 });
    await api.award("b1", "Post 3", "  Certificate required  ");
    expect(client.rpc).toHaveBeenLastCalledWith("award_chapter_bid", { p_bid_id: "b1", p_award: "Post 3", p_reason: "Certificate required" });
  });
});

const STAFF_WINDOWS = (status) => ({
  total: 1, nextOffset: null,
  windows: [{ id: "w1", subject: "Night shift posts", opensAt: "2026-11-01T12:00:00Z", closesAt: "2026-11-10T12:00:00Z", status,
    postedAt: status === "awarded" ? "2026-11-12T15:00:00Z" : null, bidCount: 2,
    bids: [
      { id: "b1", userId: "u1", name: "Ana Senior", choice: "Post 3", award: null, seniorityDate: "2008-01-15", passedOver: 0 },
      { id: "b2", userId: "u2", name: "Cy Junior", choice: "Post 3", award: status === "awarded" ? "Post 3" : null, seniorityDate: "2019-04-01",
        awardReason: status === "awarded" ? "Certificate required" : null, passedOver: status === "awarded" ? 1 : 0 },
    ] }],
});

function staffApi(status, overrides = {}) {
  return {
    list: vi.fn(async () => ({ items: [], nextCursor: null, openQuestions: 0 })),
    searchMembers: vi.fn(async () => []),
    listBids: vi.fn(async () => STAFF_WINDOWS(status)),
    deadlines: vi.fn(async () => []),
    award: vi.fn(async () => ({ id: "b2" })),
    saveWindow: vi.fn(async () => ({ id: "w1" })),
    ...overrides,
  };
}

describe("a steward's award reason", () => {
  it("asks for a reason before awarding a junior bidder a choice a more senior bidder asked for, and sends it", async () => {
    const api = staffApi("open");
    render(<LanguageProvider lang="en"><SeniorityPanel api={api} chapterId="c1" now={NOW} /></LanguageProvider>);
    const award = await screen.findByLabelText(tEn("seniority.awardLabel", { name: "Cy Junior" }));
    expect(screen.queryByLabelText(tEn("seniority.awardReasonLabel"))).toBeNull();
    fireEvent.change(award, { target: { value: "post 3" } });
    expect(screen.getByText(tEn("seniority.awardPassesOver", { names: "Ana Senior" }))).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(tEn("seniority.awardReasonLabel")), { target: { value: "Certificate required" } });
    fireEvent.click(within(award.closest("form")).getByRole("button", { name: tEn("seniority.awardSave") }));
    await waitFor(() => expect(api.award).toHaveBeenCalledWith("b2", "post 3", "Certificate required"));
  });

  it("opens the reason field and says why when the server asks for one", async () => {
    const api = staffApi("open", { award: vi.fn(async () => { throw Object.assign(new Error("reason"), { code: "22023", details: "bid_award_reason_required" }); }) });
    render(<LanguageProvider lang="en"><SeniorityPanel api={api} chapterId="c1" now={NOW} /></LanguageProvider>);
    const award = await screen.findByLabelText(tEn("seniority.awardLabel", { name: "Ana Senior" }));
    fireEvent.change(award, { target: { value: "Post 9" } });
    fireEvent.click(within(award.closest("form")).getByRole("button", { name: tEn("seniority.awardSave") }));
    expect(await within(award.closest("form")).findByRole("alert")).toHaveTextContent(tEn("seniority.awardReasonNeeded"));
    expect(within(award.closest("form")).getByLabelText(tEn("seniority.awardReasonLabel"))).toHaveValue("");
  });

  it("says why posting was refused when an award passes over a senior bidder with no reason", async () => {
    const api = staffApi("open", { saveWindow: vi.fn(async () => { throw Object.assign(new Error("refused"), { code: "22023", details: "bid_window_unexplained_pass_over" }); }) });
    render(<LanguageProvider lang="en"><SeniorityPanel api={api} chapterId="c1" now={NOW} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: tEn("seniority.bidMarkAwarded") }));
    expect(await screen.findByText(tEn("seniority.bidPostUnexplained"))).toBeInTheDocument();
  });

  it("says a correction would leave another award unexplained", async () => {
    const api = staffApi("awarded", { award: vi.fn(async () => { throw Object.assign(new Error("refused"), { code: "22023", details: "bid_award_creates_unexplained_pass_over" }); }) });
    render(<LanguageProvider lang="en"><SeniorityPanel api={api} chapterId="c1" now={NOW} /></LanguageProvider>);
    const award = await screen.findByLabelText(tEn("seniority.awardLabel", { name: "Ana Senior" }));
    fireEvent.change(award, { target: { value: "Post 3" } });
    fireEvent.change(within(award.closest("form")).getByLabelText(tEn("seniority.awardCorrectionReasonLabel")), { target: { value: "Swap" } });
    fireEvent.click(within(award.closest("form")).getByRole("button", { name: tEn("seniority.awardSave") }));
    expect(await within(award.closest("form")).findByRole("alert")).toHaveTextContent(tEn("seniority.awardCreatesUnexplained"));
  });

  it("treats a change to a posted round as a correction with a reason, and offers no reopen or cancel", async () => {
    const api = staffApi("awarded");
    render(<LanguageProvider lang="en"><SeniorityPanel api={api} chapterId="c1" now={NOW} /></LanguageProvider>);
    expect(await screen.findByText(/Results posted/)).toHaveTextContent(tEn("seniority.bidPostedRule"));
    expect(screen.getByText(tEn("seniority.awardReasonShown", { reason: "Certificate required" }))).toBeInTheDocument();
    const corrections = screen.getAllByLabelText(tEn("seniority.awardCorrectionReasonLabel"));
    expect(corrections).toHaveLength(2);
    // A correction needs its own reason: the reason given for the posted award is not reused.
    expect(corrections[1]).toHaveValue("");
    const cyAward = screen.getByLabelText(tEn("seniority.awardLabel", { name: "Cy Junior" }));
    fireEvent.change(cyAward, { target: { value: "Post 6" } });
    fireEvent.change(corrections[1], { target: { value: "Post 3 closed after posting." } });
    fireEvent.click(within(cyAward.closest("form")).getByRole("button", { name: tEn("seniority.awardSave") }));
    await waitFor(() => expect(api.award).toHaveBeenCalledWith("b2", "Post 6", "Post 3 closed after posting."));
    expect(screen.queryByRole("button", { name: tEn("seniority.bidMarkAwarded") })).toBeNull();
    expect(screen.queryByRole("button", { name: tEn("seniority.bidCancel") })).toBeNull();
  });
});

describe("the reason rule's helpers", () => {
  const bids = [
    { id: "a", seniorityDate: "2008-01-15", choice: "Post 3", award: null },
    { id: "b", seniorityDate: "2015-03-02", choice: "Post 3", award: null },
    { id: "c", seniorityDate: "2015-03-02", choice: "Post 3", award: null },
    { id: "d", seniorityDate: null, choice: "Post 3", award: null },
    { id: "e", seniorityDate: "2001-01-01", choice: "Post 3", award: "Post 3" },
  ];
  it("counts only strictly more senior bidders who asked for the award and did not get it; a tie never counts", () => {
    expect(passedOverBidders(bids, bids[2], "post 3").map((bid) => bid.id)).toEqual(["a"]);
    expect(passedOverBidders(bids, bids[3], "Post 3").map((bid) => bid.id)).toEqual(["a", "b", "c"]);
    expect(passedOverBidders(bids, bids[0], "Post 3")).toEqual([]);
    expect(passedOverBidders(bids, bids[3], "")).toEqual([]);
  });
  it("recognizes the two refusals that ask for a reason", () => {
    expect(awardNeedsReason({ details: "bid_award_reason_required" })).toBe(true);
    expect(awardNeedsReason({ details: "bid_award_correction_reason_required" })).toBe(true);
    expect(awardNeedsReason({ details: "bid_window_closed" })).toBe(false);
  });
});

describe("copy", () => {
  it("has every new string in English and Spanish, and the two settings with their options", () => {
    const keys = Object.keys(seniorityCatalogue.en).filter((key) => key.startsWith("seniority.board") || key.startsWith("seniority.award") || key.startsWith("seniority.bidPosted"));
    expect(keys.length).toBeGreaterThan(40);
    for (const key of keys) expect(seniorityCatalogue.es[key], key).toEqual(expect.any(String));
    for (const strings of [settingsEn, settingsEs]) {
      for (const option of ["full", "last_name", "initials", "none"]) expect(strings[`settings.def.limits.casework.seniority_member_names.option.${option}`]).toEqual(expect.any(String));
      for (const option of ["after_close", "while_open"]) expect(strings[`settings.def.limits.casework.bid_results_shown.option.${option}`]).toEqual(expect.any(String));
    }
    expect(seniorityCatalogue.en["seniority.myRule"]).not.toMatch(/Only you and your campaign's stewards and coordinators see your entry/);
  });

  it("renders the worker's place in Spanish", async () => {
    render(<LanguageProvider lang="es"><MySeniorityCard api={memberApi()} now={NOW} /></LanguageProvider>);
    expect(await screen.findByText(seniorityCatalogue.es["seniority.boardYouTied"].replace("{place}", "3").replace("{total}", "4"))).toBeInTheDocument();
  });
});
