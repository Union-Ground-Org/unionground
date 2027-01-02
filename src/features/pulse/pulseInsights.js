// Inputs are the released rows of one server read. Never assemble a period
// out of different reads, fill a gap, or treat an incomplete month as final.
export function monthNumber(label) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(label);
  return match ? Number(match[1]) * 12 + Number(match[2]) : NaN;
}

export function consecutiveMonths(rows) {
  return rows.length > 0 && rows.every((row, i) => monthNumber(row.label) === monthNumber(rows[0].label) + i);
}

function medianOfSix(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[2] + sorted[3]) / 2;
}

export function recentChange(rows) {
  if (rows.length < 3 || !consecutiveMonths(rows)
    || rows.some(({ value, hidden }) => hidden || !Number.isSafeInteger(value) || value < 0)) return null;
  const current = rows.at(-2);
  const previous = rows.at(-3);
  const change = { current, previous, delta: current.value - previous.value };
  if (rows.length < 8) return change;
  const baseline = rows.slice(-8, -2).map(({ value }) => value);
  const median = medianOfSix(baseline);
  if (!median) return change;
  const deviation = medianOfSix(baseline.map((value) => Math.abs(value - median)));
  const difference = current.value - median;
  return {
    ...change, median, percent: Math.round(100 * difference / median),
    unusual: Math.abs(difference) >= median / 4 && Math.abs(difference) > 3 * deviation,
  };
}

export function chartSuggestion(spec, figures) {
  if (!figures || figures.withheld || figures.unavailable || figures.locked || figures.rows.length < 2) return null;
  if (spec.breakdown === "month") return consecutiveMonths(figures.rows) ? "line" : null;
  return ["unit", "meeting"].includes(spec.breakdown) ? "bars" : null;
}
