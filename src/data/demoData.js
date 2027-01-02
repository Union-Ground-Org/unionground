import { loadDemoDataset } from "./demoDataset.js";

// The auth-free demo's data. Only the public demo's build carries any
// (./demoDataset.js); a product build refuses, and a unit test primes its own.
// Pure template cloning is shared.
let cache = null;
let loading = null;

// Registry labels have lazy Spanish accessors. JSON/structuredClone resolve
// those accessors too early on an English boot. Copy their descriptors while
// independently copying editable values, so later language loads still apply.
function cloneTemplateValue(value) {
  if (Array.isArray(value)) return value.map(cloneTemplateValue);
  if (value === null || typeof value !== "object") return value;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const descriptor of Object.values(descriptors)) {
    if (Object.hasOwn(descriptor, "value")) descriptor.value = cloneTemplateValue(descriptor.value);
  }
  return Object.defineProperties({}, descriptors);
}

export function cloneDemoFormTemplates(rows) {
  return rows.map(cloneTemplateValue);
}

// Synchronous read of whatever has already been loaded. null means "not yet".
export function demoData() {
  return cache;
}

export async function loadDemoData() {
  if (cache) return cache;
  if (!loadDemoDataset) throw new Error('The shared demo has been retired.');
  // One load for everyone who asks; a failed one may be tried again.
  loading ||= loadDemoDataset().then((fixtures) => { cache = fixtures; }).finally(() => { loading = null; });
  await loading;
  return cache;
}

// Test/preview harnesses that need the fixtures on the first render prime the
// cache once at setup. Nothing in the shipped app calls this.
export function primeDemoData(fixtures) {
  if (import.meta.env.MODE !== "test") throw new Error("Test fixtures only");
  cache = fixtures;
}
