import { useEffect, useMemo, useState } from "react";
import NumberFlow, { useIsSupported } from "@number-flow/react";
import { useLang } from "../lib/LanguageContext.jsx";
import { localeFor } from "../lib/i18n/format.js";
import { usePrefersReducedMotion } from "../lib/usePrefersReducedMotion.js";
import { motionSetShown, switchedSinceLoad } from "../lib/routeVisit.js";

const NUMBER = /[+-]?[\p{Decimal_Number}]+(?:[.,\u066b\u066c'’\u00a0\u202f ]+[\p{Decimal_Number}]+)*/u;

// Raw numbers need the same display text for animated and static rendering.
// Strings already carry their caller's punctuation, precision and units.
export function formatFlowValue(value, locales) {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return value;
  const plain = String(value);
  if (plain.includes("e")) return value;
  try {
    const maximumFractionDigits = plain.split(".")[1]?.length ?? 0;
    return new Intl.NumberFormat(locales, { maximumFractionDigits }).format(value);
  } catch {
    return value;
  }
}

// Animate supplied text only when Intl can reproduce its exact spelling.
export function splitFlowValue(value, locales = "en-US") {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value);
  if (/[\r\n]/.test(text)) return null;
  const match = NUMBER.exec(text);
  if (!match) return null;
  const raw = match[0];
  const prefix = text.slice(0, match.index);
  const suffix = text.slice(match.index + raw.length);
  if (/^[eE][+-]?\d/.test(suffix)) return null;

  try {
    const formatter = new Intl.NumberFormat(locales);
    const symbols = formatter.formatToParts(12345.6);
    const decimal = symbols.find(({ type }) => type === "decimal")?.value;
    const group = symbols.find(({ type }) => type === "group")?.value;
    let normalized = raw;
    for (let digit = 0; digit <= 9; digit += 1) {
      const localized = new Intl.NumberFormat(locales, { useGrouping: false }).format(digit);
      normalized = normalized.replaceAll(localized, String(digit));
    }
    if (group) normalized = normalized.replaceAll(group, "");
    if (decimal) normalized = normalized.replaceAll(decimal, ".");
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) return null;
    const number = Number(normalized);
    if (!Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER) return null;
    const decimals = normalized.split(".")[1]?.length ?? 0;
    if (decimals > 20) return null;
    const integerDigits = normalized.replace(/^[+-]/, "").split(".")[0];
    const format = {
      useGrouping: Boolean(group && raw.includes(group)),
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      ...(integerDigits.startsWith("0") && integerDigits.length > 1
        ? { minimumIntegerDigits: integerDigits.length } : {}),
      ...(raw.startsWith("+") ? { signDisplay: "always" } : {}),
    };
    if (new Intl.NumberFormat(locales, format).format(number) !== raw) return null;
    return { prefix, number, suffix, format, locales };
  } catch {
    return null;
  }
}

// `countIn` (a view's figure tiles): a number that appears after the reader
// switched to its view or tab counts up from zero into place, as on the
// Fernly dashboard, in the the workspace layout look only
// (motionSetShown; this theme takes it). The page's first load
// and Reduce Motion show the number at once.
export function FlowValue({ value, className, locales, countIn = false }) {
  const { lang } = useLang();
  const numberLocale = locales ?? localeFor(lang);
  const supported = useIsSupported();
  const motionDisabled = usePrefersReducedMotion({ fallback: true });
  const [entering, setEntering] = useState(() => countIn && switchedSinceLoad() && motionSetShown());
  useEffect(() => {
    if (!entering) return undefined;
    const frame = requestAnimationFrame(() => setEntering(false));
    return () => cancelAnimationFrame(frame);
  }, [entering]);
  const displayValue = useMemo(() => formatFlowValue(value, numberLocale), [value, numberLocale]);
  const parts = useMemo(() => splitFlowValue(displayValue, numberLocale), [displayValue, numberLocale]);
  if (!parts || !supported) return <span className={className}>{displayValue}</span>;
  return (
    <NumberFlow
      className={className}
      value={entering && !motionDisabled ? 0 : parts.number}
      locales={parts.locales}
      format={parts.format}
      prefix={parts.prefix}
      suffix={parts.suffix}
      animated={!motionDisabled}
      respectMotionPreference
    />
  );
}
