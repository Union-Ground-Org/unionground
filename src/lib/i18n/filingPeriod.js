import { lookup } from "./runtime.js";

// Shared by the filing directory and wage claim deadline notices.
const catalogue = {
  en: {
    "day.one": "day", day: "days",
    "business_day.one": "business day", business_day: "business days",
    "week.one": "week", week: "weeks",
    "month.one": "month", month: "months",
    "year.one": "year", year: "years",
  },
  es: {
    "day.one": "día", day: "días",
    "business_day.one": "día hábil", business_day: "días hábiles",
    "week.one": "semana", week: "semanas",
    "month.one": "mes", month: "meses",
    "year.one": "año", year: "años",
  },
};

export function formatFilingPeriod(period, lang = "en") {
  if (!period || !Number.isInteger(period.value) || period.value <= 0 || typeof period.unit !== "string") return null;
  const { value, unit } = period;
  const key = value === 1 && Object.hasOwn(catalogue.en, unit) ? `${unit}.one` : unit;
  return `${value} ${lookup(catalogue, lang, key)}`;
}
