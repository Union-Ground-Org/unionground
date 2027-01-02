// Record 13510 (b): on Android, Hermes runs `String.prototype.localeCompare`
// by building a new Intl.Collator for every call, and each one resolves the
// locale through ICU's LocaleMatcher in Java. A sort calls its comparator
// thousands of times, so sorting a few hundred inbox rows or channel messages
// held the JavaScript thread for seconds: a simpleperf profile of the Pixel 10a
// put 70% of the app's CPU on the JavaScript thread, nearly all of it in
// `com.facebook.hermes.intl.Collator` construction, and the garbage it made was
// collected at about 220 MB every few seconds. A tab switch waited behind it
// for 4 to 6 seconds.
//
// Sort with these instead of `localeCompare`.

// Machine strings (ids, keys, fixed-width dates such as YYYY-MM-DD): compares
// UTF-16 code units. No locale is involved. Full timestamps use compareStamps.
export function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

// Timestamps (ISO 8601 stamps and dates): by the time they name, then by code
// unit when two name the same millisecond. Code units alone are wrong across
// stamp shapes: "…12:05:00.500Z" sorts before "…12:05:00Z" because "." comes
// before "Z" (ledger 1422).
export function compareStamps(left: string, right: string): number {
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) return leftTime < rightTime ? -1 : 1;
  return compareCodeUnits(left, right);
}

const collators = new Map<string, Intl.Collator>();

// People-facing labels (names, titles): one Intl.Collator per locale, made
// once and reused, so the order is what `localeCompare(right, locale)` gives.
export function compareLabels(left: string, right: string, locale?: string): number {
  const key = locale ?? '';
  let collator = collators.get(key);
  if (!collator) {
    collator = new Intl.Collator(locale || undefined);
    collators.set(key, collator);
  }
  return collator.compare(left, right);
}
