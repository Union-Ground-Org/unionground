// Match the trimmed, Unicode code-point bounds of casework_bargaining_*
// (20260828210000_mi1_casework_suite.sql). HTML maxlength counts UTF-16 units.
export const bargainingLimits = Object.freeze({
  title: Object.freeze({ min: 3, max: 200 }),
  proposal: Object.freeze({ min: 8, max: 20000 }),
  update: Object.freeze({ min: 1, max: 4000 }),
});

export function validBargainingLength(kind, text) {
  const { min, max } = bargainingLimits[kind];
  const count = Array.from(text.trim()).length;
  return count >= min && count <= max;
}
