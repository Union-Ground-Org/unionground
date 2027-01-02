import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaseworkHubPanel } from "../src/components/CaseworkHubPanel.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { MemberApiError } from "../src/lib/memberApiError.js";

// #16739: after a lost answer the Casework hub said that the action could not be
// saved, although it may be stored, and it did not read the hub again.

afterEach(cleanup);

const pattern = {
  id: "pt1", subject_label: "Supervisor X", report_count: 3, status: "flagged", disposition: "", reviewed_at: null, reviewed_by: null,
  casework_retaliation_pattern_notes: [],
};
const hub = (patterns = [pattern]) => ({ workspaces: [], drafts: [], templates: [], patterns });
const stored = (fields) => hub([{
  ...pattern, status: "dismissed", disposition: "Schedule was posted before", reviewed_at: "2026-12-31T20:00:00.123456+00:00", reviewed_by: "me",
  casework_retaliation_pattern_notes: [{ id: "n1", body: "Asked for the schedule" }], ...fields,
}]);
const dropped = () => new MemberApiError("Issue work", { code: "", message: "TypeError: Failed to fetch" });
const refusal = () => new MemberApiError("Issue work", { code: "42501", message: "permission denied" });

const languages = [
  ["en", {
    failed: "That issue work action could not be saved.", workspace: "Workspace title", create: "Create workspace", status: "Review status", disposition: "Disposition",
    note: "Investigation note (optional)", save: "Save review", already: "Your review was already saved.", scanPatterns: "Scan reports",
    changed: "Somebody changed this first. The hub was read again; check it and try again. Your text is still here.",
  }],
  ["es", {
    failed: "No se pudo guardar esa acción.", workspace: "Nombre del espacio", create: "Crear espacio", status: "Estado de revisión", disposition: "Disposición",
    note: "Nota de investigación (opcional)", save: "Guardar revisión", already: "Tu revisión ya estaba guardada.", scanPatterns: "Analizar informes",
    changed: "Alguien lo cambió antes. Se volvió a cargar el centro de asuntos; revísalo e inténtalo de nuevo. Tu texto sigue aquí.",
  }],
];

describe.each(languages)("the Issue work hub after a lost answer, in %s", (lang, words) => {
  const unconfirmed = t(lang, "offline.unconfirmed");
  const stale = t(lang, "casework.hubNotReadAgain");
  const onNotice = vi.fn();
  let api;
  beforeEach(() => {
    onNotice.mockReset();
    api = {
      loadCaseworkHub: vi.fn().mockResolvedValue(hub()), createBargainingWorkspace: vi.fn().mockResolvedValue({}),
      scanRetaliationPatterns: vi.fn().mockResolvedValue({}), reviewRetaliationPattern: vi.fn().mockResolvedValue({}),
    };
  });
  const ui = () => <LanguageProvider lang={lang}><CaseworkHubPanel chapterId="chapter-a" viewerId="me" api={api} onNotice={onNotice} /></LanguageProvider>;
  const field = (label) => screen.getByLabelText(label, { selector: "input, textarea, select" });
  const type = (label, value) => fireEvent.change(field(label), { target: { value } });
  const press = (name) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
  async function open() {
    const view = render(ui());
    await screen.findByText("Supervisor X", { exact: false });
    return view;
  }
  const actions = [
    ["a new workspace", "createBargainingWorkspace", async () => {
      type(words.workspace, "Contract 2028");
      await act(async () => { fireEvent.submit(field(words.workspace).closest("form")); });
    }],
    ["the report scan", "scanRetaliationPatterns", () => press(words.scanPatterns)],
    ["a pattern review", "reviewRetaliationPattern", async () => { type(words.disposition, "Schedule was posted before"); await press(words.save); }],
  ];

  it.each(actions)("does not call %s failed, and reads the hub again", async (_name, call, go) => {
    api[call].mockRejectedValue(dropped());
    await open();
    await go();
    await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(2));
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(unconfirmed);
    expect(api[call]).toHaveBeenCalledOnce();
  });

  it.each(actions)("keeps today's words when %s is refused, and reads nothing", async (_name, call, go) => {
    api[call].mockRejectedValue(refusal());
    await open();
    await go();
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(words.failed);
    expect(api.loadCaseworkHub).toHaveBeenCalledOnce();
  });

  it("says so too when the hub cannot be read again, and keeps what was typed", async () => {
    api.createBargainingWorkspace.mockRejectedValue(dropped());
    await open();
    api.loadCaseworkHub.mockRejectedValue(dropped());
    await actions[0][2]();
    await waitFor(() => expect(onNotice).toHaveBeenLastCalledWith(`${unconfirmed} ${stale}`));
    expect(field(words.workspace)).toHaveValue("Contract 2028");
  });

  it("does the same for somebody who left the hub and came back before the answer got lost", async () => {
    let lose;
    api.createBargainingWorkspace.mockReturnValue(new Promise((_resolve, reject) => { lose = () => reject(dropped()); }));
    const view = await open();
    await actions[0][2]();
    view.unmount();
    await open();
    await act(async () => { lose(); });
    await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(3));
    expect(onNotice).toHaveBeenCalledExactlyOnceWith(unconfirmed);
    await waitFor(() => expect(screen.getByRole("button", { name: words.create })).not.toHaveAttribute("aria-disabled", "true"));
  });

  async function review(readAgain) {
    api.reviewRetaliationPattern.mockRejectedValueOnce(dropped());
    await open();
    type(words.status, "dismissed");
    type(words.disposition, "Schedule was posted before");
    type(words.note, "Asked for the schedule");
    api.loadCaseworkHub.mockResolvedValue(readAgain);
    await press(words.save);
    await waitFor(() => expect(api.loadCaseworkHub).toHaveBeenCalledTimes(2));
  }

  it("says that a review is already saved when it landed, and does not keep its note to be sent twice", async () => {
    await review(stored());
    expect(await screen.findByText(words.already)).toBeVisible();
    expect(field(words.note)).toHaveValue("");
    expect(field(words.disposition)).toHaveValue("Schedule was posted before");
  });

  it("keeps the typed review, and blames nobody, when it did not land", async () => {
    await review(hub());
    expect(field(words.note)).toHaveValue("Asked for the schedule");
    expect(field(words.disposition)).toHaveValue("Schedule was posted before");
    expect(field(words.status)).toHaveValue("dismissed");
    expect(screen.queryByRole("alert")).toBeNull();
    await press(words.save);
    expect(api.reviewRetaliationPattern).toHaveBeenLastCalledWith("pt1", "dismissed", "Schedule was posted before", "Asked for the schedule", null);
  });

  it("keeps the typed review and shows the stored one when a colleague saved theirs meanwhile", async () => {
    await review(stored({ reviewed_by: "colleague", status: "substantiated", disposition: "Three of three", casework_retaliation_pattern_notes: [] }));
    expect(await screen.findByText(words.changed)).toBeVisible();
    expect(screen.getByText("Three of three", { exact: false })).toBeVisible();
    expect(field(words.disposition)).toHaveValue("Schedule was posted before");
    expect(field(words.note)).toHaveValue("Asked for the schedule");
  });
});
