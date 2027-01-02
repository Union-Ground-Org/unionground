import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { deviceParityValue } from "../src/lib/deviceParity.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

// The developer form's published-text check and its own server, as fixtures.
vi.mock("../src/features/appFeedback/appFeedbackPublication.js", () => ({ appFeedbackPublished: async () => true }));
vi.mock("../src/features/appFeedback/feedbackTransport.js", () => ({
  postFeedback: (client, action, args) => client.rpc(action, args),
}));

const data = { member: { id: "fictional", chapterId: "cedar" }, roles: [], product: { intake: [] } };
const view = (save, selectedHat = "member", lang = "en") => <LanguageProvider lang={lang}>
  <ProductHubView data={data} intakePractice onCreateIntake={save} connectionActor={{ selectedHat }} />
</LanguageProvider>;

function openReport() {
  fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
  const dialog = within(screen.getByRole("dialog", { name: "Report or ask" }));
  return {
    dialog, title: dialog.getByLabelText("Title"), details: dialog.getByLabelText("Details"),
    category: dialog.getByRole("combobox"), submit: dialog.getByRole("button", { name: "Practice sending" }),
  };
}

const type = (field, value) => fireEvent.change(field, { target: { value } });

describe("shared chapter practice form", () => {
  it("never prefills or submits the separately admitted developer form from chapter practice", async () => {
    const context = { role: "member", union: "Fictional chapter", demo: true, limit: { perSession: 5, allSessions: 200, hours: 24, retryAt: null } };
    const client = { rpc: vi.fn(async (name) => ({ data: name === "get_app_feedback_destination" ? "developers" : name === "get_my_app_feedback_context"
      ? { released: true, context } : { released: true, rows: [], hasOlder: false }, error: null })) };
    render(<LanguageProvider lang="en"><ProductHubView intakePractice onCreateIntake={vi.fn()}
      data={{ ...data, member: { ...data.member, organizationId: "fictional-org" } }} institutionalClient={client} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    await screen.findByRole("button", { name: "App feedback" });
    const { title, details, category, submit } = openReport();
    // Once the developer form is released, practice offers the other four too.
    expect(within(category).queryByRole("option", { name: "App feedback" })).toBeNull();
    type(category, "question");
    type(title, "Practice title");
    type(details, "Private chapter words");
    fireEvent.click(submit);
    fireEvent.click(await screen.findByRole("button", { name: "App feedback" }));
    expect(await screen.findByRole("textbox", { name: "Your feedback" })).toHaveValue("");
    expect(client.rpc.mock.calls.some(([name]) => name === "send_app_feedback")).toBe(false);
    expect(JSON.stringify(client.rpc.mock.calls)).not.toContain("Private chapter words");
  });

  it("keeps a refused draft in the dialog only, validates trimmed words and accepts a corrected retry", async () => {
    const save = vi.fn().mockRejectedValueOnce({ code: "42501", hint: "shared-demo-practice-only" })
      .mockRejectedValueOnce(new Error("interrupted")).mockResolvedValue(undefined);
    render(view(save));
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    const { dialog, title, details, category, submit } = openReport();
    type(category, "safety");
    type(title, "   ");
    type(details, "Fictional concern");
    fireEvent.submit(submit.form);
    expect(save).not.toHaveBeenCalled();
    expect(title).toHaveFocus();
    expect(dialog.getByRole("alert")).toHaveTextContent("Enter text, not just spaces.");
    type(title, "Fictional title");
    expect(dialog.queryByRole("alert")).toBeNull();
    fireEvent.click(submit);
    expect(await dialog.findByRole("alert")).toHaveTextContent("Practice only. The demo did not keep this.");
    expect(title).toHaveValue("Fictional title");
    expect(details).toHaveValue("Fictional concern");
    expect(category).toHaveValue("safety");
    expect(deviceParityValue("hub.dialog")).toEqual({ type: "intake" });
    fireEvent.click(submit);
    expect(await dialog.findByRole("alert")).toHaveTextContent("Nothing was sent or saved. Try again.");
    expect(details).toHaveValue("Fictional concern");
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(save).toHaveBeenCalledTimes(3);
    expect(openReport().title).toHaveValue("");
  });

  // #15533: only spaces are called spaces; an untouched field is left alone.
  it.each([
    ["en", "Be heard", "Report or ask", "Enter text, not just spaces."],
    ["es", "Hazte oír", "Reportar o preguntar", "Escribe texto, no solo espacios."],
  ])("names spaces only in a field that holds them, never in one left empty (%s)", (lang, tab, open, message) => {
    render(view(vi.fn(), "member", lang));
    fireEvent.click(screen.getByRole("button", { name: tab }));
    fireEvent.click(screen.getByRole("button", { name: open }));
    const dialog = within(screen.getByRole("dialog", { name: open }));
    for (const field of dialog.getAllByRole("textbox")) {
      fireEvent.focus(field);
      fireEvent.blur(field);
      expect(dialog.queryByRole("alert")).toBeNull();
      expect(field).toBeRequired();
      expect(field).toBeInvalid();
      expect(field).toHaveAttribute("aria-invalid", "false");
      type(field, "   ");
      fireEvent.blur(field);
      expect(dialog.getByRole("alert")).toHaveTextContent(message);
      expect(field).toHaveAttribute("aria-invalid", "true");
      // Emptied again, there are no spaces left to name.
      type(field, "");
      fireEvent.blur(field);
      expect(dialog.queryByRole("alert")).toBeNull();
      type(field, "   ");
      fireEvent.blur(field);
      type(field, " Fictional words ");
      expect(dialog.queryByRole("alert")).toBeNull();
      expect(field).toHaveAttribute("aria-invalid", "false");
    }
  });

  it("opens an empty form when the visit changes and keeps the words while it does not", () => {
    const visit = (id) => <LanguageProvider lang="en">
      <ProductHubView data={data} intakePractice intakePracticeVisit={id} onCreateIntake={vi.fn()} connectionActor={{ selectedHat: "member" }} />
    </LanguageProvider>;
    const app = render(visit(4));
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    type(openReport().title, "First visit");
    app.rerender(visit(4));
    expect(screen.getByLabelText("Title")).toHaveValue("First visit");
    app.rerender(visit(5));
    expect(screen.getByLabelText("Title")).toHaveValue("");
  });

  it("discards cancelled words and ignores repeat submits and late completion after a hat change", async () => {
    let complete;
    const save = vi.fn(() => new Promise((resolve) => { complete = resolve; }));
    const app = render(view(save));
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    const cancelled = openReport();
    type(cancelled.title, "Not for the next visitor");
    fireEvent.click(cancelled.dialog.getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const { title, details, submit } = openReport();
    expect(title).toHaveValue("");
    type(title, "Practice");
    type(details, "Transient words");
    fireEvent.submit(submit.form);
    fireEvent.submit(submit.form);
    expect(save).toHaveBeenCalledOnce();
    expect(submit).toHaveTextContent("Practicing…");
    app.rerender(view(save, "steward"));
    const next = screen.getByLabelText("Details");
    expect(next).toHaveValue("");
    type(next, "New draft");
    await act(async () => complete());
    expect(next).toBeInTheDocument();
    expect(next).toHaveValue("New draft");
  });
});
