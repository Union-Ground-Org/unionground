// UX-UNIONGROUND-AUDIT-WEB-LONG-LISTS-NO-PAGING-20261207 (#12795, U09-54,
// U09-56, U09-58, U09-60): the officer library's collections grew the page to
// 17,000-27,000 px, each collection printing every item. Past four
// collections the list gets a search, and each collection's items open from
// their own toggle; a short list is unchanged.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const api = vi.hoisted(() => ({
  loadKnowledgeWorkspace: vi.fn(), listKnowledgeCollections: vi.fn(), saveKnowledgeCollection: vi.fn(),
  setKnowledgeCollectionItem: vi.fn(), deleteKnowledgeCollection: vi.fn(),
  listArchivedKnowledgeCollections: vi.fn(), restoreKnowledgeCollection: vi.fn(), restoreKnowledgeCollectionItem: vi.fn(),
  beginGoogleDriveConnection: vi.fn(), clearKnowledgeSource: vi.fn(),
  disconnectGoogleDrive: vi.fn(), downloadConnectedDriveFile: vi.fn(),
  knowledgeFileBlob: vi.fn(), recheckKnowledgeFile: vi.fn(), listConnectedDriveFiles: vi.fn(),
  listGoogleDriveFilingTargets: vi.fn(),
  listKnowledgeReviewArticles: vi.fn(), listKnowledgeRevisions: vi.fn(), publishStewardLibraryFile: vi.fn(),
  restoreKnowledgeRevision: vi.fn(), retryKnowledgeSource: vi.fn(),
  getKnowledgeIngestSource: vi.fn(), retryKnowledgeIngestSource: vi.fn(),
  listKnowledgeConversions: vi.fn(), reviewKnowledgeConversion: vi.fn(),
  rejectKnowledgeConversion: vi.fn(),
  knowledgeConversionReviewColumnsAvailable: vi.fn(() => true),
  isMissingConversionReviewColumnError: vi.fn(() => false),
  reviewStewardLibraryFile: vi.fn(), uploadConnectedDriveFile: vi.fn(),
  uploadStewardLibraryFile: vi.fn(),
}));

vi.mock("../src/features/knowledge/knowledgeApi.js", () => api);
import { KnowledgeWorkspacePanel } from "../src/features/knowledge/KnowledgeWorkspacePanel.jsx";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function collection(index, itemCount = 6) {
  return {
    id: `collection-${index}`, title: `Collection ${index}`, description: index === 3 ? "Overtime and scheduling" : "Fictional shelf", visibility: "organization", chapterId: "chapter-a",
    items: Array.from({ length: itemCount }, (_, item) => ({ id: `placement-${index}-${item}`, itemId: `article-${index}-${item}`, kind: "kb_article", title: index === 5 && item === 2 ? "Grievance timelines" : `Article ${index}.${item}`, status: "published" })),
  };
}

function snapshot(count) {
  return {
    collections: Array.from({ length: count }, (_, index) => collection(index)),
    catalog: [], sources: [], files: [], chapters: [], embedding: { status: "unset", connected: false }, drive: { status: "unset", connected: false },
  };
}

async function renderPanel(count, lang = "en") {
  api.loadKnowledgeWorkspace.mockResolvedValue(snapshot(count));
  api.listKnowledgeConversions.mockResolvedValue({ section: "needs_review", conversions: [], hasMore: false, nextCursor: null });
  render(<LanguageProvider lang={lang}><KnowledgeWorkspacePanel client={{}} canStaff canAdmin articles={[]} /></LanguageProvider>);
  await screen.findAllByText("Collection 0");
}

// The collection's own heading, not its option in the placement picker.
const heading = (name) => screen.queryAllByText(name).find((node) => node.tagName === "STRONG") || null;

describe("the library's collections (#12795)", () => {
  it("folds each collection's items behind its own toggle past four collections", async () => {
    await renderPanel(8);
    expect(screen.queryByText("Article 0.0")).toBeNull();
    const card = heading("Collection 0").closest("section");
    const toggle = within(card).getByRole("button", { name: "Show 6 items in Collection 0" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(within(card).getByText("Article 0.5")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Hide items in Collection 0" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("Article 1.0")).toBeNull();
  });

  it("searches collection names, descriptions and item titles", async () => {
    await renderPanel(8);
    const search = screen.getByRole("searchbox", { name: "Search collections" });
    expect(screen.getByText("Showing 8 of 8 collections")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "overtime" } });
    expect(heading("Collection 3")).not.toBeNull();
    expect(heading("Collection 0")).toBeNull();
    fireEvent.change(search, { target: { value: "grievance" } });
    expect(heading("Collection 5")).not.toBeNull();
    expect(screen.getByText("Showing 1 of 8 collections")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "nothing like this" } });
    expect(screen.getByText("No collection matches this search.")).toBeInTheDocument();
  });

  it("leaves four or fewer collections as they were", async () => {
    await renderPanel(4);
    expect(screen.queryByRole("searchbox", { name: "Search collections" })).toBeNull();
    expect(screen.getByText("Article 0.0")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Show 6 items in/u })).toBeNull();
  });

  it("speaks Spanish", async () => {
    await renderPanel(8, "es");
    expect(screen.getByRole("searchbox", { name: "Buscar colecciones" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ver 6 elementos de Collection 0" })).toBeInTheDocument();
  });
});
