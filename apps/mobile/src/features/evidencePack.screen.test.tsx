// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { READ_DEADLINE_MS } from '../lib/readDeadline';
import type * as payProofLog from '../services/payProofLog';
import { getExposed, press, render, setPlatform, type Rendered } from '../testing/reactNativeStandIn';
import { PayAndProofLogSection } from './PayAndProofLog';

const state = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', rpc: vi.fn(), write: vi.fn(), share: vi.fn(),
  buffers: [] as Uint8Array[],
}));
vi.mock('expo-crypto', async () => ({ randomUUID: (await import('node:crypto')).randomUUID }));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/BottomSheet', () => ({
  BottomSheet: ({ open, children, onClose }: { open: boolean; children: ReactNode; onClose: () => void }) =>
    open ? h('div', null, h('button', { onClick: onClose }, 'Close'), children) : null,
}));
vi.mock('../components/StatusPill', () => ({ StatusPill: () => null }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: state.language }) }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated', session: { user: { id: 'u1' } }, organizationID: 'o1' }) }));
vi.mock('../services/organizationCaseTypes', () => ({ useOrganizationCaseTypes: () => null }));
vi.mock('../services/memberSwitches', () => ({ useMemberOrganizationSwitchRead: (key: string) =>
  key === 'features.rights.pay_and_proof_log' || key === 'features.rights.evidence_pack' }));
vi.mock('../lib/config', () => ({ mobileConfig: { portalBaseUrl: '' } }));
vi.mock('../services/supabase', () => ({}));
vi.mock('../lib/useBusinessWriter', () => ({
  useBusinessWriter: () => ({
    userId: 'member', client: async () => ({ rpc: state.rpc }),
    session: async () => ({
      user: { id: 'member' },
      access_token: `test.${btoa(JSON.stringify({ session_id: 'f0ecb0be-42c9-43ed-93aa-b0100fc16243' }))}.test`,
    }),
  }),
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: state.share }));
vi.mock('../services/attachments', () => ({
  createCasePacketCacheFile: async () => ({
    file: { uri: 'file:///cache/test.zip', write: state.write }, cleanup: vi.fn(),
  }),
  registerProtectedExportCleanup: () => vi.fn(),
}));
vi.mock('../services/payProofLog', async importOriginal => {
  const real = await importOriginal<typeof payProofLog>();
  return {
    loadMobileEvidenceLog: async () => ({
      enabled: true, cases: [], timeZone: 'UTC', entries: [entry, { ...entry, id: 'other', title: 'Other', files: [] }],
    }),
    readMobileEvidenceLogFile: async (...args: Parameters<typeof real.readMobileEvidenceLogFile>) => {
      const bytes = await real.readMobileEvidenceLogFile(...args);
      state.buffers.push(new Uint8Array(bytes));
      return bytes;
    },
  };
});

const entry = {
  id: 'e1', userId: 'member', organizationId: 'org', entryKind: 'other', title: 'Proof',
  recordedAt: '2026-12-20T11:00:00Z', timeZone: 'UTC',
  files: ['a', 'b'].map(id => ({ id, sizeBytes: 2, filename: `${id}.png` })),
};

let screen: Rendered | undefined;
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  setPlatform('ios');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  state.buffers = [];
});

describe.each(['ios', 'android'] as const)('Evidence pack on %s', platform => {
  it.each(['en', 'es'] as const)('cancels a stalled second body on close and timeout, then retries in %s', async language => {
    setPlatform(platform);
    state.language = language;
    const es = language === 'es';
    const send = es ? 'Guardar o compartir ZIP' : 'Save or share ZIP';
    const requests: (AbortSignal | null | undefined)[] = [];
    const stalled: ((bytes: ArrayBuffer) => void)[] = [];
    const complete = Uint8Array.of(4, 2);
    const transport = vi.fn<typeof fetch>(async (_input, init) => {
      requests.push(init?.signal);
      const attempt = requests.length;
      return {
        ok: true,
        headers: new Headers({ 'X-Sensitive-Total-Bytes': '2', 'X-Sensitive-Data-Version': '1' }),
        arrayBuffer: async () => attempt === 2 || attempt === 4
          ? new Promise<ArrayBuffer>(resolve => stalled.push(resolve))
          : complete.slice().buffer,
      } as Response;
    });
    vi.stubGlobal('fetch', transport);
    state.rpc.mockResolvedValue({ data: {
      maker: 'Test', organization: 'Org', generatedAt: entry.recordedAt, timeZone: 'UTC', entries: [entry],
    } });
    let saved: Uint8Array | undefined;
    state.write.mockImplementation((bytes: Uint8Array) => { saved = bytes.slice(); });
    // On a cold load, dynamicImportSettled can return before the mock's importOriginal resolves.
    await import('../services/payProofLog');
    screen = await render(h(PayAndProofLogSection));
    const tap = (name: string | RegExp) => press(getExposed(screen!.container, name));
    const start = async () => {
      await tap(es ? 'Abrir registro de pago y pruebas' : 'Open Pay and proof log');
      await act(async () => { await vi.dynamicImportSettled(); });
      await tap(es ? 'Paquete de pruebas' : 'Evidence pack');
      await tap(/^Proof ·/);
      await tap(send);
      await act(async () => { await vi.dynamicImportSettled(); });
    };
    await start();
    expect(stalled).toHaveLength(1);
    expect(state.buffers[0]).toEqual(complete);
    await tap('Close');
    expect(requests[1]?.aborted).toBe(true);
    expect(state.buffers[0]).toEqual(new Uint8Array(2));

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await start();
    expect(stalled).toHaveLength(2);
    expect(state.buffers[1]).toEqual(complete);
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS); });
    expect(requests[3]?.aborted).toBe(true);
    expect(state.buffers[1]).toEqual(new Uint8Array(2));
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.write).not.toHaveBeenCalled();
    expect(state.share).not.toHaveBeenCalled();
    const message = es ? 'La descarga de un archivo tardó demasiado' : 'A file took too long to download';
    expect(screen.container.textContent).toContain(message);
    expect(screen.container.textContent).toContain(es ? 'Entradas elegidas: 1' : 'Selected entries: 1');

    vi.useRealTimers();
    await tap(send);
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(screen.container.textContent).not.toContain(message);
    expect(requests).toHaveLength(6);
    expect(state.rpc).toHaveBeenCalledWith('export_my_evidence_pack', { p_entry_ids: ['e1'], p_file_ids: ['a', 'b'] });
    const parts = unzipSync(saved!);
    expect(parts['files/001.png']).toEqual(complete);
    expect(parts['files/002.png']).toEqual(complete);
    await act(async () => { for (const resolve of stalled) resolve(complete.slice().buffer); });
    expect(state.buffers.every(bytes => bytes.every(byte => byte === 0))).toBe(true);
    expect(state.rpc).toHaveBeenCalledTimes(1);
    expect(state.write).toHaveBeenCalledTimes(1);
    expect(state.share).toHaveBeenCalledTimes(1);
  });
});
