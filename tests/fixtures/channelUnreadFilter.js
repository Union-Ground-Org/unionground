// Interpret the channel boolean filter in these two offline row
// fixtures, including nested and/or and quoted values. Unknown terms fail.
function terms(source) {
  const result = []; let depth = 0, quoted = false, start = 0;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '"' && source[index - 1] !== "\\") quoted = !quoted;
    if (!quoted) {
      if (char === "(") depth += 1;
      if (char === ")") depth -= 1;
      if (char === "," && depth === 0) { result.push(source.slice(start, index)); start = index + 1; }
    }
  }
  return [...result, source.slice(start)];
}
const value = text => text.startsWith('"') ? JSON.parse(text) : text;
function matches(row, term) {
  if (term.startsWith("and(")) return terms(term.slice(4, -1)).every(child => matches(row, child));
  if (term.startsWith("or(")) return terms(term.slice(3, -1)).some(child => matches(row, child));
  const negated = /^(\w+)\.not\.((?:is|in)\..*)$/.exec(term);
  // SQL: a comparison with null is neither true nor false; "is" always is.
  if (negated) return (row[negated[1]] != null || negated[2].startsWith("is.")) && !matches(row, `${negated[1]}.${negated[2]}`);
  const [, field, operator, text] = /^(\w+)\.(eq|neq|gt|lt|is|in)\.(.*)$/.exec(term) ?? [];
  if (!field) throw new Error(`Unsupported offline predicate: ${term}`);
  if (operator === "is") return text === "null" ? row[field] == null : row[field] === (text === "true");
  if (operator === "in") return terms(text.slice(1, -1)).map(value).includes(row[field]);
  const expected = value(text);
  if (operator === "eq") return row[field] === expected;
  if (operator === "neq") return row[field] != null && row[field] !== expected;
  return operator === "gt" ? row[field] > expected : row[field] < expected;
}
export function postgrestBooleanFilter(row, filter) {
  return terms(filter).some(term => matches(row, term));
}
