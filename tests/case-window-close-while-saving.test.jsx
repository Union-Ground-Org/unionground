// #15831: a save that is on its way can no longer be stopped, so the Steward's
// and the Coordinator's case windows never offer to discard it. They stay open,
// say so, and ask only once the save was refused and the text is still theirs.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { savingInput } from "../src/components/CaseworkWriteDisclosure.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadLanguage, t as translate } from "../src/lib/i18n.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { HOLD_LIMIT_MS } from "../src/lib/scopedBusyWrites.js";
import { CoordinatorCaseDialog } from "../src/views/CoordinatorView.jsx";
import { StewardCaseDialog } from "../src/views/StewardView.jsx";

beforeAll(async () => { await loadLanguage("es"); });

const LANGS = ["en", "es"];
const WAYS = {
  "the close button": (dialog) => fireEvent.click(within(dialog).getAllByRole("button", { name: /^(Close|Cerrar)$/ })[0]),
  Escape: () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }),
  "a press beside the window": (dialog) => fireEvent.mouseDown(dialog.parentElement),
};
const item = { id: "case-1", reference: "GR-1", title: "Overtime", memberName: "Example Member", step: "Step 1", caseType: "Pay", status: "active", articles: "Article 12",
  deadline: "2999-02-01", timeZone: "America/New_York", subjectUserId: "member-1", updates: [], updatesTotal: 0, contacts: [], files: [] };
const tools = {
  scope: { id: "case-1", organization_id: "org-1", chapter_id: "ch-1", title: "Overtime", step: "Step 1", status: "active", is_restricted: false },
  strength: [], deadlines: [], checklists: [], transitions: [], alerts: [], management: [], retaliation: [], links: [], reminders: [], accessGrants: [],
};
const words = (lang, key) => translate(lang, `casework.workspace.${key}`);
const question = (lang) => screen.queryByRole("button", { name: words(lang, "discardAndClose") });
const field = (dialog, name, form = dialog) => form.querySelector(`[name="${name}"]`);
const fill = (node, value) => fireEvent.change(node, { target: { value } });

async function steward(lang, api, onClose) {
  render(<LanguageProvider lang={lang}><StewardCaseDialog item={item} actorId="steward-1" api={{ loadCaseworkCase: async () => tools, ...api }} onNotice={vi.fn()} onClose={onClose} onChanged={api.reread} /></LanguageProvider>);
  await screen.findByRole("tablist");
  return screen.getByRole("dialog");
}
async function coordinator(lang, api, onClose) {
  render(<LanguageProvider lang={lang}><CoordinatorCaseDialog item={item} cases={[item]} api={{ updateCase: async () => ({}), ...api }} onNotice={vi.fn()} onClose={onClose} afterWrite={api.reread} /></LanguageProvider>);
  await act(async () => {});
  return screen.getByRole("dialog");
}

// [the save, its window, the call it makes, how it is filled in (giving back the
// field whose words are at stake), what else its form needs]
const SAVES = [
  ["the committee member's case note", steward, "addStewardCaseNote", (dialog) => fill(field(dialog, "note"), "Example words") && field(dialog, "note")],
  ["the committee member's contact log entry", steward, "logMemberContact", async (dialog, lang) => {
    // The contact log loads on demand and can arrive after the case tools.
    fill(await within(dialog).findByLabelText(translate(lang, "memberContacts.purpose")), "Example purpose");
    const box = within(dialog).getByLabelText(translate(lang, "memberContacts.note"));
    fill(box, "Example words");
    return box;
  }, { loadMemberContacts: async () => ({ canLog: true, contacts: [] }) }],
  ["a new title in the case tools", steward, "renameCase", (dialog, lang) => {
    fireEvent.click(within(dialog).getByRole("button", { name: words(lang, "open.rename") }));
    fill(field(dialog, "title"), "Example words");
    return field(dialog, "title");
  }],
  ["the Coordinator's case note", coordinator, "addCaseNote", (dialog) => fill(field(dialog, "note"), "Example words") && field(dialog, "note")],
  ["the Coordinator's note with mentions", coordinator, "addCaseNoteWithMentions", (dialog) => {
    const box = dialog.querySelector(".case-note-composer textarea");
    fill(box, "Example words");
    return box;
  }, { loadMentionCandidates: async () => [] }],
  ["the Coordinator's change of the issue", coordinator, "updateCase", (dialog) => {
    fill(field(dialog, "deadline"), "2999-03-01");
    fill(field(dialog, "reason"), "Example words");
    return field(dialog, "reason");
  }],
  ["the Coordinator's contact", coordinator, "logCaseContact", (dialog) => {
    fireEvent.change(field(dialog, "with"), { target: { value: "management" } });
    fill(field(dialog, "contactedAt"), "2026-12-01T10:00");
    const box = field(dialog, "summary", field(dialog, "contactedAt").form);
    fill(box, "Example words");
    return box;
  }],
  ["the Coordinator's outcome", coordinator, "recordCaseOutcome", (dialog) => {
    const box = field(dialog, "summary", field(dialog, "outcome").form);
    fill(box, "Example words");
    return box;
  }],
];

const savedReply = (method) => method === "recordCaseOutcome"
  ? { caseId: item.id, outcome: "upheld", summary: "Example words" } : {};
const RENAME = SAVES.find(([, , method]) => method === "renameCase");

describe.each(LANGS)("closing a case window during a save (%s)", (lang) => {
  const start = async ([, open, method, type, more]) => {
    const answer = Promise.withResolvers();
    const write = vi.fn(() => answer.promise);
    const onClose = vi.fn();
    const dialog = await open(lang, { ...(typeof more === "function" ? more() : more), [method]: write }, onClose);
    const box = await type(dialog, lang);
    const send = () => fireEvent.submit(box.form);
    send();
    await waitFor(() => expect(write).toHaveBeenCalledOnce());
    return { answer, box, dialog, onClose, send, write };
  };
  const gone = async (dialog, onClose) => {
    await waitFor(() => { fireEvent.transitionEnd(dialog.parentElement ?? document.body); expect(onClose).toHaveBeenCalled(); });
  };

  it.each(SAVES)("never offers to discard %s, and closes at once after it", async (...save) => {
    const { answer, dialog, onClose } = await start(save);
    for (const way of Object.values(WAYS)) {
      way(dialog);
      expect(await within(dialog).findByText(words(lang, "stillSending"))).toBeVisible();
      expect(question(lang)).toBeNull();
    }
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { answer.resolve(savedReply(save[2])); });
    await waitFor(() => expect(within(dialog).queryByText(words(lang, "stillSending"))).toBeNull());
    WAYS.Escape();
    await gone(dialog, onClose);
    expect(question(lang)).toBeNull();
  });

  it.each(SAVES)("keeps the words of %s when it is refused, and asks as usual then", async (...save) => {
    const { answer, box, dialog, onClose } = await start(save);
    WAYS.Escape();
    await within(dialog).findByText(words(lang, "stillSending"));
    await act(async () => { answer.reject(Object.assign(new Error("refused"), { code: "42501" })); });
    await waitFor(() => expect(within(dialog).queryByText(words(lang, "stillSending"))).toBeNull());
    expect(box).toHaveValue("Example words");
    expect(onClose).not.toHaveBeenCalled();
    WAYS.Escape();
    await waitFor(() => expect(question(lang)).toBeVisible());
    fireEvent.click(question(lang));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(SAVES)("takes the question back when %s starts under it", async (_what, open, method, type, more) => {
    const dialog = await open(lang, { ...(typeof more === "function" ? more() : more), [method]: vi.fn(() => new Promise(() => {})) }, vi.fn());
    const box = await type(dialog, lang);
    WAYS.Escape();
    await waitFor(() => expect(question(lang)).toBeVisible());
    fireEvent.submit(box.form);
    await waitFor(() => expect(question(lang)).toBeNull());
  });

  it("does not offer to discard a case tools form that is being saved, nor by its own button", async () => {
    const { answer, box, dialog } = await start(RENAME);
    const toggle = within(dialog).getByRole("button", { name: words(lang, "open.rename") });
    fireEvent.click(toggle);
    expect(within(dialog).getByText(words(lang, "stillSaving"))).toBeVisible();
    expect(question(lang)).toBeNull();
    expect(box).toBeVisible();
    await act(async () => { answer.reject(new Error("refused")); });
    await waitFor(() => expect(within(dialog).queryByText(words(lang, "stillSaving"))).toBeNull());
    fireEvent.click(toggle);
    expect(question(lang)).toBeVisible();
  });

  it("does not offer to discard it for another tab of the case tools", async () => {
    const { answer, dialog } = await start(RENAME);
    const steps = within(dialog).getByRole("tab", { name: words(lang, "tab.steps") });
    const discard = () => within(dialog).queryByRole("button", { name: translate(lang, "casework.workspace.discardAndSwitch", { to: words(lang, "tab.steps") }) });
    fireEvent.click(steps);
    expect(within(dialog).getByText(words(lang, "stillSaving"))).toBeVisible();
    expect(discard()).toBeNull();
    expect(steps).toHaveAttribute("aria-selected", "false");
    await act(async () => { answer.reject(new Error("refused")); });
    await waitFor(() => expect(within(dialog).queryByText(words(lang, "stillSaving"))).toBeNull());
    expect(steps).toHaveAttribute("aria-selected", "false");
    fireEvent.click(steps);
    expect(discard()).toBeVisible();
  });
});

describe("after the answer, while the page reads again", () => {
  const never = () => new Promise(() => {});
  const saved = async ([, open, method, type, more]) => {
    const onClose = vi.fn();
    const answer = Promise.withResolvers();
    const dialog = await open("en", { ...(typeof more === "function" ? more() : more), reread: never, [method]: vi.fn(() => answer.promise) }, onClose);
    const box = await type(dialog, "en");
    fireEvent.submit(box.form);
    WAYS.Escape();
    await within(dialog).findByText(words("en", "stillSending"));
    await act(async () => { answer.resolve(savedReply(method)); });
    await waitFor(() => expect(within(dialog).queryByText(words("en", "stillSending"))).toBeNull());
    return { box, dialog, onClose };
  };

  it("asks about words typed over a contact that was saved", async () => {
    const { box, onClose } = await saved(SAVES.find(([, , method]) => method === "logCaseContact"));
    fireEvent.input(box, { target: { value: "Another contact" } });
    WAYS.Escape();
    await waitFor(() => expect(question("en")).toBeVisible());
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(SAVES)("%s lets the window go although that read never ends", async (...save) => {
    const { dialog, onClose } = await saved(save);
    WAYS.Escape();
    await waitFor(() => { fireEvent.transitionEnd(dialog.parentElement ?? document.body); expect(onClose).toHaveBeenCalled(); });
    expect(question("en")).toBeNull();
  });
});

describe("words typed while a save is sent or read again", () => {
  const settled = () => act(async () => { await new Promise((done) => { setTimeout(done, 20); }); });
  const contact = SAVES.find(([, , method]) => method === "logCaseContact")[3];
  const more = "Example words and more";

  it("a contact typed on while it is sent is asked about, and stays once the page has read again", async () => {
    const answer = Promise.withResolvers();
    const read = Promise.withResolvers();
    const onClose = vi.fn();
    const dialog = await coordinator("en", { reread: () => read.promise, logCaseContact: vi.fn(() => answer.promise) }, onClose);
    const box = contact(dialog, "en");
    await act(async () => { fireEvent.submit(box.form); });
    fireEvent.input(box, { target: { value: more } });
    await act(async () => { answer.resolve({}); });
    WAYS.Escape();
    await waitFor(() => expect(question("en")).toBeVisible());
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { read.resolve(); });
    await settled();
    expect(box).toHaveValue(more);
    expect(question("en")).toBeVisible();
  });

  it("a contact typed over after it was saved stays too, and an untouched one clears", async () => {
    for (const typed of [more, null]) {
      const read = Promise.withResolvers();
      const dialog = await coordinator("en", { reread: () => read.promise, logCaseContact: vi.fn(async () => ({})) }, vi.fn());
      const box = contact(dialog, "en");
      await act(async () => { fireEvent.submit(box.form); });
      if (typed) fireEvent.input(box, { target: { value: typed } });
      await act(async () => { read.resolve(); });
      await waitFor(() => expect(within(dialog).getByText(translate("en", "coordinator.writeSaved"))).toBeVisible());
      expect(box).toHaveValue(typed ?? "");
      cleanup();
    }
  });

  it("a new title typed on while it is sent stays in the case tools", async () => {
    const answer = Promise.withResolvers();
    const loadCaseworkCase = vi.fn(async () => tools);
    const dialog = await steward("en", { loadCaseworkCase, renameCase: vi.fn(() => answer.promise) }, vi.fn());
    const box = RENAME[3](dialog, "en");
    await act(async () => { fireEvent.submit(box.form); });
    fireEvent.input(box, { target: { value: more } });
    await act(async () => { answer.resolve({}); });
    await waitFor(() => expect(loadCaseworkCase).toHaveBeenCalledTimes(2));
    await settled();
    expect(box).toHaveValue(more);
    WAYS.Escape();
    await waitFor(() => expect(question("en")).toBeVisible());
  });
});

// The Steward's forms whose words wait over a menu press (keptDrafts.jsx).
describe("a kept form in a case window", () => {
  const KEPT = SAVES.filter(([, open, method]) => open === steward && !["updateCase", "renameCase"].includes(method));
  const settled = () => act(async () => { await new Promise((done) => { setTimeout(done, 20); }); });
  const visit = async ([, , method, , needs], write, onClose = vi.fn()) => {
    function App({ shown }) {
      return <LanguageProvider lang="en"><KeptDraftsProvider keeper={useKeeper("one")}>{shown
        && <StewardCaseDialog item={item} actorId="steward-1" api={api} onNotice={vi.fn()} onClose={onClose} />}</KeptDraftsProvider></LanguageProvider>;
    }
    const api = { loadCaseworkCase: async () => tools, ...(typeof needs === "function" ? needs() : needs), [method]: write };
    const page = render(<App shown />);
    await screen.findByRole("tablist");
    return { onClose, dialog: screen.getByRole("dialog"), leave: () => page.rerender(<App shown={false} />),
      back: async () => { page.rerender(<App shown />); await screen.findByRole("tablist"); return screen.getByRole("dialog"); } };
  };
  // Whether a change of hat or chapter would ask about words that wait.
  const waiting = () => { let free; act(() => { free = allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return !free; };

  it.each(KEPT)("%s leaves no words behind once it was saved, although the read after it never ends", async (...save) => {
    const answer = Promise.withResolvers();
    const { dialog, leave, onClose } = await visit(save, vi.fn(() => answer.promise));
    const box = await save[3](dialog, "en");
    await act(async () => { fireEvent.submit(box.form); });
    WAYS.Escape();
    expect(await within(dialog).findByText(words("en", "stillSending"))).toBeVisible();
    await act(async () => { answer.resolve({}); });
    await settled();
    WAYS.Escape();
    await waitFor(() => { fireEvent.transitionEnd(dialog.parentElement ?? document.body); expect(onClose).toHaveBeenCalled(); });
    leave();
    expect(waiting()).toBe(false);
  });

  it.each(KEPT)("%s keeps its words when it is refused, until they are discarded", async (...save) => {
    const { dialog, leave, onClose } = await visit(save, vi.fn(async () => { throw Object.assign(new Error("refused"), { code: "22023" }); }));
    const box = await save[3](dialog, "en");
    await act(async () => { fireEvent.submit(box.form); });
    await settled();
    WAYS.Escape();
    await waitFor(() => expect(question("en")).toBeVisible());
    fireEvent.click(question("en"));
    expect(onClose).toHaveBeenCalledOnce();
    leave();
    expect(waiting()).toBe(false);
  });

  const NOTE = SAVES.find(([, , method]) => method === "addStewardCaseNote");

  it("holds the window over a save from the visit before, and lets go once that one is answered", async () => {
    const answer = Promise.withResolvers();
    const { dialog, leave, back, onClose } = await visit(NOTE, vi.fn(() => answer.promise));
    const box = await NOTE[3](dialog, "en");
    await act(async () => { fireEvent.submit(box.form); });
    leave();
    const again = await back();
    await waitFor(() => expect(field(again, "note")).toHaveValue("Example words"));
    WAYS.Escape();
    expect(await within(again).findByText(words("en", "stillSending"))).toBeVisible();
    expect(question("en")).toBeNull();
    await act(async () => { answer.resolve({}); });
    await waitFor(() => expect(within(again).queryByText(words("en", "stillSending"))).toBeNull());
    await settled();
    WAYS.Escape();
    await waitFor(() => { fireEvent.transitionEnd(again.parentElement ?? document.body); expect(onClose).toHaveBeenCalled(); });
    expect(question("en")).toBeNull();
  });

});

describe("a refused or unanswered save whose list is read again without an end", () => {
  const never = () => new Promise(() => {});
  it.each([
    ["a contact whose answer was lost", "logMemberContact", new TypeError("Failed to fetch")],
  ])("%s is asked about, not held", async (_what, method, error) => {
    const [, , , type, needs] = SAVES.find(([, , name]) => name === method);
    let reads = 0;
    const loadMemberContacts = () => { reads += 1; return reads === 1 ? Promise.resolve({ canLog: true, contacts: [] }) : never(); };
    const dialog = await steward("en", { ...(typeof needs === "function" ? needs() : { loadMemberContacts }), [method]: vi.fn(async () => { throw error; }) }, vi.fn());
    const box = await type(dialog, "en");
    await act(async () => { fireEvent.submit(box.form); });
    WAYS.Escape();
    await waitFor(() => expect(question("en")).toBeVisible());
    expect(within(dialog).queryByText(words("en", "stillSending"))).toBeNull();
  });
});

describe("words that wait beside another save are not called saved", () => {
  const never = () => new Promise(() => {});
  const asks = async (dialog) => {
    WAYS.Escape();
    await waitFor(() => expect(question("en")).toBeVisible());
    expect(within(dialog).queryByText(words("en", "stillSending"))).toBeNull();
  };

  it("a new alert while another one is acknowledged", async () => {
    const acknowledgeCaseAlert = vi.fn(never);
    const dialog = await steward("en", { loadCaseworkCase: async () => ({ ...tools, alerts: [{ id: "a1", severity: "critical", message: "Example alert", status: "open" }] }), createCaseAlert: vi.fn(), acknowledgeCaseAlert }, vi.fn());
    fireEvent.click(within(dialog).getByRole("tab", { name: "Signals" }));
    fireEvent.click(within(dialog).getByRole("button", { name: words("en", "open.alert") }));
    fill(field(dialog, "message"), "Example words");
    fireEvent.click(within(dialog).getByRole("button", { name: "Acknowledge" }));
    expect(acknowledgeCaseAlert).toHaveBeenCalledOnce();
    await asks(dialog);
  });

  it("a note while an outcome that holds nothing typed is saved", async () => {
    const recordCaseOutcome = vi.fn(never);
    const dialog = await coordinator("en", { recordCaseOutcome }, vi.fn());
    fill(field(dialog, "note"), "Example words");
    fireEvent.submit(field(dialog, "outcome").form);
    await waitFor(() => expect(recordCaseOutcome).toHaveBeenCalledOnce());
    await asks(dialog);
  });

  it("a contact whose list is only read again by Check again", async () => {
    let reads = 0;
    const loadMemberContacts = vi.fn(() => { reads += 1; return reads === 1 ? Promise.resolve({ canLog: true, contacts: [] }) : reads === 2 ? Promise.reject(new Error("offline")) : never(); });
    const dialog = await steward("en", { loadMemberContacts, logMemberContact: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) }, vi.fn());
    const [, , , type] = SAVES.find(([, , method]) => method === "logMemberContact");
    fireEvent.submit((await type(dialog, "en")).form);
    fireEvent.click(await within(dialog).findByRole("button", { name: translate("en", "memberContacts.checkAgain") }));
    expect(loadMemberContacts).toHaveBeenCalledTimes(3);
    await asks(dialog);
  });
});

describe("a question of the case tools that was open when the save began", () => {
  const renaming = async () => {
    const answer = Promise.withResolvers();
    const renameCase = vi.fn(() => answer.promise);
    const dialog = await steward("en", { renameCase }, vi.fn());
    const box = await RENAME[3](dialog, "en");
    return { box, dialog, send: async () => { fireEvent.submit(box.form); await waitFor(() => expect(renameCase).toHaveBeenCalledOnce()); } };
  };

  it("drops nothing when Discard and close is pressed during the save", async () => {
    const { box, dialog, send } = await renaming();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change the title" }));
    const discard = within(dialog).getByRole("button", { name: "Discard and close" });
    await send();
    fireEvent.click(discard);
    expect(box).toBeVisible();
    expect(within(dialog).getByText(words("en", "stillSaving"))).toBeVisible();
    expect(discard).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Change the title" })).toHaveFocus();
  });

  it("stays on the tab when Discard and open Steps is pressed during the save", async () => {
    const { box, dialog, send } = await renaming();
    fireEvent.click(within(dialog).getByRole("tab", { name: "Steps" }));
    const discard = within(dialog).getByRole("button", { name: "Discard and open Steps" });
    await send();
    fireEvent.click(discard);
    expect(box).toBeVisible();
    expect(within(dialog).getByText(words("en", "stillSaving"))).toBeVisible();
    expect(discard).not.toBeInTheDocument();
    expect(within(dialog).getByRole("tab", { name: "Overview" })).toHaveFocus();
  });
});

describe("what counts as being saved", () => {
  const shown = (children) => render(<div>{children}</div>).container;
  const busy = { "data-busy-control": "", "aria-busy": "true" };

  it("is unsaved input whose own control or region is saving, or whose form is being sent", () => {
    expect(savingInput(null)).toBe(false);
    expect(savingInput(shown(<textarea {...busy} data-unsaved="true" readOnly />))).toBe(true);
    expect(savingInput(shown(<form data-save="sending"><textarea data-unsaved="true" readOnly /></form>))).toBe(true);
    expect(savingInput(shown(<div {...busy}><textarea data-unsaved="true" readOnly /></div>))).toBe(true);
  });

  it("is not a read beside the words, a save of another form, or a save that holds nothing typed", () => {
    // The step form reads again while its Advance button waits: nothing is sent.
    expect(savingInput(shown(<form aria-busy="true"><textarea data-busy-control="" data-unsaved="true" readOnly /><button {...busy}>Advance</button></form>))).toBe(false);
    expect(savingInput(shown(<><form><textarea data-unsaved="true" readOnly /><button>Save</button></form><form><button {...busy}>Save</button></form></>))).toBe(false);
    expect(savingInput(shown(<form data-waits="true"><textarea {...busy} data-unsaved="true" readOnly /></form>))).toBe(false);
    expect(savingInput(shown(<form data-save="saved"><textarea {...busy} data-unsaved="true" readOnly /></form>))).toBe(false);
    expect(savingInput(shown(<form data-save="sending"><textarea data-unsaved="false" readOnly /></form>))).toBe(false);
  });
});
