import { describe, expect, it } from "vitest";
import { channelReminderNotices, presentChannelReminderNotice } from "../src/lib/channelReminderNoticeCopy.js";
import { notificationPresentation } from "../src/lib/notificationBody.js";
import { notificationDestination } from "../src/lib/notificationDestinations.js";

// The author's notice about a channel reminder that was due and did not go out
// (#16532): stored in the language of delivery, read in the one in use.
const stored = (copy, lang, channel) => ({ kind: "messages", title: copy[lang][0].replace("{value}", () => channel), body: copy[lang][1] });

describe.each([...channelReminderNotices])("%s", (key, copy) => {
  it.each([["en", "es"], ["es", "en"], ["en", "en"], ["es", "es"]])("stored in %s, read in %s", (from, to) => {
    // "$&" and " was not sent" in a channel's name stay as typed.
    // A channel called like the words for a person without a name keeps its own.
    for (const channel of ["Night shift", "Pay $& hours", "It was not sent", "Someone", "Alguien", "Deleted account"]) {
      const row = stored(copy, from, channel);
      const expected = { title: stored(copy, to, channel).title, body: copy[to][1] };
      expect(presentChannelReminderNotice(row, key, to)).toEqual(expected);
      expect(notificationPresentation({ ...row, copy_key: key }, { lang: to })).toMatchObject(expected);
    }
  });

  it("leaves another text, kind or key as stored", () => {
    const row = stored(copy, "en", "Night shift");
    expect(presentChannelReminderNotice({ ...row, body: "Something else" }, key, "es")).toBeNull();
    expect(presentChannelReminderNotice({ ...row, kind: "general" }, key, "es")).toBeNull();
    expect(presentChannelReminderNotice(row, "reminder.here", "es")).toBeNull();
    expect(presentChannelReminderNotice(row, null, "es")).toBeNull();
    // It names no channel to open, so the website shows it as text.
    expect(notificationDestination({ ...row, copy_key: key }, { chapterId: "chapter-1", organizationId: "org-1" })).toBeNull();
  });
});

it("says something different for each reason", () => {
  for (const lang of ["en", "es"]) {
    expect(new Set([...channelReminderNotices.values()].map((copy) => copy[lang][1])).size).toBe(2);
    expect(new Set([...channelReminderNotices.values()].map((copy) => copy[lang][0])).size).toBe(1);
  }
});
