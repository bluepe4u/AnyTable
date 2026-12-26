// The "3D table" switch in the settings menu, for games whose table also works flat on the page.
// Used in place of table.js's duringGame(), with the same show / hide / fail. The switch is there only
// while a game runs on a device that draws 3D. The choice is kept per game on this device.
import { duringGame as borrow } from './table.js';

const KEY = `${Site.game}.flat`;
const wanted = () => store.get(KEY) !== 'on';

const row = document.createElement('label');
row.className = 'set-row hidden';
row.innerHTML = `<span data-i18n="settings.table3d">${esc(t('settings.table3d'))}</span><input type="checkbox" class="switch" id="table3dSwitch">`;
document.getElementById('rulesBtn').before(row);
const box = row.lastElementChild;

export function duringGame(o) {
  let canvas = null, up = false; // canvas: ours while a game runs
  const follow = () => {
    box.checked = wanted();
    if (!canvas || up === wanted()) return;
    up = !up;
    if (up) o.show(canvas); else { o.hide(); canvas.remove(); }
  };
  const over = () => { canvas = null; up = false; row.classList.add('hidden'); };
  box.onchange = () => { store.set(KEY, box.checked ? null : 'on'); follow(); };
  borrow({
    show(c) { canvas = c; row.classList.remove('hidden'); follow(); },
    hide() { if (up) o.hide(); over(); },
    fail() { if (up) o.fail(); over(); },
  });
}
