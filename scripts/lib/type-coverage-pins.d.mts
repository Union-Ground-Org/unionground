import type { Baseline } from '../../apps/mobile/scripts/type-coverage-ratchet.mjs';
export function loadCoveragePins(path: string): Baseline;
// Omit changedFiles to use the invoking checkout's diff from Main; standalone
// receipt/history fixtures can supply their own project-relative source set.
export function appendCoveragePin(path: string, previous: Baseline, next: Baseline, changedFiles?: Iterable<string>): void;
