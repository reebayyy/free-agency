import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { localize } from "./localize.mjs";
import { faviconOrigin, faviconPath, flightPath, imagePath, outputPath, source } from "./snapshot.mjs";

const assetExtension = /\.(?:svg|png|ico|jpe?g|gif|webp|avif|woff2?|ttf|otf|css|js|mjs|mp4|webm|mov|mp3|wav|ogg|json|webmanifest|pdf|vtt|xml|txt)$/i;
const imageAccept = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
const sourceFiles = new Map();
const optimizedImages = new Map();
const remoteVisuals = new Set();
const pages = new Set();
const redirects = new Map();
const failures = new Map();
const refresh = process.argv.includes("--refresh");

function addPage(href, base = source) {
  const url = new URL(href, base);
  if (url.origin !== source || url.pathname.startsWith("/api/") || extname(url.pathname)) return;
  pages.add(url.pathname === "/" ? "/" : url.pathname.replace(/\/?$/, "/"));
}

function addAsset(href, base) {
  const url = new URL(href, base);
  const extension = extname(url.pathname);
  if (url.href.startsWith(faviconOrigin + "?")) {
    sourceFiles.set(faviconPath(url), { url });
    return;
  }
  if (url.origin !== source) {
    if (assetExtension.test(extension)) remoteVisuals.add(url.href);
    return;
  }
  if (url.pathname.replace(/\/$/, "") === "/_next/image") {
    const original = url.searchParams.get("url");
    if (original && url.searchParams.has("w") && url.searchParams.has("q")) {
      addAsset(original, source);
      optimizedImages.set(imagePath(url), { url, headers: { accept: imageAccept } });
    }
    return;
  }
  if (!assetExtension.test(extension) || /^\/(?:api|_preview|_local)\//.test(url.pathname)) return;
  sourceFiles.set(url.pathname, { url });
}

function inspect(text, base) {
  const normalized = text
    .replace(/\\u0026|&amp;|&#38;/g, "&")
    .replace(/\\u003c/g, "<")
    .replace(/\\u003e/g, ">")
    .replace(/\\\//g, "/")
    .replace(/\\+"/g, '"');

  for (const [, href] of normalized.matchAll(/["'(`=\s]((?:https?:\/\/|\/(?!\/)|\.\.?\/)[\w%$@~.-][^\s"'()`<>\\,{|}\[\]]*)/g)) {
    if (/\.(?:[a-z0-9]{2,12})(?:[?#]|$)|\/_next\/image\/\?|www\.google\.com\/s2\/favicons\?/i.test(href)) {
      addAsset(href, base);
    }
  }
  for (const [, file] of normalized.matchAll(/["'`]((?:static\/immutable\/|_next\/static\/immutable\/)[^"'`\s]+?\.(?:js|css|woff2))["'`]/g)) {
    addAsset("/" + (file.startsWith("_next/") ? file : "_next/" + file), source);
  }
  if (normalized.includes("/tiktok/videos/${")) {
    for (const [, id] of normalized.matchAll(/\bid:"(\d{19})"/g)) {
      addAsset("/tiktok/videos/" + id + ".mp4", source);
      addAsset("/tiktok/img/" + id + ".jpg", source);
    }
  }
  if (!base.pathname.startsWith("/_next/")) {
    for (const [, , href] of normalized.matchAll(/(?:\bhref=|["']href["']\s*:\s*)(["'])([^"'\s]+)\1/g)) {
      if (/^\/(?!\/)|^https:\/\/freeagency\.ai\//.test(href)) addPage(href, base);
    }
  }
}

async function download(url, headers = {}, expectedStatus = 200) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(45_000) });
      if (response.status === expectedStatus) return response;
      await response.body?.cancel();
      if (response.status !== 429 && response.status < 500) {
        throw new Error("HTTP " + response.status, { cause: "permanent" });
      }
      throw new Error("HTTP " + response.status);
    } catch (error) {
      if (attempt === 2 || error.cause === "permanent") throw error;
      await new Promise((done) => setTimeout(done, 450 * (attempt + 1)));
    }
  }
}

async function save(pathname, url, headers, expectedStatus) {
  const file = outputPath(pathname);
  if (!refresh && await stat(file).then((entry) => entry.isFile() && entry.size > 0, () => false)) {
    return file;
  }
  const response = await download(url, headers, expectedStatus);
  const type = response.headers.get("content-type") ?? "";
  const valid = pathname.endsWith(".rsc") ? type.includes("text/x-component")
    : pathname.endsWith(".html") ? type.includes("text/html")
    : !type.includes("text/html");
  if (!valid) {
    await response.body?.cancel();
    throw new Error("Unexpected " + type);
  }
  await mkdir(dirname(file), { recursive: true });
  const temporary = file + ".download";
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return file;
}

async function batch(items, action, concurrency = 10) {
  const queue = items.entries();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (const [, item] of queue) {
      try {
        await action(item);
      } catch (error) {
        failures.set(Array.isArray(item) ? item[0] : item, error.message);
      }
    }
  }));
}

function flightRequest(pathname, segment) {
  const url = new URL(pathname, source);
  const headers = { rsc: "1" };
  if (segment) {
    headers["next-router-prefetch"] = "1";
    headers["next-router-segment-prefetch"] = segment;
  }
  const key = createHash("sha256").update(segment ?? "full").digest("base64url").slice(0, 16);
  url.searchParams.set("_rsc", key);
  return { url, headers };
}

async function captureFlight(pathname, segment) {
  const { url, headers } = flightRequest(pathname, segment);
  const file = await save(flightPath(pathname, segment), url, headers);
  const content = await readFile(file, "utf8");
  inspect(content, new URL(pathname, source));
  return content;
}

function treeSegments(tree, parent = "") {
  return Object.entries(tree.slots ?? {}).flatMap(([slot, child]) => {
    const name = child.param ? "$" + child.param.type + "$" + child.name : child.name;
    const segment = parent + "/" + (slot === "children" ? "" : "@" + slot + "/") + name;
    return [segment, ...treeSegments(child, segment)];
  });
}

async function capturePage(pathname) {
  const url = new URL(pathname, source);
  const file = await save(pathname + "index.html", url);
  const html = await readFile(file, "utf8");
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (canonical) {
    const preferred = new URL(canonical);
    if (preferred.origin === source && preferred.pathname !== pathname) {
      redirects.set(pathname, preferred.pathname);
      addPage(preferred.href);
      return;
    }
  }
  inspect(html, url);
}

const sitemap = await save("/sitemap.xml", new URL("/sitemap.xml", source));
addAsset("/robots.txt", source);
for (const [, href] of (await readFile(sitemap, "utf8")).matchAll(/<loc>([^<]+)<\/loc>/g)) addPage(href);

const notFound = new URL("/404/", source);
const notFoundFile = await save("/404/index.html", notFound, undefined, 404);
inspect(await readFile(notFoundFile, "utf8"), notFound);

const inspectedPages = new Set();
while (pages.size > inspectedPages.size) {
  const pending = [...pages].filter((page) => !inspectedPages.has(page));
  pending.forEach((page) => inspectedPages.add(page));
  await batch(pending, capturePage);
  console.log("HTML checked:", inspectedPages.size, "page URLs");
}

const pageRoutes = [...pages].filter((page) => !redirects.has(page) && !failures.has(page));
await batch(pageRoutes.flatMap((page) => [[page, ""], [page, "/_tree"]]), async ([page, segment]) => {
  if (segment === "") {
    await captureFlight(page);
    return;
  }
  const treePayload = await captureFlight(page, segment);
  const rootLine = treePayload.split("\n").find((line) => line.startsWith('0:{"tree":'));
  if (!rootLine) throw new Error("Missing router tree");
  const allSegments = treeSegments(JSON.parse(rootLine.slice(2)).tree);
  for (const part of ["/_index", ...allSegments.filter((route) => route.endsWith("/__PAGE__"))]) {
    await captureFlight(page, part);
  }
});
console.log("Router data checked for", pageRoutes.length, "pages");

const inspectedAssets = new Set();
while (sourceFiles.size > inspectedAssets.size) {
  const pending = [...sourceFiles].filter(([path]) => !inspectedAssets.has(path));
  pending.forEach(([path]) => inspectedAssets.add(path));
  await batch(pending, async ([path, { url, headers }]) => {
    const file = await save(path, url, headers);
    if (/\.(?:m?js|css|webmanifest)$/.test(path)) {
      const content = await readFile(file, "utf8");
      inspect(content, url);
    }
  });
  console.log("Original assets checked:", inspectedAssets.size, "files");
}

if (!process.argv.includes("--originals-only")) {
  await batch([...optimizedImages], async ([path, { url, headers }]) => save(path, url, headers), 14);
  console.log("Responsive image variants checked:", optimizedImages.size, "files");
}

const localFiles = [
  "/404/index.html",
  ...[...pages].filter((path) => !failures.has(path)).map((path) => path + "index.html"),
  ...[...sourceFiles.keys()].filter((path) => path.endsWith(".js") && !failures.has(path)),
];
await batch(localFiles, localize);

const report = {
  source,
  pages: pageRoutes.sort(),
  redirects: Object.fromEntries([...redirects].sort()),
  assets: sourceFiles.size - [...failures.keys()].filter((path) => sourceFiles.has(path)).length,
  imageVariants: process.argv.includes("--originals-only") ? 0 : optimizedImages.size - [...failures.keys()].filter((path) => optimizedImages.has(path)).length,
  externalReferences: [...remoteVisuals].sort(),
  missing: Object.fromEntries([...failures].sort()),
};
await writeFile(outputPath("/_snapshot.json"), JSON.stringify(report, null, 2) + "\n");
console.log("Capture finished with", failures.size, "unavailable references");
if (failures.size) {
  console.log(Object.fromEntries([...failures].slice(0, 24)));
  process.exitCode = 1;
}
