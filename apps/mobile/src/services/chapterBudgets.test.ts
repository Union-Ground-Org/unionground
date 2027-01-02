import { describe, expect, it, vi } from 'vitest';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { blankBudget, budgetAccessOf, budgetAmount, budgetDraft, budgetFailure, budgetProblem, loadBudgetAccess, loadBudgets, saveBudget, type BudgetDraft } from './chapterBudgets';

vi.mock('./supabase', () => ({ getSupabaseClient: () => null }));

// #14851: the phone shows the server's answer about who reads and
// who saves a chapter budget, and says why a save was refused.
const scope = { organizationID: 'org-a', chapterID: 'chapter-a' };
const draft: BudgetDraft = { id: null, revision: 0, title: ' October ', periodStart: '2026-10-01', periodEnd: '2026-10-31', notes: 'Hall', items: [{ name: ' Room ', planned: '125,50', actual: '-3' }] };
const writer = (rpc: (name: string, args: unknown) => Promise<unknown>) => stubSessionWriter(() => ({ rpc }));
const reader = { code: '42501', message: 'budget writes belong to an Admin or the Treasurer' };

describe('who saves a campaign budget', () => {
  it.each([
    ['the campaign chair, once the server says so', { canRead: true, canWrite: false, legacyRead: true }, false, { canRead: true, canSave: false }],
    ['a campaign chair who is also Admin or Treasurer', { canRead: true, canWrite: true, legacyRead: true }, false, { canRead: true, canSave: true }],
    ['the Treasurer on a server that does not say it yet', { canRead: true, legacyRead: false }, false, { canRead: true, canSave: true }],
    ['the campaign chair on a server that does not say it yet', { canRead: true, legacyRead: true }, false, { canRead: true, canSave: false }],
    ['an Admin with a budget office there', { canRead: true, legacyRead: true }, true, { canRead: true, canSave: true }],
    ['a Treasurer whose campaign switched the duty off', { canRead: false, canWrite: false, legacyRead: false }, false, { canRead: false, canSave: false }],
    ['a worker', { canRead: false, canAssign: false }, false, { canRead: false, canSave: false }],
    ['an answer that is not one', null, true, { canRead: false, canSave: false }],
  ])('%s', (_who, answer, admin, expected) => { expect(budgetAccessOf(answer, admin)).toMatchObject(expected); });

  it('shows no budgets on a server that has none, and passes other failures on', async () => {
    const missing = writer(async () => ({ data: null, error: { code: 'PGRST202' } }));
    expect(await loadBudgetAccess(missing, scope, true)).toMatchObject({ canRead: false, canSave: false });
    await expect(loadBudgetAccess(writer(async () => ({ data: null, error: { code: '42501' } })), scope, true)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('a campaign budget save', () => {
  it('sends the typed budget for one organization, campaign, revision and currency', async () => {
    const rpc = vi.fn(async () => ({ data: {}, error: null }));
    await saveBudget(writer(rpc), scope, draft, 'USD');
    expect(rpc).toHaveBeenCalledWith('save_chapter_budget', { p_expected_org: 'org-a', p_expected_chapter: 'chapter-a', p_id: null, p_revision: 0, p_title: 'October',
      p_period_start: '2026-10-01', p_period_end: '2026-10-31', p_notes: 'Hall', p_items: [{ name: 'Room', planned: 125.5, actual: -3 }], p_currency: 'USD' });
  });
  it('says that the person only reads when the server refuses a reader', async () => {
    await expect(saveBudget(writer(async () => ({ data: null, error: reader, status: 403 })), scope, draft, 'USD')).rejects.toMatchObject({ reason: 'reader' });
  });
  it.each([
    [{ code: '42501', message: 'budget office required' }, 'refused'], [{ code: '42501', message: 'MFA required' }, 'twoStep'],
    [{ code: 'PT409', message: 'budget conflict' }, 'changed'], [{ code: '22023', message: 'money currency mismatch' }, 'currency'],
    [{ code: '22023', message: 'invalid budget amount' }, 'invalid'], [{ code: 'PGRST301' }, 'signIn'], [{ code: '55P03' }, 'failed'], [{ code: 'XX000' }, 'failed'], [{ code: '40P01' }, 'failed'], [{ code: '22007' }, 'invalid'], [{ code: 'PGRST000' }, 'unconfirmed'], [{ code: '08006' }, 'unconfirmed'], [{ code: '57P01' }, 'unconfirmed'], [{ code: '40003' }, 'unconfirmed'], [{ code: '57014' }, 'failed'], [{ message: 'TypeError: Network request failed', code: '' }, 'unconfirmed'], [new TypeError('Network request failed'), 'unconfirmed'],
  ])('names the refusal %o as %s', (error, reason) => { expect(budgetFailure(error)).toBe(reason); });
  it.each([
    ['a lost reply', async () => { throw new TypeError('Network request failed'); }],
    ['a gateway error', async () => ({ data: null, error: { message: 'Bad gateway' }, status: 502 })],
  ])('does not call %s a refusal', async (_what, answer) => {
    await expect(saveBudget(writer(answer), scope, draft, 'USD')).rejects.toMatchObject({ reason: 'unconfirmed' });
  });
  it('calls it a failure, not an unknown outcome, when nothing left the phone', async () => {
    const offline = { ...writer(async () => ({ data: {}, error: null })), client: async () => { throw new Error('The account changed.'); } };
    await expect(saveBudget(offline, scope, draft, 'USD')).rejects.toMatchObject({ reason: 'failed' });
  });
  it('sends nothing that is not a budget', async () => {
    const rpc = vi.fn(async () => ({ data: {}, error: null }));
    await expect(saveBudget(writer(rpc), scope, blankBudget(), 'USD')).rejects.toMatchObject({ reason: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('what is typed', () => {
  it.each([['125.25', 'USD', 125.25], ['125,25', 'EUR', 125.25], ['-3', 'USD', -3], ['0', 'USD', 0], ['-0', 'USD', 0], ['1,250.00', 'USD', null], ['1,250', 'USD', null], ['1.255', 'USD', null], ['', 'USD', null],
    ['12.5', 'JPY', null], ['13', 'JPY', 13], ['99999999999', 'USD', null], ['abc', 'USD', null]])('reads %s in %s as %s', (value, currency, amount) => { expect(budgetAmount(value, currency)).toBe(amount); });
  it.each([[{ title: ' ' }, 'title'], [{ periodEnd: '' }, 'dates'], [{ periodEnd: '2026-09-30' }, 'order'],
    [{ items: [{ name: '', planned: '1', actual: '1' }] }, 'line'], [{ items: [{ name: 'Room', planned: 'x', actual: '1' }] }, 'amount'], [{}, null]])('finds the first problem in %o', (patch, problem) => {
    expect(budgetProblem({ ...draft, ...patch }, 'USD')).toBe(problem);
  });
  it('shows twenty budgets of a page and says that there are more', async () => {
    const rows = Array.from({ length: 21 }, (_, index) => ({ id: `b-${index}`, revision: 2, title: `Budget ${index}`, period_start: '2026-10-01', period_end: '2026-10-31', notes: null, items: [{ name: 'Room', planned: 1.5, actual: 0 }] }));
    const rpc = vi.fn(async () => ({ data: rows, error: null }));
    const page = await loadBudgets(writer(rpc), scope, 1);
    expect(rpc).toHaveBeenCalledWith('list_chapter_budgets', { p_expected_org: 'org-a', p_expected_chapter: 'chapter-a', p_page: 1 });
    expect([page.budgets.length, page.more]).toEqual([20, true]);
    expect(budgetDraft(page.budgets[0]!)).toMatchObject({ id: 'b-0', revision: 2, notes: '', items: [{ name: 'Room', planned: '1.5', actual: '0' }] });
  });
});
