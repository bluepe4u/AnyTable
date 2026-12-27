// The page's 3D, once the first screen is complete. Its files wait in <template id="late"> (site/layouts/
// Page.astro), where the browser leaves them alone; asked for from the start, they shared the line with
// the page's own styles, scripts and picture and doubled the wait for those.
const { content } = document.getElementById('late');
async function start() {
  const modules = [...content.querySelectorAll('script')].map(s => s.getAttribute('src'));
  document.head.append(...content.querySelectorAll('link')); // all of them at once
  for (const img of document.querySelectorAll('.table-stage > img[loading]')) img.loading = 'eager'; // the lobby's table
  try {
    for (const src of modules) await import(src); // in their order: a game's own table needs ds/table.js
  } catch (e) {
    // Firefox also fails them when the player leaves the page meanwhile: that page is gone before it could complain
    setTimeout(() => { throw e; }, 3000);
  }
}
if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
