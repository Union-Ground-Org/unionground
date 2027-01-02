const UPLOAD_PRACTICE_HINT = "shared-demo-practice-only";
export const UPLOAD_PRACTICE_NOTICE_KEY = "evidenceUpload.stage.practiced";

export function uploadPracticeErrorKey(error) {
  const hint = error?.hint ?? error?.cause?.hint;
  return hint === UPLOAD_PRACTICE_HINT ? UPLOAD_PRACTICE_NOTICE_KEY : null;
}
