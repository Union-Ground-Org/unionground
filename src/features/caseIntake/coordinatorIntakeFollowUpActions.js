// What the grievance coordinator's intake does after a case is filed: attach
// evidence to that case in place, after reading the case back and checking the
// chapter. The coordinator desk and the Case Board build it the same way.
// `practice` files and uploads nothing; without the two routines there is no
// follow-up and the intake shows its plain receipt.
export function coordinatorIntakeFollowUpActions(api, { practice = false, verifyChapter } = {}) {
  return practice || (api?.readIntakeCase && api?.addCaseFile) ? {
    practice,
    readCase: api?.readIntakeCase,
    verifyChapter,
    uploadFile: api?.addCaseFile,
    stewardPickerInstalled: api?.scopedIntakeInstalled,
    listStewards: api?.listIntakeStewards,
    assignSteward: api?.assignIntakeSteward,
  } : null;
}
