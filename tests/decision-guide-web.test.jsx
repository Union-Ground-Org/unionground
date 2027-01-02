// @vitest-environment jsdom
// REQ-UNIONGROUND-DECISION-GUIDE-WEB-SCREENS-20261218 (#14697): decision guide
// screens on the website: the reader (Timeline and Guided), the editor
// with its fix list, the attach panel, member notice loading, and the poll and
// survey entry points, which never answer anything.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { decisionGuideProblems, normalizeDecisionGuide, canNestDecision } from "../src/lib/decisionGuideProblems.js";
import { loadNoticeDecisionGuides } from "../src/lib/noticeDecisionGuides.js";
import { readDecisionGuide } from "../src/lib/decisionGuide.js";
import { DecisionGuideOpener, DecisionGuideReader } from "../src/features/decisionGuides/DecisionGuideView.jsx";
import { DecisionGuideAttach } from "../src/features/decisionGuides/DecisionGuideAttach.jsx";
import { NoticeDecisionGuide } from "../src/features/decisionGuides/NoticeDecisionGuide.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { OfficerNoticeDesk } from "../src/features/notices/OfficerNoticeDesk.jsx";
import { decisionGuidesStrings as en } from "../src/lib/i18n/locales/en/decisionGuides.js";
import { decisionGuidesStrings as es } from "../src/lib/i18n/locales/es/decisionGuides.js";

afterEach(cleanup);

// Fictional guide, no real people or organizations.
const guide = {
  version: 1, title: "Choosing a meeting time", start: "Read the two options", finish: "Answer the poll when ready",
  steps: [
    { type: "action", label: "Check your shift" },
    { type: "decision", label: "Do you work nights?", branches: [
      { label: "Yes", steps: [{ type: "action", label: "Prefer the morning meeting" }] },
      { label: "No", steps: [{ type: "action", label: "Either time works" }] },
    ] },
  ],
};

const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

describe("decision guide problems", () => {
  it("names each reason an incomplete guide is refused, and nothing for a valid one", () => {
    expect(decisionGuideProblems({ version: 1, title: "", start: "", finish: "", steps: [] })).toEqual(["title", "start", "finish", "steps"]);
    expect(decisionGuideProblems(guide)).toEqual([]);
    expect(decisionGuideProblems({ ...guide, steps: [{ type: "action", label: "  " }] })).toEqual(["blank"]);
    expect(decisionGuideProblems({ ...guide, steps: [{ type: "decision", label: "Q", branches: [{ label: "Yes", steps: [] }, { label: "yes", steps: [{ type: "action", label: "A" }] }] }] }))
      .toEqual(["branchEmpty", "sameAnswers"]);
    expect(decisionGuideProblems({ ...guide, title: "x".repeat(121) })).toEqual(["tooLong"]);
    expect(decisionGuideProblems({ ...guide, steps: Array.from({ length: 33 }, () => ({ type: "action", label: "A" })) })).toEqual(["tooMany"]);
    let deep = [{ type: "action", label: "End" }];
    for (let level = 0; level < 5; level += 1) deep = [{ type: "decision", label: "Q", branches: [{ label: "Yes", steps: deep }, { label: "No", steps: [{ type: "action", label: "A" }] }] }];
    expect(decisionGuideProblems({ ...guide, steps: deep })).toContain("tooDeep");
    expect(canNestDecision(3)).toBe(true);
    expect(canNestDecision(4)).toBe(false);
  });

  it("trims every line so the sent guide passes the shared reader", () => {
    const padded = { ...guide, title: ` ${guide.title} `, steps: [{ type: "action", label: " Check your shift " }] };
    expect(readDecisionGuide(padded)).toBeNull();
    expect(readDecisionGuide(normalizeDecisionGuide(padded))).not.toBeNull();
  });
});

describe("member notice guide loading", () => {
  it("asks in batches of 32 and drops invalid guides", async () => {
    const ids = Array.from({ length: 40 }, (_, index) => `n${index}`);
    const client = { rpc: vi.fn(async (_name, { p_notice_ids }) => ({ data: Object.fromEntries(p_notice_ids.map((id) => [id, id === "n1" ? { bad: true } : guide])), error: null })) };
    const guides = await loadNoticeDecisionGuides(client, [...ids, "n0", ""]);
    expect(client.rpc).toHaveBeenCalledTimes(2);
    expect(client.rpc.mock.calls[0]).toEqual(["get_member_notice_decision_guides", { p_notice_ids: ids.slice(0, 32) }]);
    expect(Object.keys(guides)).toHaveLength(39);
    expect(guides.n1).toBeUndefined();
  });

  it("shows nothing for a notice without a guide and a retry when the load fails", async () => {
    let answer;
    const none = { rpc: vi.fn(() => new Promise((resolve) => { answer = resolve; })) };
    const { container } = wrap(<NoticeDecisionGuide client={none} noticeId="n1" />);
    expect(screen.getByRole("status").textContent).toBe(en["decisionGuide.loading"]);
    answer({ data: {}, error: null });
    await waitFor(() => expect(container.textContent).toBe(""));
    cleanup();
    const failing = { rpc: vi.fn().mockResolvedValueOnce({ data: null, error: { code: "PGRST301" } }).mockResolvedValueOnce({ data: { n1: guide }, error: null }) };
    wrap(<NoticeDecisionGuide client={failing} noticeId="n1" />);
    fireEvent.click(await screen.findByRole("button", { name: en["decisionGuide.retry"] }));
    expect(await screen.findByRole("button", { name: `Open decision guide: ${guide.title}` })).toBeTruthy();
  });
});

describe("reading a guide", () => {
  it("shows the whole flow as a timeline with both answers", () => {
    wrap(<DecisionGuideReader guide={guide} />);
    expect(screen.getByRole("tab", { name: "Timeline" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Prefer the morning meeting")).toBeTruthy();
    expect(screen.getByText("Either time works")).toBeTruthy();
    expect(screen.getByText("If Yes")).toBeTruthy();
    expect([...document.querySelectorAll(".decision-guide__number")].map((node) => node.textContent))
      .toEqual(["Decision"]);
    // The paths meet again after the decision.
    expect([...document.querySelectorAll(".decision-guide__rejoin")].map((node) => node.textContent))
      .toEqual([en["decisionGuide.rejoin"]]);
  });

  it("moves between the two views with Arrow, Home and End keys", () => {
    wrap(<DecisionGuideReader guide={guide} />);
    const timeline = screen.getByRole("tab", { name: "Timeline" });
    fireEvent.keyDown(timeline, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Guided" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Guided" }), { key: "Home" });
    expect(timeline.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(timeline, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Guided" }));
  });

  it("walks one path step by step, back and over again", () => {
    wrap(<DecisionGuideReader guide={guide} />);
    fireEvent.click(screen.getByRole("tab", { name: "Guided" }));
    expect(screen.getByRole("heading", { name: guide.start })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Do you work nights?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(screen.getByRole("heading", { name: "Prefer the morning meeting" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: guide.finish })).toBeTruthy();
    expect(screen.getByText(en["decisionGuide.done"])).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "Prefer the morning meeting" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(screen.getByRole("heading", { name: guide.start })).toBeTruthy();
  });

  it("opens over a survey answer without changing it and gives focus back", async () => {
    const submit = vi.fn((event) => event.preventDefault());
    wrap(<form onSubmit={submit}>
      <label>Your answer<input defaultValue="Morning works" /></label>
      <DecisionGuideOpener guide={guide} returnLabel="decisionGuide.returnToSurvey" />
    </form>);
    const opener = screen.getByRole("button", { name: `Open decision guide: ${guide.title}` });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("tab", { name: "Guided" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.returnToSurvey"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Your answer").value).toBe("Morning works");
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("shows nothing for content the shared reader refuses", () => {
    const { container } = wrap(<DecisionGuideOpener guide={{ ...guide, version: 2 }} />);
    expect(container.textContent).toBe("");
  });

  it("reads in Spanish", () => {
    wrap(<DecisionGuideReader guide={guide} />, "es");
    expect(screen.getByRole("tab", { name: "Cronología" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Guiada" })).toBeTruthy();
  });
});

describe("attaching a guide", () => {
  it("refuses to attach until every problem is fixed, then sends a trimmed guide", async () => {
    const onChange = vi.fn();
    wrap(<DecisionGuideAttach guide={null} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.attach"] }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.save"] }));
    const alert = within(dialog).getByRole("alert");
    expect(alert.textContent).toContain(en["decisionGuide.fix.title"]);
    expect(alert.textContent).toContain(en["decisionGuide.fix.steps"]);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(en["decisionGuide.titleLabel"]), { target: { value: " Meeting time " } });
    fireEvent.change(within(dialog).getByLabelText(en["decisionGuide.startLabel"]), { target: { value: "Read" } });
    fireEvent.change(within(dialog).getByLabelText(en["decisionGuide.finishLabel"]), { target: { value: "Answer" } });
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.addDecision"] }));
    fireEvent.change(within(dialog).getByLabelText("Decision 1: the question"), { target: { value: "Nights?" } });
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.save"] }));
    expect(within(dialog).getByRole("alert").textContent).toContain(en["decisionGuide.fix.branchEmpty"]);
    for (const label of ["Yes", "No"]) {
      fireEvent.click(within(dialog).getByRole("button", { name: new RegExp(`^Steps if “${label}”`) }));
      fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.addStep"] }));
      fireEvent.change(within(dialog).getByLabelText("Step 1"), { target: { value: `Plan for ${label}` } });
      fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.upLevel"] }));
    }
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.save"] }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const sent = onChange.mock.calls[0][0];
    expect(sent.title).toBe("Meeting time");
    expect(readDecisionGuide(sent)).not.toBeNull();
    expect(sent.steps[0].branches.map((branch) => branch.steps[0].label)).toEqual(["Plan for Yes", "Plan for No"]);
  });

  it("returns focus to the attached guide after saving", async () => {
    function Host() {
      const [value, setValue] = useState(null);
      return <DecisionGuideAttach guide={value} onChange={setValue} />;
    }
    wrap(<Host />);
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.attach"] }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(en["decisionGuide.titleLabel"]), { target: { value: "Meeting time" } });
    fireEvent.change(within(dialog).getByLabelText(en["decisionGuide.startLabel"]), { target: { value: "Read" } });
    fireEvent.change(within(dialog).getByLabelText(en["decisionGuide.finishLabel"]), { target: { value: "Answer" } });
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.addStep"] }));
    fireEvent.change(within(dialog).getByLabelText("Step 1"), { target: { value: "Compare" } });
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.save"] }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe(en["decisionGuide.preview"]));
  });

  it("never posts the host form it sits in", async () => {
    const submit = vi.fn((event) => event.preventDefault());
    wrap(<form onSubmit={submit}><DecisionGuideAttach guide={null} onChange={() => {}} /><button type="submit">Post</button></form>);
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.attach"] }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector("form")).toBeNull();
    const title = within(dialog).getByLabelText(en["decisionGuide.titleLabel"]);
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    title.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.save"] }));
    expect(submit).not.toHaveBeenCalled();
  });

  it("offers no edit or remove for a published guide", () => {
    wrap(<DecisionGuideAttach guide={guide} frozen onChange={() => {}} />);
    expect(screen.getByText(en["decisionGuide.frozen"])).toBeTruthy();
    expect(screen.getByRole("button", { name: en["decisionGuide.preview"] })).toBeTruthy();
    expect(screen.queryByRole("button", { name: en["decisionGuide.edit"] })).toBeNull();
    expect(screen.queryByRole("button", { name: new RegExp(en["decisionGuide.remove"]) })).toBeNull();
  });

  it("removes an attached guide", () => {
    const onChange = vi.fn();
    wrap(<DecisionGuideAttach guide={guide} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: `Remove the guide ${guide.title}` }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  // #15393: a stray Escape or × never throws the author's work away.
  it("keeps unfinished work when the editor closes without attaching, until it is attached or discarded", async () => {
    let setFromHost;
    function Host() {
      const [value, setValue] = useState(null);
      setFromHost = setValue;
      return <DecisionGuideAttach guide={value} onChange={setValue} />;
    }
    wrap(<Host />);
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.attach"] }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(en["decisionGuide.titleLabel"]), { target: { value: "Meeting time" } });
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.addStep"] }));
    fireEvent.change(within(dialog).getByLabelText("Step 1"), { target: { value: "Compare" } });
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(en["decisionGuide.unfinished"])).toBeTruthy();
    const resume = screen.getByRole("button", { name: en["decisionGuide.continue"] });
    await waitFor(() => expect(document.activeElement).toBe(resume));
    fireEvent.click(resume);
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(en["decisionGuide.titleLabel"]).value).toBe("Meeting time");
    expect(within(dialog).getByLabelText("Step 1").value).toBe("Compare");
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.closeEditor"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.discard"] }));
    expect(screen.queryByText(en["decisionGuide.unfinished"])).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: en["decisionGuide.attach"] })));
    // Closing with nothing changed keeps nothing.
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.attach"] }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.closeEditor"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(en["decisionGuide.unfinished"])).toBeNull();
    // Kept edits to an attached guide stop applying once the host's guide changes (sent or removed).
    setFromHost(guide);
    fireEvent.click(await screen.findByRole("button", { name: en["decisionGuide.edit"] }));
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(en["decisionGuide.titleLabel"]), { target: { value: "Changed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.closeEditor"] }));
    await waitFor(() => expect(screen.getByText(en["decisionGuide.unfinished"])).toBeTruthy());
    expect(screen.queryByRole("button", { name: en["decisionGuide.edit"] })).toBeNull();
    setFromHost(null);
    await waitFor(() => expect(screen.queryByText(en["decisionGuide.unfinished"])).toBeNull());
  });

  it("undoes a removal, and keeps keyboard focus on the list as lines are added, moved and removed", async () => {
    wrap(<DecisionGuideAttach guide={guide} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.edit"] }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.addStep"] }));
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByLabelText("Step 3")));
    fireEvent.click(within(dialog).getByRole("button", { name: "Move step 1 down" }));
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Move step 2 down"));
    expect(within(dialog).getByLabelText("Decision 1: the question").value).toBe("Do you work nights?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove decision 1" }));
    expect(within(dialog).queryByDisplayValue("Do you work nights?")).toBeNull();
    expect(within(dialog).getByText(en["decisionGuide.removedDecision"])).toBeTruthy();
    const undo = within(dialog).getByRole("button", { name: en["decisionGuide.undo"] });
    await waitFor(() => expect(document.activeElement).toBe(undo));
    fireEvent.click(undo);
    const restored = within(dialog).getByLabelText("Decision 1: the question");
    expect(restored.value).toBe("Do you work nights?");
    await waitFor(() => expect(document.activeElement).toBe(restored));
    expect(within(dialog).getByRole("button", { name: /^Steps if “No” · 1 step$/ })).toBeTruthy();
  });

  it("marks the empty lines and the paths that hold something to fix", async () => {
    const broken = { ...guide, steps: [guide.steps[0], { ...guide.steps[1], branches: [guide.steps[1].branches[0], { label: "No", steps: [{ type: "action", label: " " }] }] }] };
    wrap(<DecisionGuideAttach guide={null} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.attach"] }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: en["decisionGuide.save"] }));
    expect(within(dialog).getByLabelText(en["decisionGuide.titleLabel"]).getAttribute("aria-invalid")).toBe("true");
    cleanup();
    function Host() {
      const [value, setValue] = useState(broken);
      return <DecisionGuideAttach guide={value} onChange={setValue} />;
    }
    wrap(<Host />);
    // An invalid guide shows as such; open the editor on the same shape from scratch instead.
    expect(screen.getByText(en["decisionGuide.invalid"])).toBeTruthy();
    cleanup();
    wrap(<DecisionGuideAttach guide={guide} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.edit"] }));
    const editor = await screen.findByRole("dialog");
    fireEvent.click(within(editor).getByRole("button", { name: /^Steps if “No”/ }));
    fireEvent.change(within(editor).getByLabelText("Step 1"), { target: { value: " " } });
    fireEvent.click(within(editor).getByRole("button", { name: en["decisionGuide.upLevel"] }));
    fireEvent.click(within(editor).getByRole("button", { name: en["decisionGuide.save"] }));
    expect(within(editor).getByRole("button", { name: `Steps if “No” · 1 step · ${en["decisionGuide.needsFix"]}` })).toBeTruthy();
    expect(within(editor).getByRole("button", { name: /^Steps if “Yes” · 1 step$/ })).toBeTruthy();
    expect(within(editor).getByRole("alert").textContent).toContain(en["decisionGuide.fix.where"]);
  });

  it("says 1 step, not 1 steps", () => {
    wrap(<DecisionGuideAttach guide={{ ...guide, steps: [{ type: "action", label: "Only step" }] }} onChange={() => {}} />);
    expect(screen.getByText(/· 1 step$/)).toBeTruthy();
  });
});

describe("strings and wiring", () => {
  it("has every English key in Spanish with the same fields", () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    const fields = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const key of Object.keys(en)) expect(fields(es[key]), key).toEqual(fields(en[key]));
  });

  it("sends the guide with posts, polls and surveys and offers it to workers", () => {
    const read = (file) => readFileSync(file, "utf8");
    expect(read("src/features/notices/OfficerNoticeDesk.jsx")).toContain("api.publish(title, body, locale, chosen, operationKey, sentGuide)");
    expect(read("src/views/StewardView.jsx")).toContain("api.publish(title, body, locale, undefined, operationKey, guide)");
    expect(read("src/views/MessagesView.jsx").match(/<NoticeDecisionGuide /g)).toHaveLength(3);
    const member = read("src/features/engagement/MemberEngagement.jsx");
    expect(member).toContain("guide={survey.decisionGuide}");
    expect(member).toContain("guide={poll.decisionGuide}");
  });
});

// A guided and a plain notice keep their
// retry receipts apart on the server, so after a lost answer the steward desk
// holds the guide as it was until the draft's key ends.
describe("the steward desk after a lost answer", () => {
  const desk = { queue: [], threads: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 0, awaitingReply: 0, broadcasts30d: 0 } };

  async function postWithGuide(api) {
    render(<LanguageProvider lang="en"><StewardView data={{ member: { id: "m1", initials: "SO", chapterId: "chapter-1" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    const button = await screen.findByRole("button", { name: "Publish broadcast" });
    const form = button.closest("form");
    fireEvent.change(form.elements.title, { target: { value: "Meeting time" } });
    fireEvent.change(form.elements.body, { target: { value: "Two options." } });
    return form;
  }

  async function confirmPublish(form) {
    fireEvent.submit(form);
    const dialog = await screen.findByTestId("broadcast-publish-confirm");
    expect(within(dialog).getByText(`The decision guide “${guide.title}” goes with it, exactly as you reviewed it, and cannot be changed after it is sent.`)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Publish in English now and write the Spanish version next" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish in English" }));
  }

  it.each([
    ["a lost reply", { code: "" }],
    ["a gateway reply with no code", { status: 502 }],
  ])("keeps the guide and the key together until the post is settled after %s", async (_name, failure) => {
    const publish = vi.fn().mockRejectedValueOnce(Object.assign(new Error("lost"), failure)).mockResolvedValue({});
    const api = { loadDesk: vi.fn().mockResolvedValue(desk), listEmailIntakes: vi.fn().mockResolvedValue([]), publish, supportsGuides: true };
    const form = await postWithGuide(api);
    // Attach through the panel's editor shortcut: seed a valid guide.
    fireEvent.click(screen.getByRole("button", { name: en["decisionGuide.attach"] }));
    const editor = await screen.findByRole("dialog");
    fireEvent.change(within(editor).getByLabelText(en["decisionGuide.titleLabel"]), { target: { value: guide.title } });
    fireEvent.change(within(editor).getByLabelText(en["decisionGuide.startLabel"]), { target: { value: guide.start } });
    fireEvent.change(within(editor).getByLabelText(en["decisionGuide.finishLabel"]), { target: { value: guide.finish } });
    fireEvent.click(within(editor).getByRole("button", { name: en["decisionGuide.addStep"] }));
    fireEvent.change(within(editor).getByLabelText("Step 1"), { target: { value: "Check your shift" } });
    fireEvent.click(within(editor).getByRole("button", { name: en["decisionGuide.save"] }));
    await waitFor(() => expect(screen.queryByRole("button", { name: `Remove the guide ${guide.title}` })).toBeTruthy());
    await confirmPublish(form);
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    const [, , , , firstKey, firstGuide] = publish.mock.calls[0];
    expect(firstGuide.title).toBe(guide.title);
    // Held: the panel offers no edit or remove and says why.
    await waitFor(() => expect(screen.getByText(en["decisionGuide.heldNote"])).toBeTruthy());
    expect(screen.queryByRole("button", { name: `Remove the guide ${guide.title}` })).toBeNull();
    // The retry resends the same guide under the same key.
    // The confirmation stays open after a lost answer; publishing again from it retries.
    const dialog = screen.getByTestId("broadcast-publish-confirm");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Publish in English now and write the Spanish version next" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish in English" }));
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
    expect(publish.mock.calls[1][4]).toBe(firstKey);
    expect(publish.mock.calls[1][5]).toEqual(firstGuide);
  });
});

// #15400: unattached guide work kept for one
// composition is dropped when that composition ends, on both notice hosts,
// even though no guide was attached (the host's guide stays null).
describe("unattached guide work ends with its composition (#15393)", () => {
  async function keepUnattachedWork() {
    fireEvent.click(await screen.findByRole("button", { name: en["decisionGuide.attach"] }));
    const editor = await screen.findByRole("dialog");
    fireEvent.change(within(editor).getByLabelText(en["decisionGuide.titleLabel"]), { target: { value: "Abandoned guide" } });
    fireEvent.click(within(editor).getByRole("button", { name: en["decisionGuide.closeEditor"] }));
    await waitFor(() => expect(screen.getByText(en["decisionGuide.unfinished"])).toBeTruthy());
  }
  async function expectDropped() {
    await waitFor(() => expect(screen.queryByText(en["decisionGuide.unfinished"])).toBeNull());
    expect(screen.getByRole("button", { name: en["decisionGuide.attach"] })).toBeTruthy();
  }

  const draft = { id: "draft-1", title: "Saved meeting notice", body: "Thursday at six." };
  function officerApi(overrides = {}) {
    return {
      loadAudiences: vi.fn().mockResolvedValue([{ value: "chapter", kind: "chapter", chapterId: "chapter-a", name: "" }]),
      publish: vi.fn().mockResolvedValue({ broadcastId: "bc-2" }),
      listMine: vi.fn().mockResolvedValue({ notices: [], hasMore: false }),
      receipts: vi.fn().mockResolvedValue({ readCount: 0, audienceCount: 0, readers: [] }),
      listDrafts: vi.fn().mockResolvedValue([draft]),
      resolveDraft: vi.fn().mockResolvedValue({}),
      supportsGuides: true,
      ...overrides,
    };
  }

  it("on the officer desk, after a post sent without the guide", async () => {
    const api = officerApi();
    wrap(<OfficerNoticeDesk api={api} onNotice={vi.fn()} />);
    await keepUnattachedWork();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Shop meeting" } });
    fireEvent.change(screen.getByLabelText("Notice"), { target: { value: "Thursday 6pm" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Post notice" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Post notice" }));
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    expect(api.publish.mock.calls[0]).toHaveLength(5);
    await expectDropped();
  });

  it("on the officer desk, when a saved draft is loaded", async () => {
    wrap(<OfficerNoticeDesk api={officerApi()} onNotice={vi.fn()} />);
    await keepUnattachedWork();
    fireEvent.click(await screen.findByRole("button", { name: `Use draft: ${draft.title}` }));
    expect(screen.getByLabelText("Title").value).toBe(draft.title);
    await expectDropped();
  });

  const desk = { queue: [], threads: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 0, awaitingReply: 0, broadcasts30d: 0 } };
  function stewardApi(overrides = {}) {
    return {
      loadDesk: vi.fn().mockResolvedValue(desk), listEmailIntakes: vi.fn().mockResolvedValue([]),
      publish: vi.fn().mockResolvedValue({}), listDrafts: vi.fn().mockResolvedValue([draft]), resolveDraft: vi.fn().mockResolvedValue({}),
      supportsGuides: true, ...overrides,
    };
  }
  const renderSteward = (api) => render(<LanguageProvider lang="en"><StewardView data={{ member: { id: "m1", initials: "SO", chapterId: "chapter-1" } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);

  it("on the steward desk, after a broadcast posted without the guide", async () => {
    const api = stewardApi();
    renderSteward(api);
    const form = (await screen.findByRole("button", { name: "Publish broadcast" })).closest("form");
    await keepUnattachedWork();
    fireEvent.change(form.elements.title, { target: { value: "Meeting time" } });
    fireEvent.change(form.elements.body, { target: { value: "Two options." } });
    fireEvent.submit(form);
    const confirm = await screen.findByTestId("broadcast-publish-confirm");
    fireEvent.click(within(confirm).getByRole("radio", { name: "Publish in English now and write the Spanish version next" }));
    fireEvent.click(within(confirm).getByRole("button", { name: "Publish in English" }));
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    expect(api.publish.mock.calls[0]).toHaveLength(5);
    await expectDropped();
  });

  it("on the steward desk, when a saved draft is loaded", async () => {
    renderSteward(stewardApi());
    await screen.findByRole("button", { name: "Publish broadcast" });
    await keepUnattachedWork();
    fireEvent.click(await screen.findByRole("button", { name: `Use draft: ${draft.title}` }));
    await expectDropped();
  });
});
