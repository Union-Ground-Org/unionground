// Tooling ledger 916. The President's and the Advisor's Leadership team ask
// for the open chapter's roster. A database without that read answers
// PGRST202 and the desk asks the older read, which answers the whole
// organization for an organization-level grant and only the grant's chapters
// otherwise. The sentence under the heading must then hold for either scope:
// never "in this chapter" alone, and never "your organization" (a chapter-only
// advisor's fallback lists one chapter). Mounted on the real loaders and views.
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { VpView } from "../src/views/VpView.jsx";
import { AdvisorView } from "../src/views/AdvisorView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadAdvisorDesk, loadVpOverview } from "../src/lib/memberApi.js";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

const copy = {
  en: {
    chapter: "Everyone holding a staff role in this campaign right now.",
    fallback: "The campaign roster isn’t available yet. This list may include staff from other campaigns.",
  },
  es: {
    chapter: "Quienes tienen un rol de personal en esta campaña ahora mismo.",
    fallback: "La lista de la campaña aún no está disponible. Esta lista puede incluir personal de otras campañas.",
  },
};

const missingArgument = { data: null, error: { code: "PGRST202", message: "Could not find the function public.get_staff_roster(p_chapter_only) in the schema cache" } };
const clone = (value) => JSON.parse(JSON.stringify(value));
const organizationRows = [
  { userId: "staff-a", fullName: "Taylor Morgan", initials: "TM", memberSince: 2019, roles: ["vp"] },
  { userId: "staff-b", fullName: "Robin Vale", initials: "RV", memberSince: 2021, roles: ["steward"] },
];
// What the older read gives a viewer whose grant is one chapter: that chapter's staff only.
const chapterRows = organizationRows.slice(0, 1);

function client(chapterAnswer, fallbackRows = organizationRows) {
  return {
    rpc: vi.fn(async (name, args) => {
      if (name === "get_vp_overview") return { data: clone(fallbackData.vpOverview.overview), error: null };
      if (name === "list_vp_case_reviews") return { data: [], error: null };
      if (name === "get_advisor_overview") return { data: clone(fallbackData.advisorDesk.overview), error: null };
      if (name === "get_workload_stats") return { data: clone(fallbackData.advisorDesk.workload), error: null };
      if (name === "get_staff_roster") return args ? chapterAnswer : { data: clone(fallbackRows), error: null };
      return { data: null, error: null };
    }),
  };
}

function mountVp(lang, rpcClient) {
  render(<LanguageProvider lang={lang}>
    <VpView data={{ member: { initials: "TM" }, roles: [] }} api={{ loadDesk: () => loadVpOverview(rpcClient), markReviewed: vi.fn() }} />
  </LanguageProvider>);
}

function mountAdvisor(lang, rpcClient) {
  render(<LanguageProvider lang={lang}>
    <AdvisorView data={{ member: { initials: "CL" }, roles: [] }} api={{ loadDesk: (options) => loadAdvisorDesk(rpcClient, options) }} />
  </LanguageProvider>);
}

describe.each(["en", "es"])("Leadership team scope sentence (%s)", (lang) => {
  const { chapter, fallback } = copy[lang];
  const desks = [["Campaign chair", mountVp], ["Advisor", mountAdvisor]];

  it.each(desks)("the %s desk calls an organization-wide fallback list a fallback, not this campaign's", async (_desk, mount) => {
    mount(lang, client(missingArgument, organizationRows));
    expect(await screen.findByText(fallback)).toBeVisible();
    expect(screen.queryByText(chapter)).toBeNull();
    expect(screen.getAllByText("Robin Vale").length).toBeGreaterThan(0);
  });

  it.each(desks)("the %s desk uses the same fallback words when the older read returns one chapter's staff", async (_desk, mount) => {
    mount(lang, client(missingArgument, chapterRows));
    expect(await screen.findByText(fallback)).toBeVisible();
    expect(screen.queryByText(chapter)).toBeNull();
    expect(screen.getAllByText("Taylor Morgan").length).toBeGreaterThan(0);
    expect(screen.queryByText("Robin Vale")).toBeNull();
    expect(screen.queryByText(/your organization|tu organización/)).toBeNull();
  });

  it.each(desks)("the %s desk keeps the chapter sentence for the chapter's own list", async (_desk, mount) => {
    mount(lang, client({ data: clone(chapterRows), error: null }));
    expect(await screen.findByText(chapter)).toBeVisible();
    expect(screen.queryByText(fallback)).toBeNull();
  });
});
