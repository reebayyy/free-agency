import { readFile, writeFile } from "node:fs/promises";
import { faviconOrigin, outputPath } from "./snapshot.mjs";

const liveLinks = {
  "https://www.googletagmanager.com/gtm.js": "/_preview/analytics.js",
  "https://embed.typeform.com/next/embed.js": "/_preview/integrations.js",
  "https://assets.calendly.com/assets/external/widget.js": "/_preview/integrations.js",
  [faviconOrigin]: "/_favicons/icon",
};

export async function localize(pathname) {
  const file = outputPath(pathname);
  const original = await readFile(file, "utf8");
  let text = original;
  if (pathname.endsWith(".js")) {
    for (const [url, preview] of Object.entries(liveLinks)) text = text.replaceAll(url, preview);
    text = text.replaceAll("You're on the list. See you Friday.", "Local preview. Your email was not sent.");
  }
  if (text !== original) await writeFile(file, text);
}
