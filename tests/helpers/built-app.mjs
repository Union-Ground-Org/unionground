// Build the app once and serve the built files, so a browser test loads the
// handful of bundled chunks a member's browser gets instead of the dev
// server's thousands of separate modules. Tooling ledger 1369: on a starved
// worker the dev graph could not arrive inside lazyView's 10 s shell deadline
// (src/lib/loadDeadline.js), so the app gave up with "This page didn't load"
// and the test's wait could never pass. With bundled chunks that deadline
// means what it means in production, and it stays under test.
//
// `define` sets build-time values, such as the one project a build is pinned to.
// `middleware` answers requests before the built files (for example /api/*).
import { build, preview } from "vite";
import react from "@vitejs/plugin-react";

export async function serveBuiltApp({ root, outDir, middleware, define = {} }) {
  await build({
    configFile: false, envFile: false, root, plugins: [react()], logLevel: "error", define,
    build: { outDir, emptyOutDir: true },
  });
  const server = await preview({
    configFile: false, envFile: false, root, logLevel: "error",
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0 },
    plugins: middleware ? [{
      name: "built-app-middleware",
      configurePreviewServer(previewServer) { previewServer.middlewares.use(middleware); },
    }] : [],
  });
  return { server, origin: `http://127.0.0.1:${server.httpServer.address().port}` };
}
