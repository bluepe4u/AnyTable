import { defineConfig } from 'astro/config';

// Astro builds the home page and the game pages (site/) into dist/ as plain HTML. The server
// serves those next to public/, which stays outside the build: the games' scripts, styles and
// pictures are used as they are.
export default defineConfig({
  site: 'https://houseruled.com',
  srcDir: './site',
  outDir: './dist',
  publicDir: './site/no-public', // doesn't exist on purpose: public/ is served by server.js
  trailingSlash: 'always',
  compressHTML: false, // spaces between inline elements are visible: leave them alone
  devToolbar: { enabled: false },
  // Astro needs cookie 2, Express has cookie 0.7 at the top of node_modules: build Astro's own in
  vite: { environments: { prerender: { resolve: { noExternal: ['cookie'] } } } },
});
