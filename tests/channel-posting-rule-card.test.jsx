// The second step of #15863 on the Engagement studio's Channels tab: who may
// post comes back, for the staff of the channel's own chapter, together with
// the database rule that enforces it. Fictional channels.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChannelOperations } from "../src/features/engagement/StaffEngagement.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

const channel = (spaceId, name, chapterId, postingMode = "members") => ({ spaceId, name, chapterId, chapterName: chapterId, postingMode, slowModeSeconds: 60, approvalsRequired: true });
const channels = [channel("own", "General", "Cedar"), channel("theirs", "Safety", "Birch", "staff_only")];
const word = (lang, key, vars) => t(lang, `channelModeration.rule.${key}`, vars);

afterEach(cleanup);

function show({ lang = "en", save = async () => ({ data: {}, error: null }), rows = channels, onUpdated = vi.fn() } = {}) {
  const saves = vi.fn(save);
  const client = { rpc: vi.fn(async (name, args) => (name === "get_chapter_space_posting_rules"
    ? { data: Object.fromEntries(args.p_space_ids.map((id) => [id, { mode: "members", refusal: null, maySet: id.startsWith("own") }])), error: null }
    : saves(args))) };
  const view = (next) => <LanguageProvider lang={lang}><ChannelOperations channels={next} client={client} onUpdated={onUpdated} /></LanguageProvider>;
  const { rerender } = render(view(rows));
  const card = (name) => within(screen.getByRole("article", { name: new RegExp(name, "u"), hidden: true }));
  return { client, saves, onUpdated, card, again: (next) => rerender(view(next)) };
}

describe("who may post, on the channel's card", () => {
  it.each(["en", "es"])("offers the choice only for the person's own chapter; elsewhere the rule is read (%s)", async (lang) => {
    const { card } = show({ lang });
    const select = await screen.findByRole("combobox", { name: word(lang, "label") });
    expect(screen.getAllByRole("combobox", { hidden: true })).toHaveLength(1);
    expect(card("General").getByRole("combobox")).toBe(select);
    expect([...select.options].map((option) => option.value)).toEqual(["members", "staff_only", "read_only"]);
    expect(card("Safety").getByText(word(lang, "now", { rule: word(lang, "staffOnly") }))).toBeInTheDocument();
  });

  it.each(["en", "es"])("saves only on Save, says what the choice means, and sends the pause and approval back as stored (%s)", async (lang) => {
    const { saves, onUpdated, card } = show({ lang });
    const select = await screen.findByRole("combobox");
    expect(select).toHaveAccessibleDescription(word(lang, "membersHelp"));
    fireEvent.change(select, { target: { value: "staff_only" } });
    fireEvent.change(select, { target: { value: "read_only" } });
    expect(select).toHaveAccessibleDescription(word(lang, "readOnlyHelp"));
    expect(saves).not.toHaveBeenCalled();
    fireEvent.click(card("General").getByRole("button", { name: word(lang, "save") }));
    expect(await card("General").findByText(word(lang, "saved"))).toHaveAttribute("role", "status");
    expect(saves.mock.calls).toEqual([[{ p_space_id: "own", p_posting_mode: "read_only", p_slow_mode_seconds: 60, p_approvals_required: true }]]);
    expect(select).toHaveValue("read_only");
    expect(select).toHaveFocus();
    expect(card("General").queryByRole("button")).toBeNull();
    await waitFor(() => expect(onUpdated).toHaveBeenCalledTimes(1));
  });

  it("goes back without a save on Cancel", async () => {
    const { saves, card } = show();
    const select = await screen.findByRole("combobox");
    fireEvent.change(select, { target: { value: "read_only" } });
    fireEvent.click(card("General").getByRole("button", { name: "Cancel" }));
    expect(select).toHaveValue("members");
    expect(select).toHaveFocus();
    expect(saves).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: "42501", message: "not authorized", hint: "channel-other-chapter" }, "channelModeration.rule.otherChapter"],
    [{ code: "42501", message: "Practice only", hint: "shared-demo-practice-only" }, "rpcError.sharedDemoPracticeOnly"],
    [{ code: "42501", message: "not authorized" }, "channelModeration.rule.notPermitted"],
    [{ code: "P0002", message: "not found" }, "channelModeration.rule.gone"],
    [{ code: "XX000", message: "boom" }, "channelModeration.rule.failed"],
  ])("keeps the choice and says why it was not saved (%o)", async (error, key) => {
    const { onUpdated, card } = show({ save: async () => ({ data: null, error }) });
    const select = await screen.findByRole("combobox");
    fireEvent.change(select, { target: { value: "read_only" } });
    fireEvent.click(card("General").getByRole("button", { name: "Save who can post" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t("en", key));
    expect(select).toHaveValue("read_only");
    expect(card("General").getByRole("button", { name: "Save who can post" })).toBeEnabled();
    expect(onUpdated).not.toHaveBeenCalled();
  });

  it("follows what somebody else saved when the channels are read again", async () => {
    const { again } = show();
    const select = await screen.findByRole("combobox");
    again([channel("own", "General", "Cedar", "staff_only"), channels[1]]);
    await waitFor(() => expect(select).toHaveValue("staff_only"));
  });

  it("asks about every channel of a large union, 200 at a time", async () => {
    const { client } = show({ rows: Array.from({ length: 450 }, (_, index) => channel(`own-${index}`, `Room ${index}`, "Cedar")) });
    await waitFor(() => expect(screen.getAllByRole("combobox")).toHaveLength(450));
    expect(client.rpc.mock.calls.map(([, args]) => args.p_space_ids.length)).toEqual([200, 200, 50]);
  });
});
