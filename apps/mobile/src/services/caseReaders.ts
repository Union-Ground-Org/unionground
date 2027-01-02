// BUG-UNIONGROUND-CASE-THAT-NOBODY-CAN-OPEN-20261224: the website's two reads
// (src/lib/caseReaders.js). The database decides who can open a case; a read
// that failed is "unknown", never "somebody can".
import { readChapterReaderGaps, readMyCaseReaders } from '../../../../src/lib/caseReaders.js';
import { loadContactableOfficers } from '../lib/peerConversations';
import { withReadDeadline } from '../lib/readDeadline';
import { getSupabaseClient } from './supabase';

export type CaseReaderContact = { kind: 'steward' } | { kind: 'administrator' | 'organizationAdministrator'; person: { id: string; name: string } };
export type CaseReaders = { state: 'open' | 'nobody' | 'unknown'; contact: CaseReaderContact | null };
export type ChapterReaderGap = { chapterId: string; chapterName: string; reason: 'none' | 'two_step' | 'part' | 'single'; stewardReading: boolean };

const UNKNOWN: CaseReaders = { state: 'unknown', contact: null };

export async function loadMyCaseReaders(caseId: string | null): Promise<CaseReaders> {
  const client = getSupabaseClient();
  if (!client) return UNKNOWN;
  const officers = async () => ({
    people: (await loadContactableOfficers((name, args) => client.rpc(name, args))).map((officer) => ({ ...officer, canMessage: true })),
  });
  try {
    return await withReadDeadline(readMyCaseReaders(client, caseId, officers)) as CaseReaders;
  } catch {
    return UNKNOWN; // swallow-ok: the member reads that it could not be checked
  }
}

export async function loadChapterReaderGaps(): Promise<ChapterReaderGap[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    return await withReadDeadline(readChapterReaderGaps(client)) as ChapterReaderGap[] | null;
  } catch {
    return null; // swallow-ok: null is shown as "could not check"
  }
}
