// The kinds of detail the server's minimizer withheld (api/guide.js
// sends categories, never the member's words), so the panel can tell the
// member what to remove. "wording" and any unknown value keep the general
// sentence. When several kinds were found, one sentence names
// them all, so removing one kind does not lead straight to a second refusal.
const QUESTION_WITHHELD_KEYS = Object.freeze({
  private: "guide.errorQuestionWithheldPrivate",
  contact: "guide.errorQuestionWithheldContact",
  number: "guide.errorQuestionWithheldNumber",
  name: "guide.errorQuestionWithheldName",
});
const ORDER = Object.keys(QUESTION_WITHHELD_KEYS);

export function questionWithheldReason(value) {
  return typeof value === "string" && Object.hasOwn(QUESTION_WITHHELD_KEYS, value) ? value : null;
}

// The known kinds on a refusal, in the server's order, without repeats.
export function questionWithheldReasons(error) {
  const listed = Array.isArray(error?.reasons) ? error.reasons : [error?.reason];
  return ORDER.filter((kind) => listed.some((value) => questionWithheldReason(value) === kind));
}

export function questionWithheldNoticeKey(error) {
  const [reason] = questionWithheldReasons(error);
  return reason ? QUESTION_WITHHELD_KEYS[reason] : "guide.errorQuestionWithheld";
}

export function questionWithheldNotice(t, error) {
  const reasons = questionWithheldReasons(error);
  if (reasons.length < 2) return t(questionWithheldNoticeKey(error));
  const details = reasons.map((kind) => t(`guide.errorQuestionWithheldDetail.${kind}`)).join("; ");
  return t("guide.errorQuestionWithheldSeveral", { details });
}
