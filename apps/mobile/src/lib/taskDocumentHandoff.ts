import type { LifecycleEventInput, LifecycleOutcome } from '../services/lifecycleDiagnostics';

export type TaskAttachmentKind = 'document' | 'scan';
export type TaskAttachmentFailureReason = 'document' | 'scan' | 'camera-denied-retry' | 'camera-denied-settings';

export type TaskAttachmentFailure = { taskID: string; reason: TaskAttachmentFailureReason };
export type TaskAttachmentProducerPhase = 'preparing' | 'converting';

type SessionEnding = 'sign-out' | 'session-loss';

export function taskAttachmentIdentity(userID: string, sessionID: string): string {
  return `${userID}:${sessionID}`;
}

export type HeldRemoval = (current: () => boolean) => Promise<boolean>;
type AttachmentOwner = {
  releaseForSessionEnd(ending: SessionEnding): Promise<void>;
  captureHeldRemoval?(identity: string): HeldRemoval | null;
};
const sessionOwners = new Set<AttachmentOwner>();
export function captureLockedTaskRemoval(identity: string): HeldRemoval | null {
  for (const owner of sessionOwners) {
    const remove = owner.captureHeldRemoval?.(identity);
    if (remove) return current => remove(() => sessionOwners.has(owner) && current());
  }
  return null;
}
export function registerTaskAttachmentOwner(owner: AttachmentOwner): () => void {
  sessionOwners.add(owner);
  return () => { sessionOwners.delete(owner); };
}
export async function releaseTaskAttachmentHandoffs(isCurrent: () => boolean, ending: SessionEnding = 'sign-out'): Promise<void> {
  for (const owner of [...sessionOwners]) {
    if (!isCurrent()) return;
    await owner.releaseForSessionEnd(ending);
  }
}

export class TaskCameraPermissionError extends Error {
  constructor(readonly canAskAgain: boolean) { super('Camera permission denied'); }
}

export type TaskDocumentPhase = 'checking' | 'authorized' | 'denied';

type PendingDocument<T> = {
  taskID: string;
  kind: TaskAttachmentKind;
  generation: number;
  candidate: T | null;
  converted: boolean;
  producerPhase: TaskAttachmentProducerPhase | null;
};

// A file the panel had already taken and staged (with the name typed for it)
// when its panel went away for a session check (#13716): kept for the
// same person, scope and task, given back once that task is authorized again.
type HeldStaged<T, H> = { taskID: string; candidate: T; value: H };

export type TaskDocumentSnapshot<T> = {
  identity: string | null;
  chapterID: string | null;
  phase: TaskDocumentPhase;
  /** The tasks whose staged files are held and may be given back now. */
  heldTaskIDs: readonly string[];
  query: string;
  openTaskIDs: readonly string[];
  pending: Readonly<PendingDocument<T>> | null;
  failed: boolean;
  failure: TaskAttachmentFailure | null;
  discardedKind: TaskAttachmentKind | null;
};

/** One route's picker ownership survives its protected child being remounted. */
export class TaskDocumentHandoff<T, H = unknown> {
  private identity: string | null = null;
  private chapterID: string | null = null;
  private roles: string | null = null;
  // One held file per task, so a list of tasks keeps each card's own file.
  private held = new Map<string, HeldStaged<T, H>>();
  private phase: TaskDocumentPhase = 'denied';
  private query = '';
  private openTaskIDs: string[] = [];
  private pending: PendingDocument<T> | null = null;
  private authorizedTaskIDs: Set<string> | null = null;
  private failed = false;
  private failure: TaskAttachmentFailure | null = null;
  private discardedKind: TaskAttachmentKind | null = null;
  private releases = new Set<Promise<void>>();
  private generation = 0;
  private listeners = new Set<() => void>();
  private snapshot: TaskDocumentSnapshot<T>;

  constructor(private readonly release: (candidate: T, stillHeld?: () => boolean) => Promise<void>,
    private readonly recorder: (event: LifecycleEventInput) => void = () => undefined) {
    this.snapshot = this.makeSnapshot();
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly getSnapshot = () => this.snapshot;

  private makeSnapshot(): TaskDocumentSnapshot<T> {
    const visible = this.phase === 'authorized';
    return {
      identity: this.identity, chapterID: this.chapterID, phase: this.phase,
      heldTaskIDs: visible ? [...this.held.keys()].filter((taskID) => this.authorizedTaskIDs?.has(taskID)) : [],
      query: visible ? this.query : '',
      openTaskIDs: visible ? [...this.openTaskIDs] : [],
      pending: visible && this.pending && this.authorizedTaskIDs?.has(this.pending.taskID)
        ? { ...this.pending } : null,
      failed: visible && this.failed,
      failure: visible && this.failure && this.authorizedTaskIDs?.has(this.failure.taskID) ? this.failure : null,
      discardedKind: visible ? this.discardedKind : null,
    };
  }

  private publish() {
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }

  private record(step: LifecycleEventInput['step'], outcome: LifecycleOutcome, matched?: boolean, kind = this.pending?.kind) {
    try { this.recorder({ scope: 'attachment-selection', step, outcome, detail: {
      generation: this.generation, hasCandidate: Boolean(this.pending?.candidate),
      isScan: kind === 'scan', ...(matched === undefined ? {} : { matched }),
    } }); } catch { /* Observation must never change cleanup or capture. */ }
  }

  private releaseSafely(candidate: T) {
    let released: Promise<void>;
    try { released = this.release(candidate).catch(() => undefined); }
    catch { released = Promise.resolve(); }
    this.releases.add(released);
    void released.then(() => this.releases.delete(released));
  }

  // Releases the held file of one task, or of every task.
  private releaseHeld(taskID?: string) {
    for (const [key, held] of [...this.held]) {
      if (taskID !== undefined && key !== taskID) continue;
      this.held.delete(key);
      this.releaseSafely(held.candidate);
    }
  }

  // Ends the pending pick. `heldFiles` says whether every task's held file
  // goes too: yes for a session, identity, scope or route ending ('all'); no
  // when only one task's pick ends ('keep'), which never touches another
  // task's held file (#13754).
  private invalidate(reason: LifecycleOutcome, retainNotice = false, heldFiles: 'all' | 'keep' = 'all') {
    this.record('handoff-invalidated', reason);
    if (heldFiles === 'all') this.releaseHeld();
    this.discardedKind = retainNotice ? this.pending?.kind ?? this.discardedKind : null;
    this.generation += 1;
    if (this.pending?.candidate) this.releaseSafely(this.pending.candidate);
    this.pending = null;
    this.failed = false;
    this.failure = null;
  }

  async releaseForSessionEnd(ending: SessionEnding) {
    // An attempted sign-out can discard an unclaimed pick, but a staged
    // file must stay active to block sign-out and return to its open panel.
    this.invalidate('session-end', false, ending === 'session-loss' ? 'all' : 'keep');
    if (ending === 'session-loss') {
      this.query = '';
      this.openTaskIDs = [];
    }
    this.publish();
    await Promise.all([...this.releases]);
  }

  // `roles` is the person's role set; like the chapter it is compared only
  // once access is confirmed, since a session check clears it for a moment.
  observe(identity: string | null, chapterID: string | null, phase: TaskDocumentPhase, roles: string | null = null) {
    const identityChanged = identity !== this.identity;
    const chapterChanged = phase === 'authorized' && chapterID !== this.chapterID;
    const rolesChanged = phase === 'authorized' && this.roles !== null && roles !== this.roles;
    if (identityChanged || chapterChanged || rolesChanged || phase === 'denied') {
      this.invalidate(identityChanged ? 'identity-changed' : chapterChanged || rolesChanged ? 'chapter-changed' : 'access-denied', !identityChanged && !chapterChanged && !rolesChanged);
      this.query = '';
      this.openTaskIDs = [];
    }
    if (identityChanged || chapterChanged || rolesChanged || phase !== 'authorized') this.authorizedTaskIDs = null;
    this.identity = identity;
    // Empty bootstrap scope is temporary, never an authorization grant.
    if (phase !== 'checking' || identityChanged) { this.chapterID = chapterID; this.roles = phase === 'authorized' ? roles : null; }
    this.phase = identity && (phase !== 'authorized' || chapterID) ? phase : 'denied';
    if (this.phase === 'denied' && this.pending) this.invalidate('access-denied');
    this.publish();
  }

  setQuery(query: string) {
    if (this.phase !== 'authorized') return;
    this.query = query;
    this.publish();
  }

  setOpen(taskID: string, open: boolean) {
    if (this.phase !== 'authorized') return;
    this.openTaskIDs = this.openTaskIDs.filter((id) => id !== taskID);
    if (open) this.openTaskIDs.push(taskID);
    else {
      // Closing the attachments releases that task's held file, never another's.
      this.releaseHeld(taskID);
      if (this.pending?.taskID === taskID || this.failure?.taskID === taskID) this.invalidate('panel-closed', false, 'keep');
    }
    this.publish();
  }

  authorizeTasks(taskIDs: readonly string[]) {
    if (this.phase !== 'authorized') return;
    const allowed = new Set(taskIDs);
    this.authorizedTaskIDs = allowed;
    this.openTaskIDs = this.openTaskIDs.filter((id) => allowed.has(id));
    if (this.pending && !allowed.has(this.pending.taskID)) this.invalidate('task-unavailable', true, 'keep');
    if (this.failure && !allowed.has(this.failure.taskID)) { this.failure = null; this.failed = false; }
    for (const taskID of [...this.held.keys()]) if (!allowed.has(taskID)) this.releaseHeld(taskID);
    this.publish();
  }

  /**
   * Keeps a file the panel had staged when it goes away, for the same person,
   * scope and task: refused (so the panel releases it, as before) unless that
   * task is authorized now or a session check is under way for this person.
   */
  hold(taskID: string, candidate: T, value: H): boolean {
    // Only while that task's attachments are still open: closing them is a
    // discard, so the panel's unmount after a close releases the file (#13716).
    const keep = Boolean(this.identity) && this.openTaskIDs.includes(taskID)
      && ((this.phase === 'authorized' && this.authorizedTaskIDs?.has(taskID)) || this.phase === 'checking');
    if (!keep) return false;
    const earlier = this.held.get(taskID);
    if (earlier && earlier.candidate !== candidate) this.releaseSafely(earlier.candidate);
    this.held.set(taskID, { taskID, candidate, value });
    this.record('handoff-held', 'selected', true);
    this.publish();
    return true;
  }

  /** Gives a held file back, once, to the panel of the task it was held for. */
  restore(taskID: string): H | null {
    const held = this.held.get(taskID);
    if (this.phase !== 'authorized' || !held || !this.authorizedTaskIDs?.has(taskID)) return null;
    const { value } = held;
    this.held.delete(taskID);
    this.record('handoff-restored', 'selected', true);
    this.publish();
    return value;
  }

  // The lock receives only a one-selection action, never a file or task name.
  captureHeldRemoval(identity: string): HeldRemoval | null {
    const held = this.held.values().next().value;
    if (!held || this.identity !== identity || this.phase !== 'checking') return null;
    return async current => {
      const stillHeld = () => current() && this.phase === 'checking' && this.identity === identity
        && this.held.get(held.taskID) === held;
      if (!stillHeld()) return false;
      await this.release(held.candidate, stillHeld);
      if (this.held.get(held.taskID) === held) {
        this.held.delete(held.taskID);
        this.publish();
      }
      return true;
    };
  }

  async choose(taskID: string, pick: (progress: (phase?: TaskAttachmentProducerPhase) => void) => Promise<T | null>, kind: TaskAttachmentKind = 'document') {
    if (this.phase !== 'authorized' || !this.identity || !this.chapterID || this.pending
      || !this.authorizedTaskIDs?.has(taskID)) return;
    const generation = ++this.generation;
    this.pending = { taskID, kind, generation, candidate: null, converted: false, producerPhase: null };
    this.failed = false;
    this.failure = null;
    this.discardedKind = null;
    this.record('handoff-started', kind);
    this.publish();
    try {
      const candidate = await pick((phase = 'converting') => {
        if (this.pending?.generation !== generation) return;
        this.pending.producerPhase = phase;
        if (phase === 'converting') this.pending.converted = true;
        this.record('handoff-phase', phase);
        this.publish();
      });
      this.record('handoff-settled', candidate ? 'selected' : 'cancelled', this.pending?.generation === generation, kind);
      if (this.pending?.generation !== generation) {
        if (candidate) this.releaseSafely(candidate);
        return;
      }
      if (candidate) this.pending.candidate = candidate;
      else this.pending = null;
    } catch (error) {
      this.record('handoff-settled', error instanceof TaskCameraPermissionError ? 'camera-permission-denied' : 'producer-failed', this.pending?.generation === generation, kind);
      if (this.pending?.generation !== generation) return;
      this.pending = null;
      this.failed = true;
      this.failure = { taskID, reason: kind === 'scan' && error instanceof TaskCameraPermissionError
        ? error.canAskAgain ? 'camera-denied-retry' : 'camera-denied-settings'
        : kind };
    }
    this.publish();
  }

  take(taskID: string, candidate: T): boolean {
    if (this.phase !== 'authorized' || this.pending?.taskID !== taskID
      || this.pending.candidate !== candidate || !this.authorizedTaskIDs?.has(taskID)) {
      this.record('handoff-taken', 'discarded', false); return false;
    }
    this.record('handoff-taken', 'selected', true);
    this.pending = null;
    this.failure = null;
    this.failed = false;
    this.publish();
    return true;
  }

  discard(taskID: string) {
    if (this.pending?.taskID !== taskID) return;
    // A failed list read ends this task's pick only; a held file waits for its panel.
    this.invalidate('list-failed', true, 'keep');
    this.publish();
  }

  dispose() {
    this.record('handoff-invalidated', 'route-exit');
    this.observe(null, null, 'denied');
  }
}
