// What a list or a macro needs to know about an issue that is open or closed.
// Union Ground issues have no grievance procedure, so there is no step board.

export function isActiveCase(item) {
  return item.status === "active";
}

// For a staff case that has no date to show. True when the case or its
// open steps were not read in full, or a stored date is malformed: nobody may
// then say that it has no open deadline. The Steward desk marks such a row
// (stepDeadlinesUnread); the Grievance coordinator's carries no list of steps.
export function caseDeadlineUnread(item) {
  return Boolean(item.stepDeadlinesUnread || item.deadline === undefined || item.deadline || item.nextDeadline
    || ("openStepDeadlines" in item && !Array.isArray(item.openStepDeadlines))
    || item.openStepDeadlines?.length || item.nextDeadlineCandidates?.steps?.length);
}

// An open case that shows its own date while the dates of its steps were
// not read. A step may be due first, so that date never stands alone.
export function caseStepDatesUnread(item) {
  return isActiveCase(item) && item.nextDeadline?.kind !== "step"
    && Boolean(item.stepDeadlinesUnread || ("openStepDeadlines" in item && !Array.isArray(item.openStepDeadlines)));
}
