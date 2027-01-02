import { Chip } from "../../components/Chip.jsx";
// The knowledge workspace's shared presentation primitives.
//
// KnowledgeWorkspacePanel kept these private, so KnowledgeConversionReviewCard
// re-implemented the card header/body and the empty paragraph verbatim -- which
// is how its pre-cutover hint ended up outside the card's 16px gutter, and how
// three of the card's four review states ended up as unstyled text. They live
// here rather than in the panel because the panel imports the card, so a card
// importing them back from the panel is an import cycle, and a panel that only
// re-exported them would add unused exports -- scripts/verify-static-quality.mjs
// refuses both. The panel IMPORTS them from here rather than re-exporting them,
// so this module, not KnowledgeWorkspacePanel, is their named owner.

export function Card({ title, sub, icon: Icon, children }) {
  return <article className="knowledge-workspace__card">
    <header className="knowledge-workspace__head">
      <span className="knowledge-workspace__icon" aria-hidden="true"><Icon size={18} /></span>
      <div><h3>{title}</h3><p>{sub}</p></div>
    </header>
    <div className="knowledge-workspace__body">{children}</div>
  </article>;
}

// `children` is an already-translated phrase, which must not be re-capitalized,
// so it carries the `--phrase` modifier; every state of one list uses the same
// one, because a pill styled for one state out of four reads as an
// inconsistency and not as emphasis. The raw-token `value` form went with the
// last caller that showed a stored value, so a stored value never
// reaches a person through this pill.
//
// The pill was one style for
// every state, so a state still waiting wore the same look as a finished one.
// It is now the status chip with its tone: the caller passes
// ok, due, danger or info; a label that is not a status stays neutral.
export function Status({ children, tone = "neutral" }) {
  return <Chip tone={tone} className="knowledge-workspace__status knowledge-workspace__status--phrase">{children}</Chip>;
}

export function Empty({ children }) {
  return <p className="knowledge-workspace__empty">{children}</p>;
}
