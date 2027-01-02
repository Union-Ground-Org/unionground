// REQ-UNIONGROUND-LANGUAGES-ARE-A-PAIR-NOT-A-LIST-20261122, web reads of
// localized records, slice 4 (Campaigns): a campaign's title and its result
// labels take the reader's language through the one shared rule
// (bilingualContent.js). English and Spanish read as before; a blank or
// whitespace-only Spanish title or label shows the English one.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { CampaignsView } from "../src/views/CampaignsView.jsx";

afterEach(cleanup);

const campaign = (titleEs) => ({
  id: "ballot-closed", kind: "ballot", scope: "chapter", chapterId: "wor",
  titleEn: "Contract vote", titleEs, bodyEn: "", bodyEs: "",
  closesAt: new Date(Date.now() - 86400000).toISOString(), quorumTarget: 125, state: "closed", active: false,
  options: [{ id: "yes", labelEn: "Yes", labelEs: "Sí", orderIndex: 1 }, { id: "no", labelEn: "No", labelEs: "No", orderIndex: 2 }],
});

function show(lang, titleEs, resultLabelEs) {
  const rpc = vi.fn(async () => ({ data: { options: [
    { optionId: "yes", label: "Approve", labelEs: resultLabelEs, votes: 29 },
    { optionId: "no", label: "Reject", labelEs: "Rechazar", votes: 18 },
  ] }, error: null }));
  const api = { load: async () => ({ campaigns: [campaign(titleEs)], canManageUnion: true }) };
  render(<LanguageProvider lang={lang}><WorkspacePages view="campaigns" location={window.location.href} hat="vp" menu={false}>
    <CampaignsView api={api} engagementClient={{ rpc }} />
  </WorkspacePages></LanguageProvider>);
  return rpc;
}

async function resultLabels(lang, title) {
  fireEvent.click(await screen.findByRole("button", { name: `${t(lang, "campaigns.filter.closed")} 1` }));
  const card = within(screen.getByRole("heading", { name: title }).closest("article"));
  fireEvent.click(card.getByRole("button", { name: t(lang, "campaigns.viewResultsNamed", { title }) }));
  const list = await card.findByLabelText(t(lang, "voting.resultsKicker"));
  return within(list).getAllByRole("term").map((node) => node.textContent);
}

describe("campaign titles and result labels", () => {
  it("reads English and Spanish as before", async () => {
    show("en", "Votación del contrato", "Aprobar");
    expect(await resultLabels("en", "Contract vote")).toEqual(["Approve", "Reject"]);
    cleanup();
    show("es", "Votación del contrato", "Aprobar");
    expect(await resultLabels("es", "Votación del contrato")).toEqual(["Aprobar", "Rechazar"]);
  });

  it("shows the English title and label to a Spanish reader when the Spanish is blank or spaces", async () => {
    for (const blank of ["", "   "]) {
      show("es", blank, blank);
      expect(await resultLabels("es", "Contract vote")).toEqual(["Approve", "Rechazar"]);
      cleanup();
    }
  });

  it("never shows Spanish to an English reader or to a reader of a language outside the list", async () => {
    for (const lang of ["en", "fr"]) {
      show(lang, "Votación del contrato", "Aprobar");
      expect(await screen.findByRole("heading", { name: "Contract vote" })).toBeInTheDocument();
      expect(screen.queryByText("Votación del contrato")).toBeNull();
      cleanup();
    }
  });
});

