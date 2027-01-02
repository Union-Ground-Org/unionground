import { normalizeGrade, normalizeStepNumber } from "./rules.js";

// The grade and step
// a person marked as the pay they are in. The mark holds no rate and no date,
// so it follows the published scale. Each app keeps it on the person's own
// device (src/lib/payMark.js, apps/mobile/src/services/payMark.ts); nothing
// here is sent anywhere, and it is never called the person's official pay.

/**
 * @typedef {{ grade: string, stepNumber: number }} PayMark
 */

/**
 * What storage held, or null for anything that is not a grade and a step.
 * @param {unknown} value
 * @returns {PayMark | null}
 */
export function normalizePayMark(value) {
  if (!value || typeof value !== "object") return null;
  const grade = normalizeGrade(value.grade);
  const stepNumber = normalizeStepNumber(value.stepNumber);
  return grade && stepNumber ? { grade, stepNumber } : null;
}

/**
 * @param {PayMark | null} mark
 * @param {{ grade: string, stepNumber: number }} row
 */
export function isMarkedStep(mark, row) {
  return Boolean(mark) && row.grade === mark.grade && row.stepNumber === mark.stepNumber;
}

/**
 * The published rate a mark stands for on `today` (YYYY-MM-DD): the newest
 * effective date that has begun, else the first one still to come. A grade or
 * step that is no longer published answers "unpublished" and no rate, so
 * nothing else is chosen for the person.
 * @template {{ grade: string, stepNumber: number, effectiveOn: string }} Row
 * @param {readonly Row[]} rows
 * @param {PayMark | null} mark
 * @param {string} today
 * @returns {{ state: "current" | "upcoming", row: Row } | { state: "unpublished", row: null } | null}
 */
export function findMarkedRate(rows, mark, today) {
  if (!mark) return null;
  const dated = rows.filter((row) => isMarkedStep(mark, row))
    .sort((left, right) => (left.effectiveOn < right.effectiveOn ? -1 : 1));
  const begun = dated.filter((row) => row.effectiveOn <= today).at(-1);
  if (begun) return { state: "current", row: begun };
  return dated[0] ? { state: "upcoming", row: dated[0] } : { state: "unpublished", row: null };
}

/**
 * A form's fields, with the marked rate standing in while every one of them is
 * empty and the person has not changed any (`touched`). It never replaces a
 * typed or kept value. `offered` says the fields shown came from the mark.
 * @param {{ grade: string, step: string, date?: string }} fields
 * @param {boolean} touched
 * @param {{ grade: string, stepNumber: number, effectiveOn: string } | null} row
 * @returns {{ grade: string, step: string, date: string, offered: boolean }}
 */
export function offerMarkedRate(fields, touched, row) {
  const own = { grade: fields.grade, step: fields.step, date: fields.date ?? "" };
  if (touched || !row || Object.values(own).some((value) => value.trim() !== "")) return { ...own, offered: false };
  return { grade: row.grade, step: String(row.stepNumber), date: fields.date === undefined ? "" : row.effectiveOn, offered: true };
}
