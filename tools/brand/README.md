# The logo, icons and share images

Players never load anything from this folder.

- `public/logo.svg` is the logo in the top bar: the name and the marker line under it, coloured by `.wordmark` in `style.css`.
- `public/icon.svg` is the browser icon. The `.png` icons are drawn from it.
- `card.svg` is the face of the rule card on the site's share image. Lettering: Dela Gothic One and Knewave, both SIL OFL.

After changing one of them, run `node tools/brand/make.js` from the repository's root (needs `npm ci`,
takes about a minute and a half). Names after it draw only those, such as `icons`, `site` or `mafia`.
