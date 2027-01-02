// #14648: a chapter created after 20261218226000 starts with
// steward reading off, while every chapter that existed before it kept its
// choice (on, the old default, unless its Admin had turned it off). A proof
// whose subject is not that default (a helper's equivalence with its
// predecessor, unit scoping, topic switches, plans) opens its own chapters, as
// they would have been before, so it keeps proving what it was written for.
export async function openStewardReadingLikeBefore(client, organizationIds) {
  // An upsert: a fixture that inserts its chapters with triggers off (replica
  // role) has no policy row yet.
  await client.query(
    `insert into private.chapter_access_policies (chapter_id, steward_grievances)
     select chapter.id, true from public.chapters chapter where chapter.organization_id = any($1::uuid[])
     on conflict (chapter_id) do update set steward_grievances = true`,
    [organizationIds],
  );
}

// The same upsert for fixtures that write through their own query wrapper;
// $1 is the organization ids.
export const OPEN_STEWARD_READING_SQL = `insert into private.chapter_access_policies (chapter_id, steward_grievances)
  select chapter.id, true from public.chapters chapter where chapter.organization_id = any($1::uuid[])
  on conflict (chapter_id) do update set steward_grievances = true`;

// Every chapter, for proofs whose fixtures create chapters in many places
// inside their own rollback transaction (non-interference, desk scale).
export const OPEN_ALL_STEWARD_READING_SQL = `insert into private.chapter_access_policies (chapter_id, steward_grievances)
  select chapter.id, true from public.chapters chapter
  on conflict (chapter_id) do update set steward_grievances = true`;

// #14648: the historical production
// residue window refuses any unknown chapter dependency. A chapter created
// after 20261218226000 gets one access-policy row with every value at its
// default, the way it gets an empty default unit; only those exact default
// rows of the rollback fixture's own chapters are accounted for here.
export async function removeReviewedDefaultAccessPolicyFixtureRows(client, chapterIds) {
  if (!Array.isArray(chapterIds) || chapterIds.some((id) => typeof id !== "string" || !id)) throw new Error("Exact chapter fixture identifiers required");
  const reviewed = (await client.query(
    `select chapter_id from private.chapter_access_policies
      where chapter_id = any($1::text[]) and not steward_grievances and steward_breadth = 'chapter' and not case_row_topic`,
    [chapterIds],
  )).rows;
  const removed = await client.query(
    `delete from private.chapter_access_policies
      where chapter_id = any($1::text[]) and not steward_grievances and steward_breadth = 'chapter' and not case_row_topic`,
    [chapterIds],
  );
  if (removed.rowCount !== reviewed.length) throw new Error("Reviewed fixture access-policy rows changed");
  return reviewed.map((row) => row.chapter_id);
}
