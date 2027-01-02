import { currencyMinorDigits, currencyRpcArgs } from '../../../../src/lib/money.js';
import { isDemoPractice } from '../lib/demoPracticeAnswer';
import { isAuthoritativeReadRefusal } from '../lib/readRefusal';
import { withReadDeadline } from '../lib/readDeadline';
import type { MobileSessionWriter } from './supabase';

// #14851 (W19): the website's chapter budgets on the phone,
// through the same three server functions (src/lib/memberApi.js). The server
// decides who reads and who saves; the phone only shows its answer.

export const BUDGET_PAGE_SIZE = 20;
export const MAX_BUDGET_LINES = 100;
const MAX_AMOUNT = 9999999999.99;

export type BudgetScope = { organizationID: string; chapterID: string };
export type BudgetLine = { name: string; planned: number; actual: number };
export type ChapterBudget = { id: string; revision: number; title: string; periodStart: string; periodEnd: string; notes: string; items: BudgetLine[] };
/** `byOffice`: they read through the President's role or a budget office. */
export type BudgetAccess = { canRead: boolean; canSave: boolean; byOffice: boolean };
export type BudgetLineDraft = { name: string; planned: string; actual: string };
export type BudgetDraft = { id: string | null; revision: number; title: string; periodStart: string; periodEnd: string; notes: string; items: BudgetLineDraft[] };

/** Why a save did not go through. 'unconfirmed': nobody knows whether it did. */
export type BudgetFailure = 'reader' | 'refused' | 'twoStep' | 'signIn' | 'changed' | 'currency' | 'invalid' | 'practice' | 'failed' | 'unconfirmed';
export type BudgetProblem = 'title' | 'dates' | 'order' | 'line' | 'amount';

export class BudgetError extends Error {
  constructor(readonly reason: BudgetFailure) { super(`campaign budget: ${reason}`); }
}

type RpcError = { code?: string | null; message?: string | null };
type RpcResult = { data: unknown; error: RpcError | null; status?: number };

export function budgetFailure(error: unknown): BudgetFailure {
  if (error instanceof BudgetError) return error.reason;
  if (isDemoPractice(error)) return 'practice';
  const { code, message } = (error && typeof error === 'object' ? error : {}) as RpcError;
  const words = String(message ?? '');
  switch (code) {
    case '42501':
      if (/mfa required/i.test(words)) return 'twoStep';
      return words.includes('budget writes belong to an Admin or the Treasurer') ? 'reader' : 'refused';
    case 'PT409':
    case '40001': return 'changed';
    case '22023': return /currency/i.test(words) ? 'currency' : 'invalid';
    case '22007':
    case '22008': return 'invalid';
    case 'PGRST301':
    case 'PGRST302':
    case 'PGRST303': return 'signIn';
    // Any other answer with a database code was undone by the database: it is a failure, not a lost reply. A lost
    // database connection (08…, 57P…, 40003) is the exception: it can come after the budget was saved.
    default: return /^(?!08|57P|40003)[0-9A-Z]{5}$/u.test(code ?? '') ? 'failed' : 'unconfirmed';
  }
}

const words = (value: unknown): string => (typeof value === 'string' ? value : '');
const row = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});
const scoped = (scope: BudgetScope) => ({ p_expected_org: scope.organizationID, p_expected_chapter: scope.chapterID });

/**
 * Who may save. A database that already says so decides (`canWrite`). Until
 * then: someone who reads through neither the President's role nor a budget
 * office (`legacyRead`) reads through the finance duty itself, so they save;
 * with one of those two, only the Admin role on this phone saves.
 */
export function budgetAccessOf(value: unknown, adminRole: boolean): BudgetAccess {
  const answer = row(value);
  const canRead = answer.canRead === true;
  const canSave = typeof answer.canWrite === 'boolean' ? answer.canWrite : answer.legacyRead === false || adminRole;
  return { canRead, canSave: canRead && canSave, byOffice: answer.legacyRead === true };
}

async function read(writer: MobileSessionWriter, name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await withReadDeadline((async () => await (await writer.client()).rpc(name, args) as RpcResult)());
  if (error) throw error;
  return data;
}

export async function loadBudgetAccess(writer: MobileSessionWriter, scope: BudgetScope, adminRole: boolean): Promise<BudgetAccess> {
  try {
    return budgetAccessOf(await read(writer, 'get_chapter_budget_access', { ...scoped(scope), p_page: 0 }), adminRole);
  } catch (error) {
    const { code } = row(error);
    // A server without budgets has none to show.
    if (code === 'PGRST202' || code === '42883') return budgetAccessOf(null, false);
    throw error;
  }
}

/** One page of budgets, and whether there is a next one. */
export async function loadBudgets(writer: MobileSessionWriter, scope: BudgetScope, page: number): Promise<{ budgets: ChapterBudget[]; more: boolean }> {
  const data = await read(writer, 'list_chapter_budgets', { ...scoped(scope), p_page: page });
  const list = Array.isArray(data) ? data.map(row) : [];
  return {
    more: list.length > BUDGET_PAGE_SIZE,
    budgets: list.slice(0, BUDGET_PAGE_SIZE).map((item) => ({
      id: words(item.id), revision: Number(item.revision) || 0, title: words(item.title), periodStart: words(item.period_start), periodEnd: words(item.period_end), notes: words(item.notes),
      items: (Array.isArray(item.items) ? item.items : []).map(row).map((line) => ({ name: words(line.name), planned: Number(line.planned), actual: Number(line.actual) })),
    })),
  };
}

/** Whether a read was refused, rather than only lost on the way. */
export const budgetReadRefused = (error: unknown): boolean => isAuthoritativeReadRefusal(error);

export const blankBudget = (): BudgetDraft => ({ id: null, revision: 0, title: '', periodStart: '', periodEnd: '', notes: '', items: [{ name: '', planned: '0', actual: '0' }] });
export const budgetDraft = (budget: ChapterBudget): BudgetDraft => ({
  ...budget, items: budget.items.map((line) => ({ name: line.name, planned: String(line.planned), actual: String(line.actual) })),
});

/** The amount as typed, in the currency's own smallest unit; null when it is not one. A comma works as the decimal sign. */
export function budgetAmount(value: string, currency: string): number | null {
  const digits = currencyMinorDigits(currency);
  const text = value.trim().replace(',', '.');
  if (!(digits === 0 ? /^-?\d{1,10}$/u : /^-?\d{1,10}(?:\.\d{1,2})?$/u).test(text)) return null;
  const amount = Number(text);
  return Math.abs(amount) <= MAX_AMOUNT ? amount + 0 : null;
}

/** The first thing to correct before a budget can be sent, or null. */
export function budgetProblem(draft: BudgetDraft, currency: string): BudgetProblem | null {
  if (!draft.title.trim()) return 'title';
  if (!draft.periodStart || !draft.periodEnd) return 'dates';
  if (draft.periodEnd < draft.periodStart) return 'order';
  if (draft.items.some((line) => !line.name.trim())) return 'line';
  if (draft.items.some((line) => budgetAmount(line.planned, currency) === null || budgetAmount(line.actual, currency) === null)) return 'amount';
  return null;
}

export async function saveBudget(writer: MobileSessionWriter, scope: BudgetScope, draft: BudgetDraft, currency: string): Promise<void> {
  if (budgetProblem(draft, currency)) throw new BudgetError('invalid');
  let client: Awaited<ReturnType<MobileSessionWriter['client']>>;
  // Without a session nothing leaves the phone, so nothing can have been saved.
  try { client = await writer.client(); } catch { throw new BudgetError('failed'); }
  let result: RpcResult;
  try {
    result = await client.rpc('save_chapter_budget', {
      ...scoped(scope), p_id: draft.id, p_revision: draft.revision, p_title: draft.title.trim(),
      p_period_start: draft.periodStart, p_period_end: draft.periodEnd, p_notes: draft.notes,
      p_items: draft.items.map((line) => ({ name: line.name.trim(), planned: budgetAmount(line.planned, currency), actual: budgetAmount(line.actual, currency) })),
      ...currencyRpcArgs(currency),
    }) as RpcResult;
  } catch {
    throw new BudgetError('unconfirmed');
  }
  if (!result.error) return;
  // A gateway error can hide a budget that was saved.
  if (typeof result.status === 'number' && (result.status >= 500 || result.status === 429) && !result.error.code) throw new BudgetError('unconfirmed');
  throw new BudgetError(budgetFailure(result.error));
}
