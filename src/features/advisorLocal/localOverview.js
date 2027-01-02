// Every chapter of the Advisor's own union
// (get_advisor_local_overview). Plain helpers with no component imports.
// Overdue cases are a yes or a no, never a number. A chapter under the small-group floor is
// "hidden" and says nothing about them, whatever came. In any other chapter an
// answer that is not yes or no is null, "could not check", so it can never read
// as "no overdue cases".

const count = (value) => (Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null);

// The latest closed vote's turnout: how many voted, against the quorum target
// where the vote had one.
function turnout(vote) {
  const votes = count(vote?.votes);
  return votes == null ? null : { votes, quorumTarget: count(vote.quorumTarget),
    closedOn: typeof vote.closedOn === "string" ? vote.closedOn : null, wholeUnion: vote.wholeUnion === true };
}

function normalizeLocalOverview(value) {
  if (!value || !Array.isArray(value.chapters)) throw new Error("Advisor local overview: unexpected answer");
  const chapters = value.chapters.filter((row) => row?.id && row?.name).map((row) => ({
    id: row.id,
    name: row.name,
    hidden: row.hidden !== false,
    memberCount: count(row.memberCount),
    hasOverdueCases: row.hidden === false && typeof row.hasOverdueCases === "boolean" ? row.hasOverdueCases : null,
    noSteward: row.noSteward === true,
    score: Number.isFinite(row.score) ? Math.round(row.score) : null,
    measuredOn: typeof row.measuredOn === "string" ? row.measuredOn : null,
    latestVote: turnout(row.latestVote),
  }));
  return { floor: value.floor, chapters, workload: value.workload ?? null };
}

const needsAttention = (chapter) => chapter.noSteward || chapter.hasOverdueCases === true;

// Chapters where something needs the Advisor come first; the server's order by
// name holds inside each part.
export function attentionFirst(chapters) {
  return [...chapters.filter(needsAttention), ...chapters.filter((chapter) => !needsAttention(chapter))];
}

export async function loadLocalOverview(client, chapterId = null) {
  const { data, error } = await client.rpc("get_advisor_local_overview", { p_chapter_id: chapterId });
  if (error) throw error;
  return normalizeLocalOverview(data);
}

export const chapterPagePath = (chapterId) => `/m/advisor?chapter=${encodeURIComponent(chapterId)}`;
export const pickedChapter = () => new URLSearchParams(window.location.search).get("chapter") || null;
