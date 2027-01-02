import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import filing from "../data/reference/labor-rights/filing-jurisdictions.json";
import { validateDocument } from "../scripts/lib/provenance.mjs";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import {
  addCalendarPeriod,
  filingWindowDaysLeft,
  formatFilingPeriod,
  matchingFilingRuleKinds,
  resolveLocalFilingWindows,
  stateOptionsFromJurisdictions,
} from "../src/lib/wageClaimDeadlines.js";
import { WageClaimDeadlinesPanel } from "../src/components/WageClaimDeadlinesPanel.jsx";

describe("filing-jurisdictions.json nationwide wage/retaliation/fair-employment data (#14376)", () => {
  it("covers federal, all 50 states, and DC with valid provenance and honest unreviewed status", () => {
    expect(validateDocument(filing).errors).toEqual([]);
    expect(filing.jurisdictions).toHaveLength(52);
    const federal = filing.jurisdictions.find((row) => row.country === "US" && row.subdivision === null);
    expect(federal?.name).toBe("Federal");
    expect(federal?.rules.map((r) => r.kind)).toEqual(
      expect.arrayContaining(["ulp", "safety", "wage_agency", "wage_court", "labor_retaliation", "fair_employment"]),
    );

    const states = stateOptionsFromJurisdictions(filing.jurisdictions);
    expect(states).toHaveLength(51);
    expect(states.some((s) => s.code === "DC")).toBe(true);
    expect(states.some((s) => s.code === "MA")).toBe(true);
    expect(states.some((s) => s.code === "OK")).toBe(true);

    for (const place of filing.jurisdictions) {
      // Only safety rows may repeat, each with its own remedy (South Carolina has two).
      const kinds = new Set(place.rules.map((r) => r.kind === "safety" ? `${r.kind} ${r.remedy ?? ""}` : r.kind));
      expect(kinds.size, place.name).toBe(place.rules.length);
      for (const reqKind of ["wage_agency", "wage_court", "labor_retaliation", "fair_employment"]) {
        const rule = place.rules.find((r) => r.kind === reqKind);
        expect(rule, `${place.name} missing ${reqKind}`).toBeTruthy();
        expect(rule.en.length).toBeGreaterThan(20);
        expect(rule.es.length).toBeGreaterThan(20);
        expect(rule.provenance.review.status).toBe("unreviewed");
        expect(`${rule.en} ${rule.es}`).not.toMatch(/\b509\b/);
        // Authored / unfetched rows must never be marked verified or carry a period.
        if (rule.provenance.capture.method === "authored") {
          expect(rule.verification_status, `${place.name} ${reqKind}`).not.toBe("verified");
          expect(rule.period, `${place.name} ${reqKind}`).toBeNull();
        }
      }
    }

    // Federal EEOC 300-day window is the deferral-agency extension, not willfulness.
    const fedFe = federal.rules.find((r) => r.kind === "fair_employment");
    expect(fedFe?.extended_period).toEqual({ value: 300, unit: "day" });
    expect(fedFe?.extended_period_kind).toBe("deferral_agency");
    expect(fedFe?.willful_period).toBeUndefined();

    // Spot-check honest null / not_verified preservation (never guessed)
    const caFe = filing.jurisdictions.find((j) => j.subdivision === "CA")?.rules.find((r) => r.kind === "fair_employment");
    expect(caFe?.period).toBeNull();
    expect(caFe?.verification_status).toBe("not_verified");

    const flWage = filing.jurisdictions.find((j) => j.subdivision === "FL")?.rules.find((r) => r.kind === "wage_agency");
    expect(flWage?.period).toBeNull();
    expect(flWage?.verification_status).toBe("no_state_agency");

    // public-employee-only and sector-only retaliation/FEPA statutes
    // must never be marked verified or carry a scheduled period for private-sector workers.
    const sectorLimitedKeys = [
      ["AL", "labor_retaliation"], ["AR", "labor_retaliation"], ["GA", "labor_retaliation"],
      ["KS", "labor_retaliation"], ["MD", "labor_retaliation"], ["MS", "labor_retaliation"],
      ["PA", "labor_retaliation"], ["SC", "labor_retaliation"], ["TX", "labor_retaliation"],
      ["WV", "labor_retaliation"], ["GA", "fair_employment"], ["NC", "fair_employment"],
    ];
    for (const [st, kind] of sectorLimitedKeys) {
      const rule = filing.jurisdictions.find((j) => j.subdivision === st)?.rules.find((r) => r.kind === kind);
      expect(rule?.verification_status, `${st}:${kind}`).toBe("not_verified");
      expect(rule?.period, `${st}:${kind}`).toBeNull();
    }
    for (const place of filing.jurisdictions) {
      for (const rule of place.rules) {
        if (rule.verification_status !== "verified") continue;
        if (!["labor_retaliation", "fair_employment"].includes(rule.kind)) continue;
        const combined = `${rule.agency ?? ""} ${rule.statute ?? ""}`.toLowerCase();
        expect(combined, `${place.name} ${rule.kind}`).not.toMatch(/public employees? only|state public-sector employers only|chapter 126a only|state employee handbook|health care worker whistleblower/);
        if (rule.kind === "labor_retaliation") {
          expect(rule.agency, `${place.name} ${rule.kind} missing agency/forum`).toBeTruthy();
          expect(rule.es, `${place.name} ${rule.kind} malformed Spanish spacing`).not.toMatch(/\)\d/);
        }
      }
    }
  });
});

describe("wageClaimDeadlines helpers", () => {
  it("matches wage, pay, retaliation, account shut-off, legal threat, and shared wage log entries", () => {
    expect(matchingFilingRuleKinds("Pay")).toEqual(["wage_agency", "wage_court"]);
    expect(matchingFilingRuleKinds("Wage")).toEqual(["wage_agency", "wage_court"]);
    expect(matchingFilingRuleKinds("Account shut off")).toEqual(["labor_retaliation", "wage_agency", "wage_court", "fair_employment"]);
    expect(matchingFilingRuleKinds("Legal threat")).toEqual(["labor_retaliation", "wage_agency", "wage_court", "fair_employment"]);
    expect(matchingFilingRuleKinds("Retaliation")).toEqual(["labor_retaliation", "wage_agency", "wage_court", "fair_employment"]);
    expect(matchingFilingRuleKinds("pay_offer", { shared: true })).toEqual(["wage_agency", "wage_court"]);
    expect(matchingFilingRuleKinds("pay_offer", { shared: false })).toEqual([]);
    expect(matchingFilingRuleKinds("Telework")).toEqual([]);
    expect(matchingFilingRuleKinds("Telework", { retaliationFlagged: true })).toEqual(["labor_retaliation", "fair_employment"]);
  });

  it("computes calendar deadlines matching PostgreSQL interval clamping", () => {
    expect(addCalendarPeriod("2026-08-31", { value: 6, unit: "month" })).toBe("2027-02-28");
    expect(addCalendarPeriod("2024-02-29", { value: 1, unit: "year" })).toBe("2025-02-28");
    expect(addCalendarPeriod("2026-01-15", { value: 180, unit: "day" })).toBe("2026-07-14");
    expect(addCalendarPeriod("2026-01-15", null)).toBeNull();
  });

  it("resolves federal plus state windows without guessing null periods", () => {
    const caWindows = resolveLocalFilingWindows({
      jurisdictions: filing.jurisdictions,
      kind: "Account shut off",
      incidentOn: "2026-12-01",
      state: "CA",
    });
    expect(caWindows.some((w) => w.jurisdiction === "US" && w.ruleKind === "wage_agency" && w.deadline === "2028-12-01")).toBe(true);
    expect(caWindows.some((w) => w.jurisdiction === "CA" && w.ruleKind === "wage_agency" && w.deadline === "2029-12-01")).toBe(true);
    const caFe = caWindows.find((w) => w.jurisdiction === "CA" && w.ruleKind === "fair_employment");
    expect(caFe?.deadline).toBeNull();
    expect(formatFilingPeriod(null, "en")).toBeNull();
    expect(formatFilingPeriod({ value: 2, unit: "year" }, "es")).toBe("2 años");
  });

  it("counts remaining days in the case/group IANA time zone rather than Eastern time", () => {
    // 2026-06-02T03:30:00Z is 2026-06-01 8:30 PM PDT (America/Los_Angeles)
    // and 2026-06-01 11:30 PM EDT — wait, use 05:30Z = 10:30 PM PDT (June 1) / 1:30 AM EDT (June 2).
    const at = new Date("2026-06-02T05:30:00Z");
    expect(filingWindowDaysLeft("2026-06-01", at, "America/Los_Angeles")).toBe(0);
    expect(filingWindowDaysLeft("2026-06-01", at, "America/New_York")).toBe(-1);
  });
});

describe("WageClaimDeadlinesPanel", () => {
  const sampleProv = filing.jurisdictions[0].rules.find((r) => r.kind === "wage_agency").provenance;

  it("stays completely invisible while the release switch is held (enabled: false)", async () => {
    const api = {
      loadCaseFilingWindows: vi.fn().mockResolvedValue({ enabled: false, windows: [] }),
    };
    const { container } = render(
      <LanguageProvider lang="en">
        <WageClaimDeadlinesPanel caseId="case-1" caseType="Pay" api={api} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(api.loadCaseFilingWindows).toHaveBeenCalledWith("case-1", null));
    expect(container.textContent).toBe("");
  });

  it("shows federal windows, a state picker when state is unknown, 'Check with the agency' for null periods, and schedules generic reminders", async () => {
    const api = {
      loadCaseFilingWindows: vi.fn()
        .mockResolvedValueOnce({
          enabled: true,
          applicable: true,
          caseId: "case-2",
          incidentOn: "2026-12-01",
          country: "US",
          state: null,
          stateSource: null,
          windows: [
            {
              jurisdiction: "US",
              ruleKind: "wage_agency",
              periodValue: 2,
              periodUnit: "year",
              extendedPeriodValue: 3,
              extendedPeriodUnit: "year",
              extendedPeriodKind: "willful",
              deadline: "2028-12-01",
              extendedDeadline: "2029-12-01",
              agencyName: "U.S. Department of Labor — Wage and Hour Division (WHD)",
              statute: "29 U.S.C. § 255(a)",
              verificationStatus: "verified",
              provenance: sampleProv,
            },
            {
              jurisdiction: "US",
              ruleKind: "fair_employment",
              periodValue: 180,
              periodUnit: "day",
              extendedPeriodValue: 300,
              extendedPeriodUnit: "day",
              extendedPeriodKind: "deferral_agency",
              deadline: "2027-05-30",
              extendedDeadline: "2027-09-27",
              agencyName: "U.S. Equal Employment Opportunity Commission (EEOC)",
              statute: "42 U.S.C. § 2000e-5(e)(1)",
              verificationStatus: "verified",
              provenance: sampleProv,
            },
          ],
        })
        .mockResolvedValue({
          enabled: true,
          applicable: true,
          caseId: "case-2",
          incidentOn: "2026-12-01",
          country: "US",
          state: "CA",
          stateSource: "selected",
          windows: [
            {
              jurisdiction: "US",
              ruleKind: "wage_agency",
              periodValue: 2,
              periodUnit: "year",
              extendedPeriodValue: 3,
              extendedPeriodUnit: "year",
              extendedPeriodKind: "willful",
              deadline: "2028-12-01",
              extendedDeadline: "2029-12-01",
              agencyName: "U.S. Department of Labor — Wage and Hour Division (WHD)",
              statute: "29 U.S.C. § 255(a)",
              verificationStatus: "verified",
              provenance: sampleProv,
            },
            {
              jurisdiction: "US",
              ruleKind: "fair_employment",
              periodValue: 180,
              periodUnit: "day",
              extendedPeriodValue: 300,
              extendedPeriodUnit: "day",
              extendedPeriodKind: "deferral_agency",
              deadline: "2027-05-30",
              extendedDeadline: "2027-09-27",
              agencyName: "U.S. Equal Employment Opportunity Commission (EEOC)",
              statute: "42 U.S.C. § 2000e-5(e)(1)",
              verificationStatus: "verified",
              provenance: sampleProv,
            },
            {
              jurisdiction: "CA",
              ruleKind: "fair_employment",
              periodValue: null,
              periodUnit: null,
              willfulPeriodValue: null,
              willfulPeriodUnit: null,
              deadline: null,
              willfulDeadline: null,
              agencyName: "California Civil Rights Department",
              statute: "Cal. Gov. Code § 12960",
              verificationStatus: "not_verified",
              provenance: sampleProv,
            },
          ],
        }),
      syncCaseFilingDeadlines: vi.fn().mockResolvedValue({ caseId: "case-2", created: 1, state: "CA", federalOnly: false }),
    };

    render(
      <LanguageProvider lang="en">
        <WageClaimDeadlinesPanel
          caseId="case-2"
          caseType="Account shut off"
          api={api}
          stateOptions={[{ code: "CA", name: "California" }]}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByText("Federal and state filing windows")).toBeVisible();
    expect(screen.getByText(/Union Ground does not have your work state on file/)).toBeVisible();
    expect(screen.getByText(/if a state or local agency enforces a similar law/)).toBeVisible();
    expect(screen.getByText(/if willful/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Schedule federal deadline reminders only" })).toBeVisible();

    fireEvent.change(screen.getByLabelText("Work state for state filing windows"), { target: { value: "CA" } });
    await waitFor(() => expect(api.loadCaseFilingWindows).toHaveBeenLastCalledWith("case-2", "CA"));
    expect(await screen.findByText("Check with the agency")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Schedule federal and California reminders" }));
    await waitFor(() => expect(api.syncCaseFilingDeadlines).toHaveBeenCalledWith("case-2", "CA"));
    expect(await screen.findByText("Generic federal and California deadline reminders are scheduled on this issue.")).toBeVisible();
  });

  it("requires an active pick under member_address (no implicit save from an empty picker) and shows full case-reader consent when picked", async () => {
    const api = {
      loadCaseFilingWindows: vi.fn().mockResolvedValue({
        enabled: true,
        applicable: true,
        caseId: "case-3",
        incidentOn: "2026-12-01",
        timeZone: "America/Los_Angeles",
        country: "US",
        state: "NJ",
        stateSource: "member_address",
        windows: [
          {
            jurisdiction: "US",
            ruleKind: "wage_agency",
            periodValue: 2,
            periodUnit: "year",
            deadline: "2028-12-01",
            agencyName: "U.S. Department of Labor — Wage and Hour Division (WHD)",
            statute: "29 U.S.C. § 255(a)",
            verificationStatus: "verified",
            provenance: sampleProv,
          },
        ],
      }),
      syncCaseFilingDeadlines: vi.fn()
        .mockResolvedValueOnce({ caseId: "case-3", created: 1, state: null, federalOnly: true })
        .mockResolvedValueOnce({ caseId: "case-3", created: 2, state: "NY", federalOnly: false }),
    };

    render(
      <LanguageProvider lang="en">
        <WageClaimDeadlinesPanel
          caseId="case-3"
          caseType="Pay"
          api={api}
          stateOptions={[{ code: "NJ", name: "New Jersey" }, { code: "NY", name: "New York" }]}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByText(/from your home address — private to you/)).toBeVisible();
    expect(screen.getByLabelText("Work state for state filing windows")).toBeVisible();
    // With picker empty under member_address, home state is NOT implicitly saved; federal-only is scheduled.
    expect(screen.getByText(/stays private and is not saved while the work-state picker is empty/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Schedule federal deadline reminders only" }));
    await waitFor(() => expect(api.syncCaseFilingDeadlines).toHaveBeenCalledWith("case-3", null));
    expect(await screen.findByText(/Only federal deadline reminders are scheduled on this issue/)).toBeVisible();

    // Once the member actively picks a work state, consent states the saved state stays private
    // while case deadlines labelled with that state are visible to the case's readers.
    fireEvent.change(screen.getByLabelText("Work state for state filing windows"), { target: { value: "NY" } });
    expect(await screen.findByText(/Your saved state stays private to you, but the issue deadlines created with it are labelled with New York \(for example, "NY filing window"\)/)).toBeVisible();
    expect(screen.getByText(/committee member assigned to your issue and campaign leads who cover you can see those issue deadlines/)).toBeVisible();
    expect(screen.getByText(/People with the Advisor, Admin or campaign chair role in the organization can see the issue's details, deadlines and history, even when it is restricted \(the Advisor role only while it is not restricted\)/)).toBeVisible();
    expect(screen.getByText(/A Campaign lead who covers you keeps it only as the issue's campaign lead, with the Admin or campaign chair role, or with access given to this issue/)).toBeVisible();
    expect(screen.queryByText(/can see the state saved on your issue/)).toBeNull();
    expect(screen.queryByText(/anyone granted access to this case/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Schedule federal and New York reminders" }));
    await waitFor(() => expect(api.syncCaseFilingDeadlines).toHaveBeenLastCalledWith("case-3", "NY"));
    expect(await screen.findByText("Generic federal and New York deadline reminders are scheduled on this issue.")).toBeVisible();
  });

  it("shows staff state-prompt copy, queries non-wage staff cases for retaliation flags, and reports federal-only reminders honestly", async () => {
    const api = {
      loadCaseFilingWindows: vi.fn().mockResolvedValue({
        enabled: true,
        applicable: true,
        caseId: "case-4",
        incidentOn: "2026-12-01",
        timeZone: "America/New_York",
        country: "US",
        state: null,
        stateSource: null,
        windows: [
          {
            jurisdiction: "US",
            ruleKind: "labor_retaliation",
            periodValue: 6,
            periodUnit: "month",
            deadline: "2027-06-01",
            agencyName: "National Labor Relations Board (NLRB)",
            statute: "29 U.S.C. § 160(b)",
            verificationStatus: "verified",
            provenance: sampleProv,
          },
        ],
      }),
      syncCaseFilingDeadlines: vi.fn().mockResolvedValue({ caseId: "case-4", created: 1, state: null, federalOnly: true }),
    };

    render(
      <LanguageProvider lang="en">
        <WageClaimDeadlinesPanel
          caseId="case-4"
          caseType="Discipline"
          api={api}
          staff
          stateOptions={[{ code: "NC", name: "North Carolina" }]}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByText(/This issue does not have a work state on file/)).toBeVisible();
    // Even if staff previews another state, scheduling never sends p_state and stays federal-only.
    fireEvent.change(screen.getByLabelText("Work state for state filing windows"), { target: { value: "NC" } });
    await waitFor(() => expect(api.loadCaseFilingWindows).toHaveBeenLastCalledWith("case-4", "NC"));
    // Staff syncs follow the member's private filing choice, so staff copy names no state (#15420).
    fireEvent.click(screen.getByRole("button", { name: "Schedule federal and worker filing-state reminders" }));
    await waitFor(() => expect(api.syncCaseFilingDeadlines).toHaveBeenCalledWith("case-4", null));
    expect(await screen.findByText(/for the federal windows and for the state the worker chose, if any/)).toBeVisible();
    expect(screen.queryByText(/North Carolina reminders|Only federal deadline reminders/)).toBeNull();
  });

  it.each([
    ["en", "Schedule federal and worker filing-state reminders", /already up to date for this issue: the federal windows and the state the worker chose/],
    ["es", "Programar recordatorios federales y del estado elegido por el trabajador", /ya están al día para este asunto: los plazos federales y el estado que eligió el trabajador/],
  ])("never names the organization's state to staff after a sync in %s (#15420)", async (lang, button, status) => {
    const api = {
      loadCaseFilingWindows: vi.fn().mockResolvedValue({
        enabled: true, applicable: true, caseId: "case-or", incidentOn: "2026-12-01", timeZone: "America/Los_Angeles",
        country: "US", state: "OR", stateSource: "organization_jurisdiction",
        windows: [{ jurisdiction: "US", ruleKind: "wage_agency", periodValue: 2, periodUnit: "year", deadline: "2028-12-01",
          agencyName: "U.S. Department of Labor — Wage and Hour Division (WHD)", statute: "29 U.S.C. § 255(a)", verificationStatus: "verified", provenance: sampleProv }],
      }),
      syncCaseFilingDeadlines: vi.fn().mockResolvedValue({ caseId: "case-or", created: 0, state: null, federalOnly: false }),
    };
    render(
      <LanguageProvider lang={lang}>
        <WageClaimDeadlinesPanel caseId="case-or" caseType="Pay" api={api} staff stateOptions={[{ code: "OR", name: "Oregon" }]} />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: button }));
    await waitFor(() => expect(api.syncCaseFilingDeadlines).toHaveBeenCalledWith("case-or", null));
    const message = await screen.findByText(status);
    expect(message.textContent).not.toMatch(/Oregon/);
    // #15420: staff are told reminders follow the member's own choice.
    expect(screen.getByText(lang === "es" ? /siguen el estado que eligió el trabajador/ : /follow the worker's own filing-state choice/)).toBeVisible();
  });

  it("renders Spanish copy for shared wage log entries and unverified windows", async () => {
    const api = {
      loadFilingWindowsForKind: vi.fn().mockResolvedValue({
        enabled: true,
        applicable: true,
        incidentOn: "2026-12-01",
        country: "US",
        state: "IL",
        stateSource: "member_address",
        windows: [
          {
            jurisdiction: "IL",
            ruleKind: "wage_agency",
            periodValue: null,
            periodUnit: null,
            willfulPeriodValue: null,
            willfulPeriodUnit: null,
            deadline: null,
            willfulDeadline: null,
            agencyName: "Illinois Department of Labor",
            statute: null,
            verificationStatus: "not_verified",
            provenance: sampleProv,
          },
        ],
      }),
    };

    render(
      <LanguageProvider lang="es">
        <WageClaimDeadlinesPanel logEntryKind="pay_offer" incidentOn="2026-12-01" shared api={api} />
      </LanguageProvider>,
    );

    expect(await screen.findByText("Plazos federales y estatales para presentar")).toBeVisible();
    expect(screen.getByText("Consulta con la agencia")).toBeVisible();
  });

  it("renders accurate Spanish consent copy naming the readers when the member picks a work state", async () => {
    const api = {
      loadCaseFilingWindows: vi.fn().mockImplementation((_caseId, state) => Promise.resolve({
        enabled: true,
        applicable: true,
        caseId: "case-es-1",
        incidentOn: "2026-12-01",
        timeZone: "America/New_York",
        country: "US",
        state: state ?? "NJ",
        stateSource: state ? "selected" : "member_address",
        windows: [
          {
            jurisdiction: "US",
            ruleKind: "wage_agency",
            periodValue: 2,
            periodUnit: "year",
            deadline: "2028-12-01",
            agencyName: "U.S. Department of Labor, Wage and Hour Division",
            statute: "29 U.S.C. § 255(a)",
            verificationStatus: "verified",
            provenance: sampleProv,
          },
        ],
      })),
      syncCaseFilingDeadlines: vi.fn().mockResolvedValue({ caseId: "case-es-1", created: 1, state: "NY", federalOnly: false }),
    };

    render(
      <LanguageProvider lang="es">
        <WageClaimDeadlinesPanel
          caseId="case-es-1"
          caseType="Pay"
          api={api}
          stateOptions={[{ code: "NJ", name: "New Jersey" }, { code: "NY", name: "New York" }]}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByText(/según tu domicilio — privado para ti/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Estado donde trabajas para los plazos estatales"), { target: { value: "NY" } });
    expect(await screen.findByText(/Tu estado guardado sigue siendo privado para ti, pero los plazos del asunto creados con él llevan la etiqueta de New York \(por ejemplo, "NY filing window"\)/)).toBeVisible();
    expect(screen.getByText(/quien tenga tu asunto asignado como miembro del comité y cada líder de campaña que te cubre pueden ver esos plazos del asunto/)).toBeVisible();
    expect(screen.getByText(/Las personas con el rol de Asesor\/a, Administrador\/a o presidencia de campaña en la organización pueden ver los datos, los plazos y el historial del asunto, aunque esté restringido \(con el rol de Asesor\/a, solo mientras no esté restringido\)/)).toBeVisible();
    expect(screen.getByText(/Cada líder de campaña que te cubre solo lo conserva si es líder de campaña del asunto, si tiene el rol de Administrador\/a o presidencia de campaña o si recibió acceso a este asunto/)).toBeVisible();
    expect(screen.queryByText(/pueden ver el estado guardado en tu caso/)).toBeNull();
    expect(screen.queryByText(/cualquier persona con acceso otorgado a este caso/)).toBeNull();
  });

  // #15633: Use default clears the saved work state, and says so first.
  describe("clearing the state saved on a case", () => {
    const prov = { capture: { method: "http-get" }, review: { status: "reviewed" } };
    function setup({ staff = false, sync = null, organization = null } = {}) {
      let saved = "NJ";
      const api = {
        loadCaseFilingWindows: vi.fn(async (_id, state) => {
          const picked = state === "" ? null : state ?? saved;
          const shown = picked ?? organization;
          return { enabled: true, applicable: true, incidentOn: "2026-12-01", timeZone: "America/New_York", country: "US", state: shown,
            stateSource: state ? "selected" : picked ? "case_selected" : shown ? "organization_jurisdiction" : null, savedFilingState: staff ? null : saved,
            windows: [{ jurisdiction: "US", ruleKind: "wage_agency", periodValue: 2, periodUnit: "year", deadline: "2028-12-01", verificationStatus: "verified", provenance: prov }] };
        }),
        syncCaseFilingDeadlines: sync ?? vi.fn(async (_id, state) => { if (state === "") saved = null; return { created: 1, state: saved, federalOnly: saved === null }; }),
      };
      render(<LanguageProvider lang="en"><WageClaimDeadlinesPanel caseId="case-1" caseType="Pay" api={api} staff={staff}
        stateOptions={[{ code: "NJ", name: "New Jersey" }, { code: "NY", name: "New York" }]} /></LanguageProvider>);
      return api;
    }
    const hint = "Scheduling now clears the work state saved on this issue (New Jersey). Its reminders stop.";

    it("sends the reset only when the member schedules it", async () => {
      const api = setup();
      const select = await screen.findByRole("combobox");
      expect(select).toHaveValue("NJ");
      expect(screen.queryByText(hint)).toBeNull();
      fireEvent.change(select, { target: { value: "" } });
      expect(await screen.findByText(hint)).toBeVisible();
      expect(api.loadCaseFilingWindows).toHaveBeenLastCalledWith("case-1", "");
      expect(api.syncCaseFilingDeadlines).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Schedule federal deadline reminders only" }));
      await waitFor(() => expect(api.syncCaseFilingDeadlines).toHaveBeenCalledExactlyOnceWith("case-1", ""));
      expect(await screen.findByText(/^Only federal deadline reminders are scheduled/)).toBeVisible();
      expect(screen.queryByText(hint)).toBeNull();
      expect(select).toHaveValue("");
    });

    it("says the reminders stay when the organization has the saved state", async () => {
      setup({ organization: "NJ" });
      fireEvent.change(await screen.findByRole("combobox"), { target: { value: "" } });
      expect(await screen.findByText("Scheduling now clears the work state saved on this issue (New Jersey). It is also your organization's state, so its reminders stay.")).toBeVisible();
      expect(screen.queryByText(hint)).toBeNull();
    });

    it("schedules nothing until the windows for the picked state are shown", async () => {
      const api = setup();
      const select = await screen.findByRole("combobox");
      const answer = api.loadCaseFilingWindows.getMockImplementation();
      let release;
      const waiting = new Promise((resolve) => { release = resolve; });
      api.loadCaseFilingWindows.mockImplementationOnce(async (...args) => { await waiting; return answer(...args); });
      fireEvent.change(select, { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: "Schedule federal and New Jersey reminders" }));
      expect(api.syncCaseFilingDeadlines).not.toHaveBeenCalled();
      release();
      fireEvent.click(await screen.findByRole("button", { name: "Schedule federal deadline reminders only" }));
      await waitFor(() => expect(api.syncCaseFilingDeadlines).toHaveBeenCalledExactlyOnceWith("case-1", ""));
    });

    it("never sends a reset for staff", async () => {
      const api = setup({ staff: true });
      const select = await screen.findByRole("combobox");
      fireEvent.change(select, { target: { value: "NY" } });
      fireEvent.change(select, { target: { value: "" } });
      await waitFor(() => expect(api.loadCaseFilingWindows).toHaveBeenLastCalledWith("case-1", null));
      fireEvent.click(await screen.findByRole("button", { name: /^Schedule/ }));
      await waitFor(() => expect(api.syncCaseFilingDeadlines).toHaveBeenCalledWith("case-1", null));
    });

    it.each([
      ["55000", "Filing deadline tracking is turned off for your organization, so no deadline was changed."],
      ["P0002", "This issue is no longer available to you, so no deadline was changed."],
      ["42501", "Your role does not allow this change, so nothing was changed."],
      ["XX000", "Could not schedule deadline reminders. Try again."],
    ])("says why a schedule refused with %s", async (code, words) => {
      setup({ sync: vi.fn().mockRejectedValue(Object.assign(new Error("internal text"), { code })) });
      fireEvent.click(await screen.findByRole("button", { name: /^Schedule/ }));
      expect(await screen.findByRole("alert")).toHaveTextContent(words);
      expect(screen.queryByText(/internal text/)).toBeNull();
    });
  });
});
