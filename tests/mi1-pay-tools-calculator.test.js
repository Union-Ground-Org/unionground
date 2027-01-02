// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createMemoryPayCatalog } from "../src/features/pay/adapter.js";
import { calculatePay } from "../src/features/pay/calculator.js";
import { createPayTools } from "../src/features/pay/index.js";
import { presentCalculation } from "../src/features/pay/presenters.js";

function member(org = "org-a") {
  return {
    userId: "member-1",
    selectedOrganizationId: org,
    membershipStatus: "active",
    roles: [],
  };
}

function seedCatalog() {
  const catalog = createMemoryPayCatalog();
  const admin = {
    userId: "admin-1",
    selectedOrganizationId: "org-a",
    membershipStatus: "active",
    roles: ["admin"],
  };
  expect(catalog.upsertGrade(admin, {
    organizationId: "org-a",
    grade: "20",
    title: "Examiner I",
    stepCount: 12,
  }).ok).toBe(true);
  expect(catalog.upsertStep(admin, {
    organizationId: "org-a",
    grade: "20",
    stepNumber: 3,
    effectiveOn: "2026-01-01",
    hourlyRate: 30,
  }).ok).toBe(true);
  expect(catalog.upsertStep(admin, {
    organizationId: "org-a",
    grade: "20",
    stepNumber: 3,
    effectiveOn: "2027-01-01",
    hourlyRate: 40,
  }).ok).toBe(true);
  return catalog;
}

describe("CR-045 wage and back-pay calculator", () => {
  it("applies only explicitly supplied differential rules in integer cents", () => {
    const result = calculatePay({
      actor: member(),
      organizationId: "org-a",
      rules: {
        overtimeMultiplier: 1.5,
        nightMultiplier: 1.1,
        weekendMultiplier: 1.15,
        standbyHourlyCents: 350,
        hoursPerYear: 2087,
      },
      input: {
        hourlyRate: 30,
        hours: { regular: 40, overtime: 4, night: 8, weekend: 8, standby: 10 },
      },
    });

    expect(result.ok).toBe(true);
    expect(result.rate.source).toBe("explicit");
    expect(result.rate.hourlyRateCents).toBe(3000);
    expect(result.rate.annualSalaryCents).toBe(3000 * 2087);
    expect(result.components).toEqual([
      { kind: "regular", hours: 40, rateCents: 3000, amountCents: 120000 },
      { kind: "overtime", hours: 4, rateCents: 4500, amountCents: 18000 },
      { kind: "night", hours: 8, rateCents: 3300, amountCents: 26400 },
      { kind: "weekend", hours: 8, rateCents: 3450, amountCents: 27600 },
      { kind: "standby", hours: 10, rateCents: 350, amountCents: 3500 },
    ]);
    expect(result.grossOwedCents).toBe(195500);
    expect(result.backPayCents).toBe(0);
  });

  // #9495 follow-up (#11278): in a currency without a minor unit each
  // line is whole units before the gross is summed, so the lines read add up to
  // the gross read. US dollars keep their cents.
  it("rounds each line to the currency's unit before summing the gross", () => {
    const run = (currency) => calculatePay({
      actor: member(),
      organizationId: "org-a",
      currency,
      rules: { overtimeMultiplier: 1 },
      input: { hourlyRate: 1, hours: { regular: 0.5, overtime: 0.5 } },
    });
    const yen = run("JPY");
    expect(yen.ok).toBe(true);
    expect(yen.components.slice(0, 2).map((row) => row.amountCents)).toEqual([100, 100]);
    expect(yen.grossOwedCents).toBe(200);
    const presented = presentCalculation(yen, { currency: "JPY", locale: "en-US" });
    // Two ¥1 lines and a ¥2 gross: the figures a person reads add up.
    const lines = JSON.stringify(presented);
    expect(lines).toContain('"¥2"');
    const usd = run("USD");
    expect(usd.components.slice(0, 2).map((row) => row.amountCents)).toEqual([50, 50]);
    expect(usd.grossOwedCents).toBe(100);
  });

  // #11438 review: a yen line is rounded once, from its unrounded value,
  // so it never crosses the half-yen line through a rounding to hundredths.
  it("rounds a yen line once from its unrounded value", () => {
    const result = calculatePay({
      actor: member(),
      organizationId: "org-a",
      currency: "JPY",
      rules: { overtimeMultiplier: 1.5, nightMultiplier: 1.5 },
      input: { hourlyRate: 1001, hours: { overtime: 0.33, night: 0.33 } },
    });
    expect(result.ok).toBe(true);
    expect(result.components.filter((row) => row.hours).map((row) => row.amountCents)).toEqual([49500, 49500]);
    expect(result.grossOwedCents).toBe(99000);
  });

  // #11327 (#11449): an exact half-yen line rounds up. ¥100 × 1.1 ×
  // 0.35 is exactly ¥38.50, which binary floating point reads as 38.4999….
  it("rounds an exact half-yen line up", () => {
    const result = calculatePay({
      actor: member(),
      organizationId: "org-a",
      currency: "JPY",
      rules: { nightMultiplier: 1.1 },
      input: { hourlyRate: 100, hours: { night: 0.35 } },
    });
    expect(result.ok).toBe(true);
    expect(result.components.filter((row) => row.hours).map((row) => row.amountCents)).toEqual([3900]);
  });

  // #11438 review: a fraction of a yen was never paid.
  it("refuses an amount already paid that is finer than the currency's unit", () => {
    const run = (currency, amountPaid) => calculatePay({
      actor: member(),
      organizationId: "org-a",
      currency,
      rules: {},
      input: { hourlyRate: 1, hours: { regular: 0.5 }, amountPaid },
    });
    expect(run("JPY", 0.5)).toEqual({ ok: false, reason: "invalid_input", details: { field: "amountPaid", wholeUnits: true } });
    // #11327: checked before rounding to hundredths, so ¥0.999 is not ¥1 paid.
    expect(run("JPY", 0.999)).toEqual({ ok: false, reason: "invalid_input", details: { field: "amountPaid", wholeUnits: true } });
    expect(run("JPY", 1).ok).toBe(true);
    expect(run("USD", 0.5).ok).toBe(true);
  });

  // Two-decimal currencies keep the cent arithmetic: the same figures as the default.
  it("gives a two-decimal currency exactly the default's figures", () => {
    const rules = { overtimeMultiplier: 1.5, nightMultiplier: 1.1, weekendMultiplier: 1.15, standbyHourlyCents: 350, hoursPerYear: 2087, checksPerYear: 26 };
    for (const hourlyRate of [17.37, 30, 41.13]) {
      for (const hours of [{ regular: 37.5, overtime: 2.25 }, { regular: 0.33, night: 0.33, weekend: 1.17, standby: 2.5 }]) {
        const input = { hourlyRate, hours, amountPaid: 123.45, raisePercent: 3.5, unpaidPayPeriods: 4 };
        const base = calculatePay({ actor: member(), organizationId: "org-a", rules, input });
        for (const currency of ["USD", "CAD", "EUR"]) {
          expect(calculatePay({ actor: member(), organizationId: "org-a", rules, input, currency })).toEqual(base);
        }
      }
    }
  });

  it("computes underpayment back pay from hours owed versus amount paid", () => {
    const result = calculatePay({
      actor: member(),
      organizationId: "org-a",
      input: {
        hourlyRateCents: 3000,
        hours: { regular: 40 },
        amountPaidCents: 100000,
      },
    });

    expect(result.ok).toBe(true);
    expect(result.grossOwedCents).toBe(120000);
    expect(result.underpaymentCents).toBe(20000);
    expect(result.backPayCents).toBe(20000);

    const dollars = calculatePay({
      actor: member(),
      organizationId: "org-a",
      input: { hourlyRate: 30, hours: { regular: 40 }, amountPaid: 1000 },
    });
    expect(dollars.amountPaidCents).toBe(100000);
    expect(dollars.backPayCents).toBe(20000);
  });

  it("computes multi-period totals above the contract-multiplier bound", () => {
    const result = calculatePay({
      actor: member(),
      organizationId: "org-a",
      rules: {
        overtimeMultiplier: 1.5,
        nightMultiplier: 1.1,
        weekendMultiplier: 1.15,
        standbyHourlyCents: 350,
      },
      input: {
        hourlyRate: 30,
        hours: { regular: 120, overtime: 120, night: 120, weekend: 120, standby: 120 },
      },
    });

    expect(result.ok).toBe(true);
    expect(result.components).toEqual([
      { kind: "regular", hours: 120, rateCents: 3000, amountCents: 360000 },
      { kind: "overtime", hours: 120, rateCents: 4500, amountCents: 540000 },
      { kind: "night", hours: 120, rateCents: 3300, amountCents: 396000 },
      { kind: "weekend", hours: 120, rateCents: 3450, amountCents: 414000 },
      { kind: "standby", hours: 120, rateCents: 350, amountCents: 42000 },
    ]);
    expect(result.grossOwedCents).toBe(1_752_000);
  });

  it("computes raise per-check delta and retro from unpaid periods", () => {
    const result = calculatePay({
      actor: member(),
      organizationId: "org-a",
      rules: { hoursPerYear: 2087, checksPerYear: 26 },
      input: {
        hourlyRateCents: 3000,
        raisePercent: 6,
        unpaidPayPeriods: 14,
      },
    });

    expect(result.ok).toBe(true);
    expect(result.raise.percent).toBe(6);
    expect(result.raise.newHourlyRateCents).toBe(3180);
    expect(result.raise.currentAnnualSalaryCents).toBe(6_261_000);
    expect(result.raise.newAnnualSalaryCents).toBe(6_636_660);
    expect(result.raise.annualDeltaCents).toBe(375_660);
    expect(result.raise.perCheckDeltaCents).toBe(Math.round(375_660 / 26));
    expect(result.raise.retroCents).toBe(Math.round((375_660 * 14) / 26));
    expect(result.backPayCents).toBe(result.raise.retroCents);
  });

  it("looks up an organization catalog rate and rejects a missing grade/step", () => {
    const catalog = seedCatalog();
    const found = calculatePay({
      actor: member(),
      catalog,
      organizationId: "org-a",
      input: { grade: "20", stepNumber: 3, effectiveOn: "2026-07-01", hours: { regular: 80 } },
    });
    expect(found.ok).toBe(true);
    expect(found.rate.source).toBe("catalog");
    expect(found.rate.hourlyRateCents).toBe(3000);
    expect(found.rate.effectiveOn).toBe("2026-01-01");
    expect(found.grossOwedCents).toBe(240000);

    const missingDate = calculatePay({
      actor: member(),
      catalog,
      organizationId: "org-a",
      input: { grade: "20", stepNumber: 3, hours: { regular: 80 } },
    });
    expect(missingDate).toEqual({
      ok: false,
      reason: "calculation_date_required",
      details: { field: "effectiveOn" },
    });

    const missing = calculatePay({
      actor: member(),
      catalog,
      organizationId: "org-a",
      input: { grade: "99", stepNumber: 1, effectiveOn: "2026-07-01" },
    });
    expect(missing).toEqual({ ok: false, reason: "scale_not_found" });
  });

  it("rejects invalid hours, raises, and rates without inventing a result", () => {
    for (const hourlyRate of [-30, 0, 100_000.01]) {
      expect(calculatePay({
        actor: member(),
        organizationId: "org-a",
        input: { hourlyRate, hours: { regular: 40 } },
      })).toEqual({ ok: false, reason: "invalid_input", details: { field: "rate" } });
    }
    expect(calculatePay({
      actor: member(),
      organizationId: "org-a",
      input: { hourlyRate: 30, hours: { regular: -1 } },
    }).reason).toBe("invalid_input");
    expect(calculatePay({
      actor: member(),
      organizationId: "org-a",
      input: { hourlyRate: 30, raisePercent: 140 },
    }).reason).toBe("invalid_input");
    expect(calculatePay({
      actor: member(),
      organizationId: "org-a",
      input: { hours: { regular: 8 } },
    }).reason).toBe("invalid_input");
  });

  it("requires every premium or retro rule used by the estimate", () => {
    const premium = calculatePay({
      actor: member(),
      organizationId: "org-a",
      input: { hourlyRate: 30, hours: { overtime: 2, night: 1 } },
    });
    expect(premium).toEqual({
      ok: false,
      reason: "calculation_rules_unset",
      details: { fields: ["overtimeMultiplier", "nightMultiplier"] },
    });

    const retro = calculatePay({
      actor: member(),
      organizationId: "org-a",
      rules: { hoursPerYear: 2087 },
      input: { hourlyRate: 30, raisePercent: 5, unpaidPayPeriods: 2 },
    });
    expect(retro).toEqual({
      ok: false,
      reason: "calculation_rules_unset",
      details: { fields: ["checksPerYear"] },
    });
  });

  it("presents success and validation states with an honest disclaimer", () => {
    const tools = createPayTools({ actor: member() });
    const success = tools.presentCalculator({
      hourlyRate: 30,
      hours: { regular: 40 },
      amountPaidCents: 100000,
    });
    expect(success.state).toBe("success");
    expect(success.grossOwed).toBe("$1200.00");
    expect(success.backPay).toBe("$200.00");
    expect(success.rate.annual).toBeNull();
    expect(success.disclaimer).toMatch(/not payroll/);

    const invalid = presentCalculation(calculatePay({
      actor: member(),
      organizationId: "org-a",
      input: { hourlyRate: 30, hours: { regular: -2 } },
    }));
    expect(invalid.state).toBe("validation");
  });
});
