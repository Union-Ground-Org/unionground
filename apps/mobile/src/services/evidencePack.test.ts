import type { Session } from '@supabase/supabase-js';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shareEvidencePack } from './evidencePack';
import type { EvidenceLogEntry } from './payProofLog';
import type { MobileSessionWriter } from './supabase';

const state = vi.hoisted(() => ({
  write: vi.fn(), share: vi.fn(), cleanup: vi.fn(), unregister: vi.fn(), file: vi.fn(),
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: state.share }));
vi.mock('./attachments', () => ({
  createCasePacketCacheFile: async () => ({ file: { uri: 'file:///cache/pruebas.zip', write: state.write }, cleanup: state.cleanup }),
  registerProtectedExportCleanup: () => state.unregister,
}));
vi.mock('./payProofLog', () => ({ readMobileEvidenceLogFile: state.file }));

const entry = {
  id: 'e1', userId: 'member', organizationId: 'org', entryKind: 'other', title: 'Registro',
  recordedAt: '2026-12-20T11:00:00Z', timeZone: 'UTC',
  files: [{ id: 'f1', sizeBytes: 2, filename: 'proof.png' }],
} as EvidenceLogEntry;
const rpc = vi.fn(async () => ({ data: {
  maker: 'Test worker', organization: 'Test Org', generatedAt: entry.recordedAt, timeZone: 'UTC', entries: [entry],
} }));
const login = 'f0ecb0be-42c9-43ed-93aa-b0100fc16243';
const session = (id: string) => ({
  user: { id: 'member' }, access_token: `test.${btoa(JSON.stringify({ session_id: id }))}.test`,
});
const getSession = vi.fn(async () => session(login) as Session);
const writer: MobileSessionWriter = {
  userId: 'member',
  session: getSession,
  client: async () => Object.assign({} as Awaited<ReturnType<MobileSessionWriter['client']>>, { rpc }),
  check: async () => 'current',
  isCurrent: async () => true,
  acknowledged: async value => ({ acknowledged: true, value, continuationCurrent: true }),
};

describe('private evidence sharing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.file.mockImplementation(async () => Uint8Array.of(4, 2).buffer);
  });
  it('shares one audited archive and clears the protected copy on dismissal', async () => {
    let saved: Uint8Array | undefined;
    state.write.mockImplementationOnce((bytes: Uint8Array) => { saved = bytes.slice(); });
    await shareEvidencePack([entry], writer, 'es', new AbortController().signal);
    expect(rpc).toHaveBeenCalledWith('export_my_evidence_pack', { p_entry_ids: ['e1'], p_file_ids: ['f1'] });
    expect(Object.keys(unzipSync(saved!))).toEqual(['files/001.png', 'cronologia.pdf']);
    expect(state.share).toHaveBeenCalledWith('file:///cache/pruebas.zip', expect.objectContaining({ mimeType: 'application/zip' }));
    expect(state.cleanup).toHaveBeenCalledTimes(1);
    expect(state.unregister).toHaveBeenCalledTimes(1);
  });
  it('stops even a replacement login for the same worker before opening the share sheet', async () => {
    state.write.mockImplementationOnce(() => { getSession.mockResolvedValueOnce(session('ae559f80-0c30-4627-8fe2-379e06e64726') as Session); });
    await expect(shareEvidencePack([entry], writer, 'en', new AbortController().signal)).rejects.toMatchObject({ reason: 'access' });
    expect(state.share).not.toHaveBeenCalled();
    expect(state.cleanup).toHaveBeenCalledTimes(1);
  });
});
