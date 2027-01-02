// @vitest-environment node
// DEBT-UG-EVERY-DATABASE-WRITE-SERIALIZED-BEHIND-TWO-GLOBAL-ADVISORY-LOCKS-20261219
// (#14781, slice 4, ruling B): the conventions check that refuses a new
// migration's top-level write on a gated table, which would hold the global
// message-lifecycle and case-graph locks until commit even when no row changes.
import { describe, expect, it } from "vitest";
import {
  CUTOFF_STAMP,
  checkZeroRowGateWrites,
  gatedTables,
  normaliseTable,
  scanMigrations,
  topLevelStatements,
  unguardedGateWrites,
  zeroRowGateMessage,
} from "../scripts/lib/migration-zero-row-gate-scan.mjs";

const installs = [{
  name: "20260101000000_install.sql",
  sql: `create table public.member_invitations (id uuid primary key);
create trigger a00_case_graph_lock before insert or update or delete on public.member_invitations
for each statement execute function private.lock_case_graph_statement();
create trigger message_lifecycle_statement before insert or update or delete on member_invitations
for each statement execute function private.lock_message_lifecycle_statement();
create trigger a00_case_graph_lock before insert or update or delete on auth.users
for each statement execute function private.lock_case_graph_statement_auth();
create trigger z99_case_graph_keys before insert or update or delete on private.row_keyed_only
for each row execute function private.lock_case_graph_row_keys('{user_id}', '');
create trigger a00_case_graph_lock before insert or update or delete on private.retired_table
for each statement execute function private.lock_case_graph_statement();
-- create trigger a00_case_graph_lock before update on private.commented_out for each statement execute function private.lock_case_graph_statement();
`,
}, { name: "20260102000000_retire.sql", sql: "drop table if exists private.retired_table;" }];
const gated = gatedTables(installs);
const writes = (sql) => unguardedGateWrites(sql, gated).map(({ kind, table }) => `${kind} ${table}`);

describe("the zero-row gate scan (#14781 slice 4)", () => {
  it("finds every table a statement-level gate trigger covers, and forgets dropped ones", () => {
    expect([...gated].sort()).toEqual(["auth.users", "public.member_invitations"]);
    expect(normaliseTable('Private."MixedCase"')).toBe("private.MixedCase");
    expect(normaliseTable("member_invitations")).toBe("public.member_invitations");
  });

  it("reads only top-level statements: comments, literals and dollar-quoted bodies are blanked", () => {
    const statements = topLevelStatements(`-- update public.member_invitations set x = 1;
select 'update public.member_invitations set x = 1;';
do $$ begin update public.member_invitations set x = 1; end $$;
create function private.f() returns void language sql as $body$ delete from public.member_invitations $body$;`);
    expect(statements).toEqual(["select ''", "do $body$", "create function private.f() returns void language sql as $body$"]);
  });

  it("flags each top-level write form that can match no row", () => {
    expect(writes("update public.member_invitations invitation set initial_role = null where invitation.initial_role = 'regional_rep';"))
      .toEqual(["UPDATE public.member_invitations"]);
    expect(writes("delete from only member_invitations where id is null;")).toEqual(["DELETE public.member_invitations"]);
    expect(writes("insert into public.member_invitations (id) select id from private.staged;")).toEqual(["INSERT ... SELECT public.member_invitations"]);
    expect(writes("insert into public.member_invitations as i (id) (select gen_random_uuid() where false);")).toEqual(["INSERT ... SELECT public.member_invitations"]);
    expect(writes("with cleared as (update public.member_invitations set initial_role = null returning id) select count(*) from cleared;"))
      .toEqual(["UPDATE public.member_invitations"]);
    expect(writes("merge into auth.users u using private.staged s on s.id = u.id when matched then update set email = s.email;"))
      .toEqual(["MERGE auth.users"]);
  });

  it("passes the #15064 guard, single-row inserts and writes on tables without a statement gate", () => {
    expect(writes(`do $$
begin
  if exists (select 1 from public.member_invitations invitation where invitation.initial_role = 'regional_rep') then
    update public.member_invitations invitation set initial_role = null where invitation.initial_role = 'regional_rep';
  end if;
end $$;`)).toEqual([]);
    expect(writes("insert into public.member_invitations (id) values (gen_random_uuid()) on conflict (id) do update set id = excluded.id;")).toEqual([]);
    expect(writes("update private.account_lifecycle_trigger_review set definition_md5 = 'x' where function_name = 'y';")).toEqual([]);
    expect(writes("update private.row_keyed_only set user_id = null where false;")).toEqual([]);
    expect(writes("update private.retired_table set x = 1;")).toEqual([]);
  });

  // #15086, #14781: what a statement scan must not miss.
  it("ends an E'...' string at its real quote, so a backslash-escaped quote hides no statement", () => {
    expect(writes("select E'it\\'s'; update public.member_invitations set id = id where false;")).toEqual(["UPDATE public.member_invitations"]);
    expect(writes("select E'a\\\\'; select 'update public.member_invitations set id = id';")).toEqual([]);
  });

  it("stops counting a table whose gate trigger was dropped or replaced by another function", () => {
    const later = [...installs,
      { name: "20260103000000_drop.sql", sql: "drop trigger if exists a00_case_graph_lock on public.member_invitations;" },
      { name: "20260104000000_replace.sql", sql: "create or replace trigger a00_case_graph_lock before insert or update or delete on auth.users for each statement execute function private.audit_only();" },
    ];
    // member_invitations keeps its message-lifecycle statement gate; auth.users has none left.
    expect([...gatedTables(later)].sort()).toEqual(["public.member_invitations"]);
    expect([...gatedTables([...later, { name: "20260105000000_drop2.sql", sql: "drop trigger message_lifecycle_statement on member_invitations;" }])]).toEqual([]);
  });

  it("checks each write against the gates in place at that statement", () => {
    const flagged = [];
    scanMigrations([...installs, {
      name: "20260106000000_new_table.sql",
      stamp: "20260106000000",
      sql: `create table private.fresh (id int primary key);
insert into private.fresh select generate_series(1, 3);
create trigger a00_case_graph_lock before insert or update or delete on private.fresh
for each statement execute function private.lock_case_graph_statement();
update private.fresh set id = id where false;`,
    }].map((m) => ({ stamp: m.name.slice(0, 14), ...m })), { cutoff: "20260105999999", onWrite: (_m, write) => flagged.push(`${write.kind} ${write.table}`) });
    // The backfill ran before the gate existed; only the later UPDATE holds it.
    expect(flagged).toEqual(["UPDATE private.fresh"]);
  });

  it("names the exact fix in its message", () => {
    const message = zeroRowGateMessage("20261219000000_x.sql", { kind: "UPDATE", table: "public.member_invitations" });
    expect(message).toContain("supabase/migrations/20261219000000_x.sql: top-level UPDATE on public.member_invitations");
    expect(message).toContain("#15064");
    expect(message).toContain("do $$ begin if exists (select 1 from public.member_invitations where <the same condition>) then <the statement>; end if; end $$;");
  });

  it("passes the repository above its cutoff, and would have caught 239000's empty member_invitations reset", () => {
    const failures = [];
    expect(checkZeroRowGateWrites(process.cwd(), (message) => failures.push(message))).toBeGreaterThan(400);
    expect(failures).toEqual([]);
    const history = [];
    checkZeroRowGateWrites(process.cwd(), (message) => history.push(message), { cutoff: "20261218238999" });
    expect(history.some((message) => message.startsWith("supabase/migrations/20261218239000_regional_rep_invitation_starting_access_cleared.sql: top-level UPDATE on public.member_invitations"))).toBe(true);
    expect(CUTOFF_STAMP).toBe("20261218258000");
  });
});
