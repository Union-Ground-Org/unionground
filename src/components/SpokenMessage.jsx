/**
 * A message that appears after the page has loaded and that a screen reader
 * says by itself: a result, a count or a failure. It waits its turn;
 * `urgent` is for a refusal that must interrupt.
 *
 * Do not give it role="status": Orca with Chrome takes that role for a browser
 * status bar and says nothing when its text arrives or changes, also with
 * aria-live beside it. A line that receives keyboard focus keeps its own role.
 *
 * It is a div, not a p: of two live p lines that arrive within a tenth of a
 * second Orca says only the first, and it says every live div. `data-spoken`
 * gives the div the look of the p it stands for (src/styles.css).
 */
export default function SpokenMessage({ as: Tag, urgent = false, ...rest }) {
  const Line = Tag ?? "div";
  return <Line {...(Tag ? {} : { "data-spoken": "" })} {...rest} {...(urgent ? { role: "alert" } : { "aria-live": "polite", "aria-atomic": "true" })} />;
}
