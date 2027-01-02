import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { VotingView } from "../src/views/VotingView.jsx";

afterEach(() => {
  clearDeviceParityState();
});

const surfaces = [
  { name: "phone", desktop: false, field: "Suggest a poll question", submit: "Send" },
  { name: "desktop", desktop: true, field: "Suggest a poll", submit: "Submit for review" },
];

function renderVoting(desktop, onSuggestPoll) {
  return render(
    <LanguageProvider lang="en">
      <VotingView data={fallbackData} demo desktop={desktop} onPlanAction={vi.fn()} onSuggestPoll={onSuggestPoll} />
    </LanguageProvider>,
  );
}

describe.each(surfaces)("VotingView poll suggestion on $name", ({ desktop, field, submit }) => {
  it("offers another suggestion after a handoff and starts it empty", async () => {
    const onSuggestPoll = vi.fn().mockResolvedValue(undefined);
    renderVoting(desktop, onSuggestPoll);
    fireEvent.change(screen.getByRole("textbox", { name: field }), { target: { value: "Parking survey" } });
    fireEvent.click(screen.getByRole("button", { name: submit }));
    fireEvent.click(await screen.findByRole("button", { name: "Suggest another poll" }));
    expect(screen.getByRole("textbox", { name: field })).toHaveValue("");
    expect(onSuggestPoll).toHaveBeenCalledWith("Parking survey", "chapter", expect.any(String));
  });

  it("keeps the text when the handoff is rejected", async () => {
    const onSuggestPoll = vi.fn().mockRejectedValue(new Error("offline"));
    renderVoting(desktop, onSuggestPoll);
    fireEvent.change(screen.getByRole("textbox", { name: field }), { target: { value: "Parking survey" } });
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(onSuggestPoll).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: submit })).not.toBeDisabled());
    expect(screen.getByRole("textbox", { name: field })).toHaveValue("Parking survey");
    expect(screen.queryByRole("button", { name: "Suggest another poll" })).toBeNull();
  });
});

// #15782: a suggestion is a message to the Stewards. Its key lasts as long as
// the words in the box, however late they are sent again.
describe.each([["en", "Suggest a poll", "Submit for review"], ["es", "Sugerir una encuesta rápida", "Enviar a revisión"]])("a poll suggestion whose answer was lost (%s)", (lang, field, submit) => {
  it("keeps one key while its words stay, and takes a new one once the box was emptied", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const onSuggestPoll = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
      render(<LanguageProvider lang={lang}><VotingView data={fallbackData} demo desktop onPlanAction={vi.fn()} onSuggestPoll={onSuggestPoll} /></LanguageProvider>);
      const box = screen.getByRole("textbox", { name: field });
      const send = async (times) => {
        fireEvent.click(screen.getByRole("button", { name: submit }));
        await waitFor(() => expect(onSuggestPoll).toHaveBeenCalledTimes(times));
        await waitFor(() => expect(screen.getByRole("button", { name: submit })).not.toHaveAttribute("aria-busy", "true"));
      };
      fireEvent.change(box, { target: { value: "Parking survey" } });
      await send(1);
      vi.setSystemTime(Date.now() + 60 * 60_000);
      await send(2);
      fireEvent.change(box, { target: { value: "" } });
      fireEvent.change(box, { target: { value: "Parking survey" } });
      await send(3);
      const keys = onSuggestPoll.mock.calls.map((call) => call[2]);
      expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
      expect(keys[1]).toBe(keys[0]);
      expect(keys[2]).not.toBe(keys[0]);
    } finally { vi.useRealTimers(); }
  });
});

// UX-UG-AUDIT-WEB-DISABLED-BUTTONS-20261207 (#12834, U02-172): the
// desktop "Submit for review" was a pale, unexplained disabled bar while the
// poll question was empty. It now says what it waits for, in both languages,
// stays reachable, and sends nothing until there is a question.
describe("VotingView desktop poll suggestion before a question is written", () => {
  it.each([
    ["en", "Submit for review", "Write your poll question first."],
    ["es", "Enviar a revisión", "Escribe primero la pregunta de la encuesta rápida."],
  ])("names what Submit for review waits for (%s)", (lang, submit, reason) => {
    const onSuggestPoll = vi.fn();
    render(
      <LanguageProvider lang={lang}>
        <VotingView data={fallbackData} demo desktop onPlanAction={vi.fn()} onSuggestPoll={onSuggestPoll} />
      </LanguageProvider>,
    );
    const button = screen.getByRole("button", { name: submit });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription(reason);
    fireEvent.click(button);
    expect(onSuggestPoll).not.toHaveBeenCalled();
  });
});
