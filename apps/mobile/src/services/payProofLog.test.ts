import { beforeEach, describe, expect, it, vi } from 'vitest';

// #15959: a file a member shared from their Pay and proof log is fetched for
// staff only once the opening stands in the member's access history.
const port = vi.hoisted(() => ({ rpc: vi.fn(), bytes: vi.fn() }));
vi.mock('./attachmentSession', () => ({ attachmentHttpClient: () => ({}), attachmentWriteClient: async () => ({ rpc: port.rpc }) }));
vi.mock('../../../../src/lib/sensitiveContentApi.js', () => ({
  downloadSensitiveEvidenceLogBytes: port.bytes, uploadSensitiveEvidenceLogFile: vi.fn(),
}));
vi.mock('./attachments', () => ({ cleanupAttachmentCandidate: vi.fn(), cleanupLocalURI: vi.fn(), createOpaqueAttachmentCacheFile: vi.fn() }));
vi.mock('./privateFileAccess', () => ({ PrivateFileError: class extends Error {}, requestPrivateFileInspection: vi.fn() }));
vi.mock('./supabase', () => ({ getSupabaseClient: vi.fn() }));
vi.mock('../lib/coveredShares', () => ({ captureShare: vi.fn(), assertStillOpening: vi.fn() }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: 'https://portal.example.invalid' } }));

import { stubSessionWriter } from '../testing/stubSessionWriter';
import { openSharedMobileEvidenceLogFile, type EvidenceLogFile } from './payProofLog';

const writer = stubSessionWriter(() => ({ rpc: port.rpc }), 'steward-1');
const file: EvidenceLogFile = { id: 'file-1', entryId: 'entry-1', filename: 'stub.pdf', mimeType: 'application/pdf', sizeBytes: 9, createdAt: '2026-12-28T15:20:00Z', confirmedAt: '2026-12-28T15:20:00Z' };
const open = (ownerID: string | null = 'member-1') => openSharedMobileEvidenceLogFile(writer, file, Object.assign(async () => undefined, { signal: new AbortController().signal }), ownerID);

describe('a shared Pay and proof file', () => {
  beforeEach(() => { port.rpc.mockReset(); port.bytes.mockReset(); port.bytes.mockRejectedValue(new Error('bytes asked for')); });

  it('is fetched after its entry', async () => {
    port.rpc.mockResolvedValue({ data: { ok: true, recorded: true }, error: null });
    await expect(open()).rejects.toThrow('bytes asked for');
    expect(port.rpc).toHaveBeenCalledWith('record_member_file_opening', { p_kind: 'pay_proof_file', p_id: 'file-1' });
    expect(port.rpc.mock.invocationCallOrder[0]).toBeLessThan(port.bytes.mock.invocationCallOrder[0] ?? 0);
  });

  it('is fetched without a request when it is the reader’s own', async () => {
    await expect(open('steward-1')).rejects.toThrow('bytes asked for');
    expect(port.rpc).not.toHaveBeenCalled();
    port.rpc.mockResolvedValue({ data: { ok: true }, error: null });
    await expect(open(null)).rejects.toThrow('bytes asked for');
    expect(port.rpc).toHaveBeenCalledOnce();
  });

  it.each([['refused', '42501'], ['unionless', '55000'], ['unrecorded', '57014']])('is not fetched when the entry is %s', async (reason, code) => {
    port.rpc.mockResolvedValue({ data: null, error: { code, message: 'no' } });
    await expect(open()).rejects.toMatchObject({ reason });
    expect(port.bytes).not.toHaveBeenCalled();
  });
});
