import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PresidentInvitations } from "../src/components/PresidentInvitations.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const chapter = { id: "chapter-a", name: "North Clinic", timeZone: "America/Los_Angeles" };
const older = { id: "first", chapterId: chapter.id, fullName: "Tanisha Sousa", normalizedEmail: "tanisha@example.test", status: "expired", createdAt: "2025-12-31T20:00:00Z" };
const newest = { ...older, id: "latest", status: "accepted", createdAt: "2026-06-10T20:00:00Z", acceptedAt: "2026-06-10T21:00:00Z" };
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });

async function open(items, { lang = "en", summary = false, chapters = [chapter] } = {}) {
  const path = summary ? "/m/vp" : "/m/vp/invitations";
  window.history.replaceState({}, "", path);
  const api = { sendingUnavailable: true, load: vi.fn().mockResolvedValue({ chapter, chapters, items }) };
  render(<LanguageProvider lang={lang}><WorkspacePages view="vp" hat="vp" location={path} navigate={vi.fn()} menu={false}><PresidentInvitations api={api} /></WorkspacePages></LanguageProvider>);
  await screen.findAllByText("Tanisha Sousa");
  return { api, region: document.querySelector("#vp-invitations") };
}

describe("owner page 10 item 2A: one person with invitation history", () => {
  it.each([
    ["en", "Earlier invitation (1)", "Invited again after the first link expired", "Expired"],
    ["es", "Invitación anterior (1)", "Se volvió a invitar después de que venciera el primer enlace", "Vencida"],
  ])("folds the older link under the newest status and keeps its zoned date (%s)", async (lang, disclosure, reason, expired) => {
    const { region, api } = await open([older, newest], { lang });
    expect(within(region).getAllByText("Tanisha Sousa")).toHaveLength(1);
    expect(region.querySelectorAll(".xus-row")).toHaveLength(1);
    expect(within(region).getByText(reason)).toBeVisible();
    const details = region.querySelector("details");
    expect(within(details).getByText(expired)).not.toBeVisible();
    fireEvent.click(within(region).getByText(disclosure));
    // Native disclosure activation is proved in Chromium; jsdom needs open.
    details.open = true;
    expect(within(details).getByText(expired)).toBeVisible();
    expect(details).toHaveTextContent(/2025.*PST/);
    expect(api.load).toHaveBeenCalledOnce();
    expect(region.querySelectorAll(".xus-rowact")).toHaveLength(0);
  });

  it("prefers the explicit replacement link when the person's address changed", async () => {
    const { region } = await open([older, { ...newest, normalizedEmail: "new-address@example.test", replacesId: older.id }]);
    expect(region.querySelectorAll(".xus-row")).toHaveLength(1);
    expect(within(region).getByText("Earlier invitation (1)")).toBeVisible();
    expect(region.querySelector("details")).toHaveTextContent(older.normalizedEmail);
  });

  it("uses the same normalized address for unlinked older data, never just the name", async () => {
    const { region } = await open([older, { ...newest, normalizedEmail: " TANISHA@EXAMPLE.TEST " }, { ...newest, id: "someone-else", normalizedEmail: "different@example.test" }]);
    expect(region.querySelectorAll(".xus-row")).toHaveLength(2);
    expect(within(region).getAllByText("Earlier invitation (1)")).toHaveLength(1);
  });

  it("keeps a transitive replacement history in newest-first order without exposing old actions", async () => {
    const middle = { ...older, id: "middle", normalizedEmail: "second@example.test", status: "revoked", createdAt: "2026-02-10T20:00:00Z", replacesId: older.id };
    const { region } = await open([{ ...newest, replacesId: middle.id, normalizedEmail: "third@example.test" }, older, middle]);
    const history = region.querySelector("details");
    expect(region.querySelectorAll(".xus-row")).toHaveLength(1);
    expect(within(region).getByText("Earlier invitations (2)")).toBeVisible();
    expect([...history.querySelectorAll("[data-status]")].map((node) => node.dataset.status)).toEqual(["revoked", "expired"]);
    expect(history.querySelector("button")).toBeNull();
  });

  it("keeps Load older available when fifty raw rows fold into one person", async () => {
    const history = Array.from({ length: 50 }, (_, index) => ({ ...older, id: `older-${index}` }));
    const { region, api } = await open([newest, ...history]);
    expect(region.querySelectorAll(".xus-row")).toHaveLength(1);
    fireEvent.click(within(region).getByRole("button", { name: "Load older invitations" }));
    await waitFor(() => expect(api.load).toHaveBeenLastCalledWith({ limit: 100 }));
  });

  it("counts people before taking the overview's three newest", async () => {
    const others = ["Rosa Delgado", "Miguel Duarte", "Ana Ruiz"].map((fullName, index) => ({ ...newest, id: `other-${index}`, fullName, normalizedEmail: `other-${index}@example.test`, createdAt: `2026-06-0${9 - index}T20:00:00Z` }));
    const { region } = await open([newest, older, ...others], { summary: true });
    expect(region.querySelectorAll(".xus-row")).toHaveLength(3);
    expect(within(region).getAllByText("Tanisha Sousa")).toHaveLength(1);
    expect(within(region).getByText("Miguel Duarte")).toBeVisible();
    expect(within(region).queryByText("Ana Ruiz")).not.toBeInTheDocument();
    expect(region.querySelector("details")).toBeNull();
  });

  it("never brings another chapter's history into the open chapter", async () => {
    const foreign = { ...older, id: "foreign", chapterId: "chapter-b" };
    const { region } = await open([newest, foreign], { chapters: [chapter, { id: "chapter-b", name: "Other chapter" }] });
    expect(region.querySelectorAll(".xus-row")).toHaveLength(1);
    expect(region.querySelector("details")).toBeNull();
  });
});
