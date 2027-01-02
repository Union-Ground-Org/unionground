// Each group's time zone on the phone (REQ-UNIONGROUND-TIME-ZONES-PER-GROUP-20261122,
// part 3b; docs/contracts/time-zones-per-group.md). The model is the web's
// (src/lib/groupTimeZoneModel.js): one read through get_group_time_zones, one
// setter through set_group_time_zone, the held answer while the switch is held.
import {
  HELD_GROUP_TIME_ZONES,
  normalizeGroupTimeZones,
  readGroupTimeZones as readSharedGroupTimeZones,
} from '../../../../src/lib/groupTimeZoneModel.js';
import { businessRpc } from './businessWriters';
import type { MobileSessionWriter } from './supabase';

export type GroupZoneOrganization = { timeZone: string; confirmed: boolean; confirmedAt: string | null; canChange: boolean };
export type GroupZoneChapter = { chapterId: string; name: string; ownTimeZone: string | null; timeZone: string | null; canChange: boolean };
export type GroupZoneUnit = { unitId: string; chapterId: string; name: string; ownTimeZone: string | null; timeZone: string | null };
export type GroupTimeZones =
  | { released: false }
  | { released: true; personTimeZone?: string | null; organization: GroupZoneOrganization; chapters: GroupZoneChapter[]; units: GroupZoneUnit[];
      memberClock?: { chapterId: string; timeZone: string } };
export type GroupZoneTarget = { chapterId?: string | null; unitId?: string | null; timeZone: string | null };

export const HELD_ZONES: GroupTimeZones = HELD_GROUP_TIME_ZONES as GroupTimeZones;

export function asGroupTimeZones(data: unknown): GroupTimeZones {
  const zones: GroupTimeZones = normalizeGroupTimeZones(data) as GroupTimeZones;
  return zones;
}

// Read through the signed-in person's own session, as the chapter screen's
// other reads are; the held answer on any failure, so a screen never waits.
export async function readGroupTimeZones(writer: MobileSessionWriter): Promise<GroupTimeZones> {
  return (await readGroupTimeZonesOutcome(writer)).zones;
}

// Ledger 1158: the same read, saying whether it answered, so a screen can tell
// the held answer apart from a read that failed (which also shows held).
export async function readGroupTimeZonesOutcome(writer: MobileSessionWriter): Promise<{ zones: GroupTimeZones; failed: boolean }> {
  // The shared reader answers held, with readFailed, for an error or an
  // unreadable payload; only a client that cannot be made throws here.
  try {
    const read: { zones: unknown; readFailed: boolean } = await readSharedGroupTimeZones(await writer.client());
    return { zones: read.zones as GroupTimeZones, failed: read.readFailed };
  } catch {
    return { zones: HELD_ZONES, failed: true };
  }
}

// Throws the server's refusal with its code (22023 unknown zone, 42501 not
// this caller's group or held); answers the whole payload after the write.
export async function writeGroupTimeZone(writer: MobileSessionWriter, target: GroupZoneTarget): Promise<GroupTimeZones> {
  const zone: string | null = typeof target.timeZone === 'string' && target.timeZone.trim() ? target.timeZone.trim() : null;
  const data: unknown = await businessRpc(writer, 'set_group_time_zone', {
    p_chapter_id: target.chapterId ?? null,
    p_unit_id: target.unitId ?? null,
    p_time_zone: zone,
  });
  return asGroupTimeZones(data);
}
