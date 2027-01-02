import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import "./fern-organization.css";

export function FernOrganizationFigures({ name, entries, ariaHidden = false, locales }) {
  const visible = entries.filter(([, count]) => count > 0);
  if (!visible.length) return null;
  return (
    <ChartArrival as="dl" name={name} className="fern-org-figures" aria-hidden={ariaHidden || undefined}>
      {visible.map(([label, count], index) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd><ArrivalCount value={count} index={index} locales={locales} /></dd>
        </div>
      ))}
    </ChartArrival>
  );
}
