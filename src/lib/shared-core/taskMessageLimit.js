// Both task composers send trimmed text. PostgreSQL char_length counts
// Unicode code points, unlike HTML maxlength and React Native maxLength.
export const TASK_MESSAGE_MAX = 2000;

export function taskMessageLength(value) {
  return Array.from(String(value ?? "").trim()).length;
}

// Why the text cannot be sent yet: "empty" (nothing but whitespace),
// "tooLong" (past the bound), or null when it can be sent.
export function taskMessageBlock(value) {
  const length = taskMessageLength(value);
  if (length === 0) return "empty";
  if (length > TASK_MESSAGE_MAX) return "tooLong";
  return null;
}
