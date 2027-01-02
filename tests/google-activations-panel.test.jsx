// REQ-UG-ORG-CALENDAR-PUSH-SYNC-20261001 (the Google Wallet pass was retired, #12909):
// the administrator's honest setup surface. Each state names what is missing;
// no control is offered that cannot complete.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleActivationsPanel } from "../src/features/integrations/GoogleActivationsPanel.jsx";
import { loadGoogleActivations, saveOrganizationCalendarId } from "../src/features/integrations/googleActivations.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildMi1FeatureActor, createSupabaseIntegrationStore } from "../src/lib/mi1FeatureWiring.js";
import { IntegrationsView } from "../src/views/IntegrationsView.jsx";
import { expectHeldWriteFocus, expectOneWriteFromOneTick } from "./helpers/busyWriteFocus.js";
import { PORTAL_ORIGIN } from "./helpers/fictional-provider.js";

// The official service's hosts are not in this edition; the fictional provider stands in.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

function client(rpcResult = { data: {}, error: null }) {
  return {
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "admin-token" } }, error: null }) },
    rpc: vi.fn().mockResolvedValue(rpcResult),
  };
}
function status(calendar) {
  return { ok: true, status: 200, json: async () => ({ calendar }) };
}
const unsetCalendar = { configured: false, enabled: true, scope: "public_events", connection: null, copiedEvents: 0, failingEvents: 0 };
const connectedCalendar = {
  configured: true, enabled: true, scope: "all_events", copiedEvents: 4, failingEvents: 1,
  connection: { status: "connected", accountEmail: "office@example.org", calendarId: "primary", lastRunAt: "2026-10-02T20:00:00Z", lastErrorCode: null },
};

let assign;
beforeEach(() => {
  assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, search: "", assign });
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => { vi.unstubAllGlobals(); });

// Tooling ledger 438: the panel was drawn once per client, so after the
// administrator switched organization it kept the earlier organization's
// Google status, and that organization's late answer still landed in it.
describe("GoogleActivationsPanel on the Integrations page", () => {
  const actor = (organizationId) => buildMi1FeatureActor({ userId: "admin-a", organizationId, roles: ["admin"], mfaSatisfied: true, selectedHat: "admin" });
  const store = createSupabaseIntegrationStore({
    async rpc(name) {
      return name === "get_scim_control" || name === "get_sso_control" ? { data: { released: false } } : { data: [] };
    },
  });

  it("reads the new organization's activations after a switch and drops the earlier organization's late answer", async () => {
    let answerFirst;
    fetch.mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }));
    fetch.mockResolvedValueOnce(status(connectedCalendar));
    // The server's selected membership is the organization the page works in.
    let selected = "11111111-1111-4111-8111-111111111111";
    const api = client();
    api.rpc.mockImplementation(async (name) => (name === "get_my_chapter_memberships"
      ? { data: [{ selected: true, organizationId: selected, chapterId: null, organizationRoles: ["admin"], chapterRoles: [] }], error: null }
      : { data: {}, error: null }));
    const page = (organizationId) => <LanguageProvider lang="en"><IntegrationsView actor={actor(organizationId)} client={api} store={store} /></LanguageProvider>;
    const view = render(page(selected));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    selected = "22222222-2222-4222-8222-222222222222";
    view.rerender(page(selected));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/office@example\.org/)).toBeVisible();

    await act(async () => { answerFirst(status(unsetCalendar)); });
    expect(screen.getByText("Connected as office@example.org.")).toBeVisible();
    expect(screen.getAllByText("Organization calendar")).toHaveLength(1);
  });
});

describe("GoogleActivationsPanel", () => {
  // An activation that is not set up shows its title and summary only; the
  // operator's notes and the repository path of the setup guide never reach
  // the organization administrator. Google Wallet passes (the membership
  // card) are left out of Union Ground.
  it("shows the calendar activation that is not set up as off, with no operator notes, file path or connect control", async () => {
    fetch.mockResolvedValueOnce(status(unsetCalendar));
    const { container } = render(<GoogleActivationsPanel client={client()} />);
    expect(await screen.findByText("Organization calendar")).toBeVisible();
    // #12909: no Google Wallet anywhere.
    expect(container.textContent).not.toMatch(/Wallet/);
    expect(screen.getByText(/Each stays off until it is set up/)).toBeVisible();
    expect(container.textContent).not.toMatch(/operator|docs\/|\.md\b/);
    expect(screen.queryByRole("button", { name: "Connect Google Calendar" })).not.toBeInTheDocument();
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe("/api/google-activations?action=status");
    expect(options.headers.Authorization).toBe("Bearer admin-token");
  });

  it.each([
    ["en", "last run Oct 2, 2026, 4:00 PM EDT"],
    ["es", "última ejecución 2 oct 2026, 4:00 p. m. EDT"],
  ])("shows the calendar sync timestamp in the shared zone for %s", async (lang, label) => {
    fetch.mockResolvedValueOnce(status(connectedCalendar));
    render(<LanguageProvider lang={lang}><GoogleActivationsPanel client={client()} /></LanguageProvider>);
    expect(await screen.findByText(label, { exact: false })).toBeVisible();
  });

  it("starts the Google consent when configured but not connected", async () => {
    fetch.mockResolvedValueOnce(status({ ...unsetCalendar, configured: true }))
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?x=1" }) })
      .mockResolvedValueOnce(status({ ...unsetCalendar, configured: true }));
    render(<GoogleActivationsPanel client={client()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect Google Calendar" }));
    // A configured wallet flag from an older server never surfaces a wallet row.
    expect(screen.queryByText(/Google Wallet|membership card/i)).not.toBeInTheDocument();
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1"));
    expect(fetch.mock.calls[1][0]).toBe("/api/google-activations?action=calendar-start");
  });

  it("opens the calendar connect on the site address when started from another host (#9557)", async () => {
    fetch.mockResolvedValueOnce(status({ ...unsetCalendar, configured: true }))
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "use-site-address", siteAddress: PORTAL_ORIGIN }) })
      .mockResolvedValueOnce(status({ ...unsetCalendar, configured: true }));
    render(<GoogleActivationsPanel client={client()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect Google Calendar" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`${PORTAL_ORIGIN}/m/integrations`));
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("opens nothing for a refused start, a site address that is not a bare https origin, or a consent address off Google", async () => {
    const configured = () => status({ ...unsetCalendar, configured: true });
    fetch.mockResolvedValueOnce(configured())
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ error: "not-authorized" }) })
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "use-site-address", siteAddress: "https://evil.example/path" }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ authorizationUrl: "https://evil.example/consent" }) })
      .mockResolvedValue(configured());
    render(<GoogleActivationsPanel client={client()} />);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      fireEvent.click(await screen.findByRole("button", { name: "Connect Google Calendar" }));
      await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.endsWith("calendar-start"))).toHaveLength(attempt));
    }
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows the live connection, saves a calendar id and disconnects after confirmation", async () => {
    const rpcClient = client({ data: { connection: { calendarId: "team@group.calendar.google.com" } }, error: null });
    fetch.mockResolvedValue(status(connectedCalendar));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<GoogleActivationsPanel client={rpcClient} />);
    expect(await screen.findByText("Connected as office@example.org.")).toBeVisible();
    expect(screen.getByText(/Copies: all campaign meetings · 4 meetings copied · 1 waiting to retry · last run/)).toBeVisible();
    fireEvent.change(screen.getByRole("textbox", { name: "Calendar ID" }), { target: { value: "team@group.calendar.google.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save calendar" }));
    await waitFor(() => expect(rpcClient.rpc).toHaveBeenCalledWith("set_organization_calendar_push_calendar", { p_calendar_id: "team@group.calendar.google.com" }));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(rpcClient.rpc).toHaveBeenCalledWith("disconnect_organization_calendar_push", {}));
  });

  it("asks for a reconnect after Google access was revoked and reports a switched-off push", async () => {
    fetch.mockResolvedValueOnce(status({ ...connectedCalendar, enabled: false, connection: { ...connectedCalendar.connection, status: "error", lastErrorCode: "grant_revoked", accountEmail: null } }));
    render(<GoogleActivationsPanel client={client()} />);
    expect(await screen.findByText(/Connect again to resume copies/)).toBeVisible();
    expect(screen.getByText("Copies are turned off in Feature switches & limits.")).toBeVisible();
    expect(screen.getByText(/the organization's Google account, but the last copy run had a problem/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Connect Google Calendar" })).toBeVisible();
  });

  it("renders nothing for a non-administrator and offers a retry on a load failure", async () => {
    fetch.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ error: "not-authorized" }) });
    const { container, unmount } = render(<GoogleActivationsPanel client={client()} />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    unmount();
    fetch.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) }).mockResolvedValueOnce(status(unsetCalendar));
    render(<GoogleActivationsPanel client={client()} />);
    expect(await screen.findByText("Google activation status could not be loaded.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
    expect(await screen.findByText("Organization calendar")).toBeVisible();
    expect(screen.queryByText("Google activation status could not be loaded.")).toBeNull();
  });

  it("shows the OAuth callback outcome and reports a failed action", async () => {
    vi.stubGlobal("location", { ...window.location, search: "?calendar_push=failed", assign });
    fetch.mockResolvedValueOnce(status(connectedCalendar));
    const rpcClient = client({ data: null, error: { message: "denied", status: 403 } });
    render(<GoogleActivationsPanel client={rpcClient} />);
    expect(await screen.findByText(/Google Calendar was not connected/)).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Save calendar" }));
    expect(await screen.findByText("The calendar save could not be confirmed. Reload the page to check the saved ID before trying again.")).toBeVisible();
  });

  describe.each([
    {
      lang: "en", idLabel: "Calendar ID", save: "Save calendar", saved: "Calendar saved.",
      format: "Use 1–255 characters. Allowed characters are A–Z, a–z, 0–9 and . _ @ # + -.",
      invalid: "Enter a calendar ID in the format shown.",
    },
    {
      lang: "es", idLabel: "ID del calendario", save: "Guardar calendario", saved: "Calendario guardado.",
      format: "Usa de 1 a 255 caracteres. Puedes usar de la A a la Z, de la a a la z, del 0 al 9 y los símbolos . _ @ # + -.",
      invalid: "Introduce un ID de calendario con el formato indicado.",
    },
  ])("calendar save feedback in $lang", ({ lang, idLabel, save, saved, format, invalid }) => {
    it("shows the format before Save and preserves a malformed draft without making a request", async () => {
      const rpcClient = client();
      fetch.mockResolvedValue(status(connectedCalendar));
      render(<LanguageProvider lang={lang}><GoogleActivationsPanel client={rpcClient} /></LanguageProvider>);
      const id = await screen.findByRole("textbox", { name: idLabel });
      const form = within(id.form);
      expect(id).toHaveAccessibleDescription(expect.stringContaining(format));
      for (const draft of ["bad id!", "a".repeat(256)]) {
        fireEvent.change(id, { target: { value: draft } });
        fireEvent.click(form.getByRole("button", { name: save }));
        expect(await form.findByRole("alert")).toHaveTextContent(invalid);
        expect(id).toHaveAttribute("aria-invalid", "true");
        expect(id).toHaveAccessibleErrorMessage(invalid);
        expect(id).toHaveValue(draft);
      }
      expect(rpcClient.rpc).not.toHaveBeenCalled();
    });

    it("confirms a save using the redacted result", async () => {
      const calendarId = "Team_1@calendar.example";
      const rpcClient = client({ data: { connection: { calendarId } }, error: null });
      fetch.mockResolvedValue(status(connectedCalendar));
      render(<LanguageProvider lang={lang}><GoogleActivationsPanel client={rpcClient} /></LanguageProvider>);
      const id = await screen.findByRole("textbox", { name: idLabel });
      const form = within(id.form);
      fireEvent.change(id, { target: { value: ` ${calendarId} ` } });
      fireEvent.click(form.getByRole("button", { name: save }));
      expect(await form.findByText(SPOKEN)).toHaveTextContent(saved);
      expect(id).toHaveValue(calendarId);
      expect(rpcClient.rpc).toHaveBeenCalledExactlyOnceWith("set_organization_calendar_push_calendar", { p_calendar_id: calendarId });
    });
  });

  it.each([
    [{ code: "22023", message: "invalid calendar id" }, "Enter a calendar ID in the format shown."],
    [{ code: "42501", message: "mfa required" }, "Complete two-step verification before saving the calendar."],
    [{ code: "55000", message: "organization calendar is not connected" }, "Google Calendar is no longer connected. Reload the page to connect it again."],
    [{ code: "42501", message: "invalid calendar id" }, "The calendar save could not be confirmed."],
    [{ code: "42501", message: "not authorized" }, "The calendar save could not be confirmed."],
  ])("handles the exact save refusal or reports an unconfirmed result (%j)", async (error, expected) => {
    fetch.mockResolvedValue(status(connectedCalendar));
    render(<GoogleActivationsPanel client={client({ data: null, error })} />);
    const id = await screen.findByRole("textbox", { name: "Calendar ID" });
    fireEvent.change(id, { target: { value: "team@example.org" } });
    fireEvent.click(within(id.form).getByRole("button", { name: "Save calendar" }));
    expect(await within(id.form).findByRole("alert")).toHaveTextContent(expected);
    expect(id).toHaveValue("team@example.org");
  });

  it("keeps the draft when the reply does not confirm the submitted ID", async () => {
    fetch.mockResolvedValue(status(connectedCalendar));
    const rpcClient = client({ data: { connection: { calendarId: "other@example.org" } }, error: null });
    render(<GoogleActivationsPanel client={rpcClient} />);
    const id = await screen.findByRole("textbox", { name: "Calendar ID" });
    const form = within(id.form);
    fireEvent.change(id, { target: { value: "team@example.org" } });
    fireEvent.click(form.getByRole("button", { name: "Save calendar" }));
    expect(await form.findByRole("alert")).toHaveTextContent("The calendar save could not be confirmed.");
    expect(form.queryByText(SPOKEN)).not.toBeInTheDocument();
    expect(id).toHaveValue("team@example.org");
  });

  it("keeps the draft when the save request loses its response", async () => {
    fetch.mockResolvedValue(status(connectedCalendar));
    const rpcClient = client();
    rpcClient.rpc.mockRejectedValueOnce(new TypeError("Connection interrupted"));
    render(<GoogleActivationsPanel client={rpcClient} />);
    const id = await screen.findByRole("textbox", { name: "Calendar ID" });
    const form = within(id.form);
    fireEvent.change(id, { target: { value: "team@example.org" } });
    fireEvent.click(form.getByRole("button", { name: "Save calendar" }));
    expect(await form.findByRole("alert")).toHaveTextContent("The calendar save could not be confirmed.");
    expect(id).toHaveValue("team@example.org");
    expect(form.queryByText("Connection interrupted")).not.toBeInTheDocument();
  });
});

// The calendar controls share one busy state and one lock.
describe("GoogleActivationsPanel while a calendar change runs", () => {
  it("keeps Save calendar focused and pending while the save runs, with Disconnect pending too", async () => {
    const rpcClient = client();
    fetch.mockResolvedValue(status(connectedCalendar));
    render(<GoogleActivationsPanel client={rpcClient} />);
    const save = await screen.findByRole("button", { name: "Save calendar" });
    await expectHeldWriteFocus(rpcClient.rpc, save, () => {
      fireEvent.click(save);
      const disconnect = screen.getByRole("button", { name: "Disconnect" });
      expect(disconnect).toBeEnabled();
      expect(disconnect).toHaveAttribute("aria-disabled", "true");
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Disconnect" })).not.toHaveAttribute("aria-disabled"));
  });

  it("sends one calendar change when Save calendar and Disconnect are pressed in the same tick", async () => {
    const rpcClient = client();
    fetch.mockResolvedValue(status(connectedCalendar));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<GoogleActivationsPanel client={rpcClient} />);
    const save = await screen.findByRole("button", { name: "Save calendar" });
    const disconnect = screen.getByRole("button", { name: "Disconnect" });
    await expectOneWriteFromOneTick(rpcClient.rpc, [() => fireEvent.click(save), () => fireEvent.click(disconnect)]);
    // The lock ends with the change: Disconnect sends from the next press.
    await waitFor(() => expect(disconnect).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(disconnect);
    await waitFor(() => expect(rpcClient.rpc).toHaveBeenCalledWith("disconnect_organization_calendar_push", {}));
  });
});

describe("client helpers", () => {
  it("normalizes the status payload and refuses an invalid calendar id locally", async () => {
    fetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ calendar: { scope: "weird", connection: "x" } }) });
    expect(await loadGoogleActivations(client())).toEqual({
      calendar: { configured: false, enabled: false, scope: "public_events", connection: null, copiedEvents: 0, failingEvents: 0 },
    });
    await expect(saveOrganizationCalendarId(client(), "bad id!")).rejects.toThrow(/Invalid calendar id/);
    const noSession = { auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }) } };
    await expect(loadGoogleActivations(noSession)).rejects.toMatchObject({ status: 401 });
  });
});
