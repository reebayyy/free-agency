# Free Agency local website snapshot

Run the snapshot with Node.js 22 or newer. The preview has no npm dependencies.

```sh
npm run dev
```

Open [the local preview](http://127.0.0.1:4173/). To use another port, run `npm run dev -- --port 4180`.

## Stack

The public site is a prerendered Next.js App Router build with React and GSAP. The snapshot keeps its published HTML, stylesheets, fonts, media, browser bundles, and React Server Component navigation data in `site/`. A lightweight Node.js server handles route URLs, responsive image variants, and video byte ranges so the original browser code can run locally. The snapshot contains the production build artifacts. Editable React source and the original backend would require access to the source repository.

## Integrations

- The newsletter form shows a local confirmation and discards submissions.
- Typeform and Calendly links open their live forms.
- Software login and other external links still point to their original destinations.
- The local preview uses a stub for the original analytics loader.

## Footer game

The footer runs the original Free Agency "Catch them all" game (the `GravityPit` component) straight from the captured bundles. `npm run capture` keeps it unchanged.

## Refresh the snapshot

`npm run capture` fills in missing files from the public sitemap and referenced assets. `npm run capture -- --refresh` requests fresh copies. The capture writes its route list, asset totals, and any unavailable references to `site/_snapshot.json`.
