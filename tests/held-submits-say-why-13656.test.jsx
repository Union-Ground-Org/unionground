import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MfaChallenge } from "../src/components/MfaSettings.jsx";
import { CreateOrganizationGate } from "../src/features/openSignup/CreateOrganizationGate.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";

afterEach(() => vi.restoreAllMocks());

const wrap = (ui, lang) => render(<LanguageProvider lang={lang}>{ui}</LanguageProvider>);

function mfaClient() {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      signOut: vi.fn().mockResolvedValue({}),
      mfa: {
        listFactors: vi.fn().mockResolvedValue({ data: { all: [{ id: "f1", factor_type: "totp", status: "verified" }] }, error: null }),
        challenge: vi.fn().mockResolvedValue({ data: { id: "c1" }, error: null }),
        verify: vi.fn().mockResolvedValue({ error: null }),
      },
    },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
}

describe.each(["en", "es"])("held submits say why (%s)", (lang) => {
  const copy = catalogue[lang];

  it("the two-step code's Verify says why until six digits are typed, and sends nothing", () => {
    const client = mfaClient();
    wrap(<MfaChallenge client={client} onCleared={vi.fn()} onSignOut={vi.fn()} />, lang);
    const verify = screen.getByRole("button", { name: copy["mfa.verify"] });
    expect(verify).toHaveAttribute("aria-disabled", "true");
    expect(verify).toHaveAttribute("data-blocked-reason");
    expect(verify).toHaveAccessibleDescription(copy["mfa.blockedCode"]);
    fireEvent.click(verify);
    expect(client.auth.mfa.listFactors).not.toHaveBeenCalled();
    expect(screen.getByText(copy["mfa.blockedCode"])).toHaveAttribute("role", "alert");
    fireEvent.change(screen.getByRole("textbox", { name: copy["mfa.codeLabel"] }), { target: { value: "123456" } });
    expect(verify).not.toHaveAttribute("data-blocked-reason");
    expect(screen.queryByText(copy["mfa.blockedCode"])).toBeNull();
  });

  it("Create organization says why while the name is empty, and sends nothing", () => {
    const rpc = vi.fn();
    const { container } = wrap(<CreateOrganizationGate client={{ rpc }} onCreated={vi.fn()} onSignOut={vi.fn()} />, lang);
    const create = screen.getByRole("button", { name: copy["createOrg.submit"] });
    expect(create).toHaveAttribute("data-blocked-reason");
    expect(create).toHaveAccessibleDescription(copy["createOrg.blockedName"]);
    fireEvent.click(create);
    expect(rpc).not.toHaveBeenCalledWith("create_my_organization", expect.anything());
    fireEvent.change(container.querySelector('input[name="organizationName"]'), { target: { value: "Example Workers Local 1" } });
    expect(create).not.toHaveAttribute("data-blocked-reason");
  });

  // Tooling ledger 1472: the already-created reason, in both languages.
  it("Create organization says why once the organization is created, and sends nothing more", async () => {
    const created = { data: { status: "created", organizationId: "20000000-0000-4000-8000-000000000001", chapterId: "c-0123456789", slug: "u-0123456789", idempotent: false }, error: null };
    const rpc = vi.fn(async (name) => (name === "create_my_organization" ? created : { data: null, error: null }));
    const { container } = wrap(<CreateOrganizationGate client={{ rpc }} onCreated={vi.fn()} onSignOut={vi.fn()} />, lang);
    fireEvent.change(container.querySelector('input[name="organizationName"]'), { target: { value: "Example Workers Local 1" } });
    // The union catalog search above the name is its own form (#7670).
    fireEvent.submit(container.querySelector('form:not([role="search"])'));
    await waitFor(() => expect(screen.getByRole("button", { name: copy["createOrg.submit"] })).toHaveAccessibleDescription(copy["createOrg.blockedCreated"]));
    const create = screen.getByRole("button", { name: copy["createOrg.submit"] });
    expect(create).toHaveAttribute("data-blocked-reason");
    fireEvent.click(create);
    expect(rpc.mock.calls.filter(([name]) => name === "create_my_organization")).toHaveLength(1);
  });
});
