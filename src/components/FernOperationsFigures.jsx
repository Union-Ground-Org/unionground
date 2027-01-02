import { useContext } from "react";
import { ArrivalCount, ChartArrival } from "./ChartArrival.jsx";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";

export function FernOperationsFigures({ name, figures }) {
  const theme = useContext(WorkspaceThemeContext);
  const visible = figures.filter(({ value }) => value > 0);
  if (!usesFernLayout(theme) || !visible.length) return null;

  return (
    <ChartArrival as="dl" name={name} className="fern-operations-figures">
      {visible.map(({ label, value, tone }, index) => (
        <div key={label} data-tone={tone}>
          <dt>{label}</dt>
          <dd><ArrivalCount value={value} index={index} /></dd>
        </div>
      ))}
    </ChartArrival>
  );
}
