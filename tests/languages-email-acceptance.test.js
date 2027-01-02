// @vitest-environment node
// #9520: one extra list entry in fixtures, no extra shipped translation.
// Exercise the real mail renderers without sending mail or opening signup.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as languages from "../src/lib/languages.js";

const STUB = "xx";
const ORIGIN = "https://unionground.org";
const LINK = `${ORIGIN}/m`;
const NOW = new Date("2026-12-10T15:00:00Z");
const ADDRESS = "Fictional mail fixture address";
let mail;

beforeAll(async () => {
  const supported = Object.freeze([...languages.SHIPPED_LANGUAGES, STUB]);
  vi.doMock("../src/lib/languages.js", () => ({
    ...languages,
    SHIPPED_LANGUAGES: supported,
    isShippedLanguage: (code) => languages.isShippedLanguage(code, supported),
  }));
  const modules = await Promise.all([
    import("../api/_lib/memberInvitations.js"),
    import("../api/_lib/openSignup.js"),
    import("../api/_lib/passwordReset.js"),
    import("../api/_lib/recoveryCodeNotice.js"),
    import("../api/_lib/publicInterestStopConfirmation.js"),
    import("../api/_lib/intakeTopicEmail.js"),
    import("../api/_lib/eventEmail.js"),
    import("../api/engagement-email-bridge.js"),
    import("../api/organization-exports.js"),
    import("../api/notifications-dispatch.js"),
    import("../api/_lib/emailTemplate.js"),
    import("../api/_lib/inviteRequest.js"),
  ]);
  mail = Object.assign({}, ...modules);
});

afterAll(() => {
  vi.doUnmock("../src/lib/languages.js");
  vi.resetModules();
});

function readable(value) {
  expect(value).toBeTruthy();
  expect(JSON.stringify(value)).not.toMatch(/undefined|\[object Object\]/);
}

function englishFallback(build) {
  const english = build("en");
  readable(english);
  readable(build("es"));
  expect(build(STUB)).toEqual(english);
}

describe("listed languages without mail translations", () => {
  it.each(["administrator", "scim", "founder", "member", "roster", "partner"])("keeps %s invitation copy", (source) => {
    const names = {
      source: source === "roster" ? "administrator" : source === "partner" ? "founder" : source,
      rosterLink: source === "roster", organization: "Fictional Harbor Chapter", inviter: "Casey Fixtureperson",
      ...(source === "partner" ? { partnerChapter: "Fictional River Campaign", partnerOffer: "Training help" } : {}),
    };
    englishFallback((locale) => mail.invitationEmail(locale, LINK, ORIGIN, names));
  });

  it("keeps first-password, password-reissue, confirmation and recovery copy", () => {
    englishFallback((locale) => mail.signInPasswordEmail(locale, "fixture-only-password", ORIGIN));
    englishFallback((locale) => mail.signInPasswordEmail(locale, "fixture-only-password", ORIGIN, { reissuedAt: NOW }));
    englishFallback((locale) => mail.confirmationEmail(locale, LINK));
    englishFallback((locale) => mail.passwordResetEmail(locale, LINK, NOW, "fixture-reference"));
    englishFallback((locale) => mail.recoveryCodeUsedEmail(locale, ADDRESS));
    englishFallback((locale) => mail.signInMethodLinkedEmail(locale, ADDRESS));
  });

  it.each(["chapter_updates", "public_meetings", "union_news"])("keeps %s outreach and stop-confirmation copy", (topic) => {
    englishFallback((locale) => mail.topicUpdateEmail({ topic, subject: "Fixture update", body: "Fixture body", locale, link: LINK, address: ADDRESS }));
    englishFallback((locale) => mail.topicUpdateEmail({ topic, subject: "Fixture update", body: "Fixture body", locale, link: LINK, address: ADDRESS, test: true }));
    englishFallback((locale) => mail.stopConfirmationEmail(locale, LINK));
  });

  it.each(["created", "rescheduled", "cancelled", "restored", "reminder"])("keeps %s event copy and lease validation", (change) => {
    const row = { deliveryId: "fixture-event", attempt: 1, leaseEpoch: 2, email: "casey@example.invalid", kind: "events" };
    const event = { ...row, status: "authorized", title: "Fictional meeting", startsAt: NOW.toISOString(), timeZone: "America/Los_Angeles", change };
    englishFallback((lang) => mail.eventEmailTemplate({ ...event, lang }, row));
    expect(mail.eventEmailTemplate({ ...event, lang: STUB, leaseEpoch: 3 }, row)).toBeNull();
  });

  it.each([
    ["broadcast", "announcements"], ["welcome", "welcome"],
    ["survey_invitation", "surveys"], ["survey_reminder", "surveys"],
  ])("keeps %s engagement copy", (kind, category) => {
    englishFallback((locale) => mail.engagementEmail({
      locale, kind, category, subject: "Fictional update", text: "Fictional body", link: LINK, unsubscribeUrl: `${ORIGIN}/unsubscribe`,
    }, { origin: ORIGIN, postalAddress: ADDRESS }));
  });

  it("keeps scheduled-export mail and every notification kind's mail frame", () => {
    englishFallback((lang) => mail.exportReadyEmail({ dataset: "coordination_records", organizationName: "Fictional Harbor", expiresAt: NOW.toISOString(), lang }));
    for (const kind of Object.keys(mail.TEMPLATES)) {
      const metadata = kind === "workload" ? { event: "receipt", receiptCode: "abcd1234" } : null;
      englishFallback((lang) => {
        const template = mail.templateFor(kind, lang, metadata);
        readable(template);
        return {
          ...template,
          html: mail.renderEmail({ ...template, kind, lang, appUrl: LINK, address: ADDRESS }),
          text: mail.renderText({ ...template, lang, appUrl: LINK, address: ADDRESS }),
        };
      });
    }
  });

  it("names the actual requested language in the team-facing request mail", () => {
    const request = {
      locale: STUB, name: "Casey Fixtureperson", email: "casey@example.invalid", organization: "Fictional Harbor",
      unionName: "Fictional Harbor", campaignCode: "fixture-campaign", note: "Fixture request",
    };
    for (const build of [mail.inviteRequestEmail]) {
      const message = build(request, NOW.toISOString());
      readable(message);
      expect(message.text).toContain("Language: xx");
      expect(message.text).not.toContain("Language: English");
    }
    expect(languages.SHIPPED_LANGUAGES).toEqual(["en", "es"]);
  });
});
