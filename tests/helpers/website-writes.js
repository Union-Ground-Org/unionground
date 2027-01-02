import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const sources = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? sources(path) : /\.jsx?$/.test(entry.name) ? [path] : [];
});

/** The website's code as one text, without the practice list itself. */
export const websiteCode = () => sources("src").filter((path) => !path.endsWith("sharedDemoFetch.js")).map((path) => readFileSync(path, "utf8")).join("\n");

/** Every public database function that may write: its newest definition is neither stable nor immutable. */
export function writingFunctions() {
  const writes = new Map();
  for (const file of readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql")).sort()) {
    const sql = readFileSync(`supabase/migrations/${file}`, "utf8").toLowerCase();
    for (const [, name, head] of sql.matchAll(/create (?:or replace )?function public\.([a-z0-9_]+)\s*(\([\s\S]*?)\bas\s+(?:\$|')/g)) {
      writes.set(name, !/\b(?:stable|immutable)\b/.test(head) && !/returns\s+trigger/.test(head));
    }
  }
  return new Set([...writes].filter(([, writing]) => writing).map(([name]) => name));
}

/** The writes and routes the website's code names. */
export function websiteWrites() {
  const code = websiteCode();
  const named = new Set([...code.matchAll(/["'`]([a-z][a-z0-9_]{4,})["'`]/g)].map((match) => match[1]));
  return {
    calls: [...writingFunctions()].filter((name) => named.has(name)).sort(),
    routes: [...new Set([...code.matchAll(/["'`](\/api\/[a-z0-9/-]+)/g)].map((match) => match[1]))].sort(),
  };
}
