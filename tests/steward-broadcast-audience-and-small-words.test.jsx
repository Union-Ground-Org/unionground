import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BroadcastPublishConfirm } from "../src/components/BroadcastPublishConfirm.jsx";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { StewardView } from "../src/views/StewardView.jsx";

// #15903: a broadcast says who it reaches, the hub leads to the caseload, and
// the small faults the Steward met across the desk.

afterEach(() => { window.history.replaceState({}, "", "/"); });
const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

describe("who a broadcast reaches", () => {
  const openDesk = (loadAudiences, lang) => wrap(<StewardView data={{ member: { chapterName: "Alder Falls" } }} onNotice={vi.fn()} api={{
    loadDesk: vi.fn().mockResolvedValue({ caseload: [], queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [], kpis: { openRequests: 0, membersCovered: 12, awaitingReply: 0, broadcasts30d: 0 } }),
    triage: vi.fn(), publish: vi.fn(), loadAudiences,
  }} />, lang);
  const unit = (name) => ({ kind: "unit", name, value: `unit:${name}` });

  it.each([
    ["the whole campaign", [{ kind: "chapter", name: "" }, unit("Nights")], "It reaches every worker of Alder Falls."],
    ["one unit", [unit("Night shift")], "It reaches the workers of one unit: Night shift."],
    ["several units", [unit("Nights"), unit("Laundry")], "You post to more than one group (Nights, Laundry), and this page cannot choose between them. Post it from Announcements in Messages."],
    ["nobody", [], "Your access does not let you post a broadcast in this campaign."],
  ])("names %s", async (_name, choices, words) => {
    openDesk(vi.fn().mockResolvedValue(choices));
    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.queryByText(/Inbox/)).toBeNull();
  });

  it("says when it could not check, and tries again", async () => {
    openDesk(vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([unit("Turno de noche")]), "es");
    const said = await screen.findByText(/No se pudo comprobar a quién llega tu comunicado\./);
    fireEvent.click(within(said).getByRole("button"));
    expect(await screen.findByText("Llega a los trabajadores de una unidad: Turno de noche.")).toBeVisible();
  });

  it("repeats it before publishing", () => {
    wrap(<BroadcastPublishConfirm title="Update" locale="en" audience="It reaches every worker of Alder Falls." onPublish={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("It reaches every worker of Alder Falls.");
  });
});

it("the Casework hub leads to the caseload", async () => {
  wrap(<CaseworkHubPanel chapterId="ch-1" viewerId="s1" api={{ loadCaseworkHub: vi.fn().mockResolvedValue({ workspaces: [], drafts: [], templates: [], patterns: [] }) }} caseloadPath="/m/steward/caseload" />);
  expect(await screen.findByRole("link", { name: "Your issues" })).toHaveAttribute("href", "/m/steward/caseload");
});

it("one Spanish word names a case's step", () => {
  for (const key of ["steward.caseStep", "caseList.step", "caseList.filterStep", "cases.step"]) expect(t("es", key)).toBe("Paso");
});
