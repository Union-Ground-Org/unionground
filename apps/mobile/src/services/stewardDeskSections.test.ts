import { getSupabaseClient as businessTestClient } from './supabase';
import { stubSessionWriter } from '../testing/stubSessionWriter';
const businessWriter = stubSessionWriter(() => businessTestClient());
import { beforeEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({
  configured: true,
  rpc: vi.fn(),
  queries: [] as { table: string; calls: [string, unknown[]][] }[],
  results: [] as { data: unknown; error: { message?: string } | null; count?: number | null }[],
}));

function nextQuery(table: string) {
  const calls: [string, unknown[]][] = [];
  const query: Record<string, unknown> = {};
  const record = (name: string) => (...args: unknown[]) => {
    calls.push([name, args]);
    return query;
  };
  for (const name of ['select', 'eq', 'neq', 'order', 'limit', 'in', 'or', 'maybeSingle']) query[name] = record(name);
  query.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
    const result = backend.results.shift() ?? { data: [], error: null };
    return Promise.resolve(result).then(resolve, reject);
  };
  backend.queries.push({ table, calls });
  return query;
}

const uuids = vi.hoisted(() => ({ next: 0 }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `00000000-0000-4000-8000-${String(++uuids.next).padStart(12, '0')}` }));

vi.mock('./supabase', () => ({
  getSupabaseClient: () => (backend.configured ? { rpc: backend.rpc, from: (table: string) => nextQuery(table) } : null),
}));

import {
  loadStewardBroadcasts,
  loadStewardNoticeAudiences,
  loadStewardCaseload,
  loadStewardFormsForReview,
  loadStewardRequests,
  loadStewardRequestStatus,
  reviewStewardForm,
  sendChapterBroadcast,
  StewardFormChangedError,
  StewardFormReturnBlockedError,
  sendStewardRequestMessage,
  stewardRequestMessageOutcome,
  triageStewardRequest,
  type NoticeAudience,
  type NoticeLocale,
} from './stewardDeskSections';

beforeEach(() => {
  backend.configured = true;
  backend.rpc.mockReset();
  backend.queries.length = 0;
  backend.results.length = 0;
});

describe('committee member desk section reads', () => {
  it('loads only granted units for an organization committee member and keeps leadership broad', async () => {
    const unit = { role: 'steward', unitId: 'unit-a', name: 'Unit A', notices: true };
    backend.rpc.mockResolvedValue({ data: { chapterId: 'chapter-a', notices: true, unscopedNotices: false, scopes: [unit], organizationRoles: ['steward'] }, error: null });
    const choices = await loadStewardNoticeAudiences('chapter-a', 'steward');
    expect(choices).toEqual([{ value: 'unit:unit-a', kind: 'unit', chapterId: 'chapter-a', unitId: 'unit-a', name: 'Unit A' }]);
    expect(backend.rpc).toHaveBeenCalledWith('get_chapter_office_access');
    expect(backend.queries).toHaveLength(0);
    backend.rpc.mockResolvedValue({ data: { chapterId: 'chapter-a', notices: true, unscopedNotices: true, scopes: [] }, error: null });
    expect(await loadStewardNoticeAudiences('chapter-a', 'vp')).toEqual([{ value: 'chapter', kind: 'chapter', chapterId: 'chapter-a', name: '' }]);
  });

  it('requires an audience and never falls back to broad sending after a unit refusal', async () => {
    await expect(sendChapterBroadcast(businessWriter, 'Title', 'Body', undefined, 'en')).rejects.toMatchObject({ code: 'notice_audience_unavailable' });
    expect(backend.rpc).not.toHaveBeenCalled();
    backend.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    await expect(sendChapterBroadcast(businessWriter, 'Title', 'Body', { value: 'unit:unit-a', kind: 'unit', chapterId: 'chapter-a', unitId: 'unit-a', name: 'Unit A' }, 'en')).rejects.toMatchObject({ code: 'notice_audience_unavailable', message: expect.stringContaining('Reload audiences') });
    expect(backend.rpc).toHaveBeenCalledTimes(1);
    expect(backend.rpc).toHaveBeenCalledWith('publish_chapter_office_notice', expect.objectContaining({ p_unit: 'unit-a' }));
  });

  // #9117: the notice's chosen language is what the publish RPC stores.
  it.each<NoticeLocale>(['es', 'en'])('stores the chosen notice language %s as p_locale on both publishers', async (locale: NoticeLocale) => {
    backend.rpc.mockResolvedValue({ data: { broadcastId: 'notice' }, error: null });
    await sendChapterBroadcast(businessWriter, 'Reunión', 'Para la unidad', { value: 'unit:unit-a', kind: 'unit', chapterId: 'chapter-a', unitId: 'unit-a', name: 'Unit A' }, locale);
    expect(backend.rpc).toHaveBeenLastCalledWith('publish_chapter_office_notice', expect.objectContaining({ p_locale: locale, p_unit: 'unit-a' }));
    backend.rpc.mockResolvedValueOnce({ data: { chapterId: 'chapter-a', notices: true, unscopedNotices: true, scopes: [] }, error: null });
    await sendChapterBroadcast(businessWriter, 'Reunión', 'Para todos', { value: 'organization', kind: 'organization', chapterId: 'chapter-a', name: '' }, locale,
      undefined, { chapterId: 'chapter-a', role: 'vp', canPostOrganization: true, isCurrent: () => true });
    expect(backend.rpc).toHaveBeenLastCalledWith('publish_member_broadcast', { p_title: 'Reunión', p_body: 'Para todos', p_locale: locale, p_audience_scope: 'organization', p_idempotency_key: expect.any(String) });
  });

  it('sends the selected committee member unit through the office notice RPC, never the broad publisher', async () => {
    backend.rpc.mockResolvedValue({ data: { broadcastId: 'unit-notice' }, error: null });
    await sendChapterBroadcast(businessWriter, ' Unit meeting ', ' For Unit A only ', {
      value: 'unit:11111111-1111-4111-8111-111111111111', kind: 'unit', chapterId: 'chapter-a',
      unitId: '11111111-1111-4111-8111-111111111111', name: 'Unit A',
    }, 'en');
    expect(backend.rpc).toHaveBeenCalledWith('publish_chapter_office_notice', {
      p_chapter: 'chapter-a', p_title: 'Unit meeting', p_body: 'For Unit A only', p_locale: 'en',
      p_unit: '11111111-1111-4111-8111-111111111111', p_committee: null, p_idempotency_key: expect.any(String),
    });
    expect(backend.rpc).not.toHaveBeenCalledWith('publish_member_broadcast', expect.anything());
  });

  // #9220: the composer's draft key travels on every attempt of that draft, so
  // Send again after a lost reply is the same operation. A send with no draft
  // key gets one of its own (expo-crypto) and matches nothing earlier (#9225).
  it('sends the draft key on every attempt, and a key of its own for a send with no draft', async () => {
    const unit = { value: 'unit:unit-a', kind: 'unit', chapterId: 'chapter-a', unitId: 'unit-a', name: 'Unit A' } satisfies Parameters<typeof sendChapterBroadcast>[3];
    backend.rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'TypeError: Network request failed', code: '' } })
      .mockResolvedValue({ data: { broadcastId: 'bc-1' }, error: null });
    await expect(sendChapterBroadcast(businessWriter, 'Contract vote', 'Polls open at noon.', unit, 'en', 'draft-key-1')).rejects.toThrow('The broadcast was not sent. Try again.');
    await sendChapterBroadcast(businessWriter, 'Contract vote', 'Polls open at noon.', unit, 'en', 'draft-key-1');
    await sendChapterBroadcast(businessWriter, 'Contract vote', 'Polls open at noon.', unit, 'en');
    await sendChapterBroadcast(businessWriter, 'Contract vote', 'Polls open at noon.', unit, 'en');
    const keyOf = (args: unknown): unknown => (typeof args === 'object' && args !== null && 'p_idempotency_key' in args ? args.p_idempotency_key : undefined);
    const keys = backend.rpc.mock.calls.map((call: unknown[]) => keyOf(call[1]));
    expect(keys.slice(0, 2)).toEqual(['draft-key-1', 'draft-key-1']);
    expect(keys[2]).toMatch(/^00000000-0000-4000-8000-/);
    expect(keys[3]).toMatch(/^00000000-0000-4000-8000-/);
    expect(keys[3]).not.toBe(keys[2]);
  });
  it('loads the signed-in committee member caseload and leaves their own worker issue off the desk', async () => {
    expect(await loadStewardCaseload('')).toEqual({ rows: [], total: 0, nextCursor: null });
    expect(backend.queries).toHaveLength(0);
    backend.results.push({
      data: [
        { id: 'c1', reference: 'C-1', title: 'Schedule', case_type: 'grievance', step: 'filed', status: 'active', updated_at: '2026-01-02T00:00:00Z' },
        { id: 'c2', reference: 'C-2', title: ' ', case_type: 'fmla', step: 'open', status: 'resolved', updated_at: '2026-01-01T00:00:00Z' },
      ],
      error: null,
      count: 2,
    });
    const rows = await loadStewardCaseload('steward-1');
    expect(rows).toEqual({
      rows: [
        { id: 'c1', reference: 'C-1', title: 'Schedule', status: 'active' },
        // #9496: an untitled case keeps its type key and step so the screen
        // can name the type the organization's way.
        { id: 'c2', reference: 'C-2', title: 'fmla · open', neutralTitle: true, caseType: 'fmla', step: 'open', status: 'resolved' },
      ],
      total: 2,
      nextCursor: null,
    });
    expect(backend.queries[0]?.table).toBe('member_cases');
    expect(backend.queries[0]?.calls).toContainEqual(['eq', ['steward_user_id', 'steward-1']]);
    expect(backend.queries[0]?.calls).toContainEqual(['neq', ['user_id', 'steward-1']]);
    backend.results.push({ data: null, error: { message: 'denied' } });
    await expect(loadStewardCaseload('steward-1')).rejects.toThrow('Your caseload did not load. Try again.');
  });

  it('maps worker requests and acknowledges or closes one', async () => {
    backend.rpc.mockResolvedValueOnce({
      data: [
        { id: 'r1', member_name: 'Ada', lesson_id: 'L1', status: 'requested', created_at: '2026-11-18T15:47:10Z' },
        { id: 'r2', member_name: '', lesson_id: '', status: 'closed' },
      ],
      error: null,
    });
    backend.results.push({ data: [{ id: 'L1', label: 'Overtime' }], error: null });
    const rows = await loadStewardRequests();
    expect(backend.rpc).toHaveBeenCalledWith('list_steward_requests', {
      p_status: 'all', p_search: null, p_sort: 'newest', p_after_created: null, p_after_id: null, p_limit: 50,
    });
    expect(rows).toEqual({
      rows: [
        { id: 'r1', userId: null, memberName: 'Ada', topic: 'Overtime', status: 'requested', createdAt: '2026-11-18T15:47:10Z' },
        { id: 'r2', userId: null, memberName: 'Worker', topic: '', status: 'closed', createdAt: null },
      ],
      total: null,
      nextCursor: null,
    });
    expect(backend.queries[0]?.table).toBe('member_rights_lessons');
    backend.rpc.mockResolvedValueOnce({ data: null, error: null });
    await triageStewardRequest(businessWriter, 'r1', 'acknowledge');
    expect(backend.rpc).toHaveBeenCalledWith('triage_steward_request', { p_request_id: 'r1', p_action: 'acknowledge' });
    backend.rpc.mockResolvedValueOnce({ data: null, error: { message: 'no' } });
    await expect(triageStewardRequest(businessWriter, 'r1', 'close')).rejects.toThrow('That request was not closed. Try again.');
  });

  it('distinguishes a missing alert field from a request without a link (#15838)', async () => {
    const row = { id: 'r1', user_id: 'm1', member_name: 'Ada', status: 'requested', created_at: '2026-12-24T07:33:13Z' };
    backend.rpc.mockResolvedValueOnce({ data: [
      { ...row, emergency_checklist_id: 'a1', alert_open: true },
      { ...row, id: 'r2', emergency_checklist_id: null, alert_open: null },
    ], error: null });
    const { rows } = await loadStewardRequests();
    expect(rows[0]).toMatchObject({ alertId: 'a1', alertOpen: true });
    expect(rows[1]).toMatchObject({ alertId: null, alertOpen: false });
    backend.rpc.mockResolvedValueOnce({ data: [row], error: null });
    expect((await loadStewardRequests()).rows[0]).not.toHaveProperty('alertId');
  });

  // #16003: the table does not say who holds a request, so the server is asked,
  // and it names each request's own conversation rather than the member's.
  it('marks the requests this committee member holds with their own conversation, and none when the server cannot say', async () => {
    const listed = { data: [{ id: 'r1', status: 'acknowledged' }, { id: 'r2', status: 'acknowledged' }, { id: 'r3', status: 'requested' }], error: null };
    backend.rpc.mockResolvedValueOnce(listed).mockResolvedValueOnce({ data: [{ request_id: 'r2', conversation_id: 'C9' }], error: null });
    expect((await loadStewardRequests()).rows.map((row) => [row.heldByMe, row.conversationId])).toEqual([[undefined, undefined], [true, 'C9'], [undefined, undefined]]);
    expect(backend.rpc).toHaveBeenLastCalledWith('list_steward_requests_i_hold', { p_request_ids: ['r1', 'r2'] });
    // Missing, not allowed, a server fault or offline: no box, one try, no word.
    for (const code of ['PGRST202', '42883', '42501', '57014', 'offline']) {
      backend.rpc.mockClear();
      backend.rpc.mockResolvedValueOnce(listed);
      if (code === 'offline') backend.rpc.mockRejectedValueOnce(new TypeError('Network request failed'));
      else backend.rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'not answered' } });
      const { rows } = await loadStewardRequests();
      expect(rows.map((row) => row.id)).toEqual(['r1', 'r2', 'r3']);
      expect(rows.some((row) => row.heldByMe || row.conversationId)).toBe(false);
      expect(backend.rpc).toHaveBeenCalledTimes(2);
    }
  });

  it('answers with the conversation, and calls a send stopped by a changed sign-in unsent', async () => {
    const messageId = '00000000-0000-4000-8000-000000000001';
    const conversationId = '00000000-0000-4000-8000-000000000002';
    backend.rpc.mockResolvedValueOnce({ data: { messageId, conversationId }, error: null });
    await expect(sendStewardRequestMessage(businessWriter, 'r1', 'Hello', 'key-1')).resolves.toBe(conversationId);
    const stopped = { ...businessWriter, client: () => Promise.reject(new Error('session changed')) } as typeof businessWriter;
    const outcome = await sendStewardRequestMessage(stopped, 'r1', 'Hello', 'key-1').then(() => 'sent', stewardRequestMessageOutcome);
    expect(outcome).toBe('failed');
    expect(backend.rpc).toHaveBeenCalledTimes(1);
  });

  it('shows the list although the held list never answers', async () => {
    vi.useFakeTimers();
    try {
      backend.rpc.mockResolvedValueOnce({ data: [{ id: 'r1', status: 'acknowledged' }], error: null }).mockReturnValueOnce(new Promise(() => {}));
      let rows: unknown[] | undefined;
      void loadStewardRequests().then((page) => { rows = page.rows; });
      await vi.advanceTimersByTimeAsync(4_900);
      expect(rows).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      expect(rows).toHaveLength(1);
      expect(rows?.[0]).not.toHaveProperty('heldByMe');
    } finally { vi.useRealTimers(); }
  });

  it('sends the first message once per key, and calls it unsent only when the server said so', async () => {
    const messageId = '00000000-0000-4000-8000-000000000001';
    const conversationId = '00000000-0000-4000-8000-000000000002';
    backend.rpc.mockResolvedValueOnce({ data: { messageId, conversationId }, error: null });
    await sendStewardRequestMessage(businessWriter, 'r1', '  Hello  ', 'key-1');
    expect(backend.rpc).toHaveBeenLastCalledWith('send_steward_request_message', { p_request_id: 'r1', p_body: 'Hello', p_operation_id: 'key-1' });
    // The ledger still confirms a repeated operation after the message is gone.
    backend.rpc.mockResolvedValueOnce({ data: { messageId, conversationId: null }, error: null });
    await sendStewardRequestMessage(businessWriter, 'r1', 'Hello', 'key-1');
    expect(backend.rpc).toHaveBeenCalledTimes(2);
    const error = { code: '42501', details: 'steward_request_message_unavailable', message: 'request unavailable' };
    backend.rpc.mockResolvedValueOnce({ data: null, error });
    await expect(sendStewardRequestMessage(businessWriter, 'r1', 'Hello', 'key-1')).rejects.toBe(error);
    expect(stewardRequestMessageOutcome(error)).toBe('refused');
    expect(stewardRequestMessageOutcome({ code: '22023', details: null, message: 'message unavailable' })).toBe('failed');
    for (const lost of [{ code: '', message: 'TypeError: Network request failed' }, { code: '57014', message: 'timeout' }, new Error('offline')]) {
      expect(stewardRequestMessageOutcome(lost)).toBe('unconfirmed');
    }
  });

  it('treats an error-free reply without a usable message receipt as unconfirmed, without retrying', async () => {
    const messageId = '00000000-0000-4000-8000-000000000001';
    const conversationId = '00000000-0000-4000-8000-000000000002';
    const unusable = [
      null, undefined, {}, true, 'ok', [{ messageId, conversationId }], { conversationId }, { messageId },
      { messageId: null, conversationId: null }, { messageId: ' ', conversationId }, { messageId: 1, conversationId },
      { messageId: 'not-an-id', conversationId }, { messageId, conversationId: '' },
      { messageId, conversationId: [conversationId] }, { messageId, conversationId: 'not-an-id' },
    ];
    for (const data of unusable) {
      backend.rpc.mockResolvedValueOnce({ data, error: null });
      const outcome = await sendStewardRequestMessage(businessWriter, 'r1', 'Hello', 'key-1')
        .then(() => 'sent', stewardRequestMessageOutcome);
      expect(outcome).toBe('unconfirmed');
    }
    expect(backend.rpc).toHaveBeenCalledTimes(unusable.length);
  });

  it('reads where one request stands by itself, and never calls a failed read an answer', async () => {
    backend.results.push({ data: { status: 'acknowledged' }, error: null }, { data: null, error: null }, { data: null, error: { message: 'offline' } });
    expect(await loadStewardRequestStatus('r1')).toBe('acknowledged');
    expect(backend.queries[0]?.table).toBe('member_steward_requests');
    expect(backend.queries[0]?.calls).toContainEqual(['eq', ['id', 'r1']]);
    expect(await loadStewardRequestStatus('r1')).toBeNull();
    await expect(loadStewardRequestStatus('r1')).rejects.toThrow('Worker requests did not load. Try again.');
  });

  it('keeps forms that still need review and refuses a return with no note', async () => {
    backend.rpc.mockResolvedValueOnce({
      data: [
        { id: 'f1', user_id: 'u1', member_name: 'Bea', template_key: 'fmla_self', status: 'submitted' },
        { id: 'f2', user_id: 'u2', member_name: 'Cy', template_key: 'draft_form', status: 'draft' },
        { id: 'f3', user_id: 'u3', member_name: '', template_key: '', status: 'in_review' },
      ],
      error: null,
    });
    const forms = await loadStewardFormsForReview();
    expect(forms.rows.map((form) => form.id)).toEqual(['f1', 'f3']);
    expect(forms.total).toBeNull();
    expect(forms.nextCursor).toBeNull();
    expect(forms.rows[0]).toMatchObject({ memberName: 'Bea', userID: 'u1', templateKey: 'fmla_self', templateLabel: 'FMLA · my own health', status: 'submitted' });
    expect(forms.rows[0]?.answers).toEqual({});
    await expect(reviewStewardForm(businessWriter, 'f1', 'return', '  ')).rejects.toThrow('A return needs a note.');
    expect(backend.rpc).toHaveBeenCalledTimes(1);
    backend.rpc.mockResolvedValue({ data: null, error: null });
    await reviewStewardForm(businessWriter, 'f1', 'start', '');
    expect(backend.rpc).toHaveBeenCalledWith('steward_start_review', { p_form_id: 'f1' });
    const shown = { answers: { summary: 'Posted schedule' }, attachmentIds: ['file-1'], cosignerIds: [] };
    await reviewStewardForm(businessWriter, 'f1', 'approve', ' ok ', shown);
    expect(backend.rpc).toHaveBeenCalledWith('approve_form', { p_form_id: 'f1', p_note: 'ok', p_expected: shown });
    await reviewStewardForm(businessWriter, 'f1', 'return', 'send back');
    expect(backend.rpc).toHaveBeenCalledWith('return_form', { p_form_id: 'f1', p_note: 'send back' });
  });

  it('approves only what the committee member was shown, and never without it (#8728)', async () => {
    await expect(reviewStewardForm(businessWriter, 'f1', 'approve', '')).rejects.toThrow('That form was not updated. Try again.');
    expect(backend.rpc).not.toHaveBeenCalled();

    backend.rpc.mockResolvedValue({ data: null, error: null });
    const sealed = { dataVersion: 'v7', attachmentIds: ['file-1'], cosignerIds: ['cosigner-1'] };
    await reviewStewardForm(businessWriter, 'f1', 'approve', '', sealed);
    expect(backend.rpc).toHaveBeenCalledTimes(1);
    expect(backend.rpc).toHaveBeenCalledWith('approve_form', { p_form_id: 'f1', p_note: null, p_expected: sealed });
  });

  it('approves nothing and does not retry when the filing changed since the review (#8728)', async () => {
    backend.rpc.mockResolvedValue({ data: null, error: { code: 'PT409', details: 'form_changed_since_review', message: 'form changed since review' }, status: 409 });
    const shown = { answers: { summary: 'Posted schedule' }, attachmentIds: [], cosignerIds: [] };
    await expect(reviewStewardForm(businessWriter, 'f1', 'approve', 'ok', shown)).rejects.toBeInstanceOf(StewardFormChangedError);
    expect(backend.rpc).toHaveBeenCalledTimes(1);

    backend.rpc.mockReset().mockResolvedValue({ data: null, error: { code: '22023', message: 'form not found, not reviewable, or your own' }, status: 400 });
    await expect(reviewStewardForm(businessWriter, 'f1', 'approve', 'ok', shown)).rejects.toThrow('That form was not updated. Try again.');
    expect(backend.rpc).toHaveBeenCalledTimes(1);
  });

  it('names a return refused because the worker has a draft of the form open (#9158)', async () => {
    backend.rpc.mockResolvedValue({ data: null, error: { code: '23505', details: '', message: 'worker already has an active draft of this template; approve instead or ask them to finish it' }, status: 409 });
    await expect(reviewStewardForm(businessWriter, 'f1', 'return', 'send back')).rejects.toBeInstanceOf(StewardFormReturnBlockedError);
    expect(backend.rpc).toHaveBeenCalledTimes(1);

    backend.rpc.mockReset().mockResolvedValue({ data: null, error: { code: '22023', details: '', message: 'form not found, not reviewable, or your own' }, status: 400 });
    await expect(reviewStewardForm(businessWriter, 'f1', 'return', 'send back')).rejects.toThrow('That form was not updated. Try again.');
  });

  // #8960: an approval is sent once, with what the steward was shown; a
  // missing function is a failed approval, never one without the expectation.
  it('never resends an approval without the expectation', async () => {
    backend.rpc
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 })
      .mockResolvedValue({ data: null, error: null });
    const shown = { answers: {}, attachmentIds: [], cosignerIds: [] };
    await expect(reviewStewardForm(businessWriter, 'f1', 'approve', 'ok', shown)).rejects.toThrow('That form was not updated. Try again.');
    expect(backend.rpc.mock.calls).toEqual([
      ['approve_form', { p_form_id: 'f1', p_note: 'ok', p_expected: shown }],
    ]);
  });

  it('names the missing filer signature when approval is refused', async () => {
    backend.rpc.mockResolvedValue({ data: null, error: { code: '22023', details: '', message: 'form does not have a current filer signature' }, status: 400 });
    const shown = { answers: { summary: 'Posted schedule' }, attachmentIds: [], cosignerIds: [] };
    await expect(reviewStewardForm(businessWriter, 'f1', 'approve', 'ok', shown)).rejects.toThrow('The worker signature is missing, so this form cannot be approved.');
  });

  it('sends a campaign broadcast and lists the ones already sent', async () => {
    await expect(sendChapterBroadcast(businessWriter, '  ', 'hello', undefined, 'en')).rejects.toThrow('A broadcast needs a title and a message.');
    expect(backend.rpc).not.toHaveBeenCalled();
    backend.rpc.mockResolvedValueOnce({ data: null, error: null });
    await sendChapterBroadcast(businessWriter, ' Hello ', ' Campaign ', { value: 'chapter', kind: 'chapter', chapterId: 'chapter-a', name: '' }, 'en');
    expect(backend.rpc).toHaveBeenCalledWith('publish_chapter_office_notice', {
      p_title: 'Hello',
      p_body: 'Campaign',
      p_locale: 'en',
      p_chapter: 'chapter-a', p_unit: null, p_committee: null, p_idempotency_key: expect.any(String),
    });
    backend.rpc.mockResolvedValueOnce({
      data: [
        { id: 'b1', title: 'Meet', published_at: '2025-12-30T15:00:00+00:00', retracted_at: '2026-01-01' },
        { id: 'b2', title: 'Open', published_at: null, retracted_at: null },
      ],
      error: null,
    });
    // #9609: the row keeps when it was sent, so two notices with one title
    // can be told apart on the phone.
    expect(await loadStewardBroadcasts()).toEqual({
      rows: [
        { id: 'b1', title: 'Meet', publishedAt: '2025-12-30T15:00:00+00:00', retracted: true },
        { id: 'b2', title: 'Open', publishedAt: null, retracted: false },
      ],
      total: null,
      nextCursor: null,
    });
    backend.configured = false;
    await expect(loadStewardBroadcasts()).rejects.toThrow('The secure mobile backend is not configured.');
  });
});

function stamp(seconds: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
}

// #9099 part 2: a send the server refused is known not to have published; a
// send with no answer may have, so the composer keeps it unconfirmed.
describe('notice sends whose answer may be lost', () => {
  const chapter: NoticeAudience = { value: 'chapter', kind: 'chapter', chapterId: 'chapter-a', name: '' };

  it('marks a refusal the server answered, and not a failure with no answer', async () => {
    backend.rpc.mockResolvedValueOnce({ data: null, error: { code: '54000', message: 'broadcast limit reached' } });
    await expect(sendChapterBroadcast(businessWriter, 'Title', 'Body', chapter, 'en')).rejects.toMatchObject({ message: 'The broadcast was not sent. Try again.', serverAnswered: true });
    backend.rpc.mockResolvedValueOnce({ data: null, error: { code: '', message: 'TypeError: Network request failed' } });
    await expect(sendChapterBroadcast(businessWriter, 'Title', 'Body', chapter, 'en')).rejects.toMatchObject({ serverAnswered: false });
    backend.rpc.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(sendChapterBroadcast(businessWriter, 'Title', 'Body', chapter, 'en')).rejects.toMatchObject({ serverAnswered: false });
  });

  // Ledger 619: a publish that never answers ends at the shared deadline as a
  // send with no answer, so the composer can hold it unconfirmed.
  it('ends a publish that never answers at the deadline, as a send with no server answer', async () => {
    vi.useFakeTimers();
    try {
      backend.rpc.mockReturnValueOnce(new Promise(() => undefined));
      const sent = sendChapterBroadcast(businessWriter, 'Title', 'Body', chapter, 'en', 'draft-key-619');
      const settled = expect(sent).rejects.toMatchObject({ message: 'The broadcast was not sent. Try again.', serverAnswered: false, cause: { name: 'TimeoutError' } });
      await vi.advanceTimersByTimeAsync(19_999);
      expect(backend.rpc).toHaveBeenCalledWith('publish_chapter_office_notice', expect.objectContaining({ p_idempotency_key: 'draft-key-619' }));
      await vi.advanceTimersByTimeAsync(1);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });

});

describe('committee member desk section pages', () => {
  it('walks past 100 issues and opens the last one from the next page', async () => {
    const first = Array.from({ length: 100 }, (_, index) => ({
      id: `case-${index + 1}`,
      reference: `C-${index + 1}`,
      title: `Issue ${index + 1}`,
      status: 'active',
      updated_at: stamp(1000 - index),
    }));
    const last = { id: 'case-101', reference: 'C-101', title: 'Final issue', status: 'active', updated_at: stamp(1) };
    backend.results.push({ data: first, error: null, count: 101 });
    const page = await loadStewardCaseload('steward-1');
    expect(page.rows).toHaveLength(100);
    expect(page.total).toBe(101);
    expect(page.nextCursor).toEqual({ updatedAt: first[99]?.updated_at, id: 'case-100' });
    expect(backend.queries[0]?.calls).toContainEqual(['limit', [100]]);
    expect(backend.queries[0]?.calls.some(([name]) => name === 'or')).toBe(false);
    backend.results.push({ data: [last], error: null, count: 1 });
    const rest = await loadStewardCaseload('steward-1', page.nextCursor);
    expect(rest.rows).toEqual([{ id: 'case-101', reference: 'C-101', title: 'Final issue', status: 'active' }]);
    expect(rest.total).toBeNull();
    expect(rest.nextCursor).toBeNull();
    const seen = new Set([...page.rows, ...rest.rows].map((row) => row.id));
    expect(seen.size).toBe(101);
    expect(seen.has('case-1')).toBe(true);
    expect(seen.has('case-101')).toBe(true);
    const filter = backend.queries[1]?.calls.find(([name]) => name === 'or')?.[1][0];
    expect(filter).toContain('case-100');
    expect(filter).toContain(first[99]?.updated_at);
    expect(backend.queries[1]?.calls).toContainEqual(['limit', [100]]);
  });

  it('keeps a +00:00 issue stamp in the keyset as a Zulu time', async () => {
    backend.results.push({
      data: Array.from({ length: 100 }, (_, index) => ({
        id: `case-${index + 1}`, reference: `C-${index + 1}`, title: `Issue ${index + 1}`, status: 'active',
        updated_at: index === 99 ? '2026-03-01T15:04:05+00:00' : stamp(1000 - index),
      })),
      error: null,
      count: 101,
    });
    const page = await loadStewardCaseload('steward-1');
    backend.results.push({ data: [], error: null });
    await loadStewardCaseload('steward-1', page.nextCursor);
    const filter = String(backend.queries[1]?.calls.find(([name]) => name === 'or')?.[1][0]);
    expect(filter).toContain('2026-03-01T15:04:05.000Z');
    expect(filter).not.toContain('+');
  });

  it('walks past 50 requests and keeps the last request for acknowledge', async () => {
    const first = Array.from({ length: 50 }, (_, index) => ({
      id: `request-${index + 1}`, member_name: `Worker ${index + 1}`, lesson_id: '', status: 'acknowledged',
      created_at: stamp(500 - index), total_count: 51,
    }));
    backend.rpc.mockResolvedValueOnce({ data: first, error: null });
    const page = await loadStewardRequests();
    expect(page.rows).toHaveLength(50);
    expect(page.total).toBe(51);
    expect(page.nextCursor).toEqual({ createdAt: first[49]?.created_at, id: 'request-50' });
    backend.rpc.mockResolvedValueOnce({
      data: [{ id: 'request-51', member_name: 'Final worker', lesson_id: '', status: 'requested', created_at: stamp(1), total_count: 51 }],
      error: null,
    });
    const rest = await loadStewardRequests(page.nextCursor);
    expect(rest.rows).toEqual([{ id: 'request-51', userId: null, memberName: 'Final worker', topic: '', status: 'requested', createdAt: stamp(1) }]);
    expect(backend.rpc).toHaveBeenLastCalledWith('list_steward_requests', {
      p_status: 'all', p_search: null, p_sort: 'newest',
      p_after_created: first[49]?.created_at, p_after_id: 'request-50', p_limit: 50,
    });
    const seen = new Set([...page.rows, ...rest.rows].map((row) => row.id));
    expect(seen.size).toBe(51);
    expect(rest.nextCursor).toBeNull();
  });

  // #11607: the list reads the registry's labels for the exact template
  // version, as the member's Forms screen does. A label key, another version
  // or a failed read keeps the name the key gives, and never hides a filing.
  // #9300: once versions are numbered per organization, two registry rows can
  // share a key and version; a form that names its template scope takes the
  // name of its own row only, and never another organization's.
  it('names a form that names its template scope by that exact registry row', async () => {
    backend.rpc.mockResolvedValue({
      data: [
        { id: 'f1', user_id: 'u1', member_name: 'Ada', template_key: 'custom_intake', template_version: 1, template_scope: 'org-b', status: 'submitted' },
        { id: 'f2', user_id: 'u2', member_name: 'Bea', template_key: 'custom_intake', template_version: 1, template_scope: 'org-c', status: 'submitted' },
        { id: 'f3', user_id: 'u3', member_name: 'Cy', template_key: 'custom_intake', template_version: 1, status: 'submitted' },
      ],
      error: null,
    });
    backend.results.push({ data: [], error: null }, { data: [
      { key: 'custom_intake', version: 1, label_en: 'Intake A', label_es: 'Ingreso A', organization_id: 'org-a' },
      { key: 'custom_intake', version: 1, label_en: 'Intake B', label_es: 'Ingreso B', organization_id: 'org-b' },
    ], error: null });
    const forms = await loadStewardFormsForReview();
    expect(forms.rows.map(({ id, templateLabel, templateScope }) => ({ id, templateLabel, templateScope }))).toEqual([
      { id: 'f1', templateLabel: 'Intake B', templateScope: 'org-b' },
      // No row of its scope was read: the key's own name, never A's or B's.
      { id: 'f2', templateLabel: 'Custom intake', templateScope: 'org-c' },
      // A form from today's server names no scope: its key and version as before.
      { id: 'f3', templateLabel: 'Intake A', templateScope: undefined },
    ]);
  });

  it('names listed forms by their template version\'s registry labels', async () => {
    backend.rpc.mockResolvedValue({
      data: [
        { id: 'f1', user_id: 'u1', member_name: 'Ada', template_key: 'overtime_holdover', template_version: 1, status: 'submitted' },
        { id: 'f2', user_id: 'u2', member_name: 'Bea', template_key: 'safety_incident', template_version: 2, status: 'submitted' },
        { id: 'f3', user_id: 'u3', member_name: 'Cy', template_key: 'grievance', template_version: 1, status: 'in_review' },
      ],
      error: null,
    });
    backend.results.push({ data: [], error: null }, { data: [
      { key: 'overtime_holdover', version: 1, label_en: 'Overtime holdover report', label_es: 'Reporte de retención de turno' },
      { key: 'safety_incident', version: 1, label_en: 'Safety incident report', label_es: 'Reporte de incidente de seguridad' },
      { key: 'grievance', version: 1, label_en: 'forms.grievance.title', label_es: 'forms.grievance.title' },
    ], error: null });
    const forms = await loadStewardFormsForReview();
    expect(backend.queries.map((query) => query.table)).toEqual(['member_forms', 'form_template_registry']);
    expect(backend.queries[1]?.calls).toEqual([['select', ['key,version,label_en,label_es,is_platform_seed,organization_id']], ['or', [
      'and(key.eq."overtime_holdover",version.eq.1),and(key.eq."safety_incident",version.eq.2),and(key.eq."grievance",version.eq.1)',
    ]]]);
    expect(forms.rows.map(({ id, templateLabel, templateLabelEs }) => ({ id, templateLabel, templateLabelEs }))).toEqual([
      { id: 'f1', templateLabel: 'Overtime holdover report', templateLabelEs: 'Reporte de retención de turno' },
      { id: 'f2', templateLabel: 'Safety incident', templateLabelEs: undefined },
      { id: 'f3', templateLabel: 'Workplace issue report', templateLabelEs: undefined },
    ]);

    backend.queries.length = 0;
    backend.results.push({ data: [], error: null }, { data: null, error: { message: 'permission denied' } });
    const fallback = await loadStewardFormsForReview();
    expect(fallback.rows.map((row) => [row.id, row.templateLabel, row.templateLabelEs])).toEqual([
      ['f1', 'Overtime holdover', undefined], ['f2', 'Safety incident', undefined], ['f3', 'Workplace issue report', undefined],
    ]);
  });

  // #12239: the read asks for exactly the key and version pairs on
  // the page (quoted, never a row without a version), and each language
  // resolves on its own, so a catalogue key paired with a literal is never
  // shown raw.
  it('reads only the page\'s exact template versions and never shows a raw catalogue key', async () => {
    backend.rpc.mockResolvedValue({
      data: [
        { id: 'f1', user_id: 'u1', member_name: 'Ada', template_key: 'mixed_es_key', template_version: 1, status: 'submitted' },
        { id: 'f2', user_id: 'u2', member_name: 'Bea', template_key: 'mixed_es_unknown', template_version: '4', status: 'submitted' },
        { id: 'f3', user_id: 'u3', member_name: 'Cy', template_key: 'mixed_en_key', template_version: 2, status: 'submitted' },
        { id: 'f4', user_id: 'u4', member_name: 'Dee', template_key: 'odd"key', template_version: 3, status: 'submitted' },
        { id: 'f5', user_id: 'u5', member_name: 'Eli', template_key: 'unversioned', template_version: null, status: 'submitted' },
      ],
      error: null,
    });
    backend.results.push({ data: [], error: null }, { data: [
      { key: 'mixed_es_key', version: 1, label_en: 'Mixed report', label_es: 'forms.opt.cat_other' },
      { key: 'mixed_es_unknown', version: 4, label_en: 'Leave request', label_es: 'forms.missing.title' },
      { key: 'mixed_en_key', version: 2, label_en: 'forms.opt.cat_other', label_es: 'Otra solicitud' },
      { key: 'odd"key', version: 3, label_en: 'Odd form', label_es: 'Formulario raro' },
    ], error: null });
    const forms = await loadStewardFormsForReview();
    expect(backend.queries[1]?.calls[1]).toEqual(['or', [
      'and(key.eq."mixed_es_key",version.eq.1),and(key.eq."mixed_es_unknown",version.eq.4),and(key.eq."mixed_en_key",version.eq.2),and(key.eq."odd\\"key",version.eq.3)',
    ]]);
    expect(forms.rows.map(({ id, templateLabel, templateLabelEs }) => ({ id, templateLabel, templateLabelEs }))).toEqual([
      { id: 'f1', templateLabel: 'Mixed report', templateLabelEs: 'Otro' },
      { id: 'f2', templateLabel: 'Leave request', templateLabelEs: undefined },
      { id: 'f3', templateLabel: 'Other', templateLabelEs: 'Otra solicitud' },
      { id: 'f4', templateLabel: 'Odd form', templateLabelEs: 'Formulario raro' },
      { id: 'f5', templateLabel: 'Unversioned', templateLabelEs: undefined },
    ]);
  });

  // Ledger 1034: a filing is marked built-in only by the registry's own
  // provenance, never by its title; a failed read marks nothing.
  it('marks a listed form built-in only when the registry row is a platform seed', async () => {
    backend.rpc.mockResolvedValue({
      data: [
        { id: 'f1', user_id: 'u1', member_name: 'Ada', template_key: 'grievance', template_version: 1, status: 'submitted' },
        { id: 'f2', user_id: 'u2', member_name: 'Bea', template_key: 'org_weekend_form', template_version: 1, status: 'submitted' },
      ],
      error: null,
    });
    backend.results.push({ data: [], error: null }, { data: [
      { key: 'grievance', version: 1, label_en: 'Workplace issue report', label_es: null, is_platform_seed: true },
      { key: 'org_weekend_form', version: 1, label_en: 'Workplace issue report', label_es: 'forms.custom_name', is_platform_seed: false },
    ], error: null });
    const forms = await loadStewardFormsForReview();
    expect(forms.rows.map(({ id, templateLabel, templateLabelEs, templateBuiltIn }) => ({ id, templateLabel, templateLabelEs, templateBuiltIn }))).toEqual([
      { id: 'f1', templateLabel: 'Workplace issue report', templateLabelEs: undefined, templateBuiltIn: true },
      { id: 'f2', templateLabel: 'Workplace issue report', templateLabelEs: undefined, templateBuiltIn: false },
    ]);
    backend.results.push({ data: [], error: null }, { data: null, error: { message: 'permission denied' } });
    const fallback = await loadStewardFormsForReview();
    expect(fallback.rows.map((row) => [row.id, row.templateLabel, row.templateBuiltIn])).toEqual([
      ['f1', 'Workplace issue report', undefined], ['f2', 'Org weekend form', undefined],
    ]);
  });

  it('walks past 50 forms, using the raw cursor when the last row is not reviewable', async () => {
    const first = Array.from({ length: 50 }, (_, index) => ({
      id: `form-${index + 1}`,
      user_id: `user-${index + 1}`,
      member_name: `Person ${index + 1}`,
      template_key: 'grievance',
      status: index === 49 ? 'draft' : 'submitted',
      submitted_at: stamp(index),
      total_count: 51,
    }));
    backend.rpc.mockResolvedValueOnce({ data: first, error: null });
    const page = await loadStewardFormsForReview();
    expect(page.rows.map((row) => row.id)).not.toContain('form-50');
    expect(page.rows).toHaveLength(49);
    expect(page.nextCursor).toEqual({ submittedAt: first[49]?.submitted_at, id: 'form-50' });
    expect(page.total).toBe(51);
    backend.rpc.mockResolvedValueOnce({
      data: [{
        id: 'form-51', user_id: 'user-51', member_name: 'Final person', template_key: 'grievance',
        status: 'submitted', submitted_at: stamp(50), total_count: 51,
      }],
      error: null,
    });
    const rest = await loadStewardFormsForReview(page.nextCursor);
    expect(rest.rows.map((row) => row.id)).toEqual(['form-51']);
    expect(backend.rpc).toHaveBeenLastCalledWith('list_steward_forms', {
      p_status: 'all', p_search: null, p_sort: 'oldest',
      p_after_submitted: first[49]?.submitted_at, p_after_id: 'form-50', p_limit: 50,
    });
    const seen = new Set([...page.rows, ...rest.rows].map((row) => row.id));
    expect(seen.size).toBe(50);
    expect(seen.has('form-1')).toBe(true);
    expect(seen.has('form-51')).toBe(true);
    expect(rest.nextCursor).toBeNull();
  });

  it('walks past 20 broadcasts and returns the last one', async () => {
    const first = Array.from({ length: 20 }, (_, index) => ({
      id: `broadcast-${index + 1}`, title: `Notice ${index + 1}`, retracted_at: null,
      published_at: stamp(200 - index), total_count: 21,
    }));
    backend.rpc.mockResolvedValueOnce({ data: first, error: null });
    const page = await loadStewardBroadcasts();
    expect(page.rows).toHaveLength(20);
    expect(page.total).toBe(21);
    expect(page.nextCursor).toEqual({ publishedAt: first[19]?.published_at, id: 'broadcast-20' });
    backend.rpc.mockResolvedValueOnce({
      data: [{ id: 'broadcast-21', title: 'Final notice', retracted_at: null, published_at: stamp(1), total_count: 21 }],
      error: null,
    });
    const rest = await loadStewardBroadcasts(page.nextCursor);
    expect(rest.rows).toEqual([{ id: 'broadcast-21', title: 'Final notice', publishedAt: stamp(1), retracted: false }]);
    expect(backend.rpc).toHaveBeenLastCalledWith('list_steward_broadcasts', {
      p_filter: 'all', p_search: null,
      p_after_published: first[19]?.published_at, p_after_id: 'broadcast-20', p_limit: 20,
    });
    const seen = new Set([...page.rows, ...rest.rows].map((row) => row.id));
    expect(seen.size).toBe(21);
    expect(rest.nextCursor).toBeNull();
  });

  it('keeps an empty later page from pretending the total is zero', async () => {
    backend.rpc.mockResolvedValueOnce({ data: [], error: null });
    const page = await loadStewardRequests({ createdAt: stamp(1), id: 'request-50' });
    expect(page).toEqual({ rows: [], total: null, nextCursor: null });
  });
});
