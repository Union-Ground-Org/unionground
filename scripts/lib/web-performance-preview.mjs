// The child process of startHttp2Preview (web-performance-http2.mjs): Vite's
// preview of a finished build, over HTTP/2.
import { preview } from "vite";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { port, outDir, key, cert } = JSON.parse(input);
await preview({
  // HTTP/2 names the site in ":authority" and sends no Host header. The runtime
  // configuration reads Host to know which site it answers for; without it the
  // app shows "Union Ground didn't load". The live host sets Host as well.
  plugins: [{
    name: "host-from-authority",
    enforce: "pre",
    configurePreviewServer(server) {
      server.middlewares.use((request, _response, next) => {
        request.headers.host ??= request.headers[":authority"];
        next();
      });
    },
  }],
  build: { outDir },
  preview: { host: "127.0.0.1", port, strictPort: true, https: { key, cert } },
});
