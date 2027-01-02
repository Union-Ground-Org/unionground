// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { caseworkDeadlinesCatalogue } from "../src/lib/i18n/caseworkDeadlines.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { PayAndProofLog } from "../src/features/payProofLog/PayAndProofLog.jsx";
import { CaseAttachedPayProofPanel, StewardSharedPayProofPanel } from "../src/features/payProofLog/PayAndProofSharedPanels.jsx";
import { CASE_READABLE_AUDIENCE_ROLES, validateEvidenceLogDraft } from "../src/features/payProofLog/payProofLog.js";
import { RightsView } from "../src/views/RightsView.jsx";
import { zonedDateTimeInputToIso } from "../src/lib/localDateTime.js";
import {
  decryptCaseDocument,
  decryptEvidenceLogDocument,
  encryptCaseDocument,
  encryptEvidenceLogDocument,
} from "../api/_lib/sensitiveCaseDocuments.js";
import { sensitiveKeyring } from "../api/_lib/sensitiveDataCrypto.js";
import * as logApi from "../src/features/payProofLog/payProofLogApi.js";

const RIGHTS_DATA = {
  kbArticles: [],
  rights: {
    selected: "Weingarten",
    title: "Weingarten rights",
    description: "Right to representation.",
    steps: ["ask for a committee member"],
    script: "I request a union representative.",
    lessonRecords: [
      {
        id: "weingarten",
        label: "Weingarten",
        title: "Weingarten rights",
        description: "Right to representation.",
        steps: ["ask for a committee member"],
        script: "I request a union representative.",
        completedSteps: [],
      },
    ],
  },
};

afterEach(cleanup);

function mockClient(handlers) {
  return {
    rpc: vi.fn(async (name, args) => {
      if (handlers[name]) return handlers[name](args);
      return { data: null, error: { message: `Unexpected RPC ${name}` } };
    }),
  };
}

describe("Pay and proof log on RightsView (visibility & switch hold)", () => {
  it("keeps a refused export selected for retry and downloads only after the audit", async () => {
    const entries = ["Chosen", "Excluded"].map(title => ({
      id: title, title, files: [], entryKind: "other", recordedAt: "2026-12-14T22:20:00Z",
      timeZone: "UTC", userId: "member", organizationId: "org",
    }));
    const authorize = vi.fn().mockResolvedValueOnce({ error: { code: "42501" } }).mockResolvedValue({
      data: { maker: "Test Member", organization: "Test Org", generatedAt: entries[0].recordedAt, entries: [entries[0]] },
    });
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, entries, cases: [] } }),
      export_my_evidence_pack: authorize,
    });
    const login = btoa(JSON.stringify({ session_id: "be771ff0-a542-40ea-8414-a6e45de0377e" }));
    const signedIn = { data: { session: { user: { id: "member" }, access_token: `test.${login}.test` } } };
    client.auth = { getSession: vi.fn().mockResolvedValue(signedIn) };
    const view = enabled => <LanguageProvider lang="en"><RightsView
      data={{ ...RIGHTS_DATA, organizationConfiguration: { switches: {
        "features.rights.pay_and_proof_log": true, "features.rights.evidence_pack": enabled,
      } } }} payProofClient={client}
    /></LanguageProvider>;
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const original = URL.createObjectURL;
    URL.createObjectURL = () => "blob:test";
    try {
      const { rerender } = render(view(false));
      await screen.findByText("Chosen");
      expect(screen.queryByText("Evidence pack")).toBeNull();
      rerender(view(true));
      fireEvent.click(screen.getByText("Evidence pack"));
      const download = screen.getByRole("button", { name: "Download ZIP" });
      expect(download).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(download);
      expect(screen.getByRole("alert")).toHaveTextContent("Choose at least one entry.");
      const choice = screen.getByRole("checkbox", { name: /Chosen/ });
      const excluded = screen.getByRole("checkbox", { name: /Excluded/ });
      fireEvent.click(excluded);
      fireEvent.click(excluded);
      expect(download).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(choice);
      fireEvent.click(download);
      await screen.findByText(/verify access/);
      expect(click).not.toHaveBeenCalled();
      expect(choice).toBeChecked();
      client.auth.getSession.mockResolvedValueOnce(signedIn).mockResolvedValueOnce({ data: { session: null } });
      fireEvent.click(download);
      await waitFor(() => expect(authorize).toHaveBeenCalledTimes(2));
      await screen.findByText(/verify access/);
      expect(click).not.toHaveBeenCalled();
      fireEvent.click(download);
      await screen.findByText("Download started.");
      expect(authorize).toHaveBeenCalledWith({ p_entry_ids: ["Chosen"], p_file_ids: [] });
      expect(click).toHaveBeenCalledTimes(1);
      client.auth.getSession.mockResolvedValueOnce({ data: { session: null } });
      fireEvent.click(download);
      await screen.findByText(/verify access/);
      expect(authorize).toHaveBeenCalledTimes(3);
      expect(click).toHaveBeenCalledTimes(1);
    } finally {
      click.mockRestore();
      URL.createObjectURL = original;
    }
  });

  it("opens and schedules private filing windows by entry, without a case or notes", async () => {
    const entry = { id: "private", entryKind: "hours", title: "Hours worked privately", notes: "Private",
      recordedAt: "2026-12-14T22:20:00Z", sharedWithSteward: false, attachedCaseId: null };
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, entries: [
        entry, { ...entry, id: "linked", title: "Already attached", attachedCaseId: "case-1", sharedWithSteward: true },
      ], cases: [] } }),
      evidence_log_filing_windows: () => ({ data: {
        enabled: true, applicable: true, incidentOn: "2026-12-14", timeZone: "America/Chicago",
        windows: [{ jurisdiction: "US", ruleKind: "wage_court", verificationStatus: "verified",
          periodValue: 2, periodUnit: "year", deadline: "2028-12-14" }], pending: 1,
      } }),
    });
    const view = (enabled) => (<LanguageProvider lang="en"><RightsView data={{ ...RIGHTS_DATA, organizationConfiguration: {
      switches: { "features.rights.pay_and_proof_log": true, "features.cases.wage_claim_deadlines": enabled },
    } }} payProofClient={client} /></LanguageProvider>);
    const { rerender } = render(view(false));
    await screen.findByText("Hours worked privately");
    expect(screen.queryByRole("button", { name: /filing deadlines/i })).toBeNull();
    rerender(view(true));
    expect(within(screen.getByText("Already attached").closest("article"))
      .queryByRole("button", { name: /filing deadlines/i })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "What are you recording?" }), { target: { value: "hours" } });
    fireEvent.change(screen.getByLabelText("Work date (optional)"), { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByLabelText("Hours worked (optional)"), { target: { value: "8" } });
    fireEvent.click(await screen.findByRole("button", { name: "Wage filing deadlines" }));
    fireEvent.click(await screen.findByRole("button", { name: "Schedule private reminders" }));
    await screen.findByText(/Only you will receive these reminders/);
    expect(screen.getByLabelText("Work date (optional)").value).toBe("2026-12-10");
    expect(screen.getByLabelText("Hours worked (optional)").value).toBe("8");
    expect(client.rpc).toHaveBeenCalledWith("evidence_log_filing_windows", {
      p_entry_id: "private", p_topic: "wage", p_state: null, p_schedule: true,
    });
  });

  it("distinguishes a saved state from Use default and retries with the same choice", async () => {
    const entry = { id: "own", entryKind: "incident", title: "Private incident", files: [],
      recordedAt: "2026-12-14T22:20:00Z", attachedCaseId: null };
    const preview = { enabled: true, applicable: true, incidentOn: "2026-12-14", timeZone: "America/Denver",
      windows: [{ jurisdiction: "US", ruleKind: "wage_court", verificationStatus: "verified",
        periodValue: 2, periodUnit: "year", deadline: "2028-12-14" }] };
    const filing = vi.fn()
      .mockResolvedValueOnce({ data: { ...preview, state: "IA", stateSource: "selected" } })
      .mockResolvedValueOnce({ data: { ...preview, state: "OR", stateSource: "organization_jurisdiction" } })
      .mockResolvedValueOnce({ data: { pending: -1 } })
      .mockResolvedValueOnce({ data: { ...preview, state: "CA", stateSource: "organization_jurisdiction", pending: 1 } });
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, entries: [entry], cases: [] } }),
      evidence_log_filing_windows: filing,
    });
    render(<LanguageProvider lang="en"><PayAndProofLog client={client} filingEnabled /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Wage filing deadlines" }));
    await screen.findByText(/Iowa .chosen/);
    const selector = screen.getByLabelText("Work state for state filing windows");
    expect(selector.value).toBe("IA");
    fireEvent.change(selector, { target: { value: "" } });
    await screen.findByText(/Oregon .from your organization/);
    fireEvent.click(screen.getByRole("button", { name: "Schedule private reminders" }));
    await screen.findByText(/Could not schedule deadline reminders/);
    expect(selector.value).toBe("");
    expect(screen.queryByText(/Only you will receive/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/Only you will receive/);
    expect(screen.getByText(/California .from your organization/)).toBeTruthy();
    expect(filing.mock.calls.map(([args]) => [args.p_state, args.p_schedule])).toEqual([
      [null, false], ["", false], ["", true], ["", true],
    ]);
  });

  it("retires the private window only after attachment succeeds and restores it on detach", async () => {
    const entry = { id: "entry", entryKind: "incident", title: "Lost shifts", notes: "Personal account",
      sharedWithSteward: true, attachedCaseId: null, recordedAt: "2026-12-14T22:20:00Z",
      files: [{ id: "file", filename: "shift.pdf", sizeBytes: 500 }] };
    const linked = { id: "case", reference: "GR-2", title: "Scheduling" };
    const refused = { error: { message: "Unavailable" } };
    const attach = vi.fn().mockReturnValueOnce(refused).mockReturnValue({
      data: { ...entry, attachedCaseId: linked.id, attachedCase: linked },
    });
    const client = mockClient({
      list_my_evidence_log_entries: vi.fn().mockReturnValueOnce(refused)
        .mockReturnValue({ data: { enabled: true, entries: [entry], cases: [linked] } }),
      attach_member_evidence_log_to_case: attach,
      detach_member_evidence_log_from_case: vi.fn().mockReturnValueOnce(refused).mockReturnValue({ data: entry }),
      set_member_evidence_log_share: () => ({ data: { ...entry, sharedWithSteward: false } }),
      archive_member_evidence_log_entry: vi.fn().mockReturnValueOnce(refused).mockReturnValue({ data: { deleted: true } }),
      request_member_evidence_log_file_removal: () => ({ data: { removed: true } }),
      evidence_log_filing_windows: () => ({ data: { enabled: true, applicable: false, windows: [] } }),
    });
    render(<LanguageProvider lang="en"><PayAndProofLog client={client} filingEnabled /></LanguageProvider>);
    const click = async (name) => fireEvent.click(await screen.findByRole("button", { name }));
    await click("Try again");
    await click("Retaliation filing deadlines");
    await screen.findByText(/available only for U.S. organizations/);
    const select = screen.getByLabelText("Existing issue");
    fireEvent.change(select, { target: { value: linked.id } });
    await click("Attach to selected issue");
    await screen.findByText(/Could not attach this entry/);
    expect(select.value).toBe(linked.id);
    expect(screen.getByText("Retaliation filing deadlines")).toBeTruthy();
    await click("Attach to selected issue");
    await screen.findByText("Entry attached to your issue.");
    expect(screen.queryByText("Retaliation filing deadlines")).toBeNull();
    await click("Detach from issue");
    await screen.findByText(/Could not attach this entry/);
    expect(screen.queryByText("Wage filing deadlines")).toBeNull();
    await click("Detach from issue");
    await screen.findByText("Detached from the issue.");
    await click("Make private again");
    await screen.findByText("This entry is private to you again.");
    await click("Remove file");
    await screen.findByText("File removed.");
    expect(screen.getByText("Retaliation filing deadlines")).toBeTruthy();
    await click("Delete entry");
    await click("Yes, delete entry");
    await screen.findByText("Could not delete this entry. Try again.");
    expect(screen.getByText("Wage filing deadlines")).toBeTruthy();
    await click("Yes, delete entry");
    await screen.findByText("Entry and its files deleted.");
    expect(screen.queryByText("Wage filing deadlines")).toBeNull();
  });

  it("provides Spanish labels and private scheduling outcomes in the filing catalog", () => {
    const prefix = "caseworkDeadlines.filingWindows.log";
    const labels = Object.keys(caseworkDeadlinesCatalogue.en).filter((key) => key.startsWith(prefix));
    expect(labels.length).toBeGreaterThan(0);
    for (const key of labels) {
      expect(caseworkDeadlinesCatalogue.es[key]).toBeTruthy();
      expect(caseworkDeadlinesCatalogue.es[key]).not.toBe(caseworkDeadlinesCatalogue.en[key]);
    }
  });

  it.each([
    ["en", false, "pay_offer"],
    ["es", true, "pay_stub"],
    ["es", false, "hours"],
  ])("opens the state filing window from private log entries (%s, local lessons: %s, %s)", async (lang, local, kind) => {
    const es = lang === "es";
    const entries = [kind, "incident"].map((entryKind) => ({
      id: entryKind, entryKind, title: `Private ${entryKind}`, recordedAt: "2026-12-14T22:20:00Z",
      sharedWithSteward: false, attachedCaseId: null, notes: "Confidential details",
    }));
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, entries, cases: [] }, error: null }),
    });
    const view = (enabled) => (
      <LanguageProvider lang={lang}>
        <RightsView
          data={{
            ...RIGHTS_DATA,
            rights: { ...RIGHTS_DATA.rights, bundledLessonsUnavailable: local },
            member: { state: "CA" },
            // Rights without the bundled lessons is the screen of an organization outside the United States.
            organizationConfiguration: { regionalFormats: { country: local ? "CA" : "US" }, switches: {
              "features.rights.pay_and_proof_log": true, "features.rights.where_to_file": enabled,
            } },
          }}
          payProofClient={client}
        />
      </LanguageProvider>
    );
    const { rerender } = render(view(false));
    const name = es ? "Dónde presentar en tu estado" : "Where to file in your state";
    const entry = (title) => within(screen.getByText(title).closest("article"));
    await screen.findByText("Private incident");
    expect(entry("Private incident").queryByRole("button", { name })).toBeNull();
    rerender(view(true));
    if (local) {
      expect(entry("Private incident").queryByRole("button", { name })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Dónde presentar una denuncia" })).toBeNull();
      return;
    }
    const picker = await screen.findByLabelText(es ? "Estado o distrito" : "State or district");
    const directory = picker.closest("section");
    expect(picker).toHaveValue("");
    fireEvent.change(picker, { target: { value: "CA" } });
    fireEvent.click(entry("Private incident").getByRole("button", { name }));
    fireEvent.click(entry("Private incident").getByRole("button", { name: es ? "Represalias laborales" : "Labor retaliation" }));
    expect(directory).toHaveFocus();
    const first = () => directory.querySelector("article");
    expect(first()).toHaveAttribute("data-category", "retaliation");
    expect(first()).toHaveTextContent(/California Department of Industrial Relations/);
    expect(first()).toHaveTextContent(es ? "1 año" : "1 year");

    fireEvent.change(picker, { target: { value: "MA" } });
    fireEvent.click(entry(`Private ${kind}`).getByRole("button", { name }));
    expect(first()).toHaveAttribute("data-category", "wages");
    expect(first()).toHaveTextContent("Massachusetts AG Fair Labor Division");
    expect(first()).toHaveTextContent(es ? "3 años" : "3 years");
    expect(directory).not.toHaveTextContent("Confidential details");
    expect(client.rpc.mock.calls.map(([rpc]) => rpc)).toEqual(["list_my_evidence_log_entries"]);
  });

  it("renders nothing when features.rights.pay_and_proof_log is off or absent", () => {
    render(
      <LanguageProvider lang="en">
        <RightsView
          data={{ ...RIGHTS_DATA, organizationConfiguration: { switches: {} } }}
          onSaveProgress={vi.fn()}
          onRequestSteward={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(screen.queryByRole("heading", { name: "Pay and proof" })).toBeNull();
  });

  it("renders the Pay and proof section when features.rights.pay_and_proof_log is enabled in English and Spanish", async () => {
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, timeZone: "America/Chicago", entries: [], cases: [] }, error: null }),
    });
    const { unmount } = render(
      <LanguageProvider lang="en">
        <RightsView
          data={{ ...RIGHTS_DATA, organizationConfiguration: { switches: { "features.rights.pay_and_proof_log": true } } }}
          payProofClient={client}
          onSaveProgress={vi.fn()}
          onRequestSteward={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Pay and proof" })).toBeTruthy();
    unmount();

    render(
      <LanguageProvider lang="es">
        <RightsView
          data={{ ...RIGHTS_DATA, organizationConfiguration: { switches: { "features.rights.pay_and_proof_log": true } } }}
          payProofClient={client}
          onSaveProgress={vi.fn()}
          onRequestSteward={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Pago y pruebas" })).toBeTruthy();
  });
});

describe("PayAndProofLog interactions, validation, sharing and case attachment", () => {
  it("updates the pack selection when its files, case and log entry change", async () => {
    const entry = {
      id: "mine", userId: "member", organizationId: "org", title: "Witness statement",
      entryKind: "witness", witnessName: "Test Witness", witnessContact: "Test contact",
      recordedAt: "2026-12-14T22:20:00Z", timeZone: "UTC", sharedWithSteward: true,
      attachedCaseId: "case", attachedCase: { reference: "GR-1", title: "Dispute" },
      files: [{ id: "one", filename: "statement.pdf", sizeBytes: 3 }],
    };
    const list = vi.fn().mockResolvedValueOnce({ error: { message: "offline" } })
      .mockResolvedValue({ data: { enabled: true, entries: [entry] } });
    const client = mockClient({
      list_my_evidence_log_entries: list,
      detach_member_evidence_log_from_case: () => ({ data: { ...entry, attachedCaseId: null, attachedCase: null } }),
      request_member_evidence_log_file_removal: () => ({ data: true }),
      archive_member_evidence_log_entry: () => ({ data: true }),
    });
    client.auth = { getSession: async () => ({ data: { session: { user: { id: "member" } } } }) };
    const file = vi.spyOn(logApi, "downloadEvidenceLogFile").mockResolvedValue(new Blob(["pdf"]));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const original = URL.createObjectURL;
    URL.createObjectURL = () => "blob:test";
    const press = name => fireEvent.click(screen.getByRole("button", { name }));
    try {
      render(<LanguageProvider lang="en"><PayAndProofLog client={client} packEnabled /></LanguageProvider>);
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
      fireEvent.click(await screen.findByText("Evidence pack"));
      fireEvent.click(screen.getByRole("checkbox", { name: /Witness statement/ }));
      press("Detach from issue");
      await screen.findByText(/Detached from the issue/);
      press("Attach a file");
      press("Hide file uploader");
      press("Open file");
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      press("Download ZIP");
      await screen.findByText(/couldn’t be prepared/);
      expect(file).toHaveBeenCalledTimes(2);
      expect(click).toHaveBeenCalledOnce();
      press("Remove file");
      expect(await screen.findByRole("checkbox", { name: /Files: 0/ })).toBeChecked();
      press("Delete entry");
      press("Cancel");
      press("Delete entry");
      press("Yes, delete entry");
      await screen.findByText("Entry and its files deleted.");
      expect(screen.queryByText("Evidence pack")).toBeNull();
    } finally {
      click.mockRestore();
      file.mockRestore();
      URL.createObjectURL = original;
    }
  });

  it("keeps an offer's consent independent of case visibility and clears its comparison only on confirmed deletion", async () => {
    const entry = { id: "own", entryKind: "pay_offer", title: "Weekend", notes: "My proof",
      recordedAt: "2026-12-14T22:15:00Z", sharedWithSteward: true, attachedCaseId: "case",
      attachedCase: { id: "case", reference: "T-1", title: "Wages" },
      files: [{ id: "proof", filename: "rate.pdf", sizeBytes: 1024 }],
      payOffer: { facility: "Clinic", shiftDate: "2026-12-14", role: "RN", agency: "Agency", rateCents: 4300, currency: "USD" } };
    let fail = true;
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, entries: [entry] } }),
      member_pay_offer_ranges: () => ({ data: { included: true, shift: null, week: { middle: false, lowCents: 3500, highCents: 6000 } } }),
      detach_member_evidence_log_from_case: () => ({ data: { ...entry, attachedCaseId: null, attachedCase: null } }),
      set_member_evidence_log_share: () => ({ data: { ...entry, attachedCaseId: null, attachedCase: null, sharedWithSteward: false } }),
      request_member_evidence_log_file_removal: () => ({ data: { removed: true } }),
      archive_member_evidence_log_entry: () => fail ? { error: { message: "offline" } } : { data: { deleted: true } },
    });
    const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
    render(<LanguageProvider lang="en"><PayAndProofLog client={client} rangesEnabled /></LanguageProvider>);
    await screen.findByText("Weekend");
    click("Compare hourly pay");
    await screen.findByText(/Rounded range: \$35–\$60/);
    expect(screen.getByText(/lacks a shift start/)).toBeTruthy();
    click("Detach from issue");
    await screen.findByText("Detached from the issue.");
    click("Make private again");
    await screen.findByText("This entry is private to you again.");
    click("Attach a file");
    click("Hide file uploader");
    click("Remove file");
    await screen.findByText("File removed.");
    expect(screen.queryByText(/rate.pdf/)).toBeNull();
    expect(screen.getByRole("checkbox").checked).toBe(true);
    click("Delete entry");
    click("Yes, delete entry");
    await screen.findByText(/Could not delete this entry/);
    expect(screen.getByRole("checkbox").checked).toBe(true);
    fail = false;
    click("Yes, delete entry");
    await screen.findByText("Entry and its files deleted.");
    expect(screen.queryByText(/Rounded range/)).toBeNull();
    expect(client.rpc.mock.calls.filter(([name]) => name === "member_pay_offer_ranges")).toHaveLength(1);
  });

  it("keeps pooling separate from the log, retries unconfirmed opt-in and withdraws without deleting", async () => {
    const entry = { id: "own", entryKind: "pay_offer", title: "Saved offer", recordedAt: "2026-12-14T22:15:00Z",
      payOffer: { facility: "Clinic", shiftDate: "2026-12-14", shiftStart: "2026-12-14T16:00:00Z",
        shiftEnd: "2026-12-14T20:00:00Z", role: "RN", agency: "Agency", rateCents: 4200, currency: "USD" } };
    let fail = true;
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, entries: [entry] } }),
      member_pay_offer_ranges: ({ p_include }) => {
        if (p_include && fail) {
          fail = false;
          return { data: null, error: { message: "offline" } };
        }
        return { data: { included: p_include === true, shift: null, week: { middle: true, lowCents: 4000, highCents: 4500 } } };
      },
    });
    const view = (enabled) => <LanguageProvider lang="en"><PayAndProofLog client={client} packEnabled rangesEnabled={enabled} /></LanguageProvider>;
    const rendered = render(view(false));
    await screen.findByText("Saved offer");
    expect(screen.queryByText("Compare hourly pay")).toBeNull();
    fireEvent.click(screen.getByText("Evidence pack"));
    const packChoice = () => screen.getByRole("checkbox", { name: /Saved offer/ });
    fireEvent.click(packChoice());
    expect(packChoice()).toBeChecked();
    expect(client.rpc.mock.calls.some(([name]) => name === "member_pay_offer_ranges")).toBe(false);
    rendered.rerender(view(true));
    fireEvent.click(screen.getByText("Compare hourly pay"));
    const box = () => screen.getByRole("checkbox", { name: "Add to anonymous pay ranges" });
    await screen.findByText(/Hidden to protect privacy/);
    expect(screen.getByText(/Middle band: \$40–\$45/)).toBeTruthy();
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    await screen.findByText(/server did not confirm/);
    expect(screen.queryByText("This offer is included.")).toBeNull();
    fireEvent.click(screen.getByText("Try again"));
    await screen.findByText("This offer is included.");
    expect(box().checked).toBe(true);
    fireEvent.click(box());
    await screen.findByText(/Offer withdrawn/);
    expect(packChoice()).toBeChecked();
    expect(box().checked).toBe(false);
    expect(screen.getByText("Saved offer")).toBeTruthy();
    expect(client.rpc.mock.calls.filter(([name]) => name === "member_pay_offer_ranges").map(([, args]) => args))
      .toEqual([null, true, true, false].map((p_include) => ({ p_include, p_entry_id: "own" })));
  });

  it("names refused fields in plain words, keeps typed text on failure with retry, and confirms only after server response", async () => {
    let failFirst = true;
    let stored = false;
    const savedEntry = {
      id: "e1",
      entryKind: "pay_offer",
      title: "Night shift pay offer",
      notes: "Lower than colleague",
      timeZone: "America/Chicago",
      recordedAt: "2026-12-14T22:15:00Z",
      payOffer: {
        facility: "Mercy General",
        shiftDate: "2026-12-14",
        shiftStart: null,
        shiftEnd: null,
        role: "RN",
        rateCents: 4850,
        currency: "USD",
        agency: "ShiftApp",
      },
      sharedWithSteward: false,
      sharedAt: null,
      attachedCaseId: null,
      attachedCase: null,
      files: [],
    };
    const client = mockClient({
      list_my_evidence_log_entries: () => ({
        data: {
          enabled: true,
          timeZone: "America/Chicago",
          entries: stored ? [savedEntry] : [],
          cases: [{ id: "c1", reference: "GR-2026-1001", title: "Wage issue", status: "open", caseType: "Pay" }],
        },
        error: null,
      }),
      create_member_evidence_log_entry: () => {
        if (failFirst) {
          failFirst = false;
          return { data: null, error: { message: "network error" } };
        }
        stored = true;
        return { data: savedEntry, error: null };
      },
      set_member_evidence_log_share: ({ p_shared }) => ({
        data: { ...savedEntry, sharedWithSteward: p_shared, sharedAt: p_shared ? "2026-12-14T22:16:00Z" : null },
        error: null,
      }),
      attach_member_evidence_log_to_case: () => ({
        data: {
          ...savedEntry,
          sharedWithSteward: true,
          sharedAt: "2026-12-14T22:16:00Z",
          attachedCaseId: "c1",
          attachedCase: { id: "c1", reference: "GR-2026-1001", title: "Wage issue", status: "open", caseType: "Pay" },
        },
        error: null,
      }),
    });

    render(
      <LanguageProvider lang="en">
        <PayAndProofLog client={client} />
      </LanguageProvider>,
    );

    await screen.findByText(/No entries recorded yet/i);

    // Submit empty -> refuses with plain-word field errors.
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
    expect(await screen.findByText(/Enter a short summary/i)).toBeTruthy();
    expect(screen.getByText(/Enter the facility or worksite/i)).toBeTruthy();
    expect(screen.getByText(/Enter an hourly pay rate above zero/i)).toBeTruthy();

    // Fill structured pay-offer fields.
    fireEvent.change(screen.getByLabelText("Short summary"), { target: { value: "Night shift pay offer" } });
    fireEvent.change(screen.getByLabelText("Facility or worksite"), { target: { value: "Mercy General" } });
    fireEvent.change(screen.getByLabelText("App or staffing agency"), { target: { value: "ShiftApp" } });
    fireEvent.change(screen.getByLabelText("Role or job title"), { target: { value: "RN" } });
    fireEvent.change(screen.getByLabelText("Offered hourly rate"), { target: { value: "48.50" } });
    fireEvent.change(screen.getByLabelText("Shift date"), { target: { value: "2026-12-14" } });
    fireEvent.change(screen.getByLabelText("Shift start time (optional)"), { target: { value: "19:00" } });
    fireEvent.change(screen.getByLabelText("Shift end time (optional)"), { target: { value: "07:00" } });
    fireEvent.change(screen.getByLabelText("Details (optional)"), { target: { value: "Lower than colleague" } });

    // The first save gets no answer -> it may have landed, so the page says to check, and keeps the typed text and Try again.
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
    expect(await screen.findByText(/Saving it again without changes won't make a second entry/i)).toBeTruthy();
    expect(screen.getByLabelText("Short summary").value).toBe("Night shift pay offer");
    expect(screen.queryByText(/Entry saved with server timestamp/i)).toBeNull();

    // Retry succeeds -> shows server timestamp with CST zone label & privacy notice.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Entry saved with server timestamp/i)).toBeTruthy();
    expect(screen.getByText(/Private — only you/i)).toBeTruthy();
    expect(screen.getByText(/Only the committee members who cover you can see this entry if you share it/i)).toBeTruthy();

    // Share with steward -> then attach to existing case.
    fireEvent.click(screen.getByRole("button", { name: "Share with my committee member" }));
    expect(await screen.findByText(/Shared with your committee member/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Existing issue"), { target: { value: "c1" } });
    fireEvent.click(screen.getByRole("button", { name: "Attach to selected issue" }));
    await waitFor(() => {
      expect(screen.getByText(/Attached to issue GR-2026-1001: Wage issue/i)).toBeTruthy();
    });
  });
});

// #15633: an entry whose answer was lost is stored once when it is sent again.
describe("Pay and proof entry request key", () => {
  const saved = { id: "e9", entryKind: "hours", title: "Long shift", timeZone: "America/Chicago", recordedAt: "2026-12-14T22:15:00Z", hoursWorked: 9, workDate: "2026-12-14", sharedWithSteward: false, attachedCaseId: null, attachedCase: null, files: [] };
  function form(create, listed = [], lang = "en") {
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, timeZone: "America/Chicago", entries: listed, cases: [], totalCount: listed.length }, error: null }),
      create_member_evidence_log_entry: create,
    });
    render(<LanguageProvider lang={lang}><PayAndProofLog client={client} /></LanguageProvider>);
    return () => client.rpc.mock.calls.filter(([name]) => name === "create_member_evidence_log_entry").map(([, args]) => args);
  }
  const lost = { data: null, error: { message: "Failed to fetch" } };
  const type = (label, value) => fireEvent.change(screen.getByLabelText(label, { selector: "select, input" }), { target: { value } });
  const press = () => fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
  const kind = () => type("What are you recording?", "hours");

  it("sends the same words again with their first key, counts the entry once, and gives other words a new key", async () => {
    const listed = [];
    const answers = [lost, lost, { data: saved, error: null }, { data: { ...saved, id: "e10" }, error: null }];
    const sent = form(() => { const answer = answers.shift(); if (!listed.length) listed.push(saved); return answer; }, listed);
    await screen.findByText(/No entries recorded yet/i);
    kind();
    type("Short summary", "Long shift");
    press();
    expect(await screen.findByText(/Your text is still here\. Saving it again without changes won't make a second entry/i)).toBeTruthy();
    expect(screen.getByLabelText("Short summary").value).toBe("Long shift");
    type("Short summary", "Longer shift");
    press();
    await waitFor(() => expect(sent()).toHaveLength(2));
    await screen.findByText(/won't make a second entry/i);
    press();
    expect(await screen.findByText(/Entry saved with server timestamp/i)).toBeTruthy();
    const keys = sent().map((args) => args.p_request_key);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
    expect(keys[2]).toBe(keys[1]);
    expect(screen.getByLabelText("Short summary").value).toBe("");
    await waitFor(() => expect(screen.getByRole("button", { name: /All kinds.*1/ })).toBeTruthy());
    // Saved: the same words once more are a new entry.
    type("Short summary", "Longer shift");
    press();
    await waitFor(() => expect(sent()).toHaveLength(4));
    expect(sent()[3].p_request_key).not.toBe(keys[1]);
  });

  it("goes without a key on a database that does not take one, and then promises nothing", async () => {
    const answers = [lost, { data: saved, error: null }];
    const sent = form((args) => ("p_request_key" in args ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } } : answers.shift()));
    await screen.findByText(/No entries recorded yet/i);
    kind();
    type("Short summary", "Long shift");
    press();
    expect(await screen.findByText(/Check whether it went through before you try again/i)).toBeTruthy();
    press();
    expect(await screen.findByText(/Entry saved with server timestamp/i)).toBeTruthy();
    expect(sent().map((args) => "p_request_key" in args)).toEqual([true, false, true, false]);
  });

  // One earlier try without its key may be stored, and no later key can find it.
  const unknown = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
  it.each([
    ["the key first, then without it", [lost, unknown, lost, lost]],
    ["without the key first, then with it", [unknown, lost, lost]],
  ])("never promises again once a try of these words went out %s", async (_name, answers) => {
    const waiting = [...answers];
    const sent = form(() => waiting.shift());
    await screen.findByText(/No entries recorded yet/i);
    kind();
    type("Short summary", "Long shift");
    for (let left = 2 + (answers.length === 4 ? 1 : 0); left; left -= 1) {
      press();
      await waitFor(() => expect(screen.getByRole("button", { name: "Save entry" }).getAttribute("aria-busy")).not.toBe("true"));
      await screen.findByRole("button", { name: "Try again" });
    }
    await waitFor(() => expect(sent()).toHaveLength(answers.length));
    expect(await screen.findByText(/Check whether it went through before you try again/i)).toBeTruthy();
    expect(screen.queryByText(/won't make a second entry/i)).toBeNull();
    expect(new Set(sent().map((args) => args.p_request_key).filter(Boolean)).size).toBe(1);
  });

  it("remembers a try without its key whose answer is lost after the words changed and the page was left", async () => {
    const pending = Promise.withResolvers();
    const waiting = [unknown, pending.promise, lost];
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, timeZone: "America/Chicago", entries: [], cases: [] }, error: null }),
      create_member_evidence_log_entry: () => waiting.shift(),
    });
    function Page({ shown }) {
      const keeper = useKeeper();
      return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{shown ? <PayAndProofLog client={client} /> : <h1>Home</h1>}</KeptDraftsProvider></LanguageProvider>;
    }
    const { rerender } = render(<Page shown />);
    await screen.findByText(/No entries recorded yet/i);
    kind();
    type("Short summary", "Long shift");
    press();
    await waitFor(() => expect(waiting).toHaveLength(1));
    type("Short summary", "Longer shift");
    rerender(<Page shown={false} />);
    pending.resolve(lost);
    await pending.promise;
    rerender(<Page shown />);
    await waitFor(() => expect(screen.getByLabelText("Short summary").value).toBe("Longer shift"));
    type("Short summary", "Long shift");
    press();
    expect(await screen.findByText(/Check whether it went through before you try again/i)).toBeTruthy();
    expect(screen.queryByText(/won't make a second entry/i)).toBeNull();
  });

  it("says to check the entries when a refusal follows a try that went without its key, and not after a plain refusal", async () => {
    const refused = { data: null, error: { code: "42501", message: "pay and proof log off" } };
    const waiting = [refused, unknown, lost, refused];
    form(() => waiting.shift());
    await screen.findByText(/No entries recorded yet/i);
    kind();
    type("Short summary", "Long shift");
    press();
    expect(await screen.findByText(/Could not save your entry/i)).toBeTruthy();
    expect(screen.queryByText(/an earlier try may have been saved/i)).toBeNull();
    press();
    await screen.findByText(/Check whether it went through/i);
    press();
    expect(await screen.findByText(/Could not save your entry.*Check your entries first: an earlier try may have been saved/i)).toBeTruthy();
  });

  it("finds the first key again when the first words come back", async () => {
    const sent = form(() => lost);
    await screen.findByText(/No entries recorded yet/i);
    kind();
    for (const title of ["Long shift", "Longer shift", "Long shift"]) {
      type("Short summary", title);
      press();
      await screen.findByText(/won't make a second entry/i);
    }
    const keys = sent().map((args) => args.p_request_key);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("does not use the key of an entry deleted since again", async () => {
    const answers = [lost, { data: null, error: { code: "42501", message: "entry unavailable" } }, { data: saved, error: null }];
    const sent = form(() => answers.shift());
    await screen.findByText(/No entries recorded yet/i);
    kind();
    type("Short summary", "Long shift");
    press();
    await screen.findByText(/won't make a second entry/i);
    press();
    expect(await screen.findByText(/Could not save your entry/i)).toBeTruthy();
    press();
    expect(await screen.findByText(/Entry saved with server timestamp/i)).toBeTruthy();
    const keys = sent().map((args) => args.p_request_key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("says it in Spanish", async () => {
    form(() => lost, [], "es");
    fireEvent.change(await screen.findByLabelText("¿Qué estás registrando?", { selector: "select" }), { target: { value: "hours" } });
    type("Resumen corto", "Turno largo");
    fireEvent.click(screen.getByRole("button", { name: "Guardar entrada" }));
    expect(await screen.findByText(/Tu texto sigue aquí\. Si la guardas otra vez sin cambios, no se creará otra entrada/)).toBeTruthy();
  });
});

describe("Sealed evidence-log document crypto isolation", () => {
  it("encrypts and decrypts evidence-log bytes and refuses cross-purpose case decryption", () => {
    const ring = sensitiveKeyring("saas", {
      SENSITIVE_DATA_KEYS: JSON.stringify({ k1: Buffer.alloc(32, 7).toString("base64") }),
      SENSITIVE_DATA_ACTIVE_KEY: "k1",
    });
    const row = { id: "10000000-0000-4000-8000-000000000001", organization_id: "20000000-0000-4000-8000-000000000002", size_bytes: 11 };
    const plain = Buffer.from("pay-stub-01");
    const sealed = encryptEvidenceLogDocument(plain, row, ring);
    expect(sealed.envelope.purpose).toBe("evidence-log-document");
    expect(decryptEvidenceLogDocument(sealed.ciphertext, { ...row, encrypted_content: sealed.envelope }, ring).toString()).toBe("pay-stub-01");
    // Cross-purpose refusal: an evidence-log envelope cannot decrypt as a case document.
    expect(() => decryptCaseDocument(sealed.ciphertext, { ...row, encrypted_content: sealed.envelope }, ring)).toThrow();
    const caseSealed = encryptCaseDocument(plain, row, ring);
    expect(() => decryptEvidenceLogDocument(caseSealed.ciphertext, { ...row, encrypted_content: caseSealed.envelope }, ring)).toThrow();
  });
});

describe("Repair round regressions: validation, pagination, disclosure, deletion, steward & case views", () => {
  it("allows overnight pay-offer shifts (19:00 to 07:00 next morning) and rejects future work dates in the entry time zone", () => {
    const overnight = validateEvidenceLogDraft({
      entryKind: "pay_offer",
      title: "Overnight ICU shift",
      payOfferFacility: "Mercy General",
      payOfferShiftDate: "2026-12-14",
      payOfferShiftStartTime: "19:00",
      payOfferShiftEndTime: "07:00",
      payOfferRole: "RN",
      payOfferRate: "52.00",
      payOfferCurrency: "USD",
      payOfferAgency: "ShiftApp",
    }, {
      resolveZonedDateTime: (localValue) => zonedDateTimeInputToIso(localValue, "America/Chicago"),
      timeZone: "America/Chicago",
      now: new Date("2026-12-14T18:00:00Z"),
    });
    expect(overnight.ok).toBe(true);
    expect(new Date(overnight.payload.p_pay_offer_shift_end).getTime())
      .toBeGreaterThan(new Date(overnight.payload.p_pay_offer_shift_start).getTime());
    expect(overnight.payload.p_occurred_at).toBeNull();

    // Future work date in America/Los_Angeles (2026-12-15 when it's still Dec 14 in LA) is rejected.
    const futureHours = validateEvidenceLogDraft({
      entryKind: "hours",
      title: "Tomorrow shift",
      workDate: "2026-12-15",
      hoursWorked: "8",
    }, {
      timeZone: "America/Los_Angeles",
      now: new Date("2026-12-15T03:00:00Z"), // Dec 14 19:00 in America/Los_Angeles
    });
    expect(futureHours.ok).toBe(false);
    expect(futureHours.errors.workDate).toBe("dateInFuture");
  });

  it("pages older entries, sends p_kind to server, uses true server counts, enforces disabled + disabledReason, and requires explicit opt-in for case notes", async () => {
    const page1Entry = {
      id: "e-new",
      entryKind: "hours",
      title: "Recent hours entry",
      notes: "Private coworker note",
      timeZone: "America/Chicago",
      recordedAt: "2026-12-14T20:00:00Z",
      hoursWorked: 8,
      workDate: "2026-12-14",
      sharedWithSteward: true,
      sharedAt: "2026-12-14T20:05:00Z",
      attachedCaseId: null,
      attachedCase: null,
      files: [],
    };
    const page2Entry = {
      id: "e-old",
      entryKind: "pay_stub",
      title: "Day 1 pay stub",
      notes: null,
      timeZone: "America/Chicago",
      recordedAt: "2026-10-01T12:00:00Z",
      sharedWithSteward: true,
      sharedAt: "2026-10-01T12:05:00Z",
      attachedCaseId: "undone-case-id",
      attachedCase: null, // Non-live/undone case: Detach must still render!
      files: [],
    };

    const client = mockClient({
      list_my_evidence_log_entries: ({ p_kind, p_before, p_before_id }) => {
        if (p_kind === "pay_stub") {
          return {
            data: {
              enabled: true, timeZone: "America/Chicago",
              entries: [page2Entry], cases: [],
              hasMore: false, nextBefore: null, nextBeforeId: null,
              totalCount: 55, countsByKind: { hours: 50, pay_stub: 5 },
            },
            error: null,
          };
        }
        if (p_before && p_before_id) {
          return {
            data: {
              enabled: true, timeZone: "America/Chicago",
              entries: [page2Entry], cases: [],
              hasMore: false, nextBefore: null, nextBeforeId: null,
              totalCount: 55, countsByKind: { hours: 50, pay_stub: 5 },
            },
            error: null,
          };
        }
        return {
          data: {
            enabled: true, timeZone: "America/Chicago",
            entries: [page1Entry], cases: [{ id: "c1", reference: "GR-2026-1001", title: "Wage issue", status: "open", caseType: "Pay" }],
            hasMore: true, nextBefore: "2026-12-14T20:00:00Z", nextBeforeId: "e-new",
            totalCount: 55, countsByKind: { hours: 50, pay_stub: 5 },
          },
          error: null,
        };
      },
      attach_member_evidence_log_to_case: ({ p_include_notes }) => ({
        data: {
          ...page1Entry,
          attachedCaseId: "c-new",
          attachedCase: { id: "c-new", reference: "GR-2026-1099", title: p_include_notes ? "With notes" : "No notes", status: "open", caseType: "Pay" },
        },
        error: null,
      }),
    });

    render(
      <LanguageProvider lang="en">
        <PayAndProofLog client={client} />
      </LanguageProvider>,
    );

    // Server counts reflect all 55 entries, not only the loaded slice.
    expect(await screen.findByRole("button", { name: "All kinds (55)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pay stub (5)" })).toBeTruthy();

    // "Attach to selected case" is genuinely blocked with aria-disabled="true" and renders its visible reason.
    const attachBtn = screen.getByRole("button", { name: "Attach to selected issue" });
    expect(attachBtn.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Choose an issue from the list first.")).toBeTruthy();

    // Case disclosure explains who can read cases before starting a new case; notes checkbox defaults unchecked.
    expect(screen.getByText(/visible to the issue's readers/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Or start a new issue/i }));
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox.checked).toBe(false);
    fireEvent.change(screen.getByLabelText("New issue title"), { target: { value: "Missing pay" } });
    fireEvent.change(screen.getByLabelText("Issue type"), { target: { value: "Scheduling" } });
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);

    // Delete confirm copy says permanently deleted along with notes and files.
    fireEvent.click(screen.getByRole("button", { name: "Delete entry" }));
    expect(screen.getByText(/Delete this entry permanently\? Its notes and any attached files will be deleted/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Clicking "Create case and attach" without checking sends p_include_notes: false.
    fireEvent.click(screen.getByRole("button", { name: "Create issue and attach" }));
    await waitFor(() => {
      expect(client.rpc).toHaveBeenCalledWith("attach_member_evidence_log_to_case", expect.objectContaining({
        p_include_notes: false, p_new_case_title: "Missing pay", p_new_case_type: "Scheduling",
      }));
    });

    // Clicking "Show older entries" pages with p_before + p_before_id and renders the undone-case entry with a Detach control.
    fireEvent.click(screen.getByRole("button", { name: "Show older entries" }));
    expect(await screen.findByText("Day 1 pay stub")).toBeTruthy();
    expect(screen.getByText(/Attached to an issue \(no longer active\)/i)).toBeTruthy();
    expect(client.rpc).toHaveBeenCalledWith("list_my_evidence_log_entries", expect.objectContaining({
      p_before: "2026-12-14T20:00:00Z",
      p_before_id: "e-new",
    }));

    // Selecting "Pay stub (5)" sends p_kind: "pay_stub" to the server.
    fireEvent.click(screen.getByRole("button", { name: "Pay stub (5)" }));
    await waitFor(() => {
      expect(client.rpc).toHaveBeenCalledWith("list_my_evidence_log_entries", expect.objectContaining({ p_kind: "pay_stub" }));
    });
  });

  it.each([
    ["en", /Or start a new issue/i, "Create issue and attach", "This entry already has an issue, so no second one was opened. Check that issue to see if it has what you typed.", "Entry attached to your issue."],
    ["es", "O abrir un asunto nuevo con esta entrada", "Crear asunto y vincular", "Esta entrada ya tiene un asunto, así que no se abrió otro. Revisa ese asunto para ver si tiene lo que escribiste.", "Entrada vinculada a tu asunto."],
  ])("says when the entry already had a case and none was opened (#15633, %s)", async (lang, open, create, said, attached) => {
    const entry = { id: "e1", entryKind: "hours", title: "Overtime", notes: null, timeZone: "America/Chicago", recordedAt: "2026-12-14T19:00:00Z",
      hoursWorked: 2, workDate: "2026-12-14", sharedWithSteward: true, sharedAt: "2026-12-14T19:05:00Z", attachedCaseId: null, attachedCase: null, files: [] };
    const client = mockClient({
      list_my_evidence_log_entries: () => ({ data: { enabled: true, timeZone: "America/Chicago", entries: [entry], cases: [], hasMore: false, nextBefore: null, nextBeforeId: null, totalCount: 1, countsByKind: { hours: 1 } }, error: null }),
      attach_member_evidence_log_to_case: () => ({ data: { ...entry, alreadyAttached: true, attachedCaseId: "c1", attachedCase: { id: "c1", reference: "GR-2026-1001", title: "First title", status: "open", caseType: "Pay" } }, error: null }),
    });
    render(<LanguageProvider lang={lang}><PayAndProofLog client={client} /></LanguageProvider>);
    fireEvent.click(await screen.findByRole("button", { name: open }));
    fireEvent.click(screen.getByRole("button", { name: create }));
    expect(await screen.findByText(said)).toBeTruthy();
    expect(screen.queryByText(attached)).toBeNull();
    expect(screen.getAllByText(/GR-2026-1001/).length).toBeGreaterThan(0);
  });

  it("renders StewardSharedPayProofPanel and CaseAttachedPayProofPanel only when switch is enabled", async () => {
    const sharedEntry = {
      id: "e-shared",
      entryKind: "pay_offer",
      title: "Shared shift offer",
      notes: "Shared with steward",
      memberName: "Alex Rivera",
      timeZone: "America/Chicago",
      recordedAt: "2026-12-14T19:00:00Z",
      sharedWithSteward: true,
      sharedAt: "2026-12-14T19:05:00Z",
      payOffer: {
        facility: "Mercy General",
        shiftDate: "2026-12-14",
        shiftStart: null,
        shiftEnd: null,
        role: "RN",
        rateCents: 4900,
        currency: "USD",
        agency: "ShiftApp",
      },
      attachedCaseId: "c1",
      attachedCase: { id: "c1", reference: "GR-2026-1001", title: "Wage issue", status: "open", caseType: "Pay" },
      files: [{ id: "f1", filename: "stub.pdf", mimeType: "application/pdf", sizeBytes: 2048 }],
    };
    const client = mockClient({
      list_shared_evidence_log_entries_for_steward: () => ({
        data: { enabled: true, entries: [sharedEntry], hasMore: false, nextBefore: null, nextBeforeId: null, totalCount: 1 },
        error: null,
      }),
      list_case_attached_evidence_log_entries: () => ({
        data: { enabled: true, entries: [sharedEntry] },
        error: null,
      }),
    });

    // Hidden while switch is held/off (makes zero RPCs).
    const { unmount } = render(
      <LanguageProvider lang="en">
        <StewardSharedPayProofPanel client={client} organizationConfiguration={{ switches: {} }} />
        <CaseAttachedPayProofPanel client={client} caseId="c1" organizationConfiguration={{ switches: {} }} />
      </LanguageProvider>,
    );
    expect(screen.queryByText(/Shared pay and proof entries/i)).toBeNull();
    expect(screen.queryByText(/Attached pay and proof entries/i)).toBeNull();
    expect(client.rpc).not.toHaveBeenCalled();
    unmount();

    // Visible when enabled.
    render(
      <LanguageProvider lang="en">
        <StewardSharedPayProofPanel client={client} organizationConfiguration={{ switches: { "features.rights.pay_and_proof_log": true } }} />
        <CaseAttachedPayProofPanel client={client} caseId="c1" organizationConfiguration={{ switches: { "features.rights.pay_and_proof_log": true } }} />
      </LanguageProvider>,
    );
    expect(await screen.findByText(/Shared pay and proof entries/i)).toBeTruthy();
    expect(await screen.findByText(/Attached pay and proof entries/i)).toBeTruthy();
    expect(screen.getAllByText(/Shared by Alex Rivera/i).length).toBe(2);
    expect(screen.getAllByText(/stub\.pdf/i).length).toBe(2);
  });

  it("shows a shared entry whose case this Steward may not open like one without a case (#16466)", async () => {
    const entry = (more) => ({
      id: "e1", organizationId: "o1", chapterId: "ch1", userId: "u1", entryKind: "incident", title: "Shared incident", notes: "What happened",
      memberName: "Alex Rivera", occurredAt: null, timeZone: "America/New_York", recordedAt: "2026-12-14T18:00:00Z", sharedWithSteward: true,
      sharedAt: "2026-12-14T18:10:00Z", attachedAt: null, attachedCaseId: null, attachedCase: null, files: [], ...more,
    });
    const shown = async (more) => {
      const client = mockClient({
        list_shared_evidence_log_entries_for_steward: () => ({ data: { enabled: true, entries: [entry(more)], hasMore: false, nextBefore: null, nextBeforeId: null, totalCount: 1 }, error: null }),
      });
      const { container, unmount } = render(
        <LanguageProvider lang="en">
          <StewardSharedPayProofPanel client={client} organizationConfiguration={{ switches: { "features.rights.pay_and_proof_log": true } }} />
        </LanguageProvider>,
      );
      await screen.findByText(/Shared incident/);
      expect(screen.queryByRole("alert")).toBeNull();
      const text = container.textContent;
      unmount();
      return text;
    };
    expect(await shown({ attachedCaseId: "c1", attachedCase: { id: "c1", reference: "GR-2026-1001", title: "Wage issue", status: "open", caseType: "Pay" } })).toContain("GR-2026-1001");
    expect(await shown({})).not.toMatch(/GR-2026-1001|case/i);
  });

  it("derives the case-attach reader list from the latest live SQL function bodies and pins EN/ES web copy to only those readers", async () => {
    const migrationsDir = path.resolve(process.cwd(), "supabase/migrations");
    const migrations = fs.readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((file) => ({ file, sql: fs.readFileSync(path.join(migrationsDir, file), "utf8") }));

    function latestFunctionDef(schema, fnName) {
      const escaped = `${schema}\\.${fnName}`;
      const re = new RegExp(
        `create(?:\\s+or\\s+replace)?\\s+function\\s+${escaped}\\s*\\([\\s\\S]*?as\\s+(\\$[a-z_]*\\$)([\\s\\S]*?)\\1\\s*;`,
        "gi",
      );
      let latest = null;
      for (const { file, sql } of migrations) {
        for (const match of sql.matchAll(re)) {
          latest = { file, body: match[2] };
        }
      }
      return latest;
    }

    const chapterCaseReadable = latestFunctionDef("private", "chapter_case_readable");
    const memberCaseRowVisible = latestFunctionDef("private", "member_case_row_visible");
    const stewardScope = latestFunctionDef("private", "chapter_grievance_steward_scope");
    const memberHasChapterRole = latestFunctionDef("private", "member_has_chapter_role");
    const actorRoleCoversMember = latestFunctionDef("private", "actor_role_covers_member");

    expect(chapterCaseReadable?.file).toBeTruthy();
    expect(memberCaseRowVisible?.file).toBeTruthy();
    expect(stewardScope?.file).toBeTruthy();
    expect(memberHasChapterRole?.file).toBeTruthy();
    expect(actorRoleCoversMember?.file).toBeTruthy();

    // Confirm private.member_case_row_visible is AND-ed (conjunct) with the reader arms,
    // so its advisor/admin/vp/grant clauses only clear is_restricted and do NOT add standalone readers.
    const readableBody = chapterCaseReadable.body;
    const armsMatch = readableBody.match(/private\.member_case_row_visible\s*\(\s*p_case\s*\)\s+and\s*\(([\s\S]*)\)\s*(?:\)\s*;\s*end\s*)?;?\s*$/i);
    expect(armsMatch).toBeTruthy();
    const readerArmsSql = armsMatch[1];

    // Split readerArmsSql into top-level disjunctive (OR) arms at paren depth 0 so any added or removed arm fails this test.
    function splitTopLevelOr(sqlText) {
      const parts = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i < sqlText.length; i += 1) {
        const ch = sqlText[i];
        if (ch === "(") depth += 1;
        else if (ch === ")") depth -= 1;
        else if (depth === 0 && sqlText.slice(i).match(/^or\b/i) && (i === 0 || /\s/.test(sqlText[i - 1]))) {
          parts.push(sqlText.slice(start, i).trim());
          i += 1;
          start = i + 1;
        }
      }
      parts.push(sqlText.slice(start).trim());
      return parts.filter(Boolean);
    }

    const topLevelArms = splitTopLevelOr(readerArmsSql);

    // Confirm no advisor/admin/vp/casework_actor_has_active_grant role appears as a standalone arm in chapter_case_readable.
    expect(readerArmsSql).not.toMatch(/\b(advisor|admin|vp|casework_actor_has_active_grant)\b/i);
    // Confirm the only role literal inside chapter_case_readable's disjunctive arms is 'steward'; the coordinator arm is a rule of its own (#15854).
    const quotedRolesInArms = Array.from(readerArmsSql.matchAll(/'([a-z_]+)'/gi), (m) => m[1].toLowerCase());
    expect(new Set(quotedRolesInArms)).toEqual(new Set(["steward"]));
    const coordinatorRule = latestFunctionDef("private", "coordinator_covers_case");
    expect(new Set(Array.from(coordinatorRule.body.matchAll(/'([a-z_]+)'/gi), (m) => m[1].toLowerCase()))).toEqual(new Set(["coordinator", "active"])); // 'active' is a membership's status

    // Derive the exact admitted reader IDs directly from each top-level arm + latest helper definitions.
    const derivedIds = topLevelArms.map((arm) => {
      if (/^p_case\.user_id\s*=\s*\(\s*select\s+auth\.uid\(\)\s*\)$/i.test(arm)) {
        return "member";
      }
      if (/p_case\.steward_user_id\s*=\s*\(\s*select\s+auth\.uid\(\)\s*\)\s+and\s+public\.member_has_role\(\s*array\['steward'\]\s*\)/i.test(arm)) {
        return "assigned_steward";
      }
      if (/^private\.coordinator_covers_case\s*\(\s*p_case\s*\)$/i.test(arm)) {
        return "coordinator";
      }
      if (
        /not\s+p_case\.is_restricted/i.test(arm)
        && /steward_grievances/i.test(arm)
        && /private\.chapter_grievance_steward_scope\s*\(\s*p_case\.chapter_id\s*,\s*p_case\.user_id\s*\)/i.test(arm)
      ) {
        // Latest chapter_grievance_steward_scope admits covering stewards via actor_role_covers_member,
        // unscoped chapter stewards via member_has_chapter_role, and local-breadth stewards across the local
        // — never advisor/admin/vp/grant.
        expect(stewardScope.body).toMatch(/private\.member_has_chapter_role\s*\([^)]*array\['steward'\]\)/i);
        expect(stewardScope.body).toMatch(/private\.actor_role_covers_member\s*\(\s*\(\s*select\s+auth\.uid\(\)\s*\)\s*,\s*p_chapter\s*,\s*'steward'\s*,\s*p_target\s*,\s*true\s*\)/i);
        expect(stewardScope.body).toMatch(/policy\.steward_breadth\s*=\s*'local'\s+and\s+policy\.steward_grievances/i);
        expect(stewardScope.body).not.toMatch(/\b(advisor|admin|vp|casework_actor_has_active_grant)\b/i);

        // Latest member_has_chapter_role excludes scoped stewards (steward_assignment_scopes where not legacy_chapter_coverage),
        // so it only covers chapter stewards with no unit/committee scope, NOT all chapter stewards.
        expect(memberHasChapterRole.body).toMatch(/not\s+exists\s*\([\s\S]*private\.steward_assignment_scopes[\s\S]*where\s+not\s+legacy_chapter_coverage/i);

        // Latest actor_role_covers_member covers unit members, active grievance committees, or unscoped chapter stewards.
        expect(actorRoleCoversMember.body).toMatch(/scope\.user_id\s+is\s+null/i);
        expect(actorRoleCoversMember.body).toMatch(/private\.chapter_unit_has_member\s*\(\s*scope\.unit_id/i);
        expect(actorRoleCoversMember.body).toMatch(/private\.chapter_committees/i);
        expect(actorRoleCoversMember.body).toMatch(/not\s+p_grievance\s+or\s+committee\.grievance_access/i);

        return "covering_steward";
      }
      throw new Error(`Unrecognized chapter_case_readable arm: ${arm}`);
    });

    // Fail if CASE_READABLE_AUDIENCE_ROLES omits any role the live SQL admits OR adds any role it does not admit.
    const actualIds = CASE_READABLE_AUDIENCE_ROLES.map((r) => r.id);
    expect(new Set(actualIds)).toEqual(new Set(derivedIds));
    expect(actualIds).toHaveLength(derivedIds.length);

    // Also verify member_case_row_visible's extra roles remain excluded from CASE_READABLE_AUDIENCE_ROLES.
    // #14655: Admin and VP clear a restriction; an Advisor no longer does.
    expect(memberCaseRowVisible.body).toMatch(/array\['admin','vp'\]/i);
    expect(memberCaseRowVisible.body).not.toMatch(/'advisor'/i);
    expect(memberCaseRowVisible.body).toMatch(/private\.casework_actor_has_active_grant/i);
    for (const nonAdmitted of ["advisor", "admin", "vp", "casework_grant"]) {
      expect(actualIds).not.toContain(nonAdmitted);
    }

    const forbiddenPhrases = /all chapter stewards|todos los delegados de la campaña|vice president|vicepresidente|casework access grant|permiso activo de acceso al caso/i;
    const expectedOfficerNotAttached = {
      en: "People with the Advisor, Admin or campaign chair role in the organization can see the issue's details and history, even when it is restricted (the Advisor role only while it is not restricted), but not its notes, documents or attached entries. If the organization lets the Guide read issue notes, they can also see the issue's three latest notes, with the same limit for the Advisor role.",
      es: "Las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización pueden ver los datos y el historial del asunto, aunque esté restringido (con el rol de Asesor/a, solo mientras no esté restringido), pero no sus notas, documentos ni entradas vinculadas. Si la organización permite que la Guía lea las notas de los asuntos, también pueden ver las tres notas más recientes del asunto, con el mismo límite para el rol de Asesor/a.",
    };
    const expectedRestrictionRule = {
      en: "If a campaign lead restricts the issue, those committee members lose access. A Campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue.",
      es: "Si cualquier líder de campaña restringe el asunto, quienes te cubren como miembros del comité pierden el acceso. Quien sea líder de campaña y te cubra solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador/a o presidencia de campaña o si recibió acceso a este asunto.",
    };
    const expectedOfficerCaseDetails = {
      en: "people with the Advisor, Admin or campaign chair role in the organization can also see the issue's details and history, even when it is restricted, the Advisor role only while it is not",
      es: "las personas con el rol de Asesor/a, Administrador/a o presidencia de campaña en la organización también pueden ver los datos y el historial del asunto, aunque esté restringido; con el rol de Asesor/a, solo mientras no lo esté",
    };

    const sharedEntryWithNotes = {
      id: "e-pin",
      entryKind: "pay_stub",
      title: "Missing overtime hours",
      notes: "Supervisor admitted the missed hours",
      timeZone: "America/Chicago",
      recordedAt: "2026-12-14T20:00:00Z",
      sharedWithSteward: true,
      sharedAt: "2026-12-14T20:05:00Z",
      attachedCaseId: null,
      attachedCase: null,
      files: [],
    };
    const client = mockClient({
      list_my_evidence_log_entries: () => ({
        data: {
          enabled: true,
          timeZone: "America/Chicago",
          entries: [sharedEntryWithNotes],
          cases: [{ id: "c1", reference: "GR-2026-1001", title: "Wage issue", status: "open", caseType: "Pay" }],
          hasMore: false,
          nextBefore: null,
          nextBeforeId: null,
          totalCount: 1,
          countsByKind: { pay_stub: 1 },
        },
        error: null,
      }),
      list_case_attached_evidence_log_entries: () => ({
        data: {
          enabled: true,
          entries: [{ ...sharedEntryWithNotes, id: "e-pin-attached", title: "Attached overtime stub", attachedCaseId: "c1", memberName: "Alex Rivera" }],
        },
        error: null,
      }),
    });

    for (const lang of ["en", "es"]) {
      const { unmount } = render(
        <LanguageProvider lang={lang}>
          <PayAndProofLog client={client} />
          <CaseAttachedPayProofPanel
            client={client}
            caseId="c1"
            organizationConfiguration={{ switches: { "features.rights.pay_and_proof_log": true } }}
          />
        </LanguageProvider>,
      );

      await screen.findByText("Missing overtime hours");
      fireEvent.click(
        screen.getByRole("button", {
          name: lang === "es" ? /O abrir un asunto nuevo con esta entrada/i : /Or start a new issue with this entry/i,
        }),
      );

      const attachNotice = screen.getByText(
        lang === "es"
          ? /Al vincular esta entrada a un asunto, la entrada y sus archivos serán visibles/i
          : /Attaching this entry to an issue makes it and its files visible/i,
      );
      const notesLabel = screen.getByRole("checkbox").closest("label");
      const casePanelSub = await screen.findByText(
        lang === "es"
          ? /Pruebas con marca de tiempo vinculadas a este asunto/i
          : /Timestamped worker proof attached to this issue/i,
      );

      for (const target of [attachNotice.textContent || "", notesLabel?.textContent || "", casePanelSub.textContent || ""]) {
        for (const role of CASE_READABLE_AUDIENCE_ROLES) {
          const expectedPhrase = lang === "es" ? role.es : role.en;
          expect(target).toContain(expectedPhrase);
        }
        expect(target).not.toMatch(forbiddenPhrases);
      }
      expect(attachNotice.textContent || "").toContain(expectedOfficerNotAttached[lang]);
      expect(attachNotice.textContent || "").toContain(expectedRestrictionRule[lang]);
      expect(casePanelSub.textContent || "").toContain(expectedOfficerNotAttached[lang]);
      expect(casePanelSub.textContent || "").toContain(expectedRestrictionRule[lang]);
      expect(notesLabel?.textContent || "").toContain(expectedOfficerCaseDetails[lang]);

      unmount();
    }
  });
});
