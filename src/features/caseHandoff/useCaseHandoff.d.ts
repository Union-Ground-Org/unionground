export type HandoffCandidate = { id: string; name: string; open: number };
export type HandoffNote = { id: string; from: string | null; to: string | null; note: string; at: string };
export type CaseHandoffDesk = {
  mine: boolean;
  blocked: 'closed' | 'restricted' | null;
  pending: { id: string; to: string | null; sentAt: string } | null;
  notes: HandoffNote[];
  reminders: number;
  candidates: HandoffCandidate[];
};
export type HandoffOffer = { id: string; from: string; caseType: string | null; step: string | null; dueOn: string | null; checkDue?: boolean | null; sentAt: string };
export type HandoffAnswer = { id: string; status: string; caseId?: string | null };
export type OwnLoad = { open: number; overdue: number; average: number | null };
export type HandoffClient = { rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
type HandoffAccess = () => Promise<HandoffClient> | HandoffClient;
type HandoffRead = {
  state: 'loading' | 'hidden' | 'error' | 'ready';
  failedRead?: number;
  busy: boolean;
  error: string;
  setError: (code: string) => void;
  load: () => Promise<boolean>;
  hide: () => void;
};
export function handoffRefusal(reason: unknown): string;
export type ReadGuard = { current: { begin: () => { allowed: () => boolean; end: () => boolean } } };
export function useCaseHandoff(client: HandoffAccess, caseId: string, refreshKey?: unknown, guard?: ReadGuard | null): HandoffRead & {
  desk: CaseHandoffDesk | null;
  /** `onProblem` gets the refusal, also after the card has gone. */
  offer: (to: string, note: string, reminders: boolean, onProblem?: (problem: string) => void) => Promise<HandoffAnswer | null>;
  takeBack: (id: string) => Promise<HandoffAnswer | null>;
};
export function useCaseHandoffOffers(client: HandoffAccess, refreshKey?: unknown): HandoffRead & {
  offers: HandoffOffer[];
  answer: (action: 'accept' | 'decline', id: string) => Promise<HandoffAnswer | null>;
};
export function useOwnLoad(client: HandoffAccess, refreshKey: unknown): OwnLoad | null;
