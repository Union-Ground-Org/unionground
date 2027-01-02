// @vitest-environment node
//
// #16236: the member's and the Steward's appointment lists and the reward queue
// join the answer of a guarded function to a table. PostgreSQL could read the
// empty table first and never ask the guarded function, so an outsider got an
// empty list instead of a refusal. Here both tables are really empty, without a
// page, as on a fresh database. The former texts come from the undo file: they
// show that this is the case that went wrong, and that every answer to somebody
// who may ask is still the same.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { live, protectionProof } from "./helpers/protection-proof.mjs";

const undo = readFileSync(new URL("../supabase/rollback/20261221067057_joined_lists_ask_who_is_calling_first.sql", import.meta.url), "utf8");
const LISTS = [["get_my_appointments", ""], ["list_steward_appointments", "text, timestamptz, uuid, integer"], ["get_admin_reward_queue", ""]];

(live ? describe : describe.skip)("the lists that join a guarded answer to a table (#16236)", () => {
  let here;
  let member;
  let steward;
  let admin;
  const proof = protectionProof("joined-lists-proof", async ({ q }) => {
    here = await proof.organization();
    member = await proof.person(here);
    steward = await proof.person(here, { role: "steward" });
    admin = await proof.person(here, { role: "admin", organizationRole: "admin" });
    // The former functions under a name of their own, for this rolled-back transaction only.
    for (const [name, types] of LISTS) {
      const text = undo.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$function\\$[\\s\\S]*?\\$function\\$;`))[0];
      await q(text.replace(`public.${name}(`, `public.former_${name}(`));
      await q(`grant execute on function public.former_${name}(${types}) to authenticated`);
    }
  });
  const outsiders = () => ({
    nobody: {},
    "somebody still at two-step sign-in": proof.halfWay(admin),
    "somebody whose session was ended": { ...admin, session: "00000000-0000-4000-8000-000000000000" },
  });
  // One name for both answers: a single value otherwise comes in a column named after its function.
  const both = async (who, call) => {
    const now = await proof.as(who, `select * from public.${call} answer`);
    expect(now).toEqual(await proof.as(who, `select * from public.former_${call} answer`));
    return now;
  };

  it("refuse every outsider while their tables are empty, which the former ones did not", async () => {
    await proof.q("truncate public.member_appointments, public.member_reward_grants cascade");
    await proof.q("analyze public.member_appointments, public.member_reward_grants");
    expect(await proof.q("select relpages, reltuples::int as rows from pg_class where oid in ('public.member_appointments'::regclass, 'public.member_reward_grants'::regclass)"))
      .toEqual([{ relpages: 0, rows: 0 }, { relpages: 0, rows: 0 }]);
    for (const [name] of LISTS) for (const [who, caller] of Object.entries(outsiders())) {
      expect((await proof.as(caller, `select * from public.${name}()`)).code, `${name}, ${who}`).toBe("42501");
      expect((await proof.as(caller, `select * from public.former_${name}()`)).code, `former ${name}, ${who}`).toBeUndefined();
    }
    // Somebody who may ask gets the empty list.
    expect((await both(member, "get_my_appointments()")).value).toEqual([]);
    expect((await both(steward, "list_steward_appointments()")).rows).toEqual([]);
    expect((await both(admin, "get_admin_reward_queue()")).value).toEqual([]);
  });

  it("answer everybody who may ask as before, with the same rows, order and totals", async () => {
    const [second] = await proof.crowd(1, here);
    const book = (user, days, status, place) => proof.q(`insert into public.member_appointments(user_id,steward_id,chapter_id,appointment_type,duration_minutes,starts_at,ends_at,routed_via,status,place)
      values($1,$2,$3,'office_hours',30,date_trunc('day', now()) + $4 * interval '1 day',date_trunc('day', now()) + $4 * interval '1 day' + interval '30 minutes','steward',$5,$6)`, [user, steward.id, steward.chapter, days, status, place]);
    // Not in the order of their time, and one without a place.
    await book(member.id, 5, "confirmed", "Union hall, room 2");
    await book(second, 2, "confirmed", "By phone");
    await book(member.id, 3, "confirmed", null);
    await book(second, -4, "completed", "Union hall, room 1");
    await book(member.id, -2, "no_show", "By video");
    await book(member.id, -6, "cancelled", null);
    await proof.q(`insert into public.member_reward_grants(user_id,item_key,status,source,organization_id)
      select who, item.key, 'granted', 'admin_grant', $3 from unnest(array[$1,$2]::uuid[]) who cross join (select key from public.member_reward_items order by key limit 2) item`, [member.id, second, here.id]);

    const mine = await both(member, "get_my_appointments()");
    expect(mine.value.length).toBeGreaterThan(1);
    expect(mine.value.map((row) => row.place)).toContain("Union hall, room 2");
    expect(mine.value.every((row) => row.timeZone)).toBe(true);

    const upcoming = (await both(steward, "list_steward_appointments('upcoming')")).rows;
    expect(upcoming.map((row) => [row.place, row.total_count])).toEqual([["By phone", "3"], [null, "3"], ["Union hall, room 2", "3"]]);
    const recent = (await both(steward, "list_steward_appointments('recent')")).rows;
    expect(recent.map((row) => [row.place, row.status, row.total_count])).toEqual([["By video", "no_show", "3"], ["Union hall, room 1", "completed", "3"], [null, "cancelled", "3"]]);
    // The next page begins after the last row of the page before it.
    for (const [scope, all] of [["upcoming", upcoming], ["recent", recent]]) {
      const first = (await both(steward, `list_steward_appointments('${scope}', null, null, 1)`)).rows;
      expect(first).toEqual(all.slice(0, 1));
      const next = (await both(steward, `list_steward_appointments('${scope}', '${first[0].starts_at.toISOString()}', '${first[0].id}', 50)`)).rows;
      expect(next).toEqual(all.slice(1));
    }
    expect((await both(steward, "list_steward_appointments('no-such-scope')")).code).toBe("22023");

    const queue = await both(admin, "get_admin_reward_queue()");
    expect(queue.value).toHaveLength(4);
    expect(queue.value[0]).toHaveProperty("trackingNumber");
    // The wrong office is refused by both.
    expect((await both(member, "list_steward_appointments()")).code).toBe("42501");
    expect((await both(member, "get_admin_reward_queue()")).code).toBe("42501");
  });
});
