import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { PasswordResetView } from "../src/views/PasswordResetView.jsx";

// UX-UG-AUDIT-SIGNEDOUT-FIELD-STATES-UNCLEAR-20261207 (#12768, area
// "Reset password (web)", findings g2-035 and g5-053): the page's one action,
// "Email me a reset link", was disabled until an email was typed and drawn in
// the pale mint disabled style, so it read as broken. It is now always the
// solid primary; an empty or malformed address is refused at Send with a
// message tied to the field, and the field takes focus.

afterEach(cleanup);

function renderRequest(lang, fetcher = vi.fn()) {
  render(<LanguageProvider lang={lang}><PasswordResetView fetcher={fetcher} readToken={() => null} /></LanguageProvider>);
  const t = catalogue[lang];
  return { t, fetcher, field: screen.getByLabelText(t["auth.email"]), send: screen.getByRole("button", { name: t["reset.requestSubmit"] }) };
}

describe("asking for a reset link on the web", () => {
  for (const lang of ["en", "es"]) {
    it(`keeps Send a live primary and refuses an empty address at the field (${lang})`, () => {
      const { t, fetcher, field, send } = renderRequest(lang);
      expect(send).not.toBeDisabled();
      expect(send).not.toHaveAttribute("aria-disabled", "true");
      fireEvent.click(send);
      const message = screen.getByRole("alert");
      expect(message).toHaveTextContent(t["reset.emailRequired"]);
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(field).toHaveAccessibleDescription(t["reset.emailRequired"]);
      expect(field).toHaveFocus();
      expect(fetcher).not.toHaveBeenCalled();
    });

    it(`refuses a malformed address, and clears the error as the visitor types (${lang})`, () => {
      const { t, fetcher, field, send } = renderRequest(lang);
      fireEvent.change(field, { target: { value: "not-an-email" } });
      fireEvent.click(send);
      expect(screen.getByRole("alert")).toHaveTextContent(t["reset.emailInvalid"]);
      expect(fetcher).not.toHaveBeenCalled();
      fireEvent.change(field, { target: { value: "member@example.com" } });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(field).not.toHaveAttribute("aria-invalid");
    });
  }

  it("replaces an earlier server refusal with the field's own error", async () => {
    const t = catalogue.en;
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { "content-type": "application/json" } }));
    render(<LanguageProvider lang="en"><PasswordResetView fetcher={fetcher} readToken={() => null} /></LanguageProvider>);
    const field = screen.getByLabelText(t["auth.email"]);
    fireEvent.change(field, { target: { value: "member@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: t["reset.requestSubmit"] }));
    await screen.findByRole("alert");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: t["reset.requestSubmit"] }));
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(t["reset.emailRequired"]);
  });
});
