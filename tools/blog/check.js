'use strict';

// Checks the articles in content/blog for filler text: the stock phrases, vague claims and padded
// shapes that make a text read as if nobody wrote it. `npm test` runs it (test/blog-text.test.js);
// by hand, with the line of each problem:
//   node tools/blog/check.js [files...]
// A phrase that is right in its place goes in ALLOWED with the reason, not out of the lists.

const fs = require('fs');
const path = require('path');
const { slugify } = require('../../src/blog');

const ROOT = path.join(__dirname, '..', '..');

const DIR = path.join(ROOT, 'content', 'blog');

// ---------- words ----------
const STOCK = {
  en: [
    // stock openings and closings
    /in today's/, /in the world of/, /in the realm of/, /when it comes to/, /look no further/, /whether you(?:'re| are) an? /, /(?:let's|let us) (?:dive|explore|take a look|break)/, /dive (?:in|deep|into)/,
    /without further ado/, /in conclusion/, /to sum up/, /in summary/, /at the end of the day/, /^(?:overall|ultimately|remember|in short),/, /happy (?:gaming|playing)/, /so,? what are you waiting for/, /gather your friends/, /grab your friends/,
    // announcing instead of saying
    /it(?:'s| is) (?:important|worth|crucial|essential) (?:to )?(?:not(?:e|ing)|remember|mention)/, /here's the (?:thing|kicker|catch)/, /the best part\?/, /the (?:result|answer|catch|trick|secret|problem)\?/, /that being said/, /having said that/, /as we(?:'ve| have) seen/, /this (?:article|guide) (?:will|covers|explores)/, /in this (?:article|guide|post)/,
    // the "not X but Y" reflex
    /not only\b.{0,80}\bbut/, /(?:isn't|is not|aren't|it's not|not) (?:just|merely|simply) (?:about )?.{0,60}(?:[,;:.] ?(?:it's|it is|they're|but))/, /more than just/, /it's not about/,
    // inflated words
    /\bdelv(?:e|es|ing)\b/, /tapestry/, /testament to/, /\bvibrant\b/, /\bbustling\b/, /\bembark/, /\bunleash/, /\bunlock(?:s|ing)?\b/, /\belevat(?:e|es|ing)\b/, /\bseamless/, /game[- ]changer/, /\bcrucial/, /\bpivotal/, /\brobust\b/, /\bleverag/, /\bfoster(?:s|ing)?\b/, /\bshowcas/, /\bunderscor/, /\blandscape\b/, /\brealm\b/, /\bnestled\b/, /ever-(?:evolving|changing)/, /\bunforgettable/, /\bmemorable/, /next level/, /\bultimate\b/, /\bthrilling/, /\bexhilarat/, /\bimmersive/, /\bengaging\b/, /\bexciting\b/, /\bfascinating/, /\bplethora/, /\bmyriad/, /\ba wide range of/, /\bintricate/, /\bmeticulous/, /\bharness/, /\bspark(?:s|ing)? (?:joy|laughter|conversation)/, /\bperfect (?:for|way|blend|balance)/, /\bmust-have/, /\bessential\b/, /\benhanc/, /\bstreamlin/, /\bdynamic\b/, /\bkey takeaway/, /\btimeless/, /\bbeloved\b/,
  ],
  ru: [
    /в современном мире/, /в наше время/, /в мире (?:игр|мафии|покера)/, /ни для кого не секрет/, /не секрет,? что/, /давайте (?:разбер|рассмотр|погруз|узна)/, /погрузи(?:ться|тесь|мся)/, /окун(?:уться|итесь|ёмся|емся)/, /без лишних слов/, /в заключение/, /подводя итог/, /подведём итог/, /таким образом/, /как мы видим/, /^(?:итак|в целом|помните|в общем),?/, /приятной игры/, /зовите друзей/, /соби(?:райте|рай) друзей/,
    /(?:стоит|важно|следует|нужно|необходимо|хочется) (?:отметить|помнить|понимать|подчеркнуть|упомянуть)/, /в этой статье/, /в данной статье/, /(?:результат|итог|ответ|секрет|проблема)\?/, /самое интересное\?/, /дело в том,? что/, /другими словами/,
    /не только .{0,80}но и/, /не просто .{0,60}(?:, а|— а| а )/, /это не про /, /больше,? чем просто/,
    /неотъемлем/, /играет (?:важную|ключевую|большую) роль/, /незабываем/, /увлекательн/, /захватывающ/, /уникальн/, /идеальн/, /поистине/, /по-настоящему/, /(?:^|\s)явля(?:ется|ются)/, /(?:^|\s)данн(?:ый|ая|ое|ые|ого|ой|ых|ому) /, /осуществля/, /в рамках/, /на сегодняшний день/, /широк(?:ий|ого) (?:спектр|выбор)/, /открыва(?:ет|ют) (?:новые )?возможности/, /раскрыть потенциал/, /ключев(?:ой|ая|ое|ые) /, /новый уровень/, /атмосфер(?:а|у|ы) (?:веселья|азарта|интриги|загадочности)/, /незаменим/, /непревзойд/, /максимальн(?:о|ый) /, /позволя(?:ет|ют) вам/, /обеспечива(?:ет|ют)/, /яркие эмоции/, /море (?:эмоций|веселья)/, /любим(?:ая|ый|ую) (?:всеми|многими)/,
  ],
};
// a claim that leans on nobody in particular
const VAGUE = {
  en: [/studies (?:show|suggest)/, /research (?:shows|suggests)/, /experts (?:say|agree|recommend)/, /(?:most|many|some) (?:people|players|experts) (?:agree|say|believe|think|consider)/, /it is (?:widely|well|commonly) known/, /everyone knows that/, /widely (?:considered|regarded)/, /is often (?:considered|regarded|seen)/, /arguably/, /countless/, /millions of/],
  ru: [/исследовани(?:я|е) показыва/, /эксперты (?:считают|советуют|рекомендуют)/, /(?:многие|большинство|некоторые) (?:игроки|игроков|люди|людей|эксперты)? ?(?:считают|говорят|думают|согласны|полагают)/, /как известно/, /всем известно/, /принято считать/, /считается,? что/, /бесчисленн/, /миллионы (?:людей|игроков)/, /пожалуй,? (?:самый|самая|самое|лучш)/],
};
const LAST_HEADINGS = /^(?:conclusion|final thoughts|summary|wrapping up|the bottom line|key takeaways|заключение|итоги?|вывод(?:ы)?|подведём итоги|в заключение)$/i;
const ALLOWED = [
  // { file: 'name.md', text: 'the exact phrase', why: 'reason' },
];

// On the site since October 2026, written before this check: only their words are checked, not their shape.
const OLDER = ['mafia-rules-roles.md', 'mafia-rules-roles.ru.md', 'poker-hand-rankings.md', 'poker-hand-rankings.ru.md'];

// ---------- reading a file ----------
function read(file) {
  const text = fs.readFileSync(file, 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file}: no front matter`);
  const meta = Object.fromEntries(m[1].split('\n').map(l => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map(x => [x[1], x[2].trim()]));
  return { file: path.basename(file), meta, body: m[2].trim(), offset: m[1].split('\n').length + 2 };
}
const strip = s => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`>#]/g, '').replace(/\s+/g, ' ').trim();
const wordsOf = s => strip(s).toLowerCase().match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || [];
const isTable = l => /^\s*\|/.test(l);
const isHeading = l => /^#{1,6} /.test(l);
const isItem = l => /^\s*(?:[-*]|\d+\.) /.test(l);
// 1,500 in English and 1500 in Russian are the same number, and so are 1.5 and 1,5
const numbersOf = s => (strip(s).replace(/(\d),(\d{3})(?!\d)/g, '$1$2').match(/\d+(?:[.,]\d+)?/g) || []).map(n => n.replace(',', '.'));

// what each article claims in tables, as numbers only: the two languages must agree
const tableNumbers = a => a.body.split('\n').filter(isTable).flatMap(numbersOf);

// ---------- one article ----------
function check(a) {
  const out = [];
  const { lang } = a.meta;
  const lines = a.body.split('\n');
  const say = (i, what, quote = '') => {
    if (ALLOWED.some(x => x.file === a.file && quote && x.text.toLowerCase() === quote.toLowerCase())) return;
    out.push({ file: a.file, line: i === null ? 1 : i + a.offset + 1, what, quote });
  };
  const scan = (text, i) => {
    const s = strip(text);
    for (const [name, lists] of [['stock phrase', STOCK], ['claim without a source', VAGUE]]) {
      for (const re of lists[lang]) { const m = new RegExp(re.source, 'iu').exec(s); if (m) say(i, name, m[0].trim()); }
    }
  };
  for (const [k, v] of Object.entries(a.meta)) if (/^["']|["']$/.test(v)) say(null, `quotes around ${k} would be shown on the page`);
  scan(a.meta.title, null);
  scan(a.meta.description, null);
  lines.forEach((l, i) => l.trim() && scan(l, i));
  if (OLDER.includes(a.file)) return out;

  // the search result: a title that fits and a description that isn't cut
  if (a.meta.title.length > 70) say(null, `title is ${a.meta.title.length} characters, at most 70`);
  if (a.meta.description.length < 80 || a.meta.description.length > 175) say(null, `description is ${a.meta.description.length} characters, wanted 80 to 175`);

  const prose = lines.map((l, i) => ({ l, i })).filter(({ l }) => l.trim() && !isTable(l) && !isHeading(l));
  const words = prose.reduce((n, { l }) => n + wordsOf(l).length, 0);

  // the answer comes first: the opening paragraph has a number or a bold line, and it isn't an essay
  const first = prose[0];
  if (!first || (!/\d/.test(first.l) && !/\*\*/.test(first.l))) say(first ? first.i : 0, 'the first paragraph gives no number and no answer in bold');
  if (first && wordsOf(first.l).length > 80) say(first.i, `the first paragraph is ${wordsOf(first.l).length} words, at most 80`);

  // something to look at: a table or a real list, and enough numbers for the length
  if (!lines.some(isTable) && lines.filter(isItem).length < 10) say(0, 'no table and no list of examples');
  const numbers = lines.flatMap(numbersOf).length;
  if (numbers < words / 40) say(0, `${numbers} numbers in ${words} words: too few facts`);

  lines.forEach((l, i) => {
    if (isHeading(l)) {
      const h = l.replace(/^#+ /, '').trim();
      if (LAST_HEADINGS.test(h)) say(i, 'a closing section that repeats the article', h);
      if (lang === 'en' && (h.split(' ').slice(1).filter(w => /^[A-Z][a-z]/.test(w)).length > 2)) say(i, 'Title Case Heading', h);
    }
    if (/!(?!\[)/.test(strip(l).replace(/[«"].*?[»"]/g, ''))) say(i, 'exclamation mark');
    if (/[\u{1F300}-\u{1FAFF}\u2705\u2728]/u.test(l)) say(i, 'emoji');
  });

  // dashes: English does without them; Russian needs some, not one in every sentence
  const dashes = prose.filter(({ l }) => /\s[—–]\s|\w—\w/.test(l));
  if (lang === 'en') for (const { i } of dashes) say(i, 'long dash');
  const dashCount = prose.reduce((n, { l }) => n + (l.match(/\s[—–]\s/g) || []).length, 0);
  if (lang === 'ru' && dashCount > words / 45) say(0, `${dashCount} dashes in ${words} words, at most 1 in 45`);

  // sentences: none too long to follow, and not all of one length
  const sentences = prose.filter(({ l }) => !isItem(l)).flatMap(({ l, i }) => strip(l).split(/(?<=[.?!:])\s+(?=[\p{Lu}\p{N}«"])/u).map(s => ({ n: wordsOf(s).length, s, i }))).filter(x => x.n);
  for (const { n, s, i } of sentences) if (n > 34) say(i, `a sentence of ${n} words`, s.slice(0, 60));
  const mean = sentences.reduce((t, x) => t + x.n, 0) / sentences.length;
  const spread = Math.sqrt(sentences.reduce((t, x) => t + (x.n - mean) ** 2, 0) / sentences.length);
  if (sentences.length > 15 && spread < 4) say(0, `sentences are all about ${Math.round(mean)} words long`);

  // lists where every item is "Bold label. Explanation."
  const items = lines.filter(isItem), bold = items.filter(l => /^\s*(?:[-*]|\d+\.) \*\*/.test(l));
  if (items.length >= 8 && bold.length > items.length * 0.6) say(0, `${bold.length} of ${items.length} list items start with a bold label`);

  // the same words twice, and three sentences in a row that begin the same way
  const seen = new Map();
  for (const { l, i } of prose) {
    const w = wordsOf(l);
    for (let k = 0; k + 7 <= w.length; k++) {
      const gram = w.slice(k, k + 7).join(' ');
      if (seen.has(gram) && seen.get(gram) !== i) { say(i, 'said twice', gram); break; }
      seen.set(gram, i);
    }
  }
  for (let k = 2; k < sentences.length; k++) {
    const [x, y, z] = [k - 2, k - 1, k].map(j => wordsOf(sentences[j].s)[0]);
    if (x && x === y && y === z) say(sentences[k].i, 'three sentences in a row begin with', x);
  }

  // it's an article, not an advert
  const name = lines.join('\n').match(/Houseruled/g) || [];
  if (name.length > 4) say(0, `the site is named ${name.length} times, at most 4`);
  // links stay on the site or go to the scripts behind the numbers, which must be there
  lines.forEach((l, i) => {
    for (const [, href] of l.matchAll(/\]\(([^)]*)\)/g)) {
      const ours = /^https:\/\/github\.com\/bluepe4u\/AnyTable\/blob\/main\/(.+)$/.exec(href);
      if (ours ? !fs.existsSync(path.join(ROOT, ours[1])) : !href.startsWith('/')) say(i, ours ? 'link to a file that is not in the repository' : 'link to another site', href);
    }
  });
  return out;
}

// ---------- all of them together ----------
function checkAll(files = fs.readdirSync(DIR).filter(f => f.endsWith('.md')).sort().map(f => path.join(DIR, f))) {
  const all = files.map(read);
  const out = all.flatMap(check);
  const slugs = new Set(all.map(a => slugify(a.meta.slug || a.meta.title)));
  for (const a of all) {
    // links between articles lead somewhere
    for (const [, slug] of a.body.matchAll(/\]\(\/blog\/([\w-]+)\/\)/g)) if (!slugs.has(slug)) out.push({ file: a.file, line: 1, what: 'link to an article that does not exist', quote: slug });
    // the other language says the same: as many sections, the same numbers in the tables
    const b = all.find(x => x !== a && x.meta.group === a.meta.group);
    if (!b || a.meta.lang !== 'en') continue;
    const heads = x => x.body.split('\n').filter(isHeading).length;
    if (heads(a) !== heads(b)) out.push({ file: b.file, line: 1, what: `${heads(b)} headings, the English one has ${heads(a)}`, quote: '' });
    if (tableNumbers(a).join(' ') !== tableNumbers(b).join(' ')) out.push({ file: b.file, line: 1, what: 'numbers in the tables differ from the English article', quote: '' });
  }
  // sentences copied from one article to another
  const seen = new Map();
  for (const a of all) for (const l of a.body.split('\n')) {
    if (isTable(l) || isHeading(l)) continue;
    const w = wordsOf(l);
    for (let k = 0; k + 9 <= w.length; k++) {
      const gram = w.slice(k, k + 9).join(' ');
      if (seen.has(gram) && seen.get(gram) !== a.file) { out.push({ file: a.file, line: 1, what: `same words as ${seen.get(gram)}`, quote: gram }); break; }
      seen.set(gram, a.file);
    }
  }
  return out;
}

module.exports = { read, check, checkAll, tableNumbers };

if (require.main === module) {
  const files = process.argv.slice(2);
  const found = files.length ? checkAll(files) : checkAll();
  for (const p of found) console.log(`${p.file}:${p.line}  ${p.what}${p.quote ? `: "${p.quote}"` : ''}`);
  console.log(found.length ? `${found.length} problems` : 'no problems');
  process.exitCode = found.length ? 1 : 0;
}
