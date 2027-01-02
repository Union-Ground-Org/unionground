// Votes against a ballot's quorum target, kept honest past 100% (Lovable audit
// APP-ADVISOR-02, REQ-UG-LOVABLE-AUDIT-WEBAPP-FIXES-20261103): "828 of
// 602 needed for quorum" beside a full bar read as a count that contradicts
// itself. The share of quorum is reported as it is (138%), the bar alone is
// capped, and a reached quorum says so. No target means no share at all.
export function quorumProgress(totalVotes, quorumTarget) {
  const target = Number(quorumTarget);
  const votes = Math.max(0, Number(totalVotes) || 0);
  if (!Number.isFinite(target) || target <= 0) return null;
  const percent = Math.round((votes / target) * 100);
  return { votes, target, percent, bar: Math.min(100, percent), reached: votes >= target };
}

export function quorumProgressText(t, progress) {
  return t(progress.reached ? "vp.turnoutQuorumReached" : "vp.turnoutVotesOf", { votes: progress.votes, target: progress.target });
}

// Past 100% the full bar stands for every vote cast, so the quorum line sits
// inside it: 602 needed of 828 cast is 72.71% along. At or under 100% the bar's
// own end is the quorum, and there is no mark. Read from the counts, not the
// rounded share.
export function quorumMark(progress) {
  return progress && progress.votes > progress.target ? Math.round((progress.target / progress.votes) * 10000) / 100 : null;
}
