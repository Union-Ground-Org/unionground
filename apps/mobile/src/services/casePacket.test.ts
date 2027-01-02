import type { Session } from '@supabase/supabase-js';
import { strFromU8, unzipSync } from 'fflate';
import { TextDecoder } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberCaseDetail } from '../models/member';
import { beginResumeDraftChapterSwitch, syncResumeDraftContext } from '../lib/resumeDraftHolder';
import type { AuthorizedAttachment, readAuthorizedCaseAttachmentBytes } from './attachments';
import type { loadMemberCaseExportTimeline } from './supabase';
import { CASE_PACKET_LIMIT_MIB, casePacketTransport, shareMemberCasePacket } from './casePacket';

const ops = vi.hoisted(() => ({
  available: vi.fn<() => Promise<boolean>>(),
  share: vi.fn<(uri: string) => Promise<void>>(),
  readSession: vi.fn<() => Promise<Session>>(),
  createClient: vi.fn(),
  list: vi.fn<() => Promise<AuthorizedAttachment[]>>(),
  download: vi.fn<typeof readAuthorizedCaseAttachmentBytes>(),
  timeline: vi.fn<typeof loadMemberCaseExportTimeline>(),
  dispatch: vi.fn<() => Promise<ArrayBuffer>>(),
  createCache: vi.fn(),
  write: vi.fn<(bytes: Uint8Array) => void>(),
  cleanup: vi.fn<() => Promise<void>>(),
  register: vi.fn<(cleanup: () => Promise<void>) => () => void>(),
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: ops.available, shareAsync: ops.share }));
vi.mock('./attachments', () => ({
  listAuthorizedAttachments: ops.list, readAuthorizedCaseAttachmentBytes: ops.download,
  createCasePacketCacheFile: ops.createCache, registerProtectedExportCleanup: ops.register,
}));
vi.mock('./supabase', () => ({ createCapturedSessionRpcClient: ops.createClient, loadMemberCaseExportTimeline: ops.timeline }));
vi.mock('./privateFileAccess', () => ({ privateFileApiOrigin: () => 'https://app.unionground.example' }));
vi.mock('../lib/config', () => ({ mobileConfig: { backendConfigured: false } }));

const uri = 'file:///private/cache/packet/case-packet.zip';
const sid = '98ac718e-7330-4d03-b607-4ba37eebcbff';
const otherSid = 'd64b5c33-2c22-48d6-a73a-96f9688c5018';
const caseID = '88af8e87-de09-4536-a976-ad1b5abc04a3';
const actorID = 'member-a';
const stamp = '2026-08-01T02:30:00Z';
const scope = { actorID, sessionID: sid, organizationID: 'org-a', chapterID: 'chapter-a', caseID, practice: false };
const file: AuthorizedAttachment = {
  id: 'doc-a', targetID: caseID, bucketID: 'case-files', objectName: 'private-object', filename: '../Turno á.pdf',
  sizeBytes: 3, mimeType: 'application/pdf', createdAt: stamp,
};
const detail: MemberCaseDetail = {
  item: { id: caseID, ownerID: actorID, reference: 'GR-123', title: 'Cambio de turno', caseType: 'Scheduling',
    deadline: '2026-08-20', timeZone: 'America/Denver', status: 'active', step: 'intake', updatedAt: stamp },
  packetDetails: { articles: 'Artículo 9', description: 'Cambiaron el turno.', filingStatus: 'filed',
    incidentDate: '2026-02-31', remedySought: 'Restaurar el turno.', stewardName: 'Pilar Reyes', coordinatorName: null },
  updates: [{ id: 'private-note-id', caseID, body: 'Avisé al supervisor.', createdAt: stamp, occurredOn: '2026-08-01' }],
  stepLabels: new Map([['intake', 'Revisión inicial']]),
};
function session(id: string | null, person = actorID): Session {
  const claims = Buffer.from(JSON.stringify({ session_id: id })).toString('base64url');
  return { user: { id: person }, access_token: `e30.${claims}.test`, refresh_token: 'test' } as Session;
}
const caseRead = vi.fn<() => Promise<{ data: unknown; error: unknown; status: number }>>();
const membership = { data: [{ chapterId: scope.chapterID, organizationId: scope.organizationID, selected: true }], error: null, status: 200 };
const chapterRead = vi.fn<typeof caseRead>();
let saved: Uint8Array | undefined;
let cleanup: (() => Promise<void>) | undefined;

function request(overrides: Partial<Parameters<typeof shareMemberCasePacket>[0]> = {}) {
  return shareMemberCasePacket({
    scope, detail, language: 'es', timeZone: 'America/Los_Angeles', typeLabel: () => 'Horarios',
    writer: {
      userId: actorID, session: ops.readSession, check: async () => 'unavailable',
      client: async () => { throw new Error('Use the proved client'); },
      isCurrent: async () => true, acknowledged: async value => ({ acknowledged: true, value, continuationCurrent: true }),
    },
    current: () => true, signal: new AbortController().signal, dialogTitle: 'Exportar expediente del asunto', ...overrides,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  saved = undefined;
  cleanup = undefined;
  ops.available.mockResolvedValue(true);
  ops.share.mockResolvedValue();
  ops.readSession.mockResolvedValue(session(sid));
  caseRead.mockResolvedValue({ data: { id: caseID }, error: null, status: 200 });
  chapterRead.mockResolvedValue(membership);
  ops.createClient.mockReturnValue({
    from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: caseRead }),
    rpc: chapterRead,
  });
  ops.list.mockResolvedValue([file]);
  ops.timeline.mockResolvedValue([{ body: 'Avisé al supervisor.', created_at: stamp, occurred_on: '2026-08-01' }]);
  ops.dispatch.mockImplementation(async () => Uint8Array.of(3, 2, 1).buffer);
  ops.download.mockImplementation(async (_id, writer, _signal, guard) => {
    await writer!.session();
    guard!.assertCurrent();
    return ops.dispatch();
  });
  ops.write.mockImplementation(bytes => { saved = bytes.slice(); });
  ops.cleanup.mockImplementation(async () => { saved = undefined; });
  ops.createCache.mockResolvedValue({ file: { uri, write: ops.write }, cleanup: ops.cleanup });
  ops.register.mockImplementation(cancel => {
    cleanup = cancel;
    return () => { cleanup = undefined; };
  });
});
afterEach(() => { syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null }); });

describe('issue packet archive', () => {
  it('shares a PDF, JSON and each numbered document; the index matches and the cache is purged', async () => {
    const second = { ...file, id: 'doc-b' };
    const long = { ...file, id: 'doc-c', filename: `${'x'.repeat(140)}.pdf` };
    ops.list.mockResolvedValue([file, second, long]);
    ops.share.mockImplementationOnce(async () => {
      const zip = unzipSync(saved!);
      expect(Object.keys(zip)).toEqual([
        'case-summary.json', 'case-packet.pdf', 'documents/01-Turno-a.pdf', 'documents/02-Turno-a.pdf',
        `documents/03-${'x'.repeat(140)}.pdf`,
      ]);
      expect(zip['documents/02-Turno-a.pdf']).toEqual(Uint8Array.of(3, 2, 1));
      const pdf = new TextDecoder('windows-1252').decode(zip['case-packet.pdf']);
      for (const text of ['%PDF-', 'Expediente del asunto', 'Índice de documentos adjuntos', 'Cronología', 'Fecha de la nota',
        'Fecha no disponible', 'PDT', 'America/Denver', 'documents/02-Turno-a.pdf', 'Cambiaron el turno.']) {
        expect(pdf).toContain(text);
      }
      // This edition runs no contract procedure, so the packet names no step.
      expect(pdf).not.toContain('Revisión inicial');
      expect(pdf).not.toMatch(/Feb 31|31 feb|private-object|private-note-id|88af8e87/);
      const json = strFromU8(zip['case-summary.json']!);
      const summary: unknown = JSON.parse(json);
      expect(summary).toMatchObject({ reference: 'GR-123', step: 'intake', articles: 'Artículo 9',
        documents: [{ filename: file.filename }, { filename: file.filename }, { filename: long.filename }] });
      expect(json).not.toContain(caseID);
      expect(json).not.toContain('private-object');
    });
    expect(await request()).toBe('closed');
    expect(ops.share).toHaveBeenCalledWith(uri, expect.objectContaining({ mimeType: 'application/zip' }));
    expect(ops.download.mock.calls.map(([id]) => id)).toEqual(['doc-a', 'doc-b', 'doc-c']);
    expect(caseRead).toHaveBeenCalledTimes(5);
    expect(saved).toBeUndefined();
    expect(ops.cleanup).toHaveBeenCalledOnce();
  });

  it('keeps the recorded step key in the data only and uses UTC for an unknown clock', async () => {
    ops.share.mockImplementationOnce(async () => {
      const zip = unzipSync(saved!);
      const pdf = new TextDecoder('windows-1252').decode(zip['case-packet.pdf']);
      expect(pdf).toContain('Note date');
      expect(pdf).toContain('UTC');
      expect(pdf).not.toContain('Current step:');
      const summary: unknown = JSON.parse(strFromU8(zip['case-summary.json']!));
      expect(summary).toHaveProperty('step', 'intake');
    });
    expect(await request({ detail: { ...detail, procedureFailed: true }, timeZone: null, language: 'en' })).toBe('closed');
  });

  async function packetPdf(overrides: Parameters<typeof request>[0]) {
    let pdf = '';
    ops.share.mockImplementationOnce(async () => {
      pdf = new TextDecoder('windows-1252').decode(unzipSync(saved!)['case-packet.pdf']);
    });
    expect(await request(overrides)).toBe('closed');
    return pdf;
  }

  // Steps are not part of this edition: the printed copy names none, on the website or here.
  it.each<['en' | 'es', 'active' | 'resolved']>([['en', 'active'], ['es', 'active'], ['en', 'resolved'], ['es', 'resolved']])('prints no step in %s for an issue that is %s', async (language, status) => {
    const stepped: MemberCaseDetail = { ...detail, item: { ...detail.item, status, step: 'intake' }, stepLabels: new Map([['intake', 'Supervisor meeting']]),
      transitions: [{ id: 'move-a', from_step: 'intake', to_step: 'step_1', outcome: 'The employer said no.', created_at: '2026-08-02T17:00:00Z' }] };
    expect(await packetPdf({ detail: stepped, language })).not.toMatch(/Current step|Paso actual|Step when|Paso al|Step history|Historial de pasos|Supervisor meeting|step_1|move-a|The employer said no/);
  });

  it.each<['en' | 'es', string]>([['en', 'Campaign lead'], ['es', 'Líder de campaña']])(
    'names the campaign lead role as the %s apps do', async (language, role) => {
      const named = { ...detail, packetDetails: { ...detail.packetDetails!, coordinatorName: 'Ana Ruiz' } };
      expect(await packetPdf({ detail: named, language })).toContain(`${role}: Ana Ruiz`);
    },
  );

  it('prints the outcome and whose copy it is', async () => {
    const closed: MemberCaseDetail = {
      ...detail, item: { ...detail.item, status: 'resolved' },
      outcome: { outcome: 'denied', summary: 'La gerencia negó el asunto.', recorded_at: stamp, updated_at: stamp },
    };
    const pdf = await packetPdf({ detail: closed, madeBy: 'Marcus Greene' });
    for (const line of ['Hecho por: Marcus Greene', 'Denegado', 'La gerencia negó el asunto.']) expect(pdf).toContain(line);
  });

  it('refuses an oversized packet before reading documents', async () => {
    ops.list.mockResolvedValue([{ ...file, sizeBytes: CASE_PACKET_LIMIT_MIB * 1024 * 1024 + 1 }]);
    expect(await request()).toBe('size');
    expect(ops.download).not.toHaveBeenCalled();
    expect(ops.createCache).not.toHaveBeenCalled();
  });

  it.each(['unreadable', 'incomplete'])('refuses the whole packet when a document is %s', async failure => {
    ops.list.mockResolvedValue([file, { ...file, id: 'doc-b' }]);
    ops.dispatch.mockResolvedValueOnce(Uint8Array.of(3, 2, 1).buffer);
    if (failure === 'unreadable') ops.dispatch.mockRejectedValueOnce(new Error('Cannot read file'));
    else ops.dispatch.mockResolvedValueOnce(Uint8Array.of(3).buffer);
    expect(await request()).toBe('attachments');
    expect(ops.share).not.toHaveBeenCalled();
    expect(ops.createCache).not.toHaveBeenCalled();
  });

  it('refuses to share when the timeline reader cannot verify completeness', async () => {
    ops.timeline.mockRejectedValueOnce(new Error('The complete issue timeline could not be read.'));
    expect(await request()).toBe('timeline');
    expect(ops.download).not.toHaveBeenCalled();
    expect(ops.write).not.toHaveBeenCalled();
    expect(ops.share).not.toHaveBeenCalled();
  });
});

describe('issue packet access and temporary data', () => {
  it.each(['session', 'actor', 'chapter', 'organization', 'case'] as const)(
    'stops before attachment download when the %s changed',
    async boundary => {
      const afterList = () => {
        if (boundary === 'session') ops.readSession.mockResolvedValue(session(otherSid));
        if (boundary === 'actor') ops.readSession.mockResolvedValue(session(sid, 'other'));
        if (boundary === 'chapter' || boundary === 'organization') {
          chapterRead.mockResolvedValue({ ...membership, data: [{ ...membership.data[0],
            ...(boundary === 'chapter' ? { chapterId: 'other' } : { organizationId: 'other' }) }] });
        }
        if (boundary === 'case') caseRead.mockResolvedValue({ data: null, error: null, status: 200 });
      };
      ops.list.mockImplementationOnce(async () => { afterList(); return [file]; });
      expect(await request()).toBe('changed');
      expect(ops.dispatch).not.toHaveBeenCalled();
      expect(ops.share).not.toHaveBeenCalled();
    },
  );

  it.each(['login replaced', 'claim missing', 'login unreadable', 'campaign changed elsewhere'])(
    'refuses a second chunk if the %s after dispatching the first', async change => {
      ops.download.mockImplementationOnce(async (_id, writer, _signal, guard) => {
        await writer!.session();
        guard!.assertCurrent();
        await ops.dispatch();
        if (change === 'login replaced') ops.readSession.mockResolvedValue(session(otherSid));
        if (change === 'claim missing') ops.readSession.mockResolvedValue(session(null));
        if (change === 'login unreadable') ops.readSession.mockRejectedValue(new Error('Session unavailable'));
        if (change === 'campaign changed elsewhere') chapterRead.mockResolvedValue({ ...membership, data: [] });
        await writer!.session();
        guard!.assertCurrent();
        return ops.dispatch();
      });
      expect(await request()).toBe(['claim missing', 'login unreadable'].includes(change) ? 'verify' : 'changed');
      expect(ops.dispatch).toHaveBeenCalledOnce();
      expect(ops.share).not.toHaveBeenCalled();
    },
  );

  it('reads the persisted login before the final issue and membership proof and shares immediately after it', async () => {
    const events: string[] = [];
    ops.write.mockImplementationOnce(() => {
      ops.readSession.mockImplementation(async () => {
        events.push('session');
        return session(sid);
      });
      caseRead.mockImplementation(async () => {
        events.push('case');
        return { data: { id: caseID }, error: null, status: 200 };
      });
      chapterRead.mockImplementation(async () => { events.push('membership'); return membership; });
    });
    ops.share.mockImplementationOnce(async () => { events.push('share'); });
    expect(await request()).toBe('closed');
    expect(events).toEqual(['session', 'case', 'membership', 'share']);
    expect(ops.cleanup).toHaveBeenCalledOnce();
  });

  it.each(['session', 'chapter', 'case', 'transient'] as const)(
    'rechecks %s after writing the ZIP and deletes it without sharing on refusal',
    async boundary => {
      ops.write.mockImplementationOnce(bytes => {
        saved = bytes.slice();
        if (boundary === 'session') ops.readSession.mockResolvedValue(session(otherSid));
        if (boundary === 'chapter') chapterRead.mockResolvedValue({ ...membership, data: [] });
        if (boundary === 'case') caseRead.mockResolvedValue({ data: null, error: null, status: 200 });
        if (boundary === 'transient') chapterRead.mockRejectedValueOnce(new Error('Connection lost'));
      });
      expect(await request()).toBe(boundary === 'transient' ? 'verify' : 'changed');
      expect(ops.share).not.toHaveBeenCalled();
      expect(saved).toBeUndefined();
      expect(ops.cleanup).toHaveBeenCalledOnce();
      if (boundary === 'transient') expect(await request()).toBe('closed');
    },
  );

  it('requires a readable login claim before the first issue read', async () => {
    ops.readSession.mockResolvedValue(session(null));
    expect(await request()).toBe('verify');
    expect(caseRead).not.toHaveBeenCalled();
    expect(await request({ scope: { ...scope, sessionID: null } })).toBe('verify');
    expect(ops.readSession).toHaveBeenCalledOnce();
  });

  it('honors the login campaign hold before reading the issue', async () => {
    syncResumeDraftContext({ mode: 'authenticated', organizationID: scope.organizationID, session: session(sid), sessionID: sid });
    const endHold = beginResumeDraftChapterSwitch(actorID, sid);
    try {
      expect(await request()).toBe('changed');
      expect(ops.readSession).not.toHaveBeenCalled();
    } finally { endHold(); }
  });

  it('does not read live data in practice or when the share sheet is unavailable', async () => {
    expect(await request({ scope: { ...scope, practice: true } })).toBe('practice');
    expect(ops.available).not.toHaveBeenCalled();
    expect(ops.readSession).not.toHaveBeenCalled();
    expect(ops.createClient).not.toHaveBeenCalled();
    ops.available.mockResolvedValueOnce(false);
    expect(await request()).toBe('unavailable');
    expect(ops.readSession).not.toHaveBeenCalled();
    expect(ops.list).not.toHaveBeenCalled();
  });

  it('purges after a share failure', async () => {
    ops.share.mockRejectedValueOnce(new Error('The share provider failed'));
    expect(await request()).toBe('share');
    expect(saved).toBeUndefined();
    expect(ops.cleanup).toHaveBeenCalledOnce();
  });

  it.each<'navigation' | 'session end'>(['navigation', 'session end'])('purges immediately on %s while the OS sheet is open', async reason => {
    const controller = new AbortController();
    let closeSheet!: () => void;
    let openSheet!: () => void;
    const opened = new Promise<void>(resolve => { openSheet = resolve; });
    ops.share.mockImplementationOnce(() => new Promise(resolve => { closeSheet = resolve; }));
    const pending = request({ signal: controller.signal, onShareOpened: openSheet });
    await opened;
    expect(saved).toBeDefined();
    if (reason === 'navigation') controller.abort();
    else await cleanup?.();
    expect(saved).toBeUndefined();
    closeSheet();
    expect(await pending).toBe('cancelled');
    expect(ops.cleanup).toHaveBeenCalledOnce();
  });
});

// Record 15140: the packet's transport aborts its native request when either the
// export is cancelled or the session fetch's request bound passes its signal.
describe('issue packet transport', () => {
  const sent = () => {
    const seen: { signal?: AbortSignal | null } = {};
    const send = vi.fn<typeof fetch>(async (_input: RequestInfo | URL, init?: RequestInit) => { seen.signal = init?.signal; return new Response('{}'); });
    return { send, seen };
  };

  it.each<'operation' | 'bound'>(['operation', 'bound'])('aborts the native request when the %s signal aborts', async (which) => {
    const operation = new AbortController();
    const bound = new AbortController();
    let seen: AbortSignal | null | undefined;
    let answer!: (response: Response) => void;
    const send = vi.fn<typeof fetch>((_input: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.signal;
      return new Promise<Response>((resolve) => { answer = resolve; });
    });
    const pending = casePacketTransport(operation.signal, send)('https://backend.example.test/rest/v1/rpc/x', { method: 'POST', signal: bound.signal });
    await Promise.resolve();
    expect(seen?.aborted).toBe(false);
    (which === 'operation' ? operation : bound).abort();
    expect(seen?.aborted).toBe(true);
    answer(new Response('{}'));
    await pending;
  });

  // Record 15156: a settled request keeps no listener on the export's operation.
  it('stops following the operation signal once the request has settled', async () => {
    const operation = new AbortController();
    const bound = new AbortController();
    const { send, seen } = sent();
    await casePacketTransport(operation.signal, send)('https://backend.example.test/rest/v1/rpc/x', { method: 'POST', signal: bound.signal });
    operation.abort();
    expect(seen.signal?.aborted).toBe(false);
  });

  it('starts aborted when either signal already is, and uses the operation signal alone when none is passed', async () => {
    const operation = new AbortController();
    const bound = new AbortController();
    bound.abort();
    const { send, seen } = sent();
    await casePacketTransport(operation.signal, send)('https://backend.example.test/rest/v1/rpc/x', { signal: bound.signal });
    expect(seen.signal?.aborted).toBe(true);
    await casePacketTransport(operation.signal, send)('https://backend.example.test/rest/v1/rpc/x');
    expect(seen.signal).toBe(operation.signal);
  });
});
