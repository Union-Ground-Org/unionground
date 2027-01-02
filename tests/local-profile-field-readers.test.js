// BUG-UNIONGROUND-LOCAL-PROFILE-IS-READ-BY-NOTHING-AND-EVERY-UNION-SHARES-ONE-FOOTER-ADDRESS-20261122
// (#9507): no field on Admin → Organization → Local profile is saved without
// a reader. Every field the card asks for is listed here with the database
// function that reads its column, and the newest migration definition of that
// function must still read it. A new field on the card fails this test until
// it is listed with its reader.
import { describe, expect, it } from "vitest";
import { LOCAL_PROFILE_CARD_FIELDS } from "../src/features/orgSetup/ChapterUnitsCard.jsx";
import { LOCAL_PROFILE_FIELDS } from "../src/features/orgSetup/unitsApi.js";
import { latestFnBody, stripComments } from "./helpers/migration.js";

// field → the private.organization_local_profiles column it saves to and the
// functions that read that column for something other than the card itself.
const READERS = {
  officeAddress: { column: "office_address", readers: {
    // The postal address in each organization's own email footer (#9695).
    "public.claim_notification_deliveries": "organization email footer",
    "public.get_engagement_delivery_payload": "organization email footer",
    "public.get_member_organization_local_profile": "members see their office address (#12153)",
  } },
  employer: { column: "employer", readers: {
    "public.get_my_form_autofill": "form workplace autofill",
  } },
  phone: { column: "phone", readers: {
    "public.get_member_organization_local_profile": "members see their office phone (#12153)",
  } },
  officeHours: { column: "office_hours", readers: {
    "public.get_member_organization_local_profile": "members see their office hours (#12153)",
  } },
  contractStartsOn: { column: "contract_starts_on", readers: {
    "public.get_member_organization_local_profile": "members see their contract dates (#12153)",
  } },
  contractEndsOn: { column: "contract_ends_on", readers: {
    "public.get_member_organization_local_profile": "members see their contract dates (#12153)",
    "public.queue_contract_expiry_reminders": "admins are reminded before the contract ends (#12094)",
  } },
};

const liveBody = (name) => stripComments(latestFnBody(name)).toLowerCase();

describe("Local profile card fields and their readers (#9507)", () => {
  it("lists every field the card asks for, and only those", () => {
    expect(Object.keys(READERS).sort()).toEqual([...LOCAL_PROFILE_CARD_FIELDS].sort());
    for (const field of LOCAL_PROFILE_CARD_FIELDS) expect(LOCAL_PROFILE_FIELDS).toContain(field);
  });

  it("never shows the board schedule or the old time zone, which nothing reads", () => {
    expect(LOCAL_PROFILE_CARD_FIELDS).not.toContain("boardSchedule");
    expect(LOCAL_PROFILE_CARD_FIELDS).not.toContain("timeZone");
  });

  it("names a reader for every field", () => {
    for (const [field, entry] of Object.entries(READERS)) {
      expect(Object.keys(entry.readers ?? {}).length, field).toBeGreaterThan(0);
    }
  });

  it.each(Object.entries(READERS)
    .flatMap(([field, entry]) => Object.entries(entry.readers).map(([fn, purpose]) => [field, fn, purpose, entry.column])))(
    "%s is read by %s (%s)", (_field, fn, _purpose, column) => {
      const body = liveBody(fn);
      // The column must be read through an alias of the local profile table,
      // not merely a same-named column of another table.
      const aliases = [...body.matchAll(/private\.organization_local_profiles\s+(?:as\s+)?(\w+)/gu)].map((match) => match[1]);
      expect(aliases.length, `${fn} reads private.organization_local_profiles`).toBeGreaterThan(0);
      expect(aliases.some((alias) => new RegExp(`\\b${alias}\\.${column}\\b`, "u").test(body)), `${fn} reads ${column}`).toBe(true);
    },
  );
});
