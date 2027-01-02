// @vitest-environment jsdom
// REQ-UNIONGROUND-DELETE-ARCHIVES-REMAINING-PATHS-20261204 (#12411): an
// archived ballot or pulse draft is listed on the phone's Campaigns screen and
// can be restored as a draft. Restoring publishes and sends nothing.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchivedCampaignDraft, ArchivedCampaignDraftPage } from '../services/campaignRegistry';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { resolveTheme } from '../theme/tokens';

const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  load: vi.fn<() => Promise<ArchivedCampaignDraftPage>>(),
  restore: vi.fn<(writer: unknown, draft: Pick<ArchivedCampaignDraft, 'kind' | 'id'>) => Promise<void>>(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../state/AppProvider', () => ({
  useApp: () => ({ mode: 'authenticated', session: { user: { id: 'staff-a' }, access_token: 'fixture' }, memberLanguage: port.language }),
}));
vi.mock('../services/campaignRegistry', () => ({ ARCHIVED_CAMPAIGN_DRAFTS_SHOWN: 50, loadArchivedCampaignDrafts: port.load, restoreCampaignDraft: port.restore }));
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({ viewerZone: 'Asia/Tokyo' }) }));
vi.mock('../lib/useBusinessWriter', () => ({ useBusinessWriter: () => ({ fixture: 'writer' }) }));

import { ArchivedCampaignDraftsCard } from './ArchivedCampaignDraftsCard';

const pulse: ArchivedCampaignDraft = {
  kind: 'pulse', id: 'pulse-draft', title: 'Overtime list poll', titleEs: 'Encuesta de horas extra',
  archivedAt: '2026-12-05T20:00:00.000Z', optionCount: 2,
};

let screen: Rendered | undefined;
beforeEach(() => { vi.resetAllMocks(); port.language = 'en'; });
afterEach(async () => { await screen?.unmount(); screen = undefined; });
const text = () => screen?.container.textContent ?? '';

describe('archived campaign drafts on the phone', () => {
  it('reads the list only when opened, then restores a draft and refreshes the campaign list', async () => {
    port.load.mockResolvedValue({ items: [pulse], more: false });
    port.restore.mockResolvedValue();
    const onRestored = vi.fn();
    screen = await render(createElement(ArchivedCampaignDraftsCard, { onRestored }));
    expect(text()).toContain('Nothing is published or sent.');
    expect(port.load).not.toHaveBeenCalled();
    await press(getExposed(screen.container, 'Show archived drafts'));
    expect(port.load).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Overtime list poll · Pulse');
    // On the reader's group clock, where it is already the next day (#9446).
    expect(text()).toContain('Archived Dec 6, 2026, 5:00 AM GMT+9 · 2 options');
    await press(getExposed(screen.container, 'Restore draft Overtime list poll'));
    expect(port.restore).toHaveBeenCalledWith(expect.anything(), pulse);
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Draft restored. It is back in the list as a draft.');
    expect(text()).not.toContain('Overtime list poll · Pulse');
  });

  it('reads in Spanish and says why a list or a restore failed', async () => {
    port.language = 'es';
    port.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ items: [pulse], more: false });
    port.restore.mockRejectedValue(new Error('campaign not found'));
    const onRestored = vi.fn();
    screen = await render(createElement(ArchivedCampaignDraftsCard, { onRestored }));
    expect(text()).toContain('Borradores archivados');
    await press(getExposed(screen.container, 'Mostrar borradores archivados'));
    expect(text()).toContain('No se cargaron los borradores archivados.');
    await press(getExposed(screen.container, 'Reintentar'));
    expect(text()).toContain('Encuesta de horas extra · Pulso');
    await press(getExposed(screen.container, 'Restaurar el borrador Encuesta de horas extra'));
    expect(onRestored).not.toHaveBeenCalled();
    expect(text()).toContain('No se pudo restaurar ese borrador.');
    expect(text()).toContain('Encuesta de horas extra');
    await press(getExposed(screen.container, 'Ocultar borradores archivados'));
    expect(text()).not.toContain('Encuesta de horas extra');
  });

  it('says when there are no archived drafts', async () => {
    port.load.mockResolvedValue({ items: [], more: false });
    screen = await render(createElement(ArchivedCampaignDraftsCard, { onRestored: vi.fn() }));
    await press(getExposed(screen.container, 'Show archived drafts'));
    expect(text()).toContain('No archived drafts.');
  });

  // Ledger 1162: the newest 50 are shown and the card says when older ones
  // exist; a restore then reads again so the next one appears, and a new
  // refreshKey (a draft archived above) reads an open list again.
  // #12652: a failed read after a successful restore keeps the list
  // shown, with no load error beside "Draft restored".
  // Ledger 1168: a restore that empties the shown list, then a failed re-read,
  // says the list didn't load (with Try again), never "Showing the 0".
  it('says the list didn’t load when a restore empties it and the re-read fails', async () => {
    port.load.mockResolvedValueOnce({ items: [pulse], more: true }).mockRejectedValueOnce(new Error('offline'));
    port.restore.mockResolvedValue();
    screen = await render(createElement(ArchivedCampaignDraftsCard, { onRestored: vi.fn() }));
    await press(getExposed(screen.container, 'Show archived drafts'));
    await press(getExposed(screen.container, 'Restore draft Overtime list poll'));
    expect(text()).toContain('Archived drafts didn’t load.');
    expect(getExposed(screen.container, 'Try again')).toBeTruthy();
    expect(text()).not.toContain('most recently archived drafts');
    expect(text()).not.toContain('No archived drafts.');
  });

  it('keeps the shown list when the read after a restore fails', async () => {
    const older = { ...pulse, id: 'older', title: 'Older poll' };
    port.load.mockResolvedValueOnce({ items: [pulse, older], more: true }).mockRejectedValueOnce(new Error('offline'));
    port.restore.mockResolvedValue();
    screen = await render(createElement(ArchivedCampaignDraftsCard, { onRestored: vi.fn() }));
    await press(getExposed(screen.container, 'Show archived drafts'));
    await press(getExposed(screen.container, 'Restore draft Overtime list poll'));
    expect(port.load).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Draft restored. It is back in the list as a draft.');
    expect(text()).toContain('Older poll · Pulse');
    expect(text()).not.toContain('didn’t load');
  });

  it('says when older archived drafts are not shown, and reads again after a restore or an archive', async () => {
    const older = { ...pulse, id: 'older', title: 'Older poll' };
    port.load.mockResolvedValueOnce({ items: [pulse], more: true }).mockResolvedValueOnce({ items: [older], more: false }).mockResolvedValue({ items: [older, pulse], more: false });
    port.restore.mockResolvedValue();
    screen = await render(createElement(ArchivedCampaignDraftsCard, { onRestored: vi.fn(), refreshKey: 0 }));
    await screen.rerender(createElement(ArchivedCampaignDraftsCard, { onRestored: vi.fn(), refreshKey: 1 }));
    expect(port.load).not.toHaveBeenCalled();
    await press(getExposed(screen.container, 'Show archived drafts'));
    expect(text()).toContain('Showing the 1 most recently archived drafts. Restore some to see older ones.');
    await press(getExposed(screen.container, 'Restore draft Overtime list poll'));
    expect(port.load).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Older poll · Pulse');
    expect(text()).not.toContain('most recently archived drafts');
    await screen.rerender(createElement(ArchivedCampaignDraftsCard, { onRestored: vi.fn(), refreshKey: 2 }));
    expect(port.load).toHaveBeenCalledTimes(3);
    expect(text()).toContain('Overtime list poll · Pulse');
  });
});
