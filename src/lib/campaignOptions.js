// Web and phone limits for the options accepted by save_vote_campaign_draft.
// One stated cap per kind, the database's own (20261201072353,
// option_limit): a ballot lists 2 to 100 options (a large delegate race), a
// pulse 2 to 20. A test pins these numbers to the newest definition.
export const MIN_CAMPAIGN_OPTIONS = 2;
export const MAX_BALLOT_OPTIONS = 100;
export const MAX_PULSE_OPTIONS = 20;

// The most options a campaign of this kind ("ballot" or "pulse") can list.
export function maxCampaignOptions(kind) {
  return kind === "ballot" ? MAX_BALLOT_OPTIONS : MAX_PULSE_OPTIONS;
}

// A
// ballot lets each voter choose up to this many of its options (a "vote for up
// to N" election). The database keeps it in member_ballots.max_selections,
// between 1 and the number of options; an officer-removal ballot stays at one.
export const DEFAULT_BALLOT_SELECTIONS = 1;

// The limit a ballot with `optionCount` options can carry, from whatever the
// editor or a row holds: a whole number from 1 to the option count, else 1.
export function ballotSelectionLimit(value, optionCount = MAX_BALLOT_OPTIONS) {
  const count = Number(value);
  const most = Math.max(1, Math.floor(Number(optionCount) || 1));
  if (!Number.isInteger(count) || count < 1) return DEFAULT_BALLOT_SELECTIONS;
  return Math.min(count, most);
}

// How many picks a voter may make on a member ballot row (max_selections or
// maxSelections); a row that does not say is a one-choice ballot.
export function ballotMaxSelections(ballot) {
  const value = Number(ballot?.maxSelections ?? ballot?.max_selections);
  return Number.isInteger(value) && value > 1 ? value : DEFAULT_BALLOT_SELECTIONS;
}

// Staff may set a limit above one: the database refuses a
// single-choice cast on such a ballot (submit_ballot_vote, the call older
// installed phone apps make with their one radio), so no voter can finalize
// one pick where several were owed. With this off an editor sends a ballot's
// bare option list, so a saved draft keeps its stored limit.
export const MULTI_PICK_BALLOT_AUTHORING_OPEN = true;

// The open ballot the vote dialog reviews: the live row (status, receipt) with
// the voter's draft choice from the ballot list, the one option or, on a
// ballot that allows several, the list of them.
export function ballotPlanForDialog(liveBallot, plan) {
  return liveBallot ? { ...liveBallot, selectedOption: plan?.selectedOption, selectedOptions: plan?.selectedOptions } : liveBallot;
}
