import { useState } from "react";
import { outlineRows } from "./model.js";

// The fitted view uses flow layout, so a long translated title can make its
// own row taller. Naming each manager avoids ambiguous or crossed connectors
// when reports move to a different row. The saved coordinate view is still
// available for reading or checking an edited placement.
export function OrganizationChartLayout({ nodes, rootId, edges, label, diagramLabel, reportsLabel, diagram, renderNode }) {
  const [showDiagram, setShowDiagram] = useState(false);
  if (!nodes.length) return null;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const root = byId.get(rootId) ?? nodes[0];
  const parents = new Map();
  for (const { sourceId, targetId } of edges ?? nodes.map(node => ({ sourceId: node.id, targetId: node.parentId }))) {
    if (sourceId === targetId || !byId.has(sourceId) || !byId.has(targetId)) continue;
    if (!parents.has(sourceId)) parents.set(sourceId, new Set());
    parents.get(sourceId).add(targetId);
  }
  const card = node => {
    const names = [...(parents.get(node.id) ?? [])].map(id => byId.get(id).label);
    return renderNode(node, undefined, names.length
      ? <span className="oi-chart-fit__reporting">{reportsLabel}: {names.join(", ")}</span>
      : null);
  };
  return (
    <div className="oi-chart-layout">
      <button type="button" className="oi-button oi-button--secondary" aria-pressed={showDiagram} onClick={() => setShowDiagram(value => !value)}>{diagramLabel}</button>
      {showDiagram ? diagram : (
        <div className="oi-chart-fit" role="group" aria-label={label} tabIndex={0}>
          <div className="oi-chart-fit__root">{card(root)}</div>
          {nodes.length > 1 && <div className="oi-chart-fit__cards">{outlineRows(nodes).filter(({ node }) => node !== root).map(({ node }) => card(node))}</div>}
        </div>
      )}
    </div>
  );
}
