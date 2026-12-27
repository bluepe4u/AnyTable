# How the articles are written

Read this before writing an article for `content/blog`, then read two of the finished ones aloud:
`house-rules-tested` and `mafia-how-many`, in the language you are writing. `check.js` catches stock
phrases; it can't tell whether an article is worth reading. This page is about that.

It comes from an outside reading of the first four articles by somebody who hadn't seen how they were made.

## Why they work

Each one answers a practical question straight away, then reports something we found by counting and
didn't expect. Copy that. The tables, the bots and the open script are only how those four did it.

The speaker runs these games, got curious and counted. "You" is a person planning an evening with
friends. The tone is calm and dry, and on the reader's side. It doubts in specifics ("Nobody in it
bluffs, so expect the Mafia to do better"), and it says so when a guess was wrong ("We expected to see
that and didn't"). It never hypes, tells the history of the game, announces a joke or ends on a sales pitch.

## In every article

1. The first two sentences answer the title's question with something usable tonight.
2. At least one finding goes against the common advice or our own guess, and the text says so.
3. Every surprising number gets a cause the reader can retrace by hand. The best passage so far is the
   ninth Mafia player: count the votes and you see it yourself.
4. A number has its sample, conditions and unit, and becomes an evening: 76 hands is two and a half hours.
   Differences too small to matter are called that next to the table, not at the end.
5. A claim passes its own test. If the article says yes-or-no questions are bad, none of its questions is one.
   If it guesses what other players would do, run it: the bots that hoard cash proved our guess wrong.
6. Where a table offers two rows for the same group, say which one to take.
7. Limits say which way a real evening will differ and what still holds.
8. The site appears only where it solves the problem of that paragraph. If its default setting or an older
   article gives worse advice, say so and correct the older one.
9. Every section has one detail from a real table: a person, an object, a spoken line. Humour is one
   clause, about people: "whoever is behind will never agree to it later".
10. Headings state a finding or tell the reader what to do. A long explanation is followed by a short verdict.

## Different every time

- **The evidence.** Not a simulation each time: count a list, time real evenings, compare rulebooks, follow
  one game from start to end. Never invent a test or a friend.
- **The opening and the ending.** No kind twice in a row. The text stops on something useful.
- **The shape.** At most every second article leads with a table. The order of sections follows the reader's
  questions, not "bots, table, surprise, caveats".
- **Habits to ration:** one "if your friends" or "at your table", one "in the lobby" per article; no "X doesn't
  do Y" heading in two articles running; "the script is open" goes into the sentence about the method; no
  confession about our own product unless there is a real one.

## Russian

Write it from the facts, not from the English. The two versions share the numbers and the order, not the
sentences. Read it aloud. Good lines to aim for: «посадили за стол четырёх ботов», «мафия сидит за 3 дверями
из 9», «Договоритесь, пока в банке ещё пусто».

- Explain every shortened table heading under the table.
- Ordinals take an ending: «16-й раздачи».
- Look for a wording without gender when a line speaks to the reader or a player: «Что у тебя в руках?».
- Watch for words that mean something else in the game: «живой мафиози» is one who hasn't been killed.

## Order of work

1. Check what people type: Google's and Yandex's suggestions for the topic, in both languages.
2. Count first, write second. The result may contradict the article you had in mind.
3. Write, then check each claim against the numbers or the code.
4. `node tools/blog/check.js`, and a test in `test/blog-text.test.js` for numbers that depend on the games.
5. Give the text alone to a reader who hasn't seen the work, and ask what they doubt.
6. The owner reads it before it goes live. Merging publishes it.
