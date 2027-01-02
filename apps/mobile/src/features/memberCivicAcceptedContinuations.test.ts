vi.mock('../state/AppProvider', () => ({ useApp: () => ({}) }));
vi.mock('../services/supabase', () => ({ captureSessionWriter: vi.fn() }));
import { retainedDraftHandlerNames, retainedDraftStub } from '../testing/retainedDraftStub';
import { businessHandlerContext } from '../testing/businessHandlerContext';
// Family 2 (member/civic) of part B, record 9254: extracted without changing assertions from businessAcceptedContinuations.test.ts
// at e3e2edf61c6383a861124363beb7cdd770b5d3ad. Only Part B families retained; all selected cases keep their original assertions. Part A cases already shipped independently.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { BUSINESS_SAVED_STALE, checkBusinessContinuation, settleBusinessWrite } from '../lib/businessWriteContinuation';

import { nativeUiText } from '../lib/nativeUiCopy';
import { createRequestGeneration } from '../lib/requestGeneration';

function callback(path: string, container: string, name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let scope: ts.Node | undefined;
  function find(node: ts.Node) { if (ts.isFunctionDeclaration(node) && node.name?.text === container) scope = node; else ts.forEachChild(node, find); }
  find(tree);
  let expression = '';
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(tree);
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name && node.initializer) expression = ts.isCallExpression(node.initializer) ? node.initializer.arguments[0]!.getText(tree) : node.initializer.getText(tree);
    ts.forEachChild(node, visit);
  }
  if (!scope) throw new Error(container);
  visit(scope);
  if (!expression) throw new Error(name);
  const sandbox: Record<string, unknown> = businessHandlerContext({ mounted: { current: true }, confirmedOwner: { workspace: 'scope-a' },
    requests: createRequestGeneration(), settleBusinessWrite, checkBusinessContinuation, BUSINESS_SAVED_STALE,
    setNeedsRefresh: vi.fn(), latestRead: { current: { query: '', questionId: null } }, ...context }, container);
  if (container === 'AppointmentBookingCard' && name !== 'confirmList') sandbox.confirmList = callback(path, container, 'confirmList', sandbox);
  return runInNewContext(ts.transpile(`(${expression})`, { target: ts.ScriptTarget.ES2022 }), sandbox) as (...args: unknown[]) => Promise<unknown>;
}
const writer = (proof: 'current' | 'changed' | 'unavailable') => ({ check: async () => proof, isCurrent: async () => proof === 'current' });
const identity = (text: string) => text;

function receipt(path: string, container: string, condition: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let scope: ts.Node | undefined; let expression = '';
  function find(node: ts.Node) { if (ts.isFunctionDeclaration(node) && node.name?.text === container) scope = node; else ts.forEachChild(node, find); }
  find(tree); if (!scope) throw new Error(container);
  function visit(node: ts.Node) {
    if (ts.isConditionalExpression(node) && node.condition.getText(tree) === condition && node.getText(tree).includes('<')) expression = node.getText(tree);
    ts.forEachChild(node, visit);
  }
  visit(scope); if (!expression) throw new Error(condition);
  return runInNewContext(ts.transpile(`(${expression})`, { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React }), {
    React: { createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }) },
    Body: 'Body', Text: 'Text', Failure: 'Failure', Card: 'Card', Notice: 'Notice',
    BUSINESS_SAVED_STALE, nativeUiText, t: nativeUiText('es'), language: 'es',
    theme: { primary: '#3D2A4F', destructive: '#9A1B1B' }, styles: { error: {} }, setActionError: () => {}, ...context,
  }) as unknown;
}

describe('accepted writes and three-state proof', () => {
  it.each([
'toggleStep',
'request'
])('keeps a same-person rights %s after a dashboard/session read changes its provider epoch', async operation => {
    let providerCurrent = true;
    const setBusy = vi.fn(); const setData = vi.fn();
    const accepted = async () => { providerCurrent = false; };
    const run = callback('./LiveLivedInScreens.tsx', 'LiveRightsScreen', operation, {
      writer: writer('current'), captureAuthenticatedSessionGuard: () => () => providerCurrent,
      practice: false,
      setBusy, setData, setError: vi.fn(), saveMobileRightsProgress: accepted, requestMobileSteward: accepted,
      loadMobileRightsHistory: async () => ({ lessons: [] }), haptics: { success: vi.fn() },
    });
    if (operation === 'toggleStep') await run({ id: 'lesson-a', steps: ['Step'], completedSteps: [] }, 0);
    else await run('lesson-a');
    expect(setData).toHaveBeenCalled(); expect(setBusy.mock.calls.at(-1)?.[0]).toBeNull();
  });
  it('releases Q&A and shows its failure when the action throws before a server result', async () => {
    const setBusy = vi.fn(); const setError = vi.fn();
    const mutate = callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'mutate', {
      busy: false, acceptedWrite: null, writer: writer('current'), setBusy, setError,
      setNotice: vi.fn(), setErrorVersion: vi.fn(), language: 'en', qaText: () => 'Questions are unavailable.',
    });
    await mutate(async () => { throw new Error('UUID unavailable'); }, 'Question posted.').catch(() => undefined);
    expect(setBusy.mock.calls.at(-1)?.[0]).toBe(false);
    expect(setError).toHaveBeenCalledWith('Questions are unavailable.');
  });
  it.each([
['../components/ConnectedTaskEditor.tsx', 'ConnectedTaskEditor', 'notice', { notice: BUSINESS_SAVED_STALE }]
])('%s %s renders a Spanish saved receipt without failure treatment', (path, owner, condition, context) => {
    const rendered = receipt(String(path), String(owner), String(condition), context as Record<string, unknown>);
    const text = JSON.stringify(rendered);
    expect(text).toContain(nativeUiText('es')(BUSINESS_SAVED_STALE)); expect(text).not.toContain('#9A1B1B'); expect(text).not.toContain('"Failure"');
  });
  it('changed accepted ask keeps A retry identity separate from B and replays A on return', async () => {
    const keys = { current: new Map<string, string>() }; const sent: string[] = []; let counter = 0;
    const ask = (userId: string, proof: 'current' | 'changed') => {
      const context: Record<string, unknown> = {
        actor: { userId }, idempotencyKeys: keys, Crypto: { randomUUID: () => `key-${++counter}` },
        busy: false, acceptedWrite: null, writer: writer(proof), mounted: { current: true },
        setBusy: vi.fn(), setError: vi.fn(), setNotice: vi.fn(), setNoticeVersion: vi.fn(), setAcceptedWrite: vi.fn(),
        language: 'en', selected: null, query: '', load: async () => true, haptics: { success: vi.fn() },
        title: `Question from ${userId}`, body: 'The question body', qaText: identity, setTitle: vi.fn(), setBody: vi.fn(),
        qa: { ask: async ({ idempotencyKey }: { idempotencyKey: string }) => { sent.push(idempotencyKey); return { ok: true, value: { id: userId } }; } },
      };
      context.idempotencyKey = callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'idempotencyKey', context);
      context.mutate = callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'mutate', context);
      return callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'postQuestion', context);
    };
    await ask('A', 'changed')(); await ask('B', 'current')(); await ask('A', 'current')();
    expect(sent[1]).not.toBe(sent[0]); expect(sent[2]).toBe(sent[0]);
  });

  it.each([
'ask',
'follow-up:question'
])('refresh settles only accepted operation %s', async (operation) => {
    const keys = new Map([['A|scope-a|ask', 'question-key'], ['A|scope-a|follow-up:question', 'reply-key'], ['B|scope-a|ask', 'B-key']]);
    const title = vi.fn(); const body = vi.fn(); const reply = vi.fn();
    const run = callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'refreshAccepted', {
      load: async () => true, query: '', selected: null, actor: { userId: 'A' }, acceptedWrite: { operation, value: {} },
      setAcceptedWrite: vi.fn(), setTitle: title, setBody: body, setReply: reply, idempotencyKeys: { current: keys },
    });
    await run();
    expect(keys.has(`A|scope-a|${operation}`)).toBe(false); expect(keys.has('B|scope-a|ask')).toBe(true);
    expect(keys.has(operation === 'ask' ? 'A|scope-a|follow-up:question' : 'A|scope-a|ask')).toBe(true);
    expect(title).toHaveBeenCalledTimes(operation === 'ask' ? 1 : 0); expect(body).toHaveBeenCalledTimes(operation === 'ask' ? 1 : 0);
    expect(reply).toHaveBeenCalledTimes(operation === 'ask' ? 0 : 1);
  });

  it.each([
'start',
'list',
'detail'
])('unavailable Q&A proof at %s shows read failure', async (stage) => {
    let reads = 0; const error = vi.fn();
    const context = { writer: { check: async () => ++reads === (stage === 'start' ? 1 : stage === 'list' ? 2 : 3) ? 'unavailable' : 'current' },
      live: true, membership: { ok: true }, client: {}, mounted: { current: true }, loadRequest: { current: 0 },
      setError: error, setErrorVersion: vi.fn(), setNotice: vi.fn(), setLoading: vi.fn(), setQuestions: vi.fn(), setQueue: vi.fn(), setQueueFailed: vi.fn(), setQueueCursor: vi.fn(), setSelected: vi.fn(),
      qa: { list: async () => ({ ok: true, value: [] }), get: async () => ({ ok: true, value: {} }) }, officer: false, language: 'en',
      rowsFrom: () => [], queuePageFrom: () => ({ questions: [] }), qaFailureText: identity, qaText: identity,
    };
    const source = readFileSync(new URL('./mi1/MemberQaScreen.tsx', import.meta.url), 'utf8');
    const readCurrent = source.includes('const readCurrent =') ? callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'readCurrent', context) : async () => true;
    const load = callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'load', { ...context, readCurrent });
    await load('', stage === 'detail' ? 'question' : null);
    expect(error.mock.calls.some(([line]) => typeof line === 'string' && line.includes('could not'))).toBe(true);
  });

  it('a changed proof still clears the booked owner form', async () => {
    const reset = vi.fn(); const booked = vi.fn();
    const confirm = callback('./AppointmentBookingCard.tsx', 'AppointmentBookingCard', 'confirm', {
      typedSend: (_sent: unknown, work: () => Promise<unknown>) => work(), asksForSignIn: () => false,
      writer: writer('changed'), booking: { current: false }, type: 'phone', slot: 'slot', place: 'Phone', duration: 30, stewardId: 'steward',
      bookingPlaceProblem: () => null, bookMobileAppointment: async () => {}, setBusy: vi.fn(), setOutcome: vi.fn(), reset,
      onBooked: booked, haptics: { success: vi.fn() }, t: identity,
    });
    await confirm(); expect(reset).toHaveBeenCalledOnce(); expect(booked).not.toHaveBeenCalled();
  });

  it('does not retire an accepted Q&A retry when proof becomes unavailable during its guarded refresh', async () => {
    const accepted = vi.fn(); const notice = vi.fn();
    const mutate = callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'mutate', {
      busy: false, acceptedWrite: null, writer: writer('current'), mounted: { current: true }, setBusy: vi.fn(), setError: vi.fn(), setNotice: notice,
      setNoticeVersion: vi.fn(), setAcceptedWrite: accepted, language: 'en', selected: null, query: '', load: async () => false, haptics: { success: vi.fn() },
    });
    expect(await mutate(async () => ({ ok: true, value: { id: 'accepted' } }), 'Question posted.')).toBe('unavailable');
    expect(accepted).not.toHaveBeenCalledWith(null); expect(notice).toHaveBeenCalledWith(BUSINESS_SAVED_STALE);
  });

  it('accepted Q&A retains its result, receipt and retry key when proof is unavailable', async () => {
    const notice = vi.fn(); const accepted = vi.fn(); const load = vi.fn(); const question = { id: 'accepted-question' };
    const mutate = callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', 'mutate', {
      busy: false, acceptedWrite: null, writer: writer('unavailable'), mounted: { current: true },
      setBusy: vi.fn(), setError: vi.fn(), setNotice: notice, setNoticeVersion: vi.fn(), setErrorVersion: vi.fn(),
      setAcceptedWrite: accepted, applyAcceptedQa: vi.fn(), setSelected: vi.fn(), setQuestions: vi.fn(),
      language: 'en', qaFailureText: identity, load, query: '', selected: null, haptics: { success: vi.fn(), warning: vi.fn() },
    });
    const outcome = await mutate(async () => ({ ok: true, value: question }), 'Question posted.');
    expect(notice.mock.calls.some(([line]) => String(line).includes('saved'))).toBe(true);
    expect(accepted).toHaveBeenCalledWith(expect.objectContaining({ value: question }));
    expect(outcome).toBe('unavailable'); expect(load).not.toHaveBeenCalled();
  });

  it.each([
'postQuestion',
'postReply'
])('%s keeps its original draft and retry identity after an accepted stale outcome', async (name) => {
    const keys = new Map([['ask', 'original-key'], ['follow-up:question', 'reply-key']]);
    const clear = vi.fn();
    const run = callback('./mi1/MemberQaScreen.tsx', 'MemberQaScreen', name, {
      mutate: async () => 'unavailable', idempotencyKeys: { current: keys }, idempotencyKey: (operation: string) => keys.get(operation),
      selected: { id: 'question' }, canOfficialReplyOnQa: () => false, qaActor: {}, qa: { ask: vi.fn(), followUp: vi.fn() },
      title: 'Original question', body: 'Original body', reply: 'Original reply', language: 'en', qaText: identity, setTitle: clear, setBody: clear, setReply: clear,
    });
    await run(); expect([...keys.values()]).toEqual(['original-key', 'reply-key']); expect(clear).not.toHaveBeenCalled();
  });

  it.each<'current' | 'changed' | 'unavailable'>([
'current',
'unavailable',
'changed'
])('booking continuation with %s proof has truthful receipt and no unproved parent read', async (proof) => {
    const booked = vi.fn(); const outcome = vi.fn();
    const run = callback('./AppointmentBookingCard.tsx', 'AppointmentBookingCard', 'confirm', {
      typedSend: (_sent: unknown, work: () => Promise<unknown>) => work(), asksForSignIn: () => false,
      writer: writer(proof), booking: { current: false }, type: 'phone', slot: '2026-12-01', place: 'Phone', duration: 30, stewardId: 'steward',
      bookingPlaceProblem: () => null, bookMobileAppointment: async () => {}, setBusy: vi.fn(), setOutcome: outcome, reset: vi.fn(),
      onBooked: booked, haptics: { success: vi.fn() }, t: identity,
    });
    await run(); expect(booked).toHaveBeenCalledTimes(proof === 'current' ? 1 : 0);
    if (proof === 'unavailable') expect(outcome).toHaveBeenCalledWith({ tone: 'status', text: 'Booked. Refresh to see it in the list.' });
  });

  it.each([
'campaign',
'report'
])('%s never rereads the shared client after accepted/unavailable proof', async (family) => {
    const reload = vi.fn(); const notice = vi.fn();
    const context = { writer: writer('unavailable'), setReload: reload, setNotice: notice, setActionError: notice, setBusy: vi.fn(), setSending: vi.fn(), setBusyID: vi.fn(), setCategory: vi.fn(), setTitle: vi.fn(), setDetails: vi.fn(),
      campaignKey: () => 'campaign', changeCampaign: async () => {}, CAMPAIGN_CONFIRM: { publish: { done: 'Published' } },
      newOperationID: () => globalThis.crypto.randomUUID(),
      sendBeHeardReport: async () => {}, problem: null, sending: false, category: 'question', title: 'Question', details: 'Details',
      draft: retainedDraftStub({ category: 'question', title: 'Question', details: 'Details' }), ...retainedDraftHandlerNames,
      triageStewardRequest: async () => {}, haptics: { success: vi.fn() }, t: identity };
    const run = family === 'campaign' ? callback('./LiveFeatureScreens.tsx', 'LiveCampaignsScreen', 'run', context)
      : family === 'report' ? callback('./LiveFeatureScreens.tsx', 'LiveBeHeardScreen', 'send', context)
        : callback('./StewardDeskSectionsScreen.tsx', 'RequestsSection', 'triage', context);
    await run(...(family === 'campaign' ? ['publish', { id: 'campaign' }] : family === 'triage' ? [{ id: 'request' }, 'acknowledge'] : []));
    expect(reload).not.toHaveBeenCalled(); expect(notice.mock.calls.some(([line]) => JSON.stringify(line).includes('saved'))).toBe(true);
  });
});
