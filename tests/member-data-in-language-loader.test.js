// BUG-UG-SPANISH-DEMO-SHOWS-ENGLISH-LOADED-CONTENT-20261202, #11607, #11676. loadMemberApp keeps language-dependent wording in both
// languages (languageFields) so memberDataInLanguage can follow the language
// on screen. Two regressions pinned here, through the real loader:
// Authored message text must never sit in languageFields, or a confirmed
//       removal's tombstone (applyMessageTombstone) leaves it behind there.
// A reply whose text is literally the empty-thread notice must not be
//       translated as if it were that notice.
import { describe, expect, it } from "vitest";
import { applyMessageTombstone } from "../src/features/messaging/bodyLifecycle.js";
import { catalogue, languageLoaded, loadLanguage, t } from "../src/lib/i18n.js";
import { loadMemberApp, memberDataInLanguage } from "../src/lib/memberApi.js";

function chainable(result) {
  const proxy = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return (...args) => Promise.resolve(result).then(...args);
      return () => proxy;
    },
  });
  return proxy;
}

function fakeClient(tables) {
  return {
    from: (table) => chainable(tables[table] ?? { data: [], error: null }),
    rpc: () => Promise.resolve({ data: null, error: { message: "no fake" } }),
  };
}

const PROFILE = {
  id: "user-1", first_name: "Darnell", full_name: "Darnell Foster", initials: "DF", role_line: "Member",
  member_since: 2023, language: "en", notification_prefs: {}, chapter_id: "wor",
};
const CONVERSATION = { id: "c1", user_id: "user-1", title: "Chapter steward", created_at: "2026-11-01T12:00:00Z", updated_at: "2026-11-02T12:00:00Z" };
const MESSAGE = {
  id: "m1", conversation_id: "c1", user_id: "user-1", sender_kind: "member",
  body: "See you at the meeting", read_at: "2026-11-02T12:05:00Z", created_at: "2026-11-02T12:00:00Z",
};

async function load({ messages = [], latest = null, broadcasts = [], cases = [], workload = [] } = {}) {
  return loadMemberApp(fakeClient({
    member_profiles: { data: PROFILE, error: null },
    chapters: { data: [{ id: "wor", name: "Harborview Care United" }], error: null },
    member_conversations: { data: [CONVERSATION], error: null },
    member_messages: { data: messages, error: null },
    member_conversation_summaries: { data: [{ conversation_id: "c1", latest_message: latest, unread_count: 0 }], error: null },
    member_broadcasts: { data: broadcasts, error: null },
    member_cases: { data: cases, error: null },
    member_workload_logs: { data: workload, error: null },
  }), { id: "user-1", email: "member@example.test" });
}

describe("loader wording in the language on screen (#11607, #11676)", () => {
  it.each([
    ["an undated case", { cases: [{ id: "k1", deadline: null, status: "active" }] }, (data) => data.cases[0].deadline,
      "Not set", "Sin definir"],
    ["a workload summary", { workload: [{
      id: "w1", created_at: "2026-11-02T12:00:00Z", weekly_assigned: 2, employment: "part_time",
      pt_hours: 4, on_plan: true, note: "Call after lunch",
    }] }, (data) => data.workload.entries[0].meta,
      "2 new this week · part-time 4h · improvement plan", "2 nuevos esta semana · tiempo parcial 4 h · plan de mejora"],
    ["known leave choices", { workload: [{
      id: "w1", created_at: "2026-11-02T12:00:00Z", leave_type: "sick_leave", leave_timing: "planned",
    }] }, (data) => data.workload.entries[0].meta,
      "Sick · Planned", "Enfermedad · Planificada"],
  ])("relocalizes %s after an English-first load", async (surface, rows, read, english, spanish) => {
    const originalSpanish = catalogue.es;
    delete catalogue.es;
    try {
      const data = await load(rows);
      expect(languageLoaded("es")).toBe(false);
      const initial = read(data);
      expect(await loadLanguage("es")).toBe(true);
      const localized = memberDataInLanguage(data, "es");
      expect(read(localized), surface).toBe(spanish);
      expect(initial).toBe(english);
      expect(read(memberDataInLanguage(localized, "en"))).toBe(english);
      if (rows.workload?.[0].note) expect(localized.workload.entries[0].note).toBe("Call after lunch");
    } finally {
      if (originalSpanish) catalogue.es = originalSpanish;
      else delete catalogue.es;
    }
  });

  it("uses the Spanish bundle after switching an existing English-first inbox", async () => {
    const originalSpanish = catalogue.es;
    delete catalogue.es;
    try {
      const data = await load({ broadcasts: [{
        id: "b1", sender: "Union officers", title: "Meeting notice", body: "The agenda is ready.",
        published_at: "2026-11-02T12:00:00Z", locale: "en", audience_scope: "chapter",
      }, {
        id: "b2", sender: "Regional rep · East County", title: "Regional notice", body: "The survey closes on Friday.",
        published_at: "2026-11-01T12:00:00Z", locale: "en", audience_scope: "organization",
      }] });
      expect(data.broadcasts[1].sender).toBe("Regional rep · East County");
      expect(languageLoaded("es")).toBe(false);
      expect(data.conversations[0]).toMatchObject({
        sender: t("en", "inbox.chapterSteward"),
        preview: t("en", "data.startConversation"),
        dateLabel: t("en", "data.now"),
      });
      expect(await loadLanguage("es")).toBe(true);
      expect(t("es", "inbox.chapterSteward")).not.toBe(t("en", "inbox.chapterSteward"));
      const spanish = memberDataInLanguage(data, "es");
      expect(spanish.conversations[0]).toMatchObject({
        sender: t("es", "inbox.chapterSteward"),
        preview: t("es", "data.startConversation"),
        dateLabel: t("es", "data.now"),
      });
      expect(spanish.broadcasts[0]).toMatchObject({
        sender: t("es", "inbox.unionOfficers"), title: "Meeting notice", body: "The agenda is ready.",
      });
      // #15889: the role follows the language, the region's name stays as written.
      expect(spanish.broadcasts[1].sender).toBe("Representante regional · East County");
      expect(memberDataInLanguage(spanish, "en").conversations[0]).toMatchObject({
        sender: t("en", "inbox.chapterSteward"), preview: t("en", "data.startConversation"),
      });
    } finally {
      if (originalSpanish) catalogue.es = originalSpanish;
      else delete catalogue.es;
    }
  });

  it("keeps authored message text out of languageFields, so a confirmed removal stays removed in Spanish", async () => {
    const data = await load({ messages: [MESSAGE], latest: MESSAGE.body });
    const conversation = data.conversations[0];
    expect(conversation.preview).toBe("See you at the meeting");
    expect(conversation.languageFields.en).not.toHaveProperty("preview");
    expect(conversation.languageFields.es).not.toHaveProperty("preview");
    // The sender label is system copy and still follows the language on screen.
    expect(memberDataInLanguage(data, "es").conversations[0].sender).toBe(t("es", "inbox.chapterSteward"));

    const removed = applyMessageTombstone(data, { ...MESSAGE, body: "", redacted_at: "2026-11-03T09:00:00Z" });
    expect(removed.conversations[0].preview).toBe("");
    for (const lang of ["es", "en"]) {
      const shown = memberDataInLanguage(removed, lang).conversations[0];
      expect(shown.preview, lang).toBe("");
      expect(JSON.stringify(shown), lang).not.toContain("See you at the meeting");
    }
  });

  it("translates the empty-thread notice, but not a reply whose text matches it", async () => {
    const data = await load();
    const notice = t("en", "data.startConversation");
    expect(data.conversations[0].preview).toBe(notice);
    expect(memberDataInLanguage(data, "es").conversations[0].preview).toBe(t("es", "data.startConversation"));

    // App.jsx's optimistic send: the reply becomes the latest message and the preview.
    const replied = {
      ...data,
      conversations: data.conversations.map((conversation) => ({
        ...conversation,
        preview: notice,
        messages: [...conversation.messages, { id: "temp-1", conversation_id: "c1", body: notice, created_at: "2026-11-04T10:00:00Z" }],
      })),
    };
    expect(memberDataInLanguage(replied, "es").conversations[0].preview).toBe(notice);
  });
});
