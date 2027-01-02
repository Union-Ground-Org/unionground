// What src/data/demoDataset.js becomes in the public demo's build. The data is
// its own chunk, fetched when a visitor opens the demo.
export const loadDemoDataset = async () => {
  const { buildDemoDataset, moveLifecycleDatesToToday } = await import("./dataset.js");
  moveLifecycleDatesToToday();
  return buildDemoDataset();
};
