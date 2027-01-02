import { stamped } from "../../lib/sharedFormEdit.js";

// The stored HR directory, read on its own just before a save.
// save_organization_hr_directory replaces every field, so the website reads the
// row first and sends back the stored value of each field the person left
// alone. The table's read rule gives staff who may manage the directory the row
// even while it is hidden, which the workspace read leaves out.
const HR_DIRECTORY_FIELDS = Object.freeze(["name", "title", "department", "email", "phone", "hours", "notes"]);

/** @param {Record<string, unknown> | null | undefined} row */
export function hrDirectoryValues(row, { enabled = true } = {}) {
  return {
    ...Object.fromEntries(HR_DIRECTORY_FIELDS.map((field) => [field, String(row?.[field] ?? "")])),
    enabled: row ? row.enabled !== false : enabled,
  };
}

// The stored values, or null when the organization has no directory yet.
export async function readHrDirectory(client, organizationId) {
  const { data, error } = await client.from("organization_hr_directory")
    .select("name,title,department,email,phone,hours,notes,enabled,updated_at")
    .eq("organization_id", organizationId).maybeSingle();
  if (error) throw error;
  return data ? stamped(hrDirectoryValues(data), data.updated_at) : null;
}
