// BUG-UG-AUDIT-WEB-UNSTYLED-HTML-MODULES-20261207 (#12771): the
// seniority list and bids (Steward and Coordinator desks) and a member's
// seniority card (Settings) drew as browser HTML because no stylesheet covered
// their classes. These checks fail on the unstyled version: every class the two
// modules use has a rule, past bid rounds fold, all-empty columns are not
// drawn, and a long table scrolls inside a named region.
import { readFileSync } from "node:fs";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MySeniorityCard } from "../src/features/seniority/MySeniorityCard.jsx";
import { SeniorityPanel } from "../src/features/seniority/SeniorityPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

const NOW = Date.parse("2026-12-07T17:00:00Z");
const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = source("../src/features/seniority/seniority.css");

const bids = (count, awarded) => Array.from({ length: count }, (_, index) => ({
  id: `b${count}-${index}`, userId: `u${index}`, name: `Bidder ${index + 1}`, choice: `Run ${index + 1}`,
  award: awarded ? `Run ${index + 1}` : null, seniorityDate: "2010-01-01",
}));

function stewardApi() {
  return {
    list: vi.fn(async () => ({
      items: [
        { id: "e1", userId: "u1", name: "Ana Senior", position: 1, seniorityDate: "2008-01-15", classification: "Operator", tieBreakNote: null, question: null },
        { id: "e2", userId: "u2", name: "Ben Middle", position: 2, seniorityDate: "2012-06-29", classification: null, tieBreakNote: null, question: null },
      ],
      nextCursor: null,
      openQuestions: 0,
    })),
    searchMembers: vi.fn(async () => []),
    listArchived: vi.fn(async () => ({ items: [], nextCursor: null })),
    listBids: vi.fn(async () => ({ total: 2, nextOffset: null, windows: [
      { id: "w1", subject: "January shift bid", opensAt: "2026-12-01T12:00:00Z", closesAt: "2026-12-20T12:00:00Z", status: "open", bidCount: 2, bids: bids(2, false) },
      { id: "w2", subject: "November shift bid", opensAt: "2026-10-01T12:00:00Z", closesAt: "2026-10-10T12:00:00Z", status: "awarded", postedAt: "2026-10-12T15:00:00Z", bidCount: 40, bids: bids(40, true) },
    ] })),
  };
}

function memberApi() {
  return {
    mine: vi.fn(async () => ({ entries: [], bids: [], chapters: [{ chapterId: "c1", chapterName: "Kinsey Central" }] })),
    chapterList: vi.fn(async () => ({
      chapterId: "c1", nameStyle: "full", total: 2, me: { place: 2, tied: false, seniorityDate: "2012-06-29" },
      items: [
        { key: "k1", isMe: false, name: "Ana Senior", place: 1, tied: false, seniorityDate: "2008-01-15", classification: null },
        { key: "k2", isMe: true, name: "Dee Member", place: 2, tied: false, seniorityDate: "2012-06-29", classification: null },
      ],
      nextCursor: null,
    })),
    chapterBids: vi.fn(async () => ({ nameStyle: "full", resultsShown: "after_close", total: 1, nextOffset: null, windows: [
      { id: "r1", subject: "November shift bid", opensAt: "2026-10-01T12:00:00Z", closesAt: "2026-10-10T12:00:00Z", status: "awarded", postedAt: "2026-10-12T15:00:00Z", bidsVisible: true, bidCount: 2,
        mine: { choice: "Run 2", place: 2, tied: false, award: "Run 2", awardReason: null, choiceWentTo: [] },
        bids: [
          { key: "x1", isMe: false, name: "Ana Senior", place: 1, tied: false, choice: "Run 1", award: "Run 1", awardReason: null, postedAward: null, correctedAt: null, passedOver: 0 },
          { key: "x2", isMe: true, name: "Dee Member", place: 2, tied: false, choice: "Run 2", award: "Run 2", awardReason: null, postedAward: null, correctedAt: null, passedOver: 0 },
        ] },
    ] })),
  };
}

describe("the seniority modules are styled (#12771)", () => {
  it("has a rule for every seniority class the two modules draw, and both import the stylesheet", () => {
    for (const file of ["SeniorityPanel.jsx", "MySeniorityCard.jsx"]) {
      const jsx = source(`../src/features/seniority/${file}`);
      expect(jsx).toContain('import "./seniority.css";');
      const classes = new Set([...jsx.matchAll(/className=[{"`]([^}"`]*)/gu)]
        .flatMap(([, value]) => value.split(/[\s"'?:]+/u))
        .filter((name) => /^(seniority|my-seniority)[\w-]*$/u.test(name)));
      // Hooks the tests and the import status use, never drawn on their own.
      for (const hook of ["seniority-panel", "seniority-import", "seniority-bids", "seniority-archived", "seniority-scope", "my-seniority__failed"]) classes.delete(hook);
      const unstyled = [...classes].filter((name) => !new RegExp(`\\.${name}(?![\\w-])`, "u").test(css));
      expect(unstyled).toEqual([]);
    }
  });

  it("draws the steward panel as a casework card: a head, labelled 48px fields, a scrolling table, folded past rounds", async () => {
    render(<LanguageProvider lang="en"><SeniorityPanel api={stewardApi()} chapterId="c1" now={NOW} /></LanguageProvider>);
    const title = await screen.findByRole("heading", { name: t("en", "seniority.title"), level: 2 });
    expect(title.closest(".cwk-panel__head")).not.toBeNull();
    // The table scrolls inside a region named for the panel.
    const region = await screen.findByRole("region", { name: t("en", "seniority.tableRegion", { title: t("en", "seniority.title") }) });
    expect(region).toHaveClass("seniority-scroll");
    expect(within(region).getByRole("table")).toHaveClass("seniority-table");
    // No row has a tie-break note or a question, so neither column is drawn.
    const headers = within(region).getAllByRole("columnheader").map((cell) => cell.textContent);
    expect(headers).not.toContain(t("en", "seniority.colTieBreak"));
    expect(headers).not.toContain(t("en", "seniority.colQuestion"));
    // Every label sits with its control in one field.
    for (const label of document.querySelectorAll(".seniority-panel form label")) {
      expect(label.parentElement).toHaveClass("seniority-field");
    }
    // An open round shows its bids; an awarded one folds them behind a summary.
    const open = (await screen.findByRole("heading", { name: "January shift bid" })).closest("article");
    expect(open.querySelector("details")).toBeNull();
    expect(open.querySelectorAll("ol.seniority-rows > li")).toHaveLength(2);
    const past = screen.getByRole("heading", { name: "November shift bid" }).closest("article");
    const fold = past.querySelector("details.seniority-bid__fold");
    expect(fold).not.toBeNull();
    expect(fold.open).toBe(false);
    expect(fold.querySelector("summary")).toHaveTextContent(t("en", "seniority.bidRoundBids.other", { count: 40 }));
    expect(fold.querySelectorAll("ol.seniority-rows > li")).toHaveLength(40);
    // Buttons are the casework buttons, not full-width dialog pills.
    expect(document.querySelector(".seniority-panel .dialog-secondary, .seniority-panel .dialog-primary")).toBeNull();
  });

  it("keeps a member's own result in view and folds a posted round's table (es)", async () => {
    render(<LanguageProvider lang="es"><MySeniorityCard api={memberApi()} now={NOW} /></LanguageProvider>);
    const list = await screen.findByRole("region", { name: t("es", "seniority.tableRegion", { title: t("es", "seniority.boardListTitle") }) });
    expect(within(list).getByRole("table")).toHaveClass("seniority-table");
    const round = (await screen.findByRole("heading", { name: "November shift bid" })).closest("article");
    const fold = round.querySelector("details.my-seniority__fold");
    expect(fold.querySelector("summary")).toHaveTextContent(t("es", "seniority.bidRoundBids.other", { count: 2 }));
    // The member's outcome stays outside the fold.
    expect(round.querySelector(".my-seniority__mine").closest("details")).toBeNull();
    expect(within(fold).getByRole("region", { name: t("es", "seniority.tableRegion", { title: "November shift bid" }) })).toHaveClass("seniority-scroll");
  });
});
