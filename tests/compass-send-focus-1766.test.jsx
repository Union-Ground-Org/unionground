// Ledger 1766: on the website, a mouse press on Compass's Send left focus on
// the page body once the answer settled. The sent question clears the
// composer, Send turns disabled, and the browser drops focus from a disabled
// control. Enter in the composer kept focus there. Send now hands focus back
// to the composer, the same rule the Messages composer follows, and only when
// focus is still on Send: a deliberate move during the answer is kept.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Assistant } from "../src/components/FloatingControls.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { afterRenderingUpdate, enableFocusFixup } from "./helpers/focusFixup.js";

function setup(lang) {
  enableFocusFixup();
  let settle;
  const onSend = vi.fn(() => new Promise((resolve, reject) => { settle = { resolve, reject }; }));
  render(<LanguageProvider lang={lang}><Assistant threads={[]} onClose={vi.fn()} onSend={onSend} /></LanguageProvider>);
  const composer = screen.getByRole("textbox", { name: t(lang, "compass.askAria") });
  const send = screen.getByRole("button", { name: t(lang, "guide.send") });
  composer.focus();
  fireEvent.change(composer, { target: { value: "How do I file a grievance?" } });
  return {
    composer,
    send,
    onSend,
    pressSend: () => { send.focus(); fireEvent.click(send); },
    pressEnter: () => { composer.focus(); fireEvent.submit(composer.closest("form")); },
    answer: () => act(async () => { settle.resolve(null); await afterRenderingUpdate(); }),
    fail: () => act(async () => { settle.reject(new TypeError("Private network detail")); await afterRenderingUpdate(); }),
  };
}

describe("Compass Send keeps keyboard focus after a mouse press (ledger 1766)", () => {
  for (const lang of ["en", "es"]) {
    it(`returns focus to the composer after a mouse Send is answered (${lang})`, async () => {
      const { composer, send, onSend, pressSend, answer } = setup(lang);
      pressSend();
      expect(onSend).toHaveBeenCalledTimes(1);
      await act(async () => { await afterRenderingUpdate(); });
      // While the answer is on its way, Send keeps focus (record 8435).
      expect(send).toHaveFocus();
      await answer();
      expect(composer).toHaveValue("");
      expect(send).toHaveAttribute("aria-disabled", "true");
      expect(composer).toHaveFocus();
      expect(document.activeElement).not.toBe(document.body);
    });

    it(`keeps focus in the composer after Enter, as a mouse Send now does (${lang})`, async () => {
      const { composer, onSend, pressEnter, answer } = setup(lang);
      pressEnter();
      expect(onSend).toHaveBeenCalledTimes(1);
      await answer();
      expect(composer).toHaveValue("");
      expect(composer).toHaveFocus();
    });

    it(`keeps the typed question and focus on Send when the answer fails (${lang})`, async () => {
      const { composer, send, pressSend, fail } = setup(lang);
      pressSend();
      await fail();
      expect(screen.getByRole("alert")).toHaveTextContent(t(lang, "guide.errorAnswerRetry"));
      expect(composer).toHaveValue("How do I file a grievance?");
      expect(send).toBeEnabled();
      expect(send).not.toHaveAttribute("aria-disabled");
      expect(send).toHaveFocus();
    });

    it(`does not take focus back from a control the worker moved to while waiting (${lang})`, async () => {
      const { composer, pressSend, answer } = setup(lang);
      pressSend();
      const conversation = screen.getByRole("region", { name: t(lang, "guide.conversation") });
      conversation.focus();
      await answer();
      expect(composer).toHaveValue("");
      expect(conversation).toHaveFocus();
    });

    it(`does not take focus back after the worker clicked away from Send while waiting (${lang})`, async () => {
      const { composer, send, pressSend, answer } = setup(lang);
      pressSend();
      // A click on plain page text moves focus to the body.
      send.blur();
      expect(document.activeElement).toBe(document.body);
      await answer();
      expect(composer).toHaveValue("");
      expect(composer).not.toHaveFocus();
      expect(document.activeElement).toBe(document.body);
    });
  }
});
