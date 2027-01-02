import "./chip.css";

// One chip for every status word. Type and category chips use
// the neutral tone. `size="compact"` matches the dense row chips of the
// workspace lists. Map a status to its tone with statusTone (lib/statusTone.js).
export function Chip({ tone = "neutral", size, children, className = "", ...rest }) {
  const sizeClass = size === "compact" ? " sg-chip--compact" : "";
  return <span {...rest} className={`civic-chip civic-tone-${tone} sg-chip sg-chip--${tone}${sizeClass} ${className}`.trim()}>{children}</span>;
}
