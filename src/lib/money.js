// An organization
// bills in its own currency, the organization setting limits.money.currency.
// Amounts stay integers in the currency's minor unit (cents for US dollars,
// yen for Japanese yen), so a stored amount never changes meaning; only the
// display and the provider call need the currency.
//
// SUPPORTED_CURRENCIES is the one list of currencies an organization may pick.
// Each one has the same number of minor-unit digits in ISO 4217 and in Stripe
// Checkout, so an amount passes to Stripe unchanged. The database setting's
// allowed values are this list (a test pins the two together). Currencies
// whose Stripe rules differ from ISO (HUF, TWD, ISK, UGX) or that have three
// decimals (BHD, KWD, ...) are left out until a provider path handles them.

export const DEFAULT_CURRENCY = "USD";

export const SUPPORTED_CURRENCIES = Object.freeze({
  USD: 2, CAD: 2, EUR: 2, GBP: 2, AUD: 2, NZD: 2, CHF: 2, SEK: 2, NOK: 2, DKK: 2,
  PLN: 2, MXN: 2, BRL: 2, INR: 2, ZAR: 2, SGD: 2, HKD: 2, PHP: 2, ILS: 2,
  JPY: 0, KRW: 0, CLP: 0,
});

// An organization's currency starts as its
// country's (organizations.country, ISO 3166 alpha-2). A country missing from
// this map, or one whose currency is not supported, starts in US dollars. The
// database's private.country_default_currency is this map (a test pins them).
const EURO_COUNTRIES = ["AD", "AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MC", "ME", "MT", "NL", "PT", "SI", "SK", "SM", "VA", "XK"];
export const COUNTRY_CURRENCIES = Object.freeze({
  US: "USD", PR: "USD", GU: "USD", VI: "USD", AS: "USD", MP: "USD",
  CA: "CAD", GB: "GBP", AU: "AUD", NZ: "NZD", CH: "CHF", LI: "CHF",
  SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", MX: "MXN", BR: "BRL",
  IN: "INR", ZA: "ZAR", SG: "SGD", HK: "HKD", PH: "PHP", IL: "ILS",
  JP: "JPY", KR: "KRW", CL: "CLP",
  ...Object.fromEntries(EURO_COUNTRIES.map((country) => [country, "EUR"])),
});

export function countryDefaultCurrency(country) {
  const code = typeof country === "string" ? country.trim().toUpperCase() : "";
  return Object.prototype.hasOwnProperty.call(COUNTRY_CURRENCIES, code) ? COUNTRY_CURRENCIES[code] : DEFAULT_CURRENCY;
}

// The upper-case ISO code when supported, else null (never a silent default).
export function supportedCurrency(code) {
  const upper = typeof code === "string" ? code.trim().toUpperCase() : "";
  return Object.prototype.hasOwnProperty.call(SUPPORTED_CURRENCIES, upper) ? upper : null;
}

export function currencyMinorDigits(code) {
  const upper = supportedCurrency(code);
  if (!upper) throw new RangeError(`unsupported currency: ${String(code)}`);
  return SUPPORTED_CURRENCIES[upper];
}

// The organization's currency from its member or admin configuration (see
// packages/shared-core/featureSwitches.js). A configuration that loaded but
// does not carry the setting predates it, so the setting's default (US
// dollars) applies. A missing or failed read, or a currency this build does
// not support, gives null: the amount's scale is unknown, so a screen shows
// no amount and takes none rather than guessing US dollars.
export function organizationCurrency(configuration) {
  if (!configuration || typeof configuration !== "object") return null;
  const switches = configuration.switches;
  if (switches && typeof switches === "object" && !Array.isArray(switches)) {
    const value = switches["limits.money.currency"];
    return value === undefined || value === null ? DEFAULT_CURRENCY : supportedCurrency(value);
  }
  if (!Array.isArray(configuration.settings)) return null;
  const row = configuration.settings.find((item) => item?.key === "limits.money.currency");
  return row ? supportedCurrency(row.value) : DEFAULT_CURRENCY;
}

// Whether a dues preview was made in the currency
// the form parsed its amount in. A server that predates the setting names no
// currency and bills in US dollars.
export function previewCurrencyMatches(preview, currency) {
  return (supportedCurrency(preview?.currency) ?? DEFAULT_CURRENCY) === supportedCurrency(currency);
}

// The RPC argument naming the currency an amount was parsed in. A money
// write compares it with the organization's currency and refuses a mismatch;
// an unsupported or missing currency sends nothing, which the server reads as
// US dollars (what every client built before assumed).
export function currencyRpcArgs(currency) {
  const code = supportedCurrency(currency);
  return code ? { p_currency: code } : {};
}

// A typed amount in whole units as an integer in the currency's minor unit:
// "12.34" is 1234 US cents, "1234" is 1234 yen. A leading currency sign and
// spaces are ignored; more decimals than the currency has, a sign, or anything
// else that is not a plain amount gives null. Zero is returned as 0 so the
// caller can say "greater than zero" separately.
export function minorFromInput(value, currency = DEFAULT_CURRENCY) {
  const digits = currencyMinorDigits(currency);
  const text = String(value ?? "").trim().replace(/^[$€£¥₹₩]\s*/u, "");
  const pattern = digits === 0 ? /^(0|[1-9]\d*)$/u : new RegExp(`^(0|[1-9]\\d*)(?:\\.(\\d{1,${digits}}))?$`, "u");
  const match = pattern.exec(text);
  if (!match) return null;
  const total = Number(match[1]) * 10 ** digits + Number((match[2] || "").padEnd(digits, "0") || 0);
  return Number.isSafeInteger(total) ? total : null;
}

// The one formatter for an amount a person reads: screens, exports and email.
// `minor` is an integer in the currency's minor unit; grouping and symbol
// placement follow the reader's locale.
export function formatMoney(minor, currency = DEFAULT_CURRENCY, locale = "en-US", options = {}) {
  if (!Number.isSafeInteger(minor)) throw new TypeError("amount must be an integer number of minor units");
  const code = supportedCurrency(currency);
  if (!code) throw new RangeError(`unsupported currency: ${String(currency)}`);
  const digits = SUPPORTED_CURRENCIES[code];
  const fraction = options.wholeUnits ? 0 : digits;
  return new Intl.NumberFormat(locale || "en-US", {
    style: "currency",
    currency: code,
    minimumFractionDigits: fraction,
    maximumFractionDigits: fraction,
    // The locale's own grouping unless a caller disables or forces it.
    ...(options.grouping === false || options.grouping === "always" ? { useGrouping: options.grouping } : {}),
  }).format(minor / 10 ** digits);
}

// An amount stored in whole units with decimals (a chapter budget line, a
// financial request), rounded to the currency's minor unit and formatted by
// formatMoney. "—" when it is not a number.
export function formatMoneyAmount(value, currency = DEFAULT_CURRENCY, locale = "en-US", options = {}) {
  const number = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(number)) return "—";
  const minor = Math.round(number * 10 ** currencyMinorDigits(currency));
  return Number.isSafeInteger(minor) ? formatMoney(minor, currency, locale, options) : "—";
}
