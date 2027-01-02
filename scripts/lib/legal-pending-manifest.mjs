import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// What the publication gate reads (src/lib/legalReleaseGate.js): that the file
// is a valid declaration, which instruments it names and which paths it holds.
// The unreleased wording, its notes and its storage rows never enter a built
// file, where anybody could read them before the release. A file the gate would
// refuse stays refused: unreadable JSON becomes a text that does not parse.
export function pendingGateText(text) {
  let file;
  try { file = JSON.parse(text); } catch { return "unreadable"; }
  if (!file || typeof file !== "object" || Array.isArray(file)) return "unreadable";
  const { schema, recordId, release, instruments, paths } = file;
  const named = instruments && typeof instruments === "object" && !Array.isArray(instruments)
    ? Object.fromEntries(Object.keys(instruments).map((key) => [key, {}])) : null;
  return JSON.stringify({
    schema, recordId, release, instruments: named,
    paths: Array.isArray(paths) ? paths.map((path) => ({ id: path?.id, kind: path?.kind, release: path?.release })) : paths,
  });
}

// Generate data at the statically imported directory boundary. No handwritten
// index changes are needed when declaration-only PRs add or remove JSON files.
/** @param {string} [repositoryRoot] */
export function legalPendingManifestPlugin(repositoryRoot) {
  let manifest;
  let directory;
  let stopWatching;
  const isManifest = (id) => id.split("?", 1)[0] === manifest;
  return {
    name: "legal-pending-manifest",
    enforce: /** @type {"pre"} */ ("pre"),
    configResolved(config) {
      manifest = resolve(repositoryRoot ?? config.root, "content/legal/pending/directory.js");
      directory = dirname(manifest);
    },
    configureVitest({ defineCacheKeyGenerator }) {
      // The generated module depends on the directory, not just directory.js.
      // A cached transform can otherwise miss declarations added between runs.
      defineCacheKeyGenerator?.(({ id }) => isManifest(id) ? false : undefined);
    },
    load(id) {
      if (!isManifest(id)) return;
      const declarations = {};
      for (const name of readdirSync(directory).filter((name) => name.endsWith(".json")).sort()) {
        const path = resolve(directory, name);
        if (!lstatSync(path).isFile()) throw new Error(`pending legal declaration is not a regular file: ${name}`);
        declarations[name] = pendingGateText(readFileSync(path, "utf8"));
      }
      // An unreadable declaration does not make compilation fail; the
      // publication gate rejects it and keeps publication closed.
      return `export const legalPendingDirectoryPresent = true;\nexport const legalPendingDeclarations = Object.freeze(${JSON.stringify(declarations)});\n`;
    },
    configureServer(server) {
      const changed = (_event, path) => {
        if (dirname(path) !== directory || !path.endsWith(".json")) return;
        const module = server.moduleGraph.getModuleById(manifest);
        if (module) server.moduleGraph.invalidateModule(module);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.add(directory);
      server.watcher.on("all", changed);
      stopWatching = () => server.watcher.off("all", changed);
    },
    closeBundle() { stopWatching?.(); },
  };
}
