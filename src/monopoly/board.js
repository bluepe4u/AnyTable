'use strict';

// Tycoon's town: the 40 squares with their names, prices and rents, and the two card decks.
// A colour's street names fit the colour, so a set is easy to remember, and after brown the colours
// run like a rainbow from cold (cheap) to hot (expensive). The page shows amounts in $ in English and in
// ₽ in Russian.
//
// rent: [base, 1 house, 2, 3, 4, tower]; mortgage is half the price; unmortgaging costs +10%.
// Running games save squares by their number and cards by their id: change those only together
// with MonoRoom.upgradeCards in game.js.

const street = (group, price, house, rent, en, name, shortEn, short) => ({ type: 'street', name, en, group, price, rent, house, short, shortEn });
const station = (en, name, shortEn, short) => ({ type: 'railway', name, en, price: 210, short, shortEn });
const utility = (en, name, shortEn = en, short = name) => ({ type: 'utility', name, en, price: 160, short, shortEn });
const special = (type, en, name, more = {}) => ({ type, name, en, short: name, shortEn: en, ...more });
const rumours = () => special('chance', 'Rumours', 'Слухи');
const post = () => special('chest', 'Post', 'Почта');

// The last two names are the short ones drawn on the board; \u00ad marks where a long word may break.
const SQUARES = [
  special('go', 'Start', 'Старт'),
  street('brown', 50, 50, [5, 15, 40, 100, 170, 240], 'Gingerbread Street', 'Пряничная улица', 'Ginger\u00adbread', 'Пряничная'),
  post(),
  street('brown', 70, 50, [5, 20, 60, 160, 290, 420], 'Chocolate Square', 'Шоколадная площадь', 'Chocolate Sq', 'Шоколадная'),
  special('tax', 'Street Cleaning', 'Уборка улиц', { amount: 150 }),
  station('Port Station', 'Портовый вокзал', 'Port', 'Портовый'),
  street('darkblue', 90, 60, [5, 30, 85, 250, 380, 520], 'Midnight Street', 'Полуночная улица', 'Midnight St', 'Полуночная'),
  rumours(),
  street('darkblue', 100, 60, [5, 35, 95, 270, 410, 560], 'Moonlight Embankment', 'Лунная набережная', 'Moon\u00adlight Emb', 'Лунная наб.'),
  street('darkblue', 130, 60, [10, 45, 110, 310, 470, 620], 'Stargazer Hill', 'Холм Звездочёта', 'Star\u00adgazer Hill', 'Холм Звездочёта'),
  special('jail', 'The Queue', 'Очередь', { shortEn: 'Queue' }),
  street('lightblue', 140, 90, [10, 50, 145, 430, 600, 730], 'Herring Street', 'Селёдочная улица', 'Herring St', 'Селёдочная'),
  utility('Wind Farm', 'Ветропарк'),
  street('lightblue', 150, 90, [10, 55, 155, 460, 640, 770], 'Seagull Pier', 'Чаячий причал', 'Seagull Pier', 'Чаячий причал'),
  street('lightblue', 170, 90, [15, 65, 190, 510, 710, 910], 'Lighthouse Road', 'Маячная улица', 'Light\u00adhouse Rd', 'Маячная'),
  station('Lake Station', 'Озёрный вокзал', 'Lake', 'Озёрный'),
  street('green', 180, 110, [15, 70, 195, 540, 740, 930], 'Cabbage Lane', 'Капустный переулок', 'Cabbage Ln', 'Капустный'),
  post(),
  street('green', 190, 110, [15, 75, 210, 570, 770, 960], 'Frog Street', 'Лягушачья улица', 'Frog St', 'Лягушачья'),
  street('green', 210, 110, [20, 85, 230, 620, 820, 1020], 'Mint Street', 'Мятная улица', 'Mint St', 'Мятная'),
  special('parking', 'Town Fair', 'Ярмарка'),
  street('yellow', 220, 140, [20, 90, 245, 690, 860, 1040], 'Lemonade Street', 'Лимонадная улица', 'Lemonade St', 'Лимонадная'),
  rumours(),
  street('yellow', 230, 140, [20, 95, 260, 720, 890, 1070], 'Sunflower Boulevard', 'Подсолнечный бульвар', 'Sun\u00adflower Blvd', 'Подсолнечный'),
  street('yellow', 250, 140, [25, 105, 310, 770, 950, 1120], 'Noon Square', 'Полуденная площадь', 'Noon Sq', 'Полуденная'),
  station('Forest Station', 'Лесной вокзал', 'Forest', 'Лесной'),
  street('orange', 260, 160, [25, 110, 325, 790, 960, 1140], 'Fox Lane', 'Лисий переулок', 'Fox Ln', 'Лисий'),
  street('orange', 270, 160, [25, 115, 340, 810, 990, 1170], 'Pumpkin Row', 'Тыквенный ряд', 'Pumpkin Row', 'Тыквенный'),
  utility('Water Tower', 'Водонапорная башня', 'Water Tower', 'Водо\u00adнапорная башня'),
  street('orange', 290, 160, [30, 125, 370, 870, 1050, 1220], 'Copper Kettle Street', 'Улица Медного Чайника', 'Copper Kettle', 'Медный Чайник'),
  special('gotojail', 'Wrong Form!', 'Не та справка!'),
  street('pink', 300, 190, [30, 130, 385, 890, 1090, 1260], 'Peony Street', 'Пионовая улица', 'Peony St', 'Пионовая'),
  street('pink', 310, 190, [30, 135, 400, 920, 1120, 1290], 'Flamingo Boulevard', 'Бульвар Фламинго', 'Flamingo Blvd', 'Фламинго'),
  post(),
  street('pink', 330, 190, [35, 155, 460, 1010, 1220, 1420], 'Candyfloss Square', 'Площадь Сладкой Ваты', 'Candy\u00adfloss Sq', 'Сладкая Вата'),
  station('Mountain Station', 'Горный вокзал', 'Mountain', 'Горный'),
  rumours(),
  street('red', 360, 210, [40, 180, 510, 1110, 1310, 1520], 'Red Carpet Street', 'Улица Красной Дорожки', 'Red Carpet', 'Красная Дорожка'),
  special('tax', 'New Fountain', 'Новый фонтан', { amount: 120 }),
  street('red', 420, 210, [55, 210, 620, 1430, 1720, 2050], 'Applause Avenue', 'Проспект Аплодисментов', 'Applause Ave', 'Апло\u00adдисментов'),
];

const JAIL = 10; // the Queue
const GO_TO_JAIL = 30; // Wrong Form!
const RAILWAY_RENT = [30, 60, 110, 210]; // by how many stations the owner has
const UTILITY_RENT = [5, 10]; // times the dice, by how many of the two the owner has
const GROUPS = {};
SQUARES.forEach((sq, i) => { if (sq.group) (GROUPS[sq.group] ||= []).push(i); });
const isProperty = i => ['street', 'railway', 'utility'].includes(SQUARES[i].type);

// Card texts are translation keys (mono.card.<id>) on the client. Moves name square indexes.
const CHANCE = [ // Rumours
  { id: 'r.start', advance: 0 },
  { id: 'r.film', advance: 37 },
  { id: 'r.candyfloss', advance: 34 },
  { id: 'r.lighthouse', advance: 14 },
  { id: 'r.mushrooms', advance: 25 },
  { id: 'r.train', nearest: 'railway' },
  { id: 'r.lights', nearest: 'utility' },
  { id: 'r.address', back: 2 },
  { id: 'r.papers', jail: true },
  { id: 'r.pass', jailFree: true },
  { id: 'r.treasure', money: 120 },
  { id: 'r.cat', money: 60 },
  { id: 'r.tea', eachPlayer: -30 },
  { id: 'r.pigeons', repairs: [30, 110] },
  { id: 'r.umbrellas', money: -40 },
];

const CHEST = [ // Post
  { id: 'p.aunt', money: 180 },
  { id: 'p.deposit', money: 120 },
  { id: 'p.balcony', money: 100 },
  { id: 'p.recipe', money: 40 },
  { id: 'p.heating', money: 30 },
  { id: 'p.friend', money: 20 },
  { id: 'p.housewarming', eachPlayer: 15 },
  { id: 'p.fair', advance: 20 },
  { id: 'p.pass', jailFree: true },
  { id: 'p.box', jail: true },
  { id: 'p.parcel', money: -30 },
  { id: 'p.football', money: -60 },
  { id: 'p.band', money: -70 },
  { id: 'p.statue', money: -90 },
  { id: 'p.flowers', repairs: [35, 100] },
];

module.exports = { SQUARES, JAIL, GO_TO_JAIL, RAILWAY_RENT, UTILITY_RENT, GROUPS, CHANCE, CHEST, isProperty };
