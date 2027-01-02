import { spawn, execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:http2";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The live site answers over HTTP/2, where many small files travel together.
// The local check used HTTP/1.1, six files at a time, and Lighthouse charged
// the pages for a queue no visitor stands in (#8040). The check serves the same
// build over HTTP/2 and refuses to report a number if any request fell back.

// A key and certificate for this one run. They live in memory; the two files
// openssl writes are gone before this returns.
export function createRunCertificate() {
  const directory = mkdtempSync(join(tmpdir(), "ug-perf-"));
  try {
    const keyFile = join(directory, "key.pem"), certFile = join(directory, "cert.pem");
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes",
      "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
      "-keyout", keyFile, "-out", certFile,
    ], { stdio: ["ignore", "ignore", "pipe"] });
    const key = readFileSync(keyFile, "utf8"), cert = readFileSync(certFile, "utf8");
    const publicKey = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
    return { key, cert, publicKeyHash: createHash("sha256").update(publicKey).digest("base64") };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// Trusts this one key in this one browser process; every other certificate
// error still counts.
export function trustFlag(certificate) {
  return `--ignore-certificate-errors-spki-list=${certificate.publicKeyHash}`;
}

// Every request the page made to the measured site must have used HTTP/2.
export function assertHttp2Requests(requests, origin, label) {
  const own = requests.filter(({ url }) => URL.canParse(url) && new URL(url).origin === origin);
  if (!own.length) throw new Error(`${label}: no request to ${origin} was recorded, so HTTP/2 is unproven`);
  const other = own.filter(({ protocol }) => protocol !== "h2");
  if (other.length) {
    throw new Error(`${label}: ${other.length} of ${own.length} requests did not use HTTP/2 (${other[0].protocol || "no protocol recorded"}: ${new URL(other[0].url).pathname})`);
  }
}

// One request over HTTP/2, trusting only this run's certificate.
function readOverHttp2(origin, certificate, path) {
  return new Promise((resolveAnswer, rejectAnswer) => {
    const session = connect(origin, { ca: certificate.cert });
    const fail = (error) => { session.destroy(); rejectAnswer(error); };
    session.once("error", fail);
    const request = session.request({ ":path": path });
    let status, body = "";
    request.setEncoding("utf8");
    request.once("error", fail);
    request.once("response", (headers) => { status = headers[":status"]; });
    request.on("data", (chunk) => { body += chunk; });
    request.once("end", () => {
      session.destroy();
      if (status === 200) resolveAnswer(body);
      else rejectAnswer(new Error(`preview returned HTTP ${status}`));
    });
    request.end();
  });
}

// The page must know which site it is on. Without that it draws "Union Ground
// didn't load", which is quick, light and not the page anybody wants measured.
export async function assertMeasuredSite(origin, certificate, expected) {
  const script = await readOverHttp2(origin, certificate, "/api/runtime-config");
  const found = JSON.parse(/Object\.freeze\((.*)\);\s*$/s.exec(script)?.[1] ?? "null");
  if (found?.surface !== expected.surface || found.configured !== expected.configured) {
    throw new Error(`the served ${expected.surface} site answers with surface ${found?.surface}, configured ${found?.configured}: its pages would not be the ones to measure`);
  }
}

// Serves a build with Vite's own preview server, in a child process with the
// measured surface's environment. The key goes in through standard input, so
// it is on no disk and in no argument list.
export async function startHttp2Preview({ root, env, port, certificate, outDir = "dist" }) {
  const child = spawn(process.execPath, [resolve(import.meta.dirname, "web-performance-preview.mjs")], { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { output += chunk.toString(); });
  child.stdin.on("error", () => { /* swallow-ok: a child that died at once is reported below, with its output */ });
  child.stdin.end(JSON.stringify({ port, outDir, key: certificate.key, cert: certificate.cert }));
  const origin = `https://127.0.0.1:${port}`;
  const close = async () => {
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    await new Promise((resolveClose) => {
      const timeout = setTimeout(() => { child.kill("SIGKILL"); resolveClose(); }, 5000);
      child.once("exit", () => { clearTimeout(timeout); resolveClose(); });
    });
  };
  let lastError;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Vite preview exited before becoming ready (${child.exitCode})\n${output.slice(-4000)}`);
    try {
      await readOverHttp2(origin, certificate, "/");
      return { origin, close };
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  await close();
  throw new Error(`Vite preview did not become ready over HTTP/2: ${lastError?.message || "timeout"}\n${output.slice(-4000)}`);
}
