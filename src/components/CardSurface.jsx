import "./cardSurface.css";

// The two card surfaces as one part: the white card and the tan tile.
const CARD_SURFACE_KINDS = Object.freeze(["card", "tile"]);

export function CardSurface({ kind = "card", as: Element = "div", interactive = false, className = "", children, ...rest }) {
  const surface = CARD_SURFACE_KINDS.includes(kind) ? kind : "card";
  const lift = interactive && surface !== "tile" ? " sg-surface--lift" : "";
  return <Element {...rest} className={`sg-surface sg-surface--${surface}${lift} ${className}`.trim()}>{children}</Element>;
}
