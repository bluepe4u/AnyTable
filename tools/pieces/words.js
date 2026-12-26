'use strict';

// The words printed on the home page's mats, in both languages, as public/i18n.js and site/games.js
// have them now. stills.js draws them and keeps a copy in words.json; test/stills.test.js compares.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

module.exports = async function words() {
  const { GAMES } = await import('../../site/games.js');
  const box = vm.createContext({ document: { documentElement: {} }, navigator: { language: 'en' } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'i18n.js'), 'utf8'), box);
  const say = lang => { vm.runInContext(`lang = '${lang}'`, box); return GAMES.map(g => ({ id: g.id, name: box.t(`site.${g.key}`), sub: box.t('hub.players', { n: g.players }), text: box.t(`hub.desc.${g.desc}`) })); };
  return { en: say('en'), ru: say('ru') };
};
