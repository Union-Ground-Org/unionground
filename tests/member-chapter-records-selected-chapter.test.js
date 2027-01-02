// Ledger 1322: the seed posts a copy of each general meeting's minutes to every
// chapter's record, as a secretary does, and an organization-wide staff hat may
// read all of them under RLS. The member load read chapter_records with no
// chapter filter, so staff saw the same minutes once per chapter. It now asks
// only for the selected chapter's rows (member_profiles.chapter_id), as the
// institutional record reader does.
import { expect, it } from "vitest";
import { loadMemberApp } from "../src/lib/memberApi.js";

// Every builder call returns the proxy; awaiting it gives the canned result.
function chainable(result) {
  const proxy = new Proxy(function () {}, {
    get(_target, prop) {
      if (prop === "then") return (...args) => Promise.resolve(result).then(...args);
      return () => proxy;
    },
  });
  return proxy;
}

// chapter_records answers the way PostgREST does for a reader who may see
// every chapter: an eq filter narrows the rows, nothing else does.
function recordsTable(rows, reads) {
  const filters = [];
  reads.push(filters);
  const query = new Proxy({}, {
    get(_target, key) {
      if (key === "then") {
        const selected = rows.filter((row) => filters.every(([column, value]) => row[column] === value));
        return (...args) => Promise.resolve({ data: selected, error: null }).then(...args);
      }
      if (key === "eq") return (column, value) => { filters.push([column, value]); return query; };
      return () => query;
    },
  });
  return query;
}

const profile = (chapterId) => ({
  id: "user-1", first_name: "Darnell", full_name: "Darnell Foster", initials: "DF", role_line: "Admin",
  member_since: 2023, language: "en", notification_prefs: { deadlines: true, cases: true, votes: true, events: true }, chapter_id: chapterId,
});
const rpcs = {
  get_member_rewards_summary: { data: {}, error: null },
  get_workload_stats: { data: {}, error: null },
  list_chapter_task_assignees: { data: [], error: null },
  list_reward_peer_contact: { data: { available: true, canRequest: false, code: "UG-0123456789ABCDEF0123", incoming: [], outgoing: [], conversations: [] }, error: null },
  list_reward_experimental_content: { data: [], error: null },
};
const minutes = ["alder", "brightwater", "millbrook"].map((chapter) => ({
  id: `minutes-${chapter}`, chapter_id: chapter, record_type: "minutes", title: "General meeting minutes",
  body: "Fictional", occurred_at: "2026-11-02T16:00:00Z", archived_at: null, lifecycle_status: "published", visibility: "chapter",
}));

function client({ chapterId, reads }) {
  return {
    from: (table) => {
      if (table === "chapter_records") return recordsTable(minutes, reads);
      if (table === "member_profiles") return chainable({ data: profile(chapterId), error: null });
      if (table === "chapters") return chainable({ data: [{ id: "brightwater", name: "Brightwater" }], error: null });
      return chainable({ data: [], error: null });
    },
    rpc: (name) => Promise.resolve(rpcs[name] ?? { data: null, error: { message: `no fake for rpc ${name}` } }),
  };
}

it("lists the selected chapter's minutes once when staff can read every chapter's copy", async () => {
  const reads = [];
  const loaded = await loadMemberApp(client({ chapterId: "brightwater", reads }), { id: "user-1", email: "review@example.invalid" });
  expect(loaded.product.records.map((row) => row.id)).toEqual(["minutes-brightwater"]);
  expect(reads).toEqual([[["chapter_id", "brightwater"]]]);
});

it("asks for no chapter record while the account has no selected chapter", async () => {
  const reads = [];
  const loaded = await loadMemberApp(client({ chapterId: null, reads }), { id: "user-1", email: "review@example.invalid" });
  expect(loaded.product.records).toEqual([]);
  expect(reads).toEqual([]);
});
