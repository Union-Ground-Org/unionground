import { canManageMemberSupport } from "./authorization.js";
import { readerLifetimeOf } from "../../lib/readerLifetime.js";

// Whether a Steward may still see the open alerts they were shown. A
// page's latest request owns its data, but no failed or later request undoes a
// confirmed refusal. The full Member support read writes the answer here,
// whichever screen asked and however late it came; every screen of the same
// reader checks what it shows against it. Only order and the reason are kept,
// never anything a member wrote.

/** @typedef {{ state: string, refusal?: string }} Refusal */
/** @typedef {{ revision: number, reason: Refusal | null }} Verdict `revision` counts the refusals; `reason` is the last one. */

function createScope() {
  let issued = 0;
  let authorized = 0;
  let revokedThrough = 0;
  /** @type {Verdict} */
  let verdict = Object.freeze({ revision: 0, reason: null });
  /** @type {Set<() => void>} */
  const listeners = new Set();
  return {
    /** @param {() => void} listener */
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    verdict: () => verdict,
    // A short read may start: nothing was refused since the last full read that
    // confirmed the Steward.
    allowed: () => authorized >= revokedThrough,
    /** One full read, numbered when it starts, so an older answer never overrules a newer one. */
    begin() {
      const id = ++issued;
      return {
        /** @param {Refusal} reason */
        refuse(reason) {
          if (id <= authorized || id <= revokedThrough) return;
          // Nothing already on its way can restore access, on any screen.
          revokedThrough = issued;
          verdict = Object.freeze({ revision: verdict.revision + 1, reason });
          for (const notify of [...listeners]) notify();
        },
        /** False when access was refused after this read began. */
        authorize() {
          if (id <= revokedThrough) return false;
          authorized = Math.max(authorized, id);
          return true;
        },
      };
    },
  };
}

/** @type {WeakMap<object, Map<string, ReturnType<typeof createScope>>>} */
const readers = new WeakMap();
const NO_CLIENT = {};

/**
 * The one record of this reader in this organization and chapter. The worn hat
 * is not part of it: a change of role never forgets a refusal.
 * @param {any} client
 * @param {{ userId?: string | null, selectedOrganizationId?: string | null, chapterId?: string | null }} actor a normalized actor
 * @returns {ReturnType<typeof createScope>}
 */
export function stewardAlertAccess(client, actor) {
  const lifetime = client ? readerLifetimeOf(client) : NO_CLIENT;
  const scopes = readers.get(lifetime) ?? new Map();
  readers.set(lifetime, scopes);
  const key = JSON.stringify([actor.userId, actor.selectedOrganizationId, actor.chapterId]);
  const scope = scopes.get(key) ?? createScope();
  scopes.set(key, scope);
  return scope;
}

/** @param {{ state?: string } | null | undefined} workspace */
export const isMemberSupportRefusal = (workspace) => workspace?.state === "unauthorized" || workspace?.state === "mfa_required";

// The server answered, and not as to a Steward: a role was taken away.
const answeredAsMember = (workspace) => (workspace.state === "ready" || workspace.state === "empty") && !workspace.staff;

/**
 * Writes one full read's answer down and hands back what may be shown for it.
 * @template {{ state: string, staff?: boolean, refusal?: string }} T
 * @param {ReturnType<ReturnType<typeof createScope>["begin"]>} read
 * @param {ReturnType<typeof createScope>} access
 * @param {any} actor
 * @param {T} workspace
 * @param {(reason: Refusal) => T} refused builds the empty workspace of a refusal
 * @returns {T}
 */
export function settleStewardAccess(read, access, actor, workspace, refused) {
  if (isMemberSupportRefusal(workspace)) {
    read.refuse(workspace.refusal ? { state: workspace.state, refusal: workspace.refusal } : { state: workspace.state });
  } else if (actor.selectedHat === "steward" && canManageMemberSupport(actor)) {
    if (answeredAsMember(workspace)) read.refuse({ state: "unauthorized" });
    else if (workspace.state === "ready" && !read.authorize()) return refused(access.verdict().reason ?? { state: "unauthorized" });
  }
  return workspace;
}

/**
 * The revision a shown workspace depends on, or null when a refusal takes
 * nothing from it: another hat, or an answer that holds only the reader's own
 * records.
 * @param {{ selectedHat?: string }} actor
 * @param {{ state: string, staff?: boolean }} workspace
 * @param {number} startedAt the revision when its read began
 */
export function workspaceRevision(actor, workspace, startedAt) {
  return actor.selectedHat === "steward" && !answeredAsMember(workspace) ? startedAt : null;
}

/**
 * Was access refused since this was read?
 * @param {Verdict} verdict
 * @param {number | null | undefined} revision
 */
export function refusedSince(verdict, revision) {
  return revision !== null && revision !== undefined && revision !== verdict.revision;
}
