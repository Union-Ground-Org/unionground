import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IntegrationControlPlane } from "../src/features/integrations/IntegrationControlPlane.jsx";
import { createActor } from "../src/features/integrations/authorization.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { createSupabaseIntegrationStore } from "../src/lib/mi1FeatureWiring.js";

// #12799 (U09-74): while the Integrations card waits on its first read it
// holds a card-shaped placeholder at its final place, not one bare line.
const actor = createActor({ userId: "admin-a", selectedOrganizationId: "organization-a", roles: ["admin"], selectedHat: "admin", mfaSatisfied: true });

describe("Integrations card wait", () => {
  it.each(["en", "es"])("names the wait and holds the card's place (%s)", (lang) => {
    const rpc = vi.fn(() => new Promise(() => {}));
    render(<LanguageProvider lang={lang}><IntegrationControlPlane store={createSupabaseIntegrationStore({ rpc })} actor={actor} /></LanguageProvider>);
    expect(screen.getByRole("status")).toHaveTextContent(t(lang, "integrations.loading"));
    expect(screen.getByTestId("coordinator-loading-placeholder")).toHaveAttribute("aria-hidden", "true");
  });
});
