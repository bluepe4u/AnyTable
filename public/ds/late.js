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
    // Firefox reports a file as failed when the page is left while it loads. Then this page is gone before
    // the wait is over, and only a file that is really missing counts as an error.
    await new Promise(done => setTimeout(done, 5000));
    throw e;
  }
}
if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
