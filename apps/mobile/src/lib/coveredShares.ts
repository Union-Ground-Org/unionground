// #16006. Capture before the first read, not when the file arrives: even a
// sign-out and sign-in as the same person must retire a pending handoff.
let generation = 0;
let covered = false;
let reader: string | null = '';
let coverRevision = 0;
const waiting = new Set<() => void>();
const pending = new Map<() => void, string | undefined>();
// #16924: raised when the files that are on their way belong to nobody any more.
let stop = new AbortController();

export function sharingFile(uri: string) {
  return [...pending.values()].includes(uri);
}

export function discardShares() {
  generation += 1;
  stop.abort();
  stop = new AbortController();
  const files = [...pending.values()];
  for (const cancel of pending.keys()) cancel();
  pending.clear();
  for (const resume of waiting) resume();
  waiting.clear();
  return files;
}

// During resume the provider clears the dashboard and roles. Keep the last
// verified reader until validation settles. Null is a refusal, not a wait.
export function coverShares(hold: boolean, replaced: boolean, scope: string | null | undefined) {
  const changed = scope !== undefined && scope !== reader;
  if (replaced || changed) discardShares();
  if (scope !== undefined) reader = scope;
  if (hold && !covered) coverRevision += 1;
  covered = hold;
  if (!hold) {
    for (const resume of waiting) resume();
    waiting.clear();
  }
  return changed;
}

/** After the last wait of an opening, before its bytes are written: nothing of a stopped one reaches the phone. */
export function assertStillOpening(opening: AbortSignal | undefined): void {
  if (opening?.aborted) throw new Error('Reader changed');
}

/**
 * The ticket of one file that is to be opened. `signal` stops its download when
 * the person signs out or another reader takes over: hand it to the request, and
 * look at it after every wait, before anything is written.
 */
export function captureShare() {
  const { signal } = stop;
  const login = generation;
  const revision = coverRevision;
  const wasCovered = covered;
  const allowed = () => login === generation && reader !== null;
  return Object.assign(async function present(
    open: () => Promise<unknown>,
    check: (deferred: boolean) => boolean | Promise<boolean>,
    cacheURI?: string,
  ): Promise<void> {
    if (!allowed()) throw new Error('Reader changed');
    let cancel!: () => void;
    const cancelled = new Promise<void>((_, reject) => { cancel = () => reject(new Error('Reader changed')); });
    pending.set(cancel, cacheURI);
    const run = async () => {
      while (allowed()) {
        if (covered) {
          await new Promise<void>(resume => waiting.add(resume));
          continue;
        }
        const checkingAt = coverRevision;
        if (!await check(wasCovered || revision !== checkingAt) || !allowed()) break;
        // A second cover can rise during the final login/route check.
        if (covered || checkingAt !== coverRevision) continue;
        await open();
        return;
      }
      throw new Error('Reader changed');
    };
    try { await Promise.race([run(), cancelled]); }
    finally { pending.delete(cancel); }
  }, { signal });
}
