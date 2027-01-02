// DEBT-UNIONGROUND-EVERY-DATABASE-WRITE-SERIALIZED-BEHIND-TWO-GLOBAL-ADVISORY-LOCKS-20261219
// (#14781, slice 4, ruling B): a new migration may not run a top-level UPDATE,
// DELETE, MERGE or INSERT ... SELECT on a gated table.
//
// A gated table carries a statement-level trigger that calls
// private.lock_case_graph_statement() or private.lock_message_lifecycle_statement().
// That trigger takes the global message-lifecycle and case-graph locks for the
// whole statement and holds them until the migration commits, even when the
// statement changes no row. During an apply every tenant's scheduled jobs then
// wait out their lock_timeout and skip a tick (239000's empty member_invitations
// reset skipped three). A row-level gate would deadlock against gated writers,
// so the triggers stay and the statement is guarded instead, as #15064 did: run
// it inside a DO block, and only when a row matches.
//
// Files at or below CUTOFF_STAMP are exempt. When this check shipped, Main's
// newest migration was 20261218255000 and three more were in flight: 256000
// (#15064) and 257000 (#15074) pass it, and 258000 (#15031) copies one role
// limit row with INSERT ... SELECT right after DDL in the same apply. The
// migration line assigns only stamps above these now, so nothing new is exempt.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const CUTOFF_STAMP = "20261218258000";
const NAME = /^(\d{14})_[a-z0-9_]+\.sql$/u;
const IDENT = String.raw`(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_$]*)`;
const QUALIFIED = String.raw`${IDENT}(?:\s*\.\s*${IDENT})?`;
// Matched against one whitespace-collapsed top-level statement at a time.
const CREATE_TRIGGER = new RegExp(String.raw`^create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+(${IDENT})\s.*?\bon\s+(${QUALIFIED})(?:\s|$)`, "iu");
const GATE_FUNCTION = /\bfor\s+each\s+statement\s+execute\s+(?:function|procedure)\s+private\s*\.\s*lock_(?:case_graph|message_lifecycle)_statement[a-z_]*\s*\(/iu;
const BEFORE = /^create\s+(?:or\s+replace\s+)?trigger\s+\S+\s+before\s/iu;
const DROP_TRIGGER = new RegExp(String.raw`^drop\s+trigger\s+(?:if\s+exists\s+)?(${IDENT})\s+on\s+(${QUALIFIED})`, "iu");
const DROP_TABLE = new RegExp(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?(${QUALIFIED}(?:\s*,\s*${QUALIFIED})*)`, "iu");
const unquote = (name) => (name.startsWith('"') ? name.slice(1, -1) : name.toLowerCase());

/** schema.table, lowercase, quotes removed, public when unqualified. */
export function normaliseTable(name) {
  const parts = name.split(".").map((part) => {
    const trimmed = part.trim();
    return trimmed.startsWith('"') ? trimmed.slice(1, -1) : trimmed.toLowerCase();
  });
  return parts.length === 1 ? `public.${parts[0]}` : `${parts[0]}.${parts[1]}`;
}

/**
 * The SQL with comments removed and every quoted literal and dollar-quoted
 * body blanked, so only top-level statement text is left. Double-quoted
 * identifiers are kept.
 */
export function topLevelSql(sql) {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    if (sql.startsWith("--", i)) {
      while (i < sql.length && sql[i] !== "\n") i++;
      continue;
    }
    if (sql.startsWith("/*", i)) {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith("/*", i)) { depth++; i += 2; } else if (sql.startsWith("*/", i)) { depth--; i += 2; } else i++;
      }
      out += " ";
      continue;
    }
    const tag = /^\$(?:[a-zA-Z_][a-zA-Z0-9_]*)?\$/u.exec(sql.slice(i, i + 64))?.[0];
    if (tag && !/[a-zA-Z0-9_]/u.test(sql[i - 1] ?? "")) {
      const end = sql.indexOf(tag, i + tag.length);
      i = end < 0 ? sql.length : end + tag.length;
      out += " $body$ ";
      continue;
    }
    if (sql[i] === "'") {
      // E'...' strings also escape with a backslash (E'it\\'s').
      const escaped = /[eE]/u.test(sql[i - 1] ?? "") && !/[a-zA-Z0-9_$]/u.test(sql[i - 2] ?? "");
      i++;
      while (i < sql.length) {
        if (escaped && sql[i] === "\\") i += 2;
        else if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") { i++; break; } else i++;
      }
      out += " '' ";
      continue;
    }
    if (sql[i] === '"') {
      const end = sql.indexOf('"', i + 1);
      const stop = end < 0 ? sql.length : end + 1;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }
    out += sql[i];
    i++;
  }
  return out;
}

export function topLevelStatements(sql) {
  return topLevelSql(sql).split(";").map((text) => text.replace(/\s+/gu, " ").trim()).filter(Boolean);
}

// Create and re-create gate triggers at the top level. After a top-level
// DROP TRIGGER, this scan misses a replacement created by dynamic SQL in a
// DO block: topLevelSql blanks the body before applyDdl sees it.
function applyDdl(statement, triggers) {
  let match = DROP_TABLE.exec(statement);
  if (match) {
    for (const name of match[1].split(",")) triggers.delete(normaliseTable(name));
    return;
  }
  match = DROP_TRIGGER.exec(statement);
  if (match) {
    triggers.get(normaliseTable(match[2]))?.delete(unquote(match[1]));
    return;
  }
  match = CREATE_TRIGGER.exec(statement);
  if (!match) return;
  const table = normaliseTable(match[2]);
  const name = unquote(match[1]);
  if (BEFORE.test(statement) && GATE_FUNCTION.test(statement)) {
    if (!triggers.has(table)) triggers.set(table, new Set());
    triggers.get(table).add(name);
  } else {
    // A trigger re-created under the same name with another function no longer gates.
    triggers.get(table)?.delete(name);
  }
}

const isGated = (triggers) => (table) => (triggers.get(table)?.size ?? 0) > 0;

/**
 * Walk migrations in apply order, statement by statement. A write is checked
 * against the gate triggers in place at that statement, so a table whose gate
 * is added later in the same file, or was dropped earlier, is not counted.
 */
export function scanMigrations(migrations, { cutoff = null, onWrite = () => {} } = {}) {
  const triggers = new Map();
  for (const migration of migrations) {
    const checking = cutoff !== null && migration.stamp > cutoff;
    for (const statement of topLevelStatements(migration.sql)) {
      if (checking) for (const write of statementWrites(statement, isGated(triggers))) onWrite(migration, write);
      applyDdl(statement, triggers);
    }
  }
  return triggers;
}

/** Tables a statement-level gate trigger covers after all the given migrations. */
export function gatedTables(migrations) {
  const triggers = scanMigrations(migrations);
  return new Set([...triggers].filter(([, names]) => names.size > 0).map(([table]) => table));
}

const WRITE_TARGETS = [
  { kind: "UPDATE", pattern: new RegExp(String.raw`\bupdate\s+(?:only\s+)?(${QUALIFIED})`, "giu") },
  { kind: "DELETE", pattern: new RegExp(String.raw`\bdelete\s+from\s+(?:only\s+)?(${QUALIFIED})`, "giu") },
  { kind: "MERGE", pattern: new RegExp(String.raw`\bmerge\s+into\s+(?:only\s+)?(${QUALIFIED})`, "giu") },
  { kind: "INSERT ... SELECT", pattern: new RegExp(String.raw`\binsert\s+into\s+(${QUALIFIED})(?:\s+as\s+${IDENT})?\s*(?:\([^()]*\)\s*)?(?:overriding\s+\w+\s+value\s+)?(?=\(?\s*(?:select|with|table)\b)`, "giu") },
];

function statementWrites(statement, gated) {
  const lead = statement.split(" ", 1)[0].toLowerCase();
  if (!["update", "delete", "merge", "insert", "with"].includes(lead)) return [];
  const found = [];
  for (const { kind, pattern } of WRITE_TARGETS) {
    for (const match of statement.matchAll(pattern)) {
      const table = normaliseTable(match[1]);
      if (gated(table)) found.push({ kind, table, statement: statement.slice(0, 120) });
    }
  }
  return found;
}

/** Top-level writes in one migration that can hold the gate with no row changed. */
export function unguardedGateWrites(sql, gated) {
  return topLevelStatements(sql).flatMap((statement) => statementWrites(statement, (table) => gated.has(table)));
}

export function zeroRowGateMessage(name, { kind, table }) {
  return `supabase/migrations/${name}: top-level ${kind} on ${table}, a gated table. Its statement trigger takes the global message-lifecycle and case-graph locks until the migration commits, even when no row changes, so scheduled jobs skip ticks during the apply (#14781). Run it inside a DO block only when a row matches, as #15064 did: do $$ begin if exists (select 1 from ${table} where <the same condition>) then <the statement>; end if; end $$;`;
}

export function checkZeroRowGateWrites(root, fail, { cutoff = CUTOFF_STAMP } = {}) {
  const dir = join(root, "supabase", "migrations");
  if (!existsSync(dir)) return 0;
  const migrations = readdirSync(dir)
    .filter((name) => NAME.test(name))
    .sort()
    .map((name) => ({ name, stamp: NAME.exec(name)[1], sql: readFileSync(join(dir, name), "utf8") }));
  const triggers = scanMigrations(migrations, { cutoff, onWrite: ({ name }, write) => fail(zeroRowGateMessage(name, write)) });
  return [...triggers.values()].filter((names) => names.size > 0).length;
}
