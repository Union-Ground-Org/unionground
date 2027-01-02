// Unit fixtures install just their own schema. Keep the transaction checks on
// the entire migration; isolate only the definitions exercised by a fixture.
export function serviceUpdateSection(sql, name) {
  const sections = sql.split(`-- Section: ${name} | `);
  if (sections.length !== 2) throw new Error(`Missing or repeated section: ${name}`);
  const parts = sections[1].split(`\n-- End section: ${name}\n`);
  if (parts.length !== 2 || parts[0].includes("\n-- Section: ")) {
    throw new Error(`Invalid section boundary: ${name}`);
  }
  return parts[0].slice(parts[0].indexOf("\n") + 1);
}
