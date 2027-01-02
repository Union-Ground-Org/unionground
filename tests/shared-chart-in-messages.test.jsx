import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChannelPostBody, MentionSearchPanel } from "../src/features/messaging/ChannelControls.jsx";
import { findInMessages } from "../src/features/messaging/loadedMessageSearch.js";
import { ReportedPosts } from "../src/features/messaging/ReportedPosts.jsx";
import { chartReference, messageWords } from "../src/features/messaging/sharedChart.js";
import { createPulseApi } from "../src/features/pulse/pulseApi.js";
import { createPreviewPulseApi } from "../src/features/pulse/pulsePreview.js";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildSearchIndex, searchEntries } from "../src/lib/searchIndex.js";
import { SharedChartProvider } from "../src/lib/sharedChartContext.js";

// #14614: a Pulse chart shared from a phone is a message that holds only
// "[pulse-chart:<id>]". The website showed that code.
const ID = "0f6b4c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b";
const CODE = `[pulse-chart:${ID}]`;
const row = async (over = {}) => {
  const [chart] = await createPreviewPulseApi().list("steward");
  return { ...chart, id: ID, title: "Action sign-ups this year", owned: true, scope: "chapter", figures: { ...chart.figures, privacyFloor: 25 }, ...over };
};
const post = (rpc, { lang = "en", client = { rpc }, scope = "a" } = {}) => (
  <LanguageProvider lang={lang}>
    <SharedChartProvider client={client} hat="steward" scope={scope}>
      <ChannelPostBody t={(key, vars) => translate(lang, key, vars)} body={CODE} />
    </SharedChartProvider>
  </LanguageProvider>
);

describe("a shared chart on the website", () => {
  it("is known by the whole message alone", () => {
    expect(chartReference(CODE)).toBe(ID);
    for (const other of [`See ${CODE}`, `${CODE} please`, "[pulse-chart:person]", "", null]) expect(chartReference(other)).toBeNull();
    expect(messageWords(CODE, (key) => translate("en", key))).toBe("Shared chart");
    expect(messageWords(CODE, (key) => translate("es", key))).toBe("Gráfica compartida");
    expect(messageWords("Hello", (key) => key)).toBe("Hello");
  });

  it("is read with the reader's own access and drawn in place of its code", async () => {
    const data = await row();
    const rpc = vi.fn().mockResolvedValue({ data, error: null });
    const { container } = render(post(rpc));
    const chart = await screen.findByRole("region", { name: "Shared chart: Action sign-ups this year" });
    expect(rpc).toHaveBeenCalledWith("read_pulse_chart", { p_id: ID, p_hat: "steward" });
    expect(within(chart).getByRole("img")).toBeTruthy();
    expect(container.textContent).not.toContain("pulse-chart:");
    // The figures change with the chart: a refresh asks the server again.
    fireEvent.click(within(chart).getByRole("button", { name: "Refresh live chart" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
  });

  it.each([false, true])("shows a published note read-only in a message (owned: %s)", async (owned) => {
    const data = await row({ owned });
    const month = data.figures.rows.at(-1).label;
    const published = { month, text: "Contract vote that week", shared: true };
    // read_pulse_chart includes a revision only for the owner.
    const notes = [owned ? { ...published, revision: 3 } : published];
    const rpc = vi.fn().mockResolvedValue({ data: { ...data, notes, goal: 140 }, error: null });
    const api = createPulseApi({ rpc });
    const chart = await api.readShared("steward", ID);
    expect(chart).toMatchObject({ owned: false, goal: 140 });
    expect(chart.notes).toStrictEqual([published]);
    await expect(api.notes.change("steward", chart, month, 3, "remove")).rejects.toThrow();
    expect(rpc).toHaveBeenCalledTimes(1);
    render(post(rpc));
    expect(await screen.findByText(published.text)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /note/i })).toBeNull();
  });

  it("rejects private or malformed notes and mismatched chart IDs", async () => {
    const data = await row();
    const month = data.figures.rows.at(-1).label;
    const note = { month, text: "Private words", shared: false, revision: 1 };
    const published = { month, text: "Published", shared: true };
    const rpc = vi.fn().mockResolvedValue({ data: { ...data, notes: [note, published, { ...published, revision: -1 }] } });
    const api = createPulseApi({ rpc });
    expect(await api.readShared("steward", ID)).toMatchObject({ owned: false, notes: [] });
    // An answer for another chart is never drawn under this message.
    await expect(api.readShared("steward", ID.replace("0f6b", "1f6b"))).rejects.toThrow();
    rpc.mockResolvedValue({ data: { ...data, owned: false, notes: [
      null, { ...published, shared: false }, { ...published, shared: "true" },
      { ...published, revision: 1 }, { ...published, text: "x".repeat(101) },
      { ...published, month: "2026-13" },
    ] } });
    expect((await api.readShared("steward", ID)).notes).toEqual([]);
    for (const extra of [{ scope: "personal" }, { figures: { ...data.figures, withheld: true } }]) {
      rpc.mockResolvedValue({ data: { ...data, ...extra, owned: false, notes: [published] } });
      expect((await api.readShared("steward", ID)).notes).toEqual([]);
    }
  });

  it("says that a chart is not available to this reader, and offers another try after a lost answer, in Spanish too", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "42501", message: "chart unavailable" } });
    const { rerender } = render(post(rpc));
    expect((await screen.findByRole("alert")).textContent).toBe("This live chart isn’t available.");
    rpc.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({ data: await row(), error: null });
    rerender(post(rpc, { lang: "es", scope: "b" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No se pudo cargar la gráfica en vivo. Inténtalo de nuevo.");
    fireEvent.click(screen.getByRole("button", { name: "Actualizar gráfica en vivo" }));
    expect(await screen.findByRole("region", { name: "Gráfica compartida: Action sign-ups this year" })).toBeTruthy();
  });

  it("drops an answer that arrives for the account before", async () => {
    let answer;
    const first = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const { rerender } = render(post(first));
    const second = vi.fn().mockResolvedValue({ data: await row({ title: "Second person's view" }), error: null });
    rerender(post(second, { scope: "b" }));
    await screen.findByText("Second person's view");
    await act(async () => { answer({ data: await row({ title: "First person's view" }), error: null }); });
    expect(screen.queryByText("First person's view")).toBeNull();
  });

  it("says Shared chart where no live chart can be read", () => {
    render(post(null, { client: null }));
    expect(screen.getByText("Shared chart")).toBeTruthy();
  });
});

// Where a message is one line, a quote or a search result, its code says nothing.
describe.each([["en", "Shared chart"], ["es", "Gráfica compartida"]])("a shared chart outside its message, in %s", (lang, words) => {
  const t = (key, vars) => translate(lang, key, vars);
  const show = (node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

  it("is found in Search by its words, never by its code", () => {
    const conversations = [{ id: "c1", sender: "Chapter Steward", preview: CODE, dateLabel: "Jan 1", messages: [{ id: "m1", body: "Good morning" }, { id: "m2", body: CODE }] }];
    const entries = buildSearchIndex({ conversations }, t, { lang });
    const found = (typed) => searchEntries(entries, typed, { highlightLocal: true }).flatMap((group) => group.items ?? group).filter((item) => item.type === "conversation");
    expect(found("pulse-chart")).toEqual([]);
    expect(found(ID.slice(0, 8))).toEqual([]);
    const [hit] = found(words);
    expect(hit.snippet).toBe(words);
    expect(hit.focus.messageId).toBe("m2");
    expect(found("Chapter Steward")[0].snippet).toBe(words);
    expect(found("morning")[0].snippet).toBe("Good morning");
  });

  it("is named in a mention and in a reported post", async () => {
    const mention = { postId: "p1", threadTitle: "Schedules", reason: "mention", authorName: "Example Person", spaceName: "General", createdAt: "2027-01-01T12:00:00Z", body: CODE };
    show(<MentionSearchPanel t={t} lang={lang} api={{ searchMentions: async () => [mention] }} onOpenPost={() => {}} />);
    expect((await screen.findByText("Schedules")).closest("button").textContent).toContain(words);
    const report = { postId: "p1", channelName: "General", chapterName: "Example chapter", threadTitle: "Schedules", authorName: "Example Person", body: CODE, reports: [] };
    show(<ReportedPosts api={{ listChannelPostReports: async () => [report] }} scope="a" />);
    await waitFor(() => expect(document.querySelector("blockquote")?.textContent).toBe(words));
    expect(document.body.textContent).not.toContain("pulse-chart:");
  });
});

it("is never found in Messages by its code", () => {
  const item = { type: "direct", sourceType: "conversation", source: { messages: [{ id: "m1", body: "The chart is posted" }, { id: "m2", body: CODE }] } };
  expect(findInMessages(item, "pulse")).toBeNull();
  expect(findInMessages(item, "chart")?.id).toBe("m1");
});
