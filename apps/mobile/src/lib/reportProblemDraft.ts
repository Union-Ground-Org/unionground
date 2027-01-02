import type { ProblemForm } from '../../../../src/lib/problemReports.js';
import { knownOrganization } from '../../../../src/lib/actionTrail.js';
import type { useApp } from '../state/AppProvider';
import { resumeDraftReadsConfirmed } from './resumeDraftHolder';

// #12625, #15558: the one Report a problem form a person has open, or the
// number of the report they just sent. It stays in memory while a session or
// data check hides Account, whatever those reads have answered so far. Another
// login, a known other organization or chapter, cancel and leaving Account
// drop it.
export type ReportApp = Pick<ReturnType<typeof useApp>, 'mode' | 'organizationID'> & Partial<Pick<ReturnType<typeof useApp>, 'assuranceUnavailable' | 'secondStepNeeded' | 'resumeDraftReads'>>
  & { dashboard?: { member: { chapterID?: string | null } } | null };
export type ReportPort = { organization: string | null };
type Place = { login: string | null; organization: string | null; chapter: string | null };
type Held = { place: Place; form: ProblemForm; port: ReportPort };
let held: Held | null = null;
let checking = false;

export function reportProblemPlace(app: ReportApp, login: string | null): Place {
  const answered = app.mode === 'authenticated' && resumeDraftReadsConfirmed(app);
  return {
    login,
    organization: knownOrganization(app.organizationID, answered),
    chapter: knownOrganization(app.dashboard?.member.chapterID ?? null, answered),
  };
}
const agree = (one: string | null, other: string | null) => one === null || other === null || one === other;
export const agreesOnScope = (one: Place, other: Place) => agree(one.organization, other.organization) && agree(one.chapter, other.chapter);
const samePlace = (one: Place, other: Place) => one.login !== null && one.login === other.login && agreesOnScope(one, other);

export const readReportProblem = (place: Place): Held | null => held && samePlace(held.place, place) ? held : null;

export function keepReportProblem(place: Place, form: ProblemForm, port: ReportPort, keep: boolean): void {
  if (keep) {
    const before = held?.form === form ? held.place : place;
    held = { form, port, place: { login: place.login, organization: place.organization ?? before.organization, chapter: place.chapter ?? before.chapter } };
  } else if (held?.form === form) held = null;
}

// The root layout calls this with every login, organization and check, also
// while no Account screen exists.
export function noteReportProblemPlace(app: ReportApp, login: string | null): void {
  checking = app.mode === 'booting' || (app.mode === 'mfaRequired' && (app.assuranceUnavailable === true || app.secondStepNeeded === true));
  if (held && !samePlace(held.place, reportProblemPlace(app, login))) held = null;
}

// A check can take Account away too; only a person's own departure counts.
export function leaveReportProblem(): void {
  if (!checking) held = null;
}
