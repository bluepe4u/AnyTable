'use strict';

// The streamer's secret window. The game page draws everything in it (public/streamer.js); this
// script only finds that page again after it was reloaded or moved on to another game, and hides
// what is on here while there is none: old cards with dead buttons would be worse than nothing.
function find() {
  let found = false;
  try { found = !!window.opener && !window.opener.closed && window.opener.Streamer.adopt(window); } catch { /* it is loading */ }
  document.body.classList.toggle('lost', !found);
}
find();
setInterval(find, 500);
