/**
 * Serves the `out/` folder produced by `next build` with `output: "export"`.
 *
 * This exists so the e2e suite can run against the exported files rather than
 * the dev server. `next start` cannot do it: an exported app has no Node
 * server, and `next start` refuses to serve one.
 *
 * The resolution order below is the one the Next.js static-export guide
 * documents for a static host (`try_files $uri $uri.html $uri/ =404`, with
 * `error_page 404 /404.html`). It is deliberately not a generic file server:
 * matching the documented contract is the point, because a test that passes
 * here should mean "a host configured as Next documents would serve this",
 * not "my particular server was lenient enough".
 */
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join, normalize, extname, resolve, sep } from "node:path";

const ROOT = resolve(process.argv[2] ?? "out");
const PORT = Number(process.env.PORT ?? 3001);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
};

/** Resolve inside ROOT only - a request path is untrusted input. */
function safeJoin(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  const candidate = resolve(join(ROOT, normalize(decoded)));
  if (candidate !== ROOT && !candidate.startsWith(ROOT + sep)) return null;
  return candidate;
}

async function firstFile(paths) {
  for (const p of paths) {
    if (p === null) continue;
    try {
      if ((await stat(p)).isFile()) return p;
    } catch {
      // Next candidate.
    }
  }
  return null;
}

const server = createServer(async (req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" }).end("Method Not Allowed");
    return;
  }

  const base = safeJoin(req.url ?? "/");
  if (base === null) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  // try_files $uri $uri.html $uri/
  const file = await firstFile([base, `${base}.html`, join(base, "index.html")]);

  if (file === null) {
    const notFound = await firstFile([join(ROOT, "404.html")]);
    if (notFound === null) {
      res.writeHead(404, { "content-type": "text/plain" }).end("Not Found");
      return;
    }
    res.writeHead(404, { "content-type": TYPES[".html"] });
    if (req.method === "HEAD") return res.end();
    createReadStream(notFound).pipe(res);
    return;
  }

  const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
  // Immutable only for the hashed asset tree; everything else must revalidate
  // or a reload in a test would read a stale page.
  const cache = req.url?.startsWith("/_next/static/")
    ? "public, max-age=31536000, immutable"
    : "no-cache";
  res.writeHead(200, { "content-type": type, "cache-control": cache });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Serving ${ROOT} on http://localhost:${PORT}`);
});
