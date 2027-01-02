import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { buildMi1FeatureActor, createSupabaseIntegrationStore } from "../src/lib/mi1FeatureWiring.js";
import { IDENTITY_WORKSPACE_THEME, WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { IntegrationsView } from "../src/views/IntegrationsView.jsx";

const ORG = "11111111-1111-4111-8111-111111111111";

function wrap(node) {
  return render(<LanguageProvider lang="en">{node}</LanguageProvider>);
}

describe("MI1 integration-control web surface", () => {
  it.each([
    ["en", "Optional services aren’t connected until your organization finishes setting them up.", "Connections can’t be set up here right now."],
    ["es", "Los servicios opcionales no se conectan hasta que tu organización complete la configuración.", "Por ahora no puedes configurar conexiones desde aquí."],
  ])("explains why connections cannot be set up here in %s", async (lang, introduction, notice) => {
    render(<LanguageProvider lang={lang}><IntegrationsView actor={buildMi1FeatureActor({
      userId: "admin-a",
      organizationId: ORG,
      roles: ["admin"],
      mfaSatisfied: true,
      selectedHat: "admin",
    })} /></LanguageProvider>);
    expect(await screen.findByText(introduction)).toBeVisible();
    expect(screen.getByText(notice)).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByText(/connected successfully/i)).not.toBeInTheDocument();
  });

  it("summarizes only visible persisted connections in Fern's layout, Proxy included", async () => {
    const actor = buildMi1FeatureActor({ userId: "admin-a", organizationId: ORG, roles: ["admin"], mfaSatisfied: true, selectedHat: "admin" });
    const store = createSupabaseIntegrationStore({
      async rpc(name) {
        if (name === "get_scim_control" || name === "get_sso_control") {
          return { data: { organizationId: ORG, released: false } };
        }
        if (name === "list_organization_integrations") {
          return { data: [
            { provider: "twilio", status: "connected" },
            { provider: "scim", status: "connected" },
          ] };
        }
        return { data: [] };
      },
    });
    const desk = (theme) => <LanguageProvider lang="en"><WorkspaceThemeContext.Provider value={theme}>
      <IntegrationsView actor={actor} store={store} />
    </WorkspaceThemeContext.Provider></LanguageProvider>;
    const { container, rerender } = render(desk(IDENTITY_WORKSPACE_THEME));

    const active = await screen.findByText("In use", { selector: "dt" });
    expect(active.nextElementSibling).toHaveTextContent(/^1$/);
    expect(screen.queryByRole("link", { name: "Open SCIM setup" })).not.toBeInTheDocument();
    // Record 12758: Proxy, the default, has Fern's layout and keeps the summary;
    // only the plain surface, with no workspace theme, leaves it out.
    rerender(desk(IDENTITY_WORKSPACE_THEME));
    expect(container.querySelector(".fern-operations-figures")).not.toBeNull();
    rerender(desk(null));
    expect(container.querySelector(".fern-operations-figures")).toBeNull();
  });

  // Directory sync (SCIM) is held with single sign-on
  // (REQ-UG-HOLD-DIRECTORY-SYNC-WITH-SINGLE-SIGN-ON-20261117, #9037):
  // without a live backend its release cannot be read, which reads as held,
  // so nothing on the page names it, not even a load error. Released, a
  // failed setup read still shows the load error
  // (tests/integrations-scim-release-hold.test.jsx).
  it("leaves directory sync (SCIM) out without a live backend, because its release cannot be read", async () => {
    wrap(<IntegrationsView actor={buildMi1FeatureActor({
      userId: "admin-a",
      organizationId: ORG,
      roles: ["admin"],
      mfaSatisfied: true,
      selectedHat: "admin",
    })} />);
    expect(await screen.findByRole("heading", { name: "Connections" })).toBeInTheDocument();
    await Promise.resolve();
    expect(screen.queryByText("SCIM setup could not be loaded. Try again.")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open SCIM setup" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Issue SCIM token" })).not.toBeInTheDocument();
    expect(screen.queryByText(/\bSCIM\b/)).not.toBeInTheDocument();
    expect(screen.queryByText(/directory connected/i)).not.toBeInTheDocument();
  });

  it("surfaces a bounded OAuth callback failure as an actionable alert", async () => {
    window.history.pushState({}, "", "/m/integrations?constant_contact=error");
    wrap(<IntegrationsView actor={buildMi1FeatureActor({
      userId: "admin-a",
      organizationId: ORG,
      roles: ["admin"],
      mfaSatisfied: true,
      selectedHat: "admin",
    })} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Verify provider setup and try again");
    window.history.pushState({}, "", "/");
  });

  it("explains a canceled OAuth callback without implying the provider connected", async () => {
    window.history.pushState({}, "", "/m/integrations?constant_contact=denied");
    wrap(<IntegrationsView actor={buildMi1FeatureActor({
      userId: "admin-a",
      organizationId: ORG,
      roles: ["admin"],
      mfaSatisfied: true,
      selectedHat: "admin",
    })} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("connection was canceled");
    expect(screen.queryByText(/connected successfully/i)).not.toBeInTheDocument();
    window.history.pushState({}, "", "/");
  });
});
