import { createHash } from "node:crypto";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const source = "https://freeagency.ai";
export const root = fileURLToPath(new URL("../site/", import.meta.url));

export function outputPath(pathname) {
  const file = resolve(root, "." + decodeURIComponent(pathname));
  if (!file.startsWith(resolve(root) + sep)) {
    throw new Error("Path is outside the site snapshot");
  }
  return file;
}

export function imagePath({ searchParams }) {
  const key = [searchParams.get("url"), searchParams.get("w"), searchParams.get("q")].join("|");
  return "/_images/" + createHash("sha256").update(key).digest("hex") + ".webp";
}

export function flightPath(pathname, segment = "full") {
  const route = pathname === "/" ? "/_home" : pathname.replace(/\/$/, "");
  return "/_flight" + route + "/" + segment.replace(/^\//, "") + ".rsc";
}

export const faviconOrigin = "https://www.google.com/s2/favicons";

export function faviconPath(url) {
  const domain = url.searchParams.get("domain") ?? url.searchParams.get("domain_url") ?? "";
  return "/_favicons/" + createHash("sha256").update(domain).digest("hex").slice(0, 16) + ".png";
}
