import { pulseObject } from '../lib/pulseCatalog';
import { getSupabaseClient } from './supabase';

function staffClient() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('The secure mobile backend is not configured.');
  return supabase;
}

// #14676: the stewards of the coordinator's chapter, from the staff roster the
// website's coordinator desk reads (get_staff_roster: coordinator, admin,
// advisor or president), narrowed to the selected chapter (p_chapter_only) so
// an organization-wide role's 200-row list cannot crowd the chapter's people
// out (#14783). Only names, chapters and roles; a steward with no
// open case then still shows in the caseload at zero.
export type ChapterStaffPerson = { userId: string; fullName: string | null; chapterId: string | null; roles: string[] };
export async function loadStaffRoster(): Promise<ChapterStaffPerson[]> {
  return staffPeople(await staffClient().rpc('get_staff_roster', { p_chapter_only: true }));
}

// #16459: the Stewards of another chapter whose cases the coordinator covers.
export async function loadChapterStewards(chapterID: string): Promise<ChapterStaffPerson[]> {
  return staffPeople(await staffClient().rpc('list_coordinator_chapter_stewards', { p_chapter_id: chapterID }));
}

function staffPeople({ data, error }: { data: unknown; error: unknown }): ChapterStaffPerson[] {
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('The staff list could not be confirmed.');
  return data.flatMap((value: unknown) => {
    const row = pulseObject(value);
    if (typeof row.userId !== 'string' || !row.userId) return [];
    return [{
      userId: row.userId,
      fullName: typeof row.fullName === 'string' && row.fullName.trim() ? row.fullName : null,
      chapterId: typeof row.chapterId === 'string' ? row.chapterId : null,
      roles: Array.isArray(row.roles) ? row.roles.filter((role: unknown): role is string => typeof role === 'string') : [],
    }];
  });
}
