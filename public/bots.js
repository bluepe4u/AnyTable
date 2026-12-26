'use strict';

// Bots in the games (src/bots on the server): the button that starts a game with them at once, the one
// that adds a bot in the lobby, and the note that such a game counts for nothing.
const Bots = (() => {
  const play = $('#botsBtn');
  const add = $('#addBot');
  const withBots = () => !!(state && state.players.some(p => p.bot));

  // locked until the answer: a double tap would open two rooms
  async function once(button, event, payload = {}) {
    button.disabled = true;
    await send(event, { ...payload, lang });
    button.disabled = false;
  }
  play.onclick = () => once(play, 'create', { withBots: true });
  add.onclick = () => once(add, 'addBot');

  return {
    withBots,
    // part of every render
    update() {
      add.classList.toggle('hidden', !isHost() || state.players.length >= state.maxPlayers);
      $('#botsNote').classList.toggle('hidden', !withBots());
    },
    // under the results
    note: () => (withBots() ? `<p class="muted small-text">${esc(t('bots.note'))}</p>` : ''),
  };
})();
