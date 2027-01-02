import { isVercelCron, productionBackendFromEnv, sampleBackendFromEnv } from "./_lib/backend.js";
import { json, methodGuard } from "./_lib/http.js";
import { beginOptionalScheduledRun } from "./_lib/optionalScheduledRun.js";
import {
  observePrivateFilePublisher,
  readPrivateFileSignatureObservation,
  recordPrivateFileSignatureObservation,
  signatureGapDisabled,
} from "./_lib/privateFileSignaturePolicy.js";

export default async function handler(request, response) {
  if (methodGuard(request, ["GET"], () => json(response, 405, { ok: false }))) return;
  if (!isVercelCron(request)) return json(response, 401, { ok: false });

  // A deployment may configure one project or both; only the configured ones count.
  const backends = [productionBackendFromEnv(), sampleBackendFromEnv()].filter((backend) => backend.url && backend.serviceRoleKey);
  if (!backends.length) return json(response, 503, { ok: false, surfaces: {} });
  // Record each Production tick as private-upload-signature-observer-tick
  // (#12637) on the Production database only, so the central monitor sees a
  // failed or missing run. The run fails when the Production surface is
  // unhealthy; a SAMPLE fault keeps its 503 and log but is not a Production
  // failure.
  const production = backends.find((backend) => backend.surface === "saas");
  const settleRun = process.env.VERCEL_ENV === "production" && production
    ? await beginOptionalScheduledRun(production, "record_private_upload_signature_observer_run", (status) => console.error("[private-upload-signature-observer]", { kind: "run_record_unconfirmed", status }))
    : null;
  // Take each database's clock before the resolver checks. The writer derives
  // expiry from this instant, so a delayed or replayed response buys no time.
  const starts = await Promise.allSettled(backends.map((backend) => readPrivateFileSignatureObservation(backend)));
  const disabled = signatureGapDisabled();
  const observation = disabled ? null : await observePrivateFilePublisher();
  const results = await Promise.allSettled(backends.map(async (backend, index) => {
    const start = starts[index].value?.now;
    if (!Number.isFinite(Date.parse(start))) throw new Error("observer-start-unavailable");
    return recordPrivateFileSignatureObservation(backend, start, observation);
  }));
  const surfaces = Object.fromEntries(backends.map(({ surface }, index) => {
    const result = results[index].value;
    return [surface, {
      version: result?.version ?? null,
      expiresAt: result?.expiresAt ?? null,
      pendingVersion: result?.pendingVersion ?? null,
      outcome: !result ? "unavailable" : disabled ? "disabled"
        : result.version ? "verified" : result.pendingVersion ? "higher-version-pending"
          : observation.version ? "regression" : observation.reason,
    }];
  }));
  const healthy = ({ outcome }) => outcome === "verified" || outcome === "disabled";
  const ok = Object.values(surfaces).every(healthy);
  if (!ok) console.error("[private-upload-signature-observer]", { surfaces });
  // Each new signature version reaches one resolver minutes before the other.
  // That wait suspends the lease as designed and the tick did its work, so it
  // is not a failed run: the resolvers disagree, or both still show the version
  // just before the pending one. No answer, or both on an older version, is one.
  const { outcome, pendingVersion } = surfaces[production?.surface] ?? {};
  const waiting = outcome === "higher-version-pending"
    && (observation?.reason === "disagreement" || observation?.version === pendingVersion - 1);
  if (settleRun) await settleRun(healthy({ outcome }) || waiting ? "completed" : "failed");
  return json(response, ok ? 200 : 503, { ok, surfaces });
}
