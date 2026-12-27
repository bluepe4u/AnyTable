'use strict';

// Loaded into the server process by discord.test.js only: stands in for Discord's two answers to a
// sign-in, so the test needs no real app. "code-<id>-<name in hex>" is that account's one-time code.
const real = globalThis.fetch;
const used = new Set();
globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith('https://cdn.discordapp.com/avatars/')) {
    await new Promise(r => setTimeout(r, 4000)); // comes after the player has sat down
    return new Response(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'icon-48.png')));
  }
  if (!String(url).startsWith('https://discord.com/api/')) return real(url, options);
  if (String(url).endsWith('/oauth2/token')) {
    const code = options.body.get('code');
    if (used.has(code) || !code.startsWith('code-')) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    used.add(code);
    return Response.json({ access_token: `at.${code}` });
  }
  const [, id, name] = options.headers.Authorization.split('-');
  return Response.json({ id, username: 'someone', global_name: Buffer.from(name, 'hex').toString(), avatar: 'a'.repeat(32) });
};
