function roundedTierPercent(total, from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  return Math.min(total < to ? 99 : 100, Math.max(0, Math.round((100 * (total - from)) / (to - from))));
}

// Both rings have radius 44 and stroke width 11. On the last 3% of
// unfinished progress, round ends would cover the remaining gap.
export function rewardRingLineCap(percent) {
  return percent > 96 && percent < 100 ? "butt" : "round";
}

// Rewards and My reports show progress within the current tier, not the
// proportion of the member's lifetime points to the next tier.
export function rewardTierMeter(summary, tiers) {
  const from = tiers.find((tier) => tier.tier === summary.tierNumber)?.minPoints;
  const next = tiers.find((tier) => tier.tier === (summary.tierNumber ?? 0) + 1);
  const to = next?.minPoints;
  const total = summary.totalPoints ?? 0;
  const pointsToGo = summary.pointsToGo ?? (next ? Math.max(0, to - total) : null);
  const percent = roundedTierPercent(total, from, to);
  return { from, next, pointsToGo, percent };
}

// The server preserves attained tiers when administrators raise thresholds.
// Keep that tier; use the catalog to fill sparse next-tier metadata.
export function rewardProgress(summary, tiers = []) {
  const validLadder = Array.isArray(tiers) && tiers.every((row) => row && Number.isFinite(row.tier)
    && Number.isFinite(row.minPoints) && typeof row.name === "string" && row.name.trim());
  const ladder = validLadder ? [...tiers].sort((a, b) => a.tier - b.tier) : [];
  const total = summary?.totalPoints;
  const current = Number.isFinite(total) ? ladder.find((row) => row.tier === summary.tierNumber) : null;
  const summaryHasProgress = typeof summary?.nextTierName === "string" && summary.nextTierName.trim()
    && Number.isFinite(summary.pointsToGo) && summary.pointsToGo >= 0;
  const summaryIsMaxTier = !summaryHasProgress && summary?.isMaxTier === true;
  const next = !summaryIsMaxTier && current ? ladder.find((row) => row.tier > current.tier) : null;
  // Prefer explicit server progress, including a confirmed maximum, over a
  // missing or stale ladder. Sparse summaries still use the catalog fallback.
  const isMaxTier = !summaryHasProgress && (summaryIsMaxTier || Boolean(current && !next));
  const nextThreshold = summaryHasProgress ? total + summary.pointsToGo : next?.minPoints;
  const percent = roundedTierPercent(total, current?.minPoints, nextThreshold);
  return {
    rewards: !summaryHasProgress && current ? {
      ...summary,
      tierNumber: current.tier,
      tierName: typeof summary.tierName === "string" && summary.tierName.trim() ? summary.tierName : current.name,
      nextTierName: next?.name ?? null,
      pointsToGo: next ? Math.max(0, next.minPoints - total) : null,
    } : summary,
    isMaxTier,
    hasProgress: Boolean(next || summaryHasProgress),
    percent: percent === null ? (isMaxTier ? 100 : 0) : Math.max(4, percent),
  };
}
