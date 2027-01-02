// REQ-UNIONGROUND-ADMIN-AUDIT-LEDGER-EXPORT-20261218 (#14684): the Admin desk's
// audit ledger export card. The limits are stated before the export, a stale
// two-step check asks for a code and exports, a refusal says why, and a
// failure keeps the dates and offers Retry.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue, loadLanguage } from "../src/lib/i18n.js";
import { AuditLedgerExportCard, auditExportRefusalKey } from "../src/features/operations/AuditLedgerExportCard.jsx";
import { OPERATIONS_RPCS, clientMayCallRpc } from "../src/features/operations/operationsAdapter.js";
import { createOperationsApi } from "../src/lib/mi1OperationsWiring.js";

const ORG = "a9c0f3a4-6c2e-4c1f-9d55-2b9f0c0e1b11";
const file = { ok: true, csv: "﻿Occurred at\r\n", rowCount: 12, fileName: "audit-ledger-2026-11-21-to-2026-12-20.csv", timeZone: "America/Chicago" };
const wrap = (props, lang = "en") => render(
  <LanguageProvider lang={lang}><AuditLedgerExportCard organizationId={ORG} {...props} /></LanguageProvider>);
const mfaClient = (accepted) => ({
  auth: {
    mfa: {
      listFactors: vi.fn(async () => ({ data: { all: [{ id: "f1", factor_type: "totp", status: "verified" }] }, error: null })),
      challenge: vi.fn(async () => ({ data: { id: "c1" }, error: null })),
      verify: vi.fn(async () => (accepted ? { data: {}, error: null } : { data: null, error: { message: "Invalid TOTP code entered" } })),
    },
  },
});

describe("the audit ledger export card (#14684)", () => {
  it("calls only the export RPC, with the expected organization, period and locale", async () => {
    expect(clientMayCallRpc(OPERATIONS_RPCS.exportAuditLedger)).toBe(true);
    const rpc = vi.fn(async () => ({ data: { csv: "x", rowCount: 1, fileName: "f.csv", timeZone: "UTC" }, error: null }));
    const api = createOperationsApi({ rpc });
    expect(await api.exportAuditLedger({ organizationId: ORG, from: "2026-12-01", to: "2026-12-20", locale: "es" }))
      .toMatchObject({ ok: true, csv: "x", rowCount: 1, fileName: "f.csv" });
    expect(rpc).toHaveBeenCalledWith("export_organization_audit_ledger", { p_expected_org: ORG, p_from: "2026-12-01", p_to: "2026-12-20", p_locale: "es" });
    rpc.mockResolvedValueOnce({ data: null, error: { code: "22023", message: "audit export too large", hint: "max_rows:10000" } });
    expect(await api.exportAuditLedger({ organizationId: ORG, from: "2026-12-01", to: "2026-12-20", locale: "en" }))
      .toEqual({ ok: false, code: "22023", message: "audit export too large", hint: "max_rows:10000" });
  });

  it("states the limits, exports the default 30 days and saves the file", async () => {
    const api = { exportAuditLedger: vi.fn(async () => file) };
    const save = vi.fn();
    wrap({ api, client: mfaClient(true), save });
    expect(screen.getByText(/Up to 366 days and 10,000 entries per file/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await screen.findByText("Saved 12 entries to the file.");
    expect(save).toHaveBeenCalledWith(file.csv, file.fileName);
    const { from, to } = api.exportAuditLedger.mock.calls[0][0];
    expect(Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)).toBe(29);
  });

  it("blocks a reversed or over-long period before asking the server, and says why", () => {
    const api = { exportAuditLedger: vi.fn() };
    const { container } = wrap({ api, client: mfaClient(true) });
    const [fromInput, toInput] = container.querySelectorAll("input[type=date]");
    fireEvent.change(fromInput, { target: { value: "2024-01-01" } });
    fireEvent.change(toInput, { target: { value: "2025-06-01" } });
    expect(screen.getByRole("alert").textContent).toBe("Choose a period of 366 days or less.");
    // The button stays pressable and the reason is beside it; pressing it asks nothing of the server.
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    fireEvent.change(fromInput, { target: { value: "2025-06-02" } });
    expect(screen.getByRole("alert").textContent).toMatch(/on or before the To date/);
    expect(api.exportAuditLedger).not.toHaveBeenCalled();
  });

  it("asks for a fresh two-step code when the server needs one, then exports", async () => {
    const api = { exportAuditLedger: vi.fn()
      .mockResolvedValueOnce({ ok: false, code: "42501", message: "recent second-factor verification required" })
      .mockResolvedValueOnce(file) };
    const client = mfaClient(true);
    const save = vi.fn();
    wrap({ api, client, save });
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    const code = await screen.findByLabelText("Code");
    fireEvent.change(code, { target: { value: "123 456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and export" }));
    await screen.findByText("Saved 12 entries to the file.");
    expect(client.auth.mfa.verify).toHaveBeenCalledWith({ factorId: "f1", challengeId: "c1", code: "123456" });
    expect(api.exportAuditLedger).toHaveBeenCalledTimes(2);
  });

  it("keeps the code form open with a reason when the code is wrong", async () => {
    const api = { exportAuditLedger: vi.fn(async () => ({ ok: false, code: "42501", message: "recent second-factor verification required" })) };
    wrap({ api, client: mfaClient(false) });
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and export" }));
    await screen.findByText(/That code was not accepted/);
    expect(api.exportAuditLedger).toHaveBeenCalledTimes(1);
  });

  it("tells an Admin without an authenticator app to set one up rather than asking for a code that cannot work", async () => {
    const api = { exportAuditLedger: vi.fn(async () => ({ ok: false, code: "42501", message: "recent second-factor verification required" })) };
    const client = mfaClient(true);
    client.auth.mfa.listFactors.mockResolvedValue({ data: { all: [] }, error: null });
    wrap({ api, client });
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm and export" }));
    await screen.findByText(/no authenticator app to confirm with\. Set one up in Settings/);
    expect(client.auth.mfa.verify).not.toHaveBeenCalled();
  });

  it("says why a refusal happened, and offers Retry after a failure", async () => {
    expect(auditExportRefusalKey({ code: "22023", message: "audit export too large" })).toBe("operations.auditExport.tooLarge");
    expect(auditExportRefusalKey({ code: "42501", message: "admin role required" })).toBe("operations.auditExport.notAllowed");
    expect(auditExportRefusalKey({ code: "PT409", message: "organization context changed" })).toBe("operations.auditExport.contextChanged");
    expect(auditExportRefusalKey({ code: "42501", message: "step-up required" })).toBe("operations.auditExport.stepUpRequired");
    expect(auditExportRefusalKey({ code: "42501", message: "platform organization is private" })).toBe("operations.auditExport.platformPrivate");
    expect(auditExportRefusalKey({ code: "42501", message: "MFA required" })).toBe("operations.auditExport.mfaRequired");
    const api = { exportAuditLedger: vi.fn()
      .mockResolvedValueOnce({ ok: false, reason: "failed" })
      .mockResolvedValueOnce(file) };
    wrap({ api, client: mfaClient(true), save: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    await screen.findByText(/The export did not finish/);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.exportAuditLedger).toHaveBeenCalledTimes(2));
    await screen.findByText("Saved 12 entries to the file.");
  });

  it("has every string in English and Spanish", async () => {
    await loadLanguage("es");
    const en = Object.keys(catalogue.en).filter((key) => key.startsWith("operations.auditExport."));
    expect(en.length).toBe(26);
    for (const key of en) expect(catalogue.es[key], key).toBeTruthy();
    wrap({ api: { exportAuditLedger: vi.fn() }, client: mfaClient(true) }, "es");
    expect(screen.getByRole("button", { name: "Exportar CSV" })).toBeTruthy();
  });
});
