// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseFunctions } from "../scripts/account-case-graph-inventory.mjs";
import { latestFnBody, stripComments } from "./helpers/migration.js";

const sql = readFileSync(new URL("../supabase/migrations/20261203094230_connected_send_scoped_receipts.sql", import.meta.url), "utf8");
const contract = JSON.parse(readFileSync(new URL("../scripts/db-contract.json", import.meta.url), "utf8"));
const guard = sql.match(/do \$c306_preflight\$[\s\S]*?\$c306_preflight\$;/)?.[0];
const rows = [...(guard ?? "").matchAll(/\('([^']+)','([a-f0-9]{32})','([a-f0-9]{32})'\)/g)];
const fresh = [...(guard?.split("foreach new_signature")[1] ?? "").matchAll(/'(private\.[a-z_]+\([^']*\))'/g)].map(match => match[1]);
const retired = [...sql.matchAll(/^drop function ([^;]+);$/gm)].map(match => match[1]);
const key = signature => {
  const [name, args] = signature.split("(");
  return `${name}/${args === ")" ? 0 : args.split(",").length}`;
};
const squash = value => value.replace(/\s+/g, " ").trim();

describe("private-key migration refuses stale predecessors before any write", () => {
  it("removes the template backfill whole, preserving revision and every existing form trigger", () => {
    expect(sql).not.toMatch(/session_replication_role|disable trigger|enable trigger/i);
    expect(sql).not.toMatch(/(?:alter table|update|insert into) public\.(?:member_forms|form_templates)\b/i);
    expect(sql).not.toContain("member_forms_revision");
    expect(sql).not.toContain("template_scope");
  });
  it("covers every restatement or reserved new helper exactly once", () => {
    const functions = parseFunctions(sql, "candidate");
    expect(rows).toHaveLength(22);
    expect(fresh).toHaveLength(1);
    expect(retired).toHaveLength(0);
    const protectedFunctions = [...rows.map(row => row[1]), ...fresh].map(key).sort();
    expect(new Set(protectedFunctions).size).toBe(protectedFunctions.length);
    expect(protectedFunctions).toEqual([...functions.map(fn => `${fn.name}/${fn.arity}`), ...retired.map(key)].sort());
  });

  it("checks independently computed source and complete definition hashes and refuses with 55000", () => {
    expect(guard).toContain("pg_catalog.md5(p.prosrc)=predecessor.source_md5");
    expect(guard).toContain("pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid))=predecessor.definition_md5");
    expect(guard).toContain("p.oid=pg_catalog.to_regprocedure(predecessor.signature)");
    expect(guard).toContain("pg_catalog.to_regprocedure(new_signature) is not null");
    expect(guard.match(/errcode='55000'/g)).toHaveLength(3);
    expect(sql.indexOf("$c306_preflight$;")).toBeLessThan(sql.search(/create or replace function/i));
    expect(sql.indexOf("$c306_preflight$;")).toBeLessThan(sql.search(/alter table/i));
    expect(sql.indexOf("set local lock_timeout = '5s';")).toBeLessThan(sql.indexOf("do $c306_preflight$"));
    expect(sql.indexOf("set local statement_timeout = '60s';")).toBeLessThan(sql.indexOf("do $c306_preflight$"));
  });

  it("pins each current function's changed clauses in the live contract", () => {
    const definitions = [...sql.matchAll(/create(?: or replace)? function\s+([\w.]+)\(([\s\S]*?)\)\s*returns[\s\S]*?as (\$[\w]*\$)[\s\S]*?\3;/gi)];
    expect(definitions).toHaveLength(23);
    for (const definition of definitions) {
      // #15730 gave the onboarding step save one more parameter, p_expected.
      const added = definition[1] === "public.save_organization_onboarding_step" ? 1 : 0;
      const arity = (definition[2].trim() ? definition[2].split(",").length : 0) + added;
      const entry = contract.functions.find(fn => key(fn.sig) === `${definition[1]}/${arity}`);
      expect(entry, definition[1]).toBeDefined();
      expect(entry.bodyContains.length, definition[1]).toBeGreaterThan(0);
      // A later reviewed migration may re-emit one of these functions (#12411
      // re-emits the analytics layout save); the contract pins the newest body.
      const current = squash(stripComments(latestFnBody(definition[1])));
      for (const clause of entry.bodyContains) expect(current, `${entry.sig}: ${clause}`).toContain(squash(clause));
    }
  });
});
