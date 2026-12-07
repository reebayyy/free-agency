import { createReadStream } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { pipeline } from "node:stream/promises";
import { faviconPath, flightPath, imagePath, outputPath, source } from "./snapshot.mjs";

const contentType = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".rsc": "text/x-component; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".webm": "video/webm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
};
const policy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");
const snapshot = await readFile(outputPath("/_snapshot.json"), "utf8").then(JSON.parse, () => ({}));
const integrations = await readFile(new URL("./integrations.js", import.meta.url));

function reply(res, status, headers = {}, body) {
  res.writeHead(status, headers);
  res.end(body);
}

async function fileEntry(pathname) {
  try {
    const path = outputPath(pathname);
    const entry = await stat(path);
    return entry.isFile() ? { pathname, path, size: entry.size } : null;
  } catch {
    return null;
  }
}

async function requestedFile(url, req) {
  const pathname = url.pathname;
  if (pathname.replace(/\/$/, "") === "/_next/image") {
    const original = url.searchParams.get("url");
    if (!original?.startsWith("/") || original.startsWith("//")) return null;
    return await fileEntry(imagePath(url)) ?? await fileEntry(new URL(original, source).pathname);
  }
  if (pathname === "/_favicons/icon") return fileEntry(faviconPath(url));
  if (req.headers.rsc === "1") {
    const segment = req.headers["next-router-segment-prefetch"];
    return fileEntry(flightPath(pathname, segment));
  }
  if (pathname === "/") return fileEntry("/index.html");
  if (pathname.endsWith("/")) return fileEntry(pathname + "index.html");
  return fileEntry(pathname);
}

async function sniffImage(path, fallback) {
  const bytes = Buffer.alloc(24);
  const file = await open(path, "r");
  try {
    await file.read(bytes);
  } finally {
    await file.close();
  }
  if (bytes.subarray(0, 3).toString() === "GIF") return contentType[".gif"];
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return contentType[".jpg"];
  if (bytes.subarray(1, 4).toString() === "PNG") return contentType[".png"];
  if (bytes.subarray(8, 12).toString() === "WEBP") return contentType[".webp"];
  if (bytes.subarray(8, 24).includes("avif")) return contentType[".avif"];
  return fallback;
}

function byteRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return false;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && end < size ? { start, end } : false;
}

async function sendFile(req, res, entry, status = 200) {
  const { pathname, path, size } = entry;
  const extension = extname(pathname).toLowerCase();
  const defaultType = contentType[extension] ?? "application/octet-stream";
  const type = pathname.startsWith("/_images/") || pathname.startsWith("/_favicons/")
    ? await sniffImage(path, defaultType)
    : defaultType;
  const range = byteRange(req.headers.range, size);
  if (range === false) return reply(res, 416, { "Content-Range": "bytes */" + size });
  const headers = {
    "Accept-Ranges": "bytes",
    "Content-Type": type,
    "Content-Length": range ? range.end - range.start + 1 : size,
    "Cache-Control": pathname.startsWith("/_next/static/") || pathname.startsWith("/_images/")
      ? "public, max-age=31536000, immutable"
      : "no-cache",
  };
  if (extension === ".html") headers["Content-Security-Policy"] = policy;
  if (extension === ".html" || extension === ".rsc") {
    headers.Vary = "RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch";
  }
  if (extension === ".rsc") headers["X-Nextjs-Stale-Time"] = "300";
  if (range) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;

  res.writeHead(range ? 206 : status, headers);
  if (req.method === "HEAD") return res.end();
  await pipeline(createReadStream(path, range ?? {}), res);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const pathname = url.pathname;
    if (req.method === "POST" && pathname === "/api/subscribe/") {
      req.resume();
      return reply(res, 200, { "Content-Type": contentType[".json"] }, JSON.stringify({ preview: true }));
    }
    if (!["GET", "HEAD"].includes(req.method) || pathname.startsWith("/api/")) {
      const message = "This is a local preview. Your information was not sent.";
      return reply(res, 503, { "Content-Type": contentType[".json"] }, JSON.stringify({ message, error: message }));
    }
    if (pathname === "/_preview/integrations.js") return reply(res, 200, { "Content-Type": contentType[".js"] }, req.method === "GET" ? integrations : undefined);
    if (pathname === "/_preview/analytics.js") return reply(res, 200, { "Content-Type": contentType[".js"] });
    const destination = snapshot.redirects?.[pathname];
    if (destination) return reply(res, 308, { Location: destination + url.search });
    if (!pathname.endsWith("/") && !extname(pathname) && !req.headers.rsc
      && await fileEntry(pathname + "/index.html")) {
      return reply(res, 308, { Location: pathname + "/" + url.search });
    }

    const file = await requestedFile(url, req);
    if (file) return await sendFile(req, res, file, pathname === "/404/" ? 404 : 200);
    if (req.headers.rsc || extname(pathname)) return reply(res, 404);
    const notFound = await fileEntry("/404/index.html");
    if (notFound) return await sendFile(req, res, notFound, 404);
    return reply(res, 404, { "Content-Type": contentType[".txt"] }, "Page not found in the local snapshot.");
  } catch (error) {
    if (error.code === "ERR_STREAM_PREMATURE_CLOSE" || res.destroyed) return;
    if (!res.headersSent) reply(res, 500);
    else res.destroy();
    console.error(error.message);
  }
});

const portArgument = process.argv.indexOf("--port");
const port = Number(portArgument >= 0 ? process.argv[portArgument + 1] : process.env.PORT ?? 4173);
server.listen(port, "127.0.0.1", () => {
  console.log(`Free Agency local preview: http://127.0.0.1:${server.address().port}/`);
});
