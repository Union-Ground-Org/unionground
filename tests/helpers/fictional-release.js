// This edition publishes no legal release, so a proof that needs one brings a
// made-up stamp. The database accepts only the versions of the documents in
// this checkout (private.legal_acceptance_versions), so the stamp carries those.
import fictional from "../fixtures/fictional-release-stamp.json" with { type: "json" };
import { currentLegalVersions } from "../../src/lib/legalInstruments.js";

export const fictionalReleaseStamp = { ...fictional, release: { ...fictional.release, versions: currentLegalVersions() } };
