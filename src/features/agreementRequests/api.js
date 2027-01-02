// A chapter President's inter-local agreement
// requests, which the local's Admin approves or declines. The server decides
// who may submit, read and decide; nothing reaches the other local until an
// Admin approves (supabase/migrations/20261218205000_*).

export const DATA_SCOPES = Object.freeze(["docs_only", "no_member_data", "aggregate_only"]);
export const TITLE_MAX = 160;
export const PURPOSE_MAX = 4000;
export const NOTE_MAX = 2000;

function failure(error, label) {
  return Object.assign(new Error(`${label}: ${error?.message || "failed"}`), {
    code: error?.code ?? null, hint: error?.hint ?? null, details: error?.details ?? null,
  });
}

const missingFunction = (error) => ["PGRST202", "42883"].includes(error?.code);

async function partnerChaptersFromTheTable(client) {
  const { data, error } = await client.from("chapter_union_org_bindings")
    .select("chapter_id,union_orgs(id,name,city,state,affiliation)").eq("status", "verified").limit(250);
  if (error) throw failure(error, "Partner locals");
  return (Array.isArray(data) ? data : []).flatMap((row) => (
    row?.union_orgs?.id ? [{ chapter_id: row.chapter_id, ...row.union_orgs }] : []
  ));
}

function answer({ data, error }, label) {
  if (error) throw failure(error, label);
  return data;
}

export function createAgreementRequestsApi(client) {
  if (!client) return null;
  return {
    async list() {
      const data = answer(await client.rpc("list_chapter_handshake_requests", {}), "Agreement requests");
      return {
        canRequest: data?.canRequest === true,
        canDecide: data?.canDecide === true,
        requests: Array.isArray(data?.requests) ? data.requests : [],
        chapterId: typeof data?.chapterId === "string" ? data.chapterId : null,
        limit: Number.isInteger(data?.limit) ? data.limit : null,
      };
    },
    // The verified partner locals a request can name, as the Partners page
    // lists them, leaving out the local bound to the caller's own chapter.
    async partners(ownChapterId = null) {
      const listed = await client.rpc("list_verified_partner_chapters");
      let data = listed.data;
      if (missingFunction(listed?.error)) data = await partnerChaptersFromTheTable(client);
      else if (listed.error) throw failure(listed.error, "Partner locals");
      const seen = new Map();
      for (const row of Array.isArray(data) ? data : []) {
        if (row?.id && (ownChapterId == null || row.chapter_id !== ownChapterId)) {
          seen.set(row.id, { id: row.id, name: row.name, city: row.city, state: row.state, affiliation: row.affiliation });
        }
      }
      return [...seen.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
    },
    async submit({ partnerOrgId, title, purpose, dataScope, idempotencyKey }) {
      return answer(await client.rpc("submit_chapter_handshake_request", {
        p_partner_org_id: partnerOrgId, p_title: title.trim(), p_purpose: purpose.trim(),
        p_data_scope: dataScope, p_idempotency_key: idempotencyKey,
      }), "Submit agreement request");
    },
    async decide(requestId, decision, note) {
      return answer(await client.rpc("decide_chapter_handshake_request", {
        p_request_id: requestId, p_decision: decision, p_note: note?.trim() || null,
      }), "Decide agreement request");
    },
  };
}
