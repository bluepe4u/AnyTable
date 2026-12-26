---
slug: how-many-mafia
lang: en
group: how-many-mafia
game: mafia
title: How many Mafia for 4 to 15 players, with the town's odds
description: A table of Mafia setups for 4 to 15 players and how often the town wins each one, counted over 100,000 simulated games per setup. Includes a fix for 6 and 7 players.
tags: how many mafia, mafia for 7 players, mafia for 9 players, mafia for 12 players, mafia balance
---
With 8 players, take **2 Mafia, a Cop and a Doctor**. The town then wins 41% to 59% of games, depending on how well it votes. The table has a setup for every group from 4 to 15. We got the numbers by simulating each setup 100,000 times under the rules of [our Mafia](/mafia/), where the game starts with a night and the Mafia kills on it.

## The table

| Players | Mafia | Other roles | Town wins, blind vote | Town wins, sharp vote |
|---|---|---|---|---|
| 4 | 1 | Cop | 49% | 61% |
| 5 | 1 | Cop, Doctor | 49% | 61% |
| 6 | 1 | Cop, Doctor | 63% | 77% |
| 6 | 2 | Cop, Doctor | 30% | 44% |
| 7 | 1 | Cop, Doctor | 60% | 74% |
| 7 | 2 | Cop, Doctor | 31% | 44% |
| 8 | 2 | Cop, Doctor | 41% | 59% |
| 9 | 2 | Cop, Doctor, Singer | 46% | 64% |
| 9 | 3 | Cop, Doctor, Singer | 28% | 44% |
| 10 | 2 | Cop, Doctor, Singer | 50% | 69% |
| 10 | 3 | Cop, Doctor, Singer | 32% | 50% |
| 11 | 2 | Cop, Doctor, Singer | 51% | 70% |
| 11 | 3 | Cop, Doctor, Singer | 34% | 54% |
| 12 | 3 | Cop, Doctor, Singer | 37% | 58% |
| 12 | 4 | Cop, Doctor, Singer | 24% | 41% |
| 13 | 3 | Cop, Doctor, Singer | 39% | 60% |
| 14 | 3 | Cop, Doctor, Singer | 42% | 64% |
| 15 | 4 | Cop, Doctor, Singer | 30% | 52% |

The Singer visits one player each night, and that player misses their move. A blind vote means the town throws out someone at random unless the Cop has found a Mafia member. In a sharp vote each Mafia member is twice as likely to go as each innocent player. If your friends are good at catching liars, read the last column. With 9 or 12 players take the smaller number of Mafia. With 10 or 11, take three for sharp friends and two for everyone else. Our rooms seat 12, so the rows from 13 up are for a real table with someone to run the night.

## Six and seven players: how well do your friends lie?

Neither row for 6 or 7 is close to even. One Mafia member is too few and two are too many. There are two ways out, and the choice depends on your liars.

If nobody at the table lies well, take two Mafia and change the first night: everyone wakes up and does their job, but nobody dies.

| Players | Mafia | First night | Town wins, blind vote | Town wins, sharp vote |
|---|---|---|---|---|
| 6 | 2 | Kill | 30% | 44% |
| 6 | 2 | No kill | 40% | 52% |
| 7 | 2 | Kill | 31% | 44% |
| 7 | 2 | No kill | 48% | 64% |

On Houseruled, set two Mafia in the lobby, which starts with one, and turn off "Mafia kill on the first night". It also means nobody has to sit out before they have said a word.

If somebody does lie well, keep one Mafia member and the normal first night. We let every Mafia member who was about to be voted out claim to be the Cop, once, and had the town believe half of them. One Mafia member then gave the town 50% to 60% at six players and 48% to 59% at seven. Two Mafia with a quiet first night dropped to 35% to 44% at six.

## One in three is hard on the town

You will often see the advice to take one Mafia member for every three players. That gives 2 at six, 3 at nine and 4 at twelve, and in all three the town loses more than half the time even with a sharp vote. Our own lobby suggested the same split until December 2026, when we counted these games. Now it starts from one in four, rounded down: one up to seven players, two from eight to eleven and three at twelve.

## A ninth player doesn't help the town

Take away the special roles and count the votes. Eight players with two Mafia lose one at night, one by vote, one at night and one by vote. If both votes hit innocent people, it is two against two and the Mafia has won. The town had two chances.

With nine players the town still gets two. The extra person only adds one more innocent to hit by mistake, and the town's odds in a blind vote drop from 23% to 16%. A tenth player buys a third vote, and the odds climb to 30%.

With a Cop and a Doctor (and no Singer) the ninth player still adds nothing: 41% at eight, 40% at nine. If you are nine, add the Singer, as in the table, or let a friend who would rather watch do so.

## What each role adds

Ten players, three Mafia, blind vote:

| Roles in play | Town wins |
|---|---|
| None | 12% |
| Cop | 20% |
| Cop, Doctor | 25% |
| Cop, Doctor, Singer | 32% |

The Cop is worth the most, and the other two need one. Leave the Cop out and the Doctor and the Singer together only lift the town from 12% to 13%. Like the ninth player, one saved life doesn't buy another vote.

With a Cop in play the Singer is worth as much as the Doctor, because visiting any one Mafia member cancels the whole kill. On the first night that is 3 people out of the 9 the Singer can visit, so even a random visit stops the kill one time in three. What each role may and may not do is in [the full rules](/blog/mafia-game-rules-and-roles/).

## What the simulation leaves out

In the tables nobody bluffs. The Cop keeps quiet until they find a Mafia member, then tells everyone, and the town believes it. A real Mafia member can claim to be the Cop. Allow each of them that one lie, as above, and the town at eight players wins 33% to 46% of games instead of 41% to 59%. Every setup in the table moves the same way. Use the table to compare setups with each other. The script is [open](https://github.com/bluepe4u/AnyTable/blob/main/tools/blog/mafia-odds.js) if you want to try your own mix of roles.
