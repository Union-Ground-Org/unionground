import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const migration = (basename) => read(`supabase/migrations/${basename}.sql`);
const fixture = (filename) => read(`tests/fixtures/decision-guide-postgres/${filename}.sql`);
const definitions = [
  ["20261104110000_learning_period_events", ["public.save_organization_live_poll"]],
  ["20261205183816_bilingual_organization_surveys", ["public.save_organization_survey_draft", "public.publish_organization_survey_with_operations"]],
  ["20261211232500_survey_report_floor_whole_survey_only", ["private.mi1_w2_project_survey", "private.engagement_member_snapshot_scoped"]],
  ["20261106130000_staff_roster_engagement_snapshot_setwise_member_access", ["public.get_staff_engagement_snapshot"]],
  ["20261112231000_account_lifecycle_trigger_surface_edge_plan", ["private.account_lifecycle_trigger_surface"]],
  ["20260907150000_account_lifecycle_manifest", ["private.account_lifecycle_referential_action_trigger_issues"]],
];

function originalDefinition(source, name) {
  const start = source.search(new RegExp(`^create (?:or replace )?function ${name.replace(".", "\\.")}\\(`, "im"));
  assert.notEqual(start, -1, `fixture includes the real predecessor for ${name}`);
  const opener = source.indexOf("$function$", start);
  assert.notEqual(opener, -1);
  const closer = source.indexOf("$function$", opener + "$function$".length);
  assert.notEqual(closer, -1);
  return source.slice(start, closer + "$function$".length) + ";";
}

// The cluster is deliberately isolated, with synthetic parent rows and stub
// publisher predicates. It is not connected to SAMPLE or Production.
test("decision-guide validation, lifecycle inventory, eligible parent reads, receipt replay and frozen publication", () => {
  const regional = migration("20261218277000_regional_rep_without_profile_chapter_posts_regional_notice");
  const publisher = regional.match(/CREATE OR REPLACE FUNCTION public\.publish_notice_with_decision_guide\([\s\S]*?\$\$;/u);
  assert.ok(publisher);
  const scopedGuide = migration("20261221004000_notice_guide_publish_scope");
  const statements = [
    fixture("schema"),
    "set check_function_bodies = off;",
    ...definitions.flatMap(([file, names]) => names.map((name) => originalDefinition(migration(file), name))),
    fixture("lifecycle-baseline"),
    migration("20261218170200_decision_guide_attachments"),
    publisher[0],
    "set check_function_bodies = on;",
    scopedGuide.replace(/commit;\s*$/u, "rollback;"),
    `do $$ begin
      if to_regclass('private.notice_guide_permit') is not null
        or exists (select 1 from private.account_lifecycle_referential_action_trigger_issues()) then
        raise exception 'guide migration did not roll back cleanly';
      end if;
    end $$;`,
    scopedGuide,
    fixture("behavior"),
  ].join("\n");
  const command = [
    'set -eu',
    'runtime_dir=$(mktemp -d); chown postgres "$runtime_dir"',
    'gosu postgres initdb -D "$runtime_dir" --no-locale --encoding=UTF8 -A trust >/dev/null',
    'gosu postgres pg_ctl -D "$runtime_dir" -o "-k $runtime_dir" -w start >/dev/null',
    'psql -q -h "$runtime_dir" -U postgres -v ON_ERROR_STOP=1',
  ].join("\n");
  const output = execFileSync("docker", [
    "run", "--rm", "-i", "--network", "none", "--memory", "512m", "--cpus", "2",
    "--entrypoint", "sh", "ghcr.io/supabase/postgres@sha256:28f0e16a019e648089fc1a6d333549a55548f6019c15ae4bd7cd58b989027518", "-c", command,
  ], { input: statements, encoding: "utf8", timeout: 60_000 });
  assert.match(output, /Decision-guide database behavior passed/);
});
