// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  currencyMinorDigits,
  DEFAULT_CURRENCY,
  formatMoney,
  formatMoneyAmount,
  minorFromInput,
  organizationCurrency,
  previewCurrencyMatches,
  COUNTRY_CURRENCIES,
  countryDefaultCurrency,
  SUPPORTED_CURRENCIES,
  supportedCurrency,
} from "../src/lib/money.js";
// REQ-UG-MONEY-IS-US-DOLLARS-ONLY-20261122 (#9495): one money
// formatter that takes the currency, one list of currencies an organization
// may bill in, and the database setting's allowed values are that list.
const migration = readFileSync(new URL("../supabase/migrations/20261201190028_organization_currency.sql", import.meta.url), "utf8");
// #11327 part 2: the setting opens to every supported currency, and an
// organization's currency starts as its country's.
const opening = readFileSync(new URL("../supabase/migrations/20261202160504_organizations_bill_in_their_own_currency.sql", import.meta.url), "utf8");

// #11278: read the value in the allowed_values column of the
// setting's own insert, not the first array literal after its key. Comments
// are dropped, then the column list and the values tuple are split at their
// top-level commas.
function allowedValuesOfSetting(sql, key) {
  const text = sql.replace(/--[^\n]*/gu, "");
  const insert = /insert into public\.platform_setting_definitions\s*\(([^)]*)\)\s*values\s*\(/iu.exec(text);
  if (!insert) throw new Error("no platform_setting_definitions insert");
  const columns = insert[1].split(",").map((name) => name.trim());
  const values = [];
  let depth = 0, quoted = false, current = "";
  for (const char of text.slice(insert.index + insert[0].length)) {
    if (char === "'") quoted = !quoted;
    if (!quoted && (char === "(" || char === "[")) depth += 1;
    if (!quoted && (char === ")" || char === "]")) {
      if (depth === 0) { values.push(current.trim()); break; }
      depth -= 1;
    }
    if (!quoted && depth === 0 && char === ",") { values.push(current.trim()); current = ""; continue; }
    current += char;
  }
  if (values[columns.indexOf("key")] !== `'${key}'`) throw new Error(`the insert is not for ${key}`);
  const array = /^array\[([\s\S]*)\]$/u.exec(values[columns.indexOf("allowed_values")]);
  if (!array) throw new Error("allowed_values is not an array literal");
  return array[1].split(",").map((code) => code.trim().replace(/'/gu, ""));
}

describe("the organization's currency", () => {
  it("opens the database setting to exactly the currencies the app and Stripe path support", () => {
    // Held at US dollars when the setting was made (#11278)...
    expect(allowedValuesOfSetting(migration, "limits.money.currency")).toEqual(["USD"]);
    // ...and opened to the supported list once every money write names its currency (#11327).
    const update = /update public\.platform_setting_definitions\s+set allowed_values = array\[([^\]]*)\]/u.exec(opening);
    expect(update).not.toBeNull();
    const allowed = update[1].split(",").map((code) => code.trim().replace(/'/gu, ""));
    expect(allowed).toEqual(Object.keys(SUPPORTED_CURRENCIES));
    expect(allowed.every((code) => Object.prototype.hasOwnProperty.call(SUPPORTED_CURRENCIES, code))).toBe(true);
    const zeroDigit = Object.entries(SUPPORTED_CURRENCIES).filter(([, digits]) => digits === 0).map(([code]) => code);
    expect(migration).toContain(`when p_currency in (${zeroDigit.map((code) => `'${code}'`).join(", ")}) then 0 else 2`);
    expect(Object.values(SUPPORTED_CURRENCIES).every((digits) => digits === 0 || digits === 2)).toBe(true);
    expect(DEFAULT_CURRENCY).toBe("USD");
    expect(migration).toContain(`'"${DEFAULT_CURRENCY}"', null, null,`);
  });

  it("starts an organization in its country's currency, the same map in the app and the database", () => {
    expect(countryDefaultCurrency("JP")).toBe("JPY");
    expect(countryDefaultCurrency(" ca ")).toBe("CAD");
    expect(countryDefaultCurrency("DE")).toBe("EUR");
    expect(countryDefaultCurrency("US")).toBe("USD");
    expect(countryDefaultCurrency("BR")).toBe("BRL");
    // A country without a supported currency, or none at all, starts in US dollars.
    expect(countryDefaultCurrency("AR")).toBe("USD");
    expect(countryDefaultCurrency(null)).toBe("USD");
    expect(Object.values(COUNTRY_CURRENCIES).every((code) => supportedCurrency(code) === code)).toBe(true);
    const sqlMap = {};
    for (const [, countries, currency] of opening.matchAll(/when country\.code in \(([^)]*)\) then '([A-Z]{3})'/gu)) {
      for (const country of countries.split(",")) sqlMap[country.trim().replace(/'/gu, "")] = currency;
    }
    const nonUsd = Object.fromEntries(Object.entries(COUNTRY_CURRENCIES).filter(([, code]) => code !== "USD"));
    expect(sqlMap).toEqual(nonUsd);
    expect(opening).toContain("else 'USD'");
  });

  it("formats 1234 minor units as $12.34 in US dollars and 1,234 yen as ¥1,234", () => {
    expect(formatMoney(1234, "USD")).toBe("$12.34");
    expect(formatMoney(1234, "JPY")).toBe("¥1,234");
    expect(formatMoney(123456, "EUR", "en-US")).toBe("€1,234.56");
    expect(formatMoney(7500, "USD", "es")).toBe(new Intl.NumberFormat("es", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(75));
    expect(formatMoney(123456, "USD", "en-US", { grouping: false })).toBe("$1234.56");
    expect(() => formatMoney(12.5, "USD")).toThrow(/integer/iu);
    expect(() => formatMoney(1234, "HUF")).toThrow(/unsupported/iu);
    expect(formatMoneyAmount("12.5", "CAD")).toBe("CA$12.50");
    expect(formatMoneyAmount(null, "CAD")).toBe("—");
  });

  it("reads a typed amount in the currency's own minor unit", () => {
    expect(minorFromInput("12.34", "USD")).toBe(1234);
    expect(minorFromInput("$12", "USD")).toBe(1200);
    expect(minorFromInput("12.345", "USD")).toBeNull();
    expect(minorFromInput("1234", "JPY")).toBe(1234);
    expect(minorFromInput("¥1234", "JPY")).toBe(1234);
    expect(minorFromInput("12.5", "JPY")).toBeNull();
    expect(minorFromInput("0", "EUR")).toBe(0);
    expect(minorFromInput("-1", "EUR")).toBeNull();
    expect(currencyMinorDigits("krw")).toBe(0);
  });

  it("takes the currency from the member or admin configuration; null when the read failed or names an unsupported currency", () => {
    expect(organizationCurrency({ switches: { "limits.money.currency": "CAD" } })).toBe("CAD");
    expect(organizationCurrency({ settings: [{ key: "limits.money.currency", value: "jpy" }] })).toBe("JPY");
    // #11278: an unknown scale is never guessed as US dollars.
    expect(organizationCurrency({ switches: { "limits.money.currency": "HUF" } })).toBeNull();
    expect(organizationCurrency(null)).toBeNull();
    expect(organizationCurrency(undefined)).toBeNull();
    expect(organizationCurrency({})).toBeNull();
    // A configuration that loaded without the setting predates it: the default.
    expect(organizationCurrency({ switches: {} })).toBe("USD");
    expect(organizationCurrency({ settings: [] })).toBe("USD");
    expect(supportedCurrency(" eur ")).toBe("EUR");
    // #11278: a preview made in another currency than the form parsed is refused.
    expect(previewCurrencyMatches({ currency: "JPY" }, "JPY")).toBe(true);
    expect(previewCurrencyMatches({ currency: "JPY" }, "USD")).toBe(false);
    expect(previewCurrencyMatches({}, "USD")).toBe(true);
    expect(previewCurrencyMatches({}, "JPY")).toBe(false);
    expect(supportedCurrency("dollars")).toBeNull();
  });

});
