// @vitest-environment node
//
// BUG-UNIONGROUND-BALLOT-OPTION-CAP-DIFFERS-WEB-PHONE-DATABASE-20261202 (#11586):
// one stated option cap per campaign kind, shared by the web editor, the
// phone draft card and the database. A ballot lists 2 to 100 options and a
// pulse 2 to 20, exactly what the newest save_vote_campaign_draft accepts.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  MAX_BALLOT_OPTIONS,
  MAX_PULSE_OPTIONS,
  MIN_CAMPAIGN_OPTIONS,
  ballotSelectionLimit,
  maxCampaignOptions,
} from "../src/lib/campaignOptions.js";

const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);

function newestDraftSave() {
  const names = readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort();
  const defining = names.filter((name) =>
    /function public\.save_vote_campaign_draft\(/i.test(readFileSync(new URL(name, MIGRATIONS), "utf8")));
  const name = defining.at(-1);
  return { name, sql: readFileSync(new URL(name, MIGRATIONS), "utf8") };
}

describe("campaign option caps (#11586)", () => {
  it("matches the newest save_vote_campaign_draft, a ballot and a pulse each", () => {
    const { name, sql } = newestDraftSave();
    const limits = sql.match(/option_limit := case when p_kind = 'ballot' then (\d+) else (\d+) end;/);
    expect(limits, name).not.toBeNull();
    expect(Number(limits[1])).toBe(MAX_BALLOT_OPTIONS);
    expect(Number(limits[2])).toBe(MAX_PULSE_OPTIONS);
    expect(sql).toMatch(/jsonb_array_length\(p_options\) not between 2 and option_limit/);
    expect(MIN_CAMPAIGN_OPTIONS).toBe(2);
  });

  it("gives each kind its own cap, and a ballot's selection limit stays within its options", () => {
    expect(maxCampaignOptions("ballot")).toBe(100);
    expect(maxCampaignOptions("pulse")).toBe(20);
    expect(ballotSelectionLimit(150)).toBe(100);
    expect(ballotSelectionLimit(3, 30)).toBe(3);
  });
});
