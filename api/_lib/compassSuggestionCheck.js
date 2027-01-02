// BUG-UNIONGROUND-COMPASS-DEFAULT-SUGGESTIONS-REFUSED-20261211 (#14106),
// LEDGER-1694 and LEDGER-1698: which suggested questions Compass would ground
// if this member sent them. Each goes through the question path's own steps:
// the minimizer's retrieval query (a question it refuses is not offered), the
// member's lexical read, and the rows /api/guide answers from
// (compassGroundingSources: the organization's articles, documents and, where
// the organization is in the US, the bundled rights lessons). A retrieval
// with a malformed row is not grounded, as it is not answered. The check is a
// subset of what the question path can use: hybrid recall, the public library
// and the product guide can only add sources, so a question this check keeps
// is grounded there too, and one it drops may still be answerable.
import { compassGroundingSources, readCompassContext, validRetrievalRow } from "./compassContext.js";
import { compassRetrievalQuery } from "./compassPrompts.js";

export const COMPASS_SUGGESTION_CHECK_LIMIT = 8;

// Returns the questions that are grounded, in the order given. A failed read
// throws, and the caller reports an outage rather than an empty answer.
// The questions are read together (the caller allows at most
// COMPASS_SUGGESTION_CHECK_LIMIT), and an organization's country is read once
// for all of them; each question's answer is the same as when they were read
// one after another.
export async function compassGroundedSuggestions(url, key, token, questions, read = readCompassContext) {
  const formatsReads = new Map();
  const checks = questions.map(async (question) => {
    let query;
    try { query = compassRetrievalQuery(question); } catch { return false; } // swallow-ok: the minimizer refuses this wording, so the question path would refuse it too; it is not offered
    if (!query) return false;
    const envelope = await read(url, key, token, "lexical", { p_query: query });
    if (!Array.isArray(envelope?.data) || envelope.data.some((row) => !validRetrievalRow(row))) return false;
    return (await compassGroundingSources(url, key, token, envelope, formatsReads)).length > 0;
  });
  const verdicts = await Promise.all(checks);
  return questions.filter((_question, index) => verdicts[index]);
}
