# Airochat product animations · Lottie handoff

Static site: preview every product animation from the Final v5 Figma file and download it as Lottie, dotLottie, MP4, WebM or PNG, with its background as WebP.

Deploy as is: no build step. On Vercel, import the repo with Framework Preset "Other" and leave the build command empty.

## Build spec

`spec/index.html` is the Framer build spec for the website (layout, colour, type, components, states, assets, breakpoints, page notes). It is one standalone page, served at `/spec/`. Keep the `spec/` folder when the tool files are replaced.
