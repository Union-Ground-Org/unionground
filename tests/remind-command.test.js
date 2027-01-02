// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  REMIND_MAX_NOTE_LENGTH,
  REMIND_USAGE_EN,
  isRemindCommand,
  parseRemindCommand,
  remindErrorTextEn,
} from "../src/features/messaging/remindCommand.js";

// REQ-UG-REMIND-HERE-20261001: the composer grammar restored from
// de7df4b57c^:app/dashboard/messages/remind-command.ts. Typed times
// are read on the group clock the website passes (#9446).
const NOW = new Date("2026-10-02T10:15:00-04:00");

describe("remind command detection", () => {
  it("claims every draft that starts with the command word, and nothing else", () => {
    expect(isRemindCommand("/remind here in 5m x")).toBe(true);
    expect(isRemindCommand("  /REMIND help")).toBe(true);
    expect(isRemindCommand("/remind")).toBe(true);
    expect(isRemindCommand("/reminder here")).toBe(false);
    expect(isRemindCommand("please /remind here")).toBe(false);
    expect(parseRemindCommand("hello team", NOW)).toBeNull();
    expect(parseRemindCommand("", NOW)).toBeNull();
  });

  it("answers help for the bare command and the help word", () => {
    expect(parseRemindCommand("/remind", NOW)).toEqual({ kind: "help" });
    expect(parseRemindCommand("/remind help", NOW)).toEqual({ kind: "help" });
  });
});

describe("remind here grammar", () => {
  it("resolves a relative delay in minutes, hours and days", () => {
    const minutes = parseRemindCommand("/remind here in 20m stand-down review", NOW);
    expect(minutes).toEqual({ kind: "reminder", target: "here", remindAt: new Date(NOW.getTime() + 20 * 60_000), note: "stand-down review" });
    expect(parseRemindCommand("/remind here in 2 hours file it", NOW).remindAt).toEqual(new Date(NOW.getTime() + 2 * 3_600_000));
    expect(parseRemindCommand("/remind here in 3d vote", NOW).remindAt).toEqual(new Date(NOW.getTime() + 3 * 86_400_000));
  });

  it("defaults tomorrow and on-date forms to 9:00 on the group clock and reads explicit times", () => {
    expect(parseRemindCommand("/remind here tomorrow agenda", NOW, "America/New_York").remindAt).toEqual(new Date("2026-10-03T09:00:00-04:00"));
    expect(parseRemindCommand("/remind here tomorrow 2:30pm agenda", NOW, "America/New_York").remindAt).toEqual(new Date("2026-10-03T14:30:00-04:00"));
    expect(parseRemindCommand("/remind here tomorrow 12am agenda", NOW, "America/New_York").remindAt).toEqual(new Date("2026-10-03T00:00:00-04:00"));
    const onDate = parseRemindCommand("/remind here on 2026-11-01 14:30 contract vote", NOW, "America/New_York");
    expect(onDate).toMatchObject({ kind: "reminder", target: "here", note: "contract vote" });
    expect(onDate.remindAt).toEqual(new Date("2026-11-01T14:30:00-05:00"));
  });

  it("reads a typed time on the group clock it is given, and refuses it while that is unknown", () => {
    // 10:15 AM on Oct 2 in New York is Oct 2, 11:15 PM in Tokyo: tomorrow is Oct 3 there.
    expect(parseRemindCommand("/remind here tomorrow agenda", NOW, "Asia/Tokyo").remindAt).toEqual(new Date("2026-10-03T09:00:00+09:00"));
    expect(parseRemindCommand("/remind here on 2026-11-02 8am vote", NOW, "Pacific/Honolulu").remindAt).toEqual(new Date("2026-11-02T08:00:00-10:00"));
    expect(parseRemindCommand("/remind here tomorrow agenda", NOW, null)).toMatchObject({ kind: "error", code: "no_zone" });
    expect(parseRemindCommand("/remind here on 2026-11-02 vote", NOW, null)).toMatchObject({ code: "no_zone" });
    // A length of time needs no clock.
    expect(parseRemindCommand("/remind here in 20m vote", NOW, null)).toMatchObject({ kind: "reminder" });
  });

  it("moves an hour the clock skips forward, takes the later of an hour that comes twice, and reads the device with no zone given", () => {
    const winter = new Date("2027-03-01T12:00:00Z");
    expect(parseRemindCommand("/remind here on 2027-03-14 2:30am vote", winter, "America/New_York").remindAt).toEqual(new Date("2027-03-14T03:30:00-04:00"));
    expect(parseRemindCommand("/remind here on 2027-11-07 1:30am vote", winter, "America/New_York").remindAt).toEqual(new Date("2027-11-07T01:30:00-05:00"));
    // The phones pass none yet.
    const device = parseRemindCommand("/remind here tomorrow 9am vote", NOW).remindAt;
    expect([device.getDate() - NOW.getDate(), device.getHours(), device.getMinutes()]).toEqual([1, 9, 0]);
  });

  it("treats a bare number as note text, not a time", () => {
    expect(parseRemindCommand("/remind here tomorrow 9 people to call", NOW, "America/New_York")).toMatchObject({
      remindAt: new Date("2026-10-03T09:00:00-04:00"), note: "9 people to call",
    });
  });

  it("keeps the personal target distinct so a channel composer can redirect it", () => {
    expect(parseRemindCommand("/remind me in 5m call Ana", NOW)).toMatchObject({ kind: "reminder", target: "me", note: "call Ana" });
  });

  it("refuses every malformed draft with a code instead of sending it", () => {
    expect(parseRemindCommand("/remind everyone in 5m x", NOW)).toMatchObject({ kind: "error", code: "missing_target" });
    expect(parseRemindCommand("/remind here", NOW)).toMatchObject({ code: "missing_time" });
    expect(parseRemindCommand("/remind here soon x", NOW)).toMatchObject({ code: "missing_time" });
    expect(parseRemindCommand("/remind here in 0m x", NOW)).toMatchObject({ code: "missing_time" });
    expect(parseRemindCommand("/remind here in 20m", NOW)).toMatchObject({ code: "missing_note" });
    expect(parseRemindCommand("/remind here tomorrow 25:00 x", NOW)).toMatchObject({ code: "invalid_time", detail: "25:00" });
    expect(parseRemindCommand("/remind here tomorrow 13pm x", NOW)).toMatchObject({ code: "invalid_time" });
    expect(parseRemindCommand("/remind here on 2026-02-30 x", NOW)).toMatchObject({ code: "invalid_date", detail: "2026-02-30" });
    expect(parseRemindCommand("/remind here on 2026-10-01 x", NOW)).toMatchObject({ code: "past" });
    expect(parseRemindCommand("/remind here on 2028-01-01 x", NOW)).toMatchObject({ code: "too_far" });
    expect(parseRemindCommand(`/remind here in 5m ${"x".repeat(REMIND_MAX_NOTE_LENGTH + 1)}`, NOW)).toMatchObject({ code: "note_too_long" });
  });

  it("has English copy for every error code native prints", () => {
    for (const code of ["missing_target", "missing_time", "missing_note", "note_too_long", "past", "too_far", "invalid_time", "invalid_date", "me_not_here"]) {
      expect(remindErrorTextEn(code)).toMatch(/\S/);
    }
    expect(remindErrorTextEn("unknown")).toBe(remindErrorTextEn("missing_time"));
    expect(REMIND_USAGE_EN.split("\n")).toEqual([
      "/remind here in 20m <what>",
      "/remind here tomorrow 9am <what>",
      "/remind here on 2026-07-01 14:30 <what>",
    ]);
  });
});
