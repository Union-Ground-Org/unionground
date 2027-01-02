// The later migrations that stand on one: each that defines a function this one's undo checks, or checks its text
// itself, and each that names an object given here. Newest first, the order in which they come off. The functions are
// read from the undo, so that a file which changes one of them is found without anybody adding it to a list. A file
// that only calls or mentions one of them stays where it is, and so does one that changes rights for a whole schema.
// A file found this way is undone too, and its undo checks functions of its own: what stands on those is found as well.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findMigrationName, migrationFiles, stripComments } from "./migration.js";

const rollbacks = resolve(dirname(fileURLToPath(import.meta.url)), "../../supabase/rollback");
export const undoText = (name) => readFileSync(join(rollbacks, name), "utf8");

const checkedBy = (name) => (existsSync(join(rollbacks, name))
  ? [...undoText(name).matchAll(/^\s+\('([\w.]+)\(/gm)].map((match) => match[1]) : []);

export function filesStandingOn(fragment, objects = []) {
  const name = findMigrationName(fragment);
  const checked = new Set(checkedBy(name));
  if (!checked.size) throw new Error(`the undo of ${name} checks no function`);
  const any = (names) => names.map((entry) => entry.replaceAll(".", "\\.")).join("|");
  const names = objects.length ? new RegExp(`(?<![\\w.])(?:${any(objects)})(?!\\w)`, "i") : null;
  return migrationFiles().filter((entry) => entry.name > name).filter((entry) => {
    const sql = stripComments(entry.sql);
    const oneOf = any([...checked]);
    const stands = new RegExp(`\\bfunction\\s+(?:${oneOf})\\s*\\(|'(?:${oneOf})\\(`, "i").test(sql) || Boolean(names?.test(sql));
    if (stands) for (const fn of checkedBy(entry.name)) checked.add(fn);
    return stands;
  }).map((entry) => entry.name).reverse();
}
