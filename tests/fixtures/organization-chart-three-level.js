const teams = [
  { key: "member", label: "Member Services", roles: ["Intake coordinator", "Case advisor", "Member liaison"] },
  { key: "field", label: "Field Operations", roles: ["Worksite organizer", "Chapter liaison", "Field coordinator"] },
  { key: "training", label: "Training & Development", roles: ["Training facilitator", "Program coordinator", "Learning advisor"] },
];

export const threeLevelChartNodes = ["agency", "union"].flatMap(chartKind => {
  const rootId = `${chartKind}-board`;
  const root = {
    id: rootId, chartKind, parentId: null, nodeKind: "organization", sortOrder: 0, positionX: 50, positionY: 5,
    label: chartKind === "agency" ? "Harbor County Services" : "Harbor County Council",
    subtitle: "Executive board",
  };
  const managers = teams.map((team, index) => ({
    id: `${chartKind}-${team.key}`, chartKind, parentId: rootId, nodeKind: "division", sortOrder: index,
    label: team.label, positionX: 20 + index * 30, positionY: 25,
  }));
  const reports = teams.flatMap((team, index) => team.roles.map((label, report) => ({
    id: `${managers[index].id}-${report}`, chartKind, parentId: managers[index].id, nodeKind: "role",
    label, sortOrder: report, positionX: 12 + index * 30 + report * 8, positionY: 50,
  })));
  // Storage is breadth-first. The display should follow each manager's branch.
  return [root, ...managers, ...reports];
});
