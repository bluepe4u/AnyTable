'use strict';

// The names and texts of the Kingdoms cards, in both languages.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { CHARACTERS, DISTRICTS, UNIQUE } = require('../src/citadels/cards');

// The site's dictionaries as a page has them; `say` renders a text the way the page does.
const page = vm.createContext({ document: { documentElement: {} }, navigator: { language: 'en' }, localStorage: { getItem: () => null, setItem: () => {} } });
for (const file of ['i18n.js', 'kingdoms/cit-i18n.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), page, { filename: file });
const DICT = vm.runInContext('DICT', page);
const say = (lang, key, params) => { page.setLang(lang); return page.t(key, params); };

test('every character and district has a name of its own, and every wonder a text, in both languages', () => {
  for (const lang of ['en', 'ru']) {
    for (const [prefix, ids] of [['char.', Object.keys(CHARACTERS)], ['d.', Object.keys(DISTRICTS)]]) {
      const names = ids.map(id => DICT[lang][prefix + id]);
      assert.deepStrictEqual(ids.filter((_, i) => !names[i]), [], `${lang}: names`);
      assert.deepStrictEqual(names.filter((n, i) => names.indexOf(n) !== i), [], `${lang}: the same name twice`);
    }
    assert.deepStrictEqual(Object.keys(UNIQUE).filter(id => !DICT[lang][`d.${id}.text`]), [], `${lang}: wonders without a text`);
  }
});

// Names the game no longer uses, as they would stand in a sentence. The King and Зодчий stay.
const OLD = {
  en: /\b(Witch|Assassin|Thief|Magician|Abbot|Bishop|Merchant|Architect|Diplomat|Warlord|Queen|Haunted Quarter|Stables|the Keep|Armory|Framework|Statue|Basilica|Museum|Monument|Poor House|Observatory|Ivory Tower|Laboratory|Smithy|Factory|Quarry|Capitol|Map Room|Imperial Treasury|Wishing Well|Necropolis|Great Wall|Library|School of Magic|Dragon Gate|Gold Mine|Park|Thieves’ Den|Secret Vault|Manor|Temple|Church|Monastery|Cathedral|Tavern|Trading Post|Docks|Harbor|Town Hall|Watchtower|Prison|Barracks|Fortress)\b/,
  ru: /(?<![а-яё])(Ведьм|Убийц|Вор(?![а-яё])|Вор[ауо]м?(?![а-яё])|Чароде|Аббат|Епископ|Куп[ец]|Дипломат|Кондотьер|Королев[аыеу](?![а-яё])|Квартал призраков|Конюш|Донжон|Арсенал|Строительны|Стату|Базилик|Музе|Монумент|Богадельн|Обсерватори|Башня из слоновой|Лаборатори|Кузниц|Мануфактур|Каменоломн|Капитоли|Картографическ|Имперск|Колодец желаний|Некропол|Великая стена|Библиотек|Школа магии|Врата дракона|Золотой рудник|Парк|Воровской|Тайник|Поместь|Храм|Церк|Монастыр|Таверн|Рынок|Фактори|Доки|Гавань|Ратуш|Дозорная|Тюрьм|Казарм|Крепост)/,
};

test('no text of the game uses an old name', () => {
  for (const lang of ['en', 'ru']) {
    const texts = Object.entries(DICT[lang]).filter(([k]) => /^(cit|err\.cit|char|d|seo\.kingdoms|gp\.kingdoms)\.|^rules\.cit$/.test(k));
    assert.ok(texts.length > 250, `${lang}: ${texts.length} texts checked`);
    // a text that is a function is checked by its source, which holds the words
    assert.deepStrictEqual(texts.filter(([, v]) => OLD[lang].test(String(v))).map(([k]) => k), []);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../site/pages/kingdoms.astro'), 'utf8'), OLD.en);
});

test('“The Anvil” has its article on the card and never twice in a sentence', () => {
  const anvil = say('en', 'd.smithy');
  assert.strictEqual(anvil, 'The Anvil');
  const p = { name: 'Ada', other: 'Bob', card: anvil, mine: anvil, theirs: anvil, gold: 5 };
  assert.strictEqual(say('en', 'cit.log.build', p), 'Ada builds the Anvil for 5 gold.');
  assert.strictEqual(say('en', 'cit.log.build', { ...p, card: 'Inn', framework: true }), 'Ada builds the Inn, clearing away the Building Site.');
  assert.strictEqual(say('en', 'cit.log.build', { ...p, card: 'Inn', necropolis: anvil }), 'Ada builds the Inn, tearing down the Anvil.');
  assert.strictEqual(say('en', 'cit.log.exchange', { ...p, gold: 0 }), 'Ada exchanges their Anvil for Bob’s Anvil.');
  assert.strictEqual(say('en', 'cit.log.destroy', p), 'Ada destroys Bob’s Anvil (paid 5).');
  assert.strictEqual(say('en', 'cit.log.armory', p), 'Ada blows up the Weapons Yard and destroys Bob’s Anvil.');
  assert.strictEqual(say('en', 'cit.target.theirs', p), 'Choose a district to take for your Anvil');
  assert.strictEqual(say('ru', 'cit.log.build', { ...p, card: say('ru', 'd.smithy') }), 'Ada строит квартал «Наковальня» за 5 золотых.');
});
