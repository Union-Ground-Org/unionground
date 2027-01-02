// Integer-cent money helpers for MI1 pay tools. Domain math stays
// deterministic and never reads the system clock.

import { DEFAULT_CURRENCY, formatMoneyAmount } from "../../lib/money.js";

export const MAX_CONVERTIBLE_DOLLARS = 1_000_000;

export function dollarsToCents(dollars) {
  if (typeof dollars !== "number" || !Number.isFinite(dollars)) return null;
  if (Math.abs(dollars) > MAX_CONVERTIBLE_DOLLARS) return null;
  return Math.round(dollars * 100);
}

export function centsToDollars(cents) {
  if (!Number.isInteger(cents)) return null;
  return cents / 100;
}

// Pay math works in hundredths of the organization's currency unit,
// exact for any currency; the figure a person reads goes through the one money
// formatter in that currency (src/lib/money.js), rounded to its minor unit.
export function formatMoneyFromCents(cents, currency = DEFAULT_CURRENCY, locale = undefined) {
  if (!Number.isInteger(cents)) return null;
  return formatMoneyAmount(cents / 100, currency, locale, { grouping: locale ? "always" : false });
}

export function multiplyCents(cents, factor) {
  if (!Number.isInteger(cents) || typeof factor !== "number" || !Number.isFinite(factor)) {
    return null;
  }
  if (factor < 0 || factor > 100) return null;
  return Math.round(cents * factor);
}

export function percentOfCents(cents, percent) {
  if (!Number.isInteger(cents) || typeof percent !== "number" || !Number.isFinite(percent)) {
    return null;
  }
  if (percent < 0 || percent > 100) return null;
  return Math.round((cents * percent) / 100);
}
