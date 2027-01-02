import { describe, expect, it } from 'vitest';
import { partitionArchivedMessages } from '../src/features/messaging/messageArchive.js';

const row = (n, sender_kind = 'member', extra = {}) => ({
  id: String(n).padStart(3, '0'), sender_kind, body: `Message ${n}`,
  created_at: new Date(Date.UTC(2026, 11, 1, 12, n)).toISOString(), ...extra,
});
const desk = (messages, extra = {}) => partitionArchivedMessages(messages, {
  windowSize: 25, readerPerspective: 'steward', ...extra,
});

describe('owner page 6 item 8A: the steward archive', () => {
  it('archives an old steward reply even though the desk adapter supplies no member read receipt', () => {
    const messages = [row(1, 'steward'), ...Array.from({ length: 30 }, (_, i) => row(i + 2))];
    expect(desk(messages).archived.map(m => m.id)).toEqual(['001']);
  });

  it('keeps every member message after the last steward reply, including messages outside the newest 25', () => {
    const messages = Array.from({ length: 31 }, (_, i) => row(i + 1));
    expect(desk(messages).visible).toEqual(messages);
    expect(desk(messages).archived).toEqual([]);
  });

  it('uses the latest confirmed reply, independent of input order; a pending reply does not answer', () => {
    const messages = Array.from({ length: 35 }, (_, i) => row(i + 1));
    messages[4] = row(5, 'steward');
    const waiting = desk([...messages].reverse());
    expect(waiting.archived.map(m => m.id)).toEqual(['001', '002', '003', '004', '005']);
    expect(desk([...messages, row(36, 'steward', { pending: true })]).archived).toEqual(waiting.archived);
    expect(desk([...messages, row(36, 'steward')]).archived.map(m => m.id))
      .toEqual(Array.from({ length: 11 }, (_, i) => String(i + 1).padStart(3, '0')));
  });

  it('retains saved, reminded, linked and explicitly restored replies', () => {
    const messages = Array.from({ length: 35 }, (_, i) => row(i + 1, 'steward'));
    messages[0].saved = true;
    messages[1].reminder = { id: 'r' };
    expect(desk(messages, { focusMessageId: '003', states: { '004': 'restored' } }).archived.map(m => m.id))
      .toEqual(['005', '006', '007', '008', '009', '010']);
  });

  it('keeps the member Messages rule and an unavailable window unchanged', () => {
    const messages = [row(1, 'steward'), ...Array.from({ length: 30 }, (_, i) => row(i + 2))];
    expect(partitionArchivedMessages(messages, { windowSize: 25 }).visible).toContain(messages[0]);
    expect(desk(messages, { windowSize: null })).toEqual({ visible: messages, archived: [] });
  });
});
