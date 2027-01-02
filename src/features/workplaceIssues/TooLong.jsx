import { useState } from "react";
import { formatCount } from "../../lib/formatCount.js";
import { countKey } from "../../lib/i18n.js";
import "../../lib/i18n/features/workplaceIssueRefusalsStrings.js";
import "../../lib/i18n/features/workplaceIssuesStrings.js";

// The boxes of a workplace issue have no maxLength, because a browser
// then cuts the end of a paste without a word. Each box keeps the whole text,
// its error line says by how much it is too long, and nothing is sent.

/** The line for a text over its limit, counted as it is sent and as the database counts; null while it fits. */
export function tooLongLine(t, lang, text, max, key = "workplaceIssues.tooLong") {
  const over = [...String(text ?? "").trim()].length - max;
  return over > 0 ? t(countKey(key, over), { over: formatCount(over, lang), max }) : null;
}

/** Said once when the text becomes too long, not again at every letter. */
export function TooLong({ text }) {
  const [fresh, setFresh] = useState(text);
  if (fresh !== null && fresh !== text) setFresh(null);
  return <span role={fresh === text ? "alert" : undefined}>{text}</span>;
}
