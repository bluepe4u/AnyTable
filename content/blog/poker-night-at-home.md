---
slug: poker-night-at-home
lang: en
group: poker-night
game: poker
title: Poker home game setup: chips per player, blinds and game length
description: How many chips to give each player, when to raise the blinds, and how many hands until one player has everything, for 4, 6 and 9 players at the table.
tags: poker home game, poker blinds structure, how many chips per player, poker night, texas holdem at home
---
For six friends and one evening: **500 in chips each (22 chips), blinds of 5 and 10, blinds up every 10 hands**. In our simulation such a game took 76 hands from the first deal to the last player standing. At two minutes a hand that is about two and a half hours.

## Pick a length

We had bots play 300 whole games for each row on the rules of [our poker table](/poker/). Everyone started with 500 and nobody bought back in.

| Players | Hands per blind level | Hands until one player has it all | 10% of games end by | 10% go past |
|---|---|---|---|---|
| 4 | 5 | 37 | 24 | 46 |
| 4 | 10 | 61 | 30 | 79 |
| 4 | 15 | 76 | 34 | 109 |
| 6 | 5 | 46 | 35 | 56 |
| 6 | 10 | 76 | 44 | 96 |
| 6 | 15 | 104 | 57 | 136 |
| 9 | 5 | 53 | 43 | 62 |
| 9 | 10 | 93 | 64 | 107 |
| 9 | 15 | 123 | 80 | 152 |

A blind level is how long the blinds stay the same. Time your first ten hands and multiply. A table that chats and shuffles by hand is slower than one where the site deals.

If the blinds never go up, there is no telling. Six players needed 302 hands in a typical game, and one game in ten went past 879. That suits a night where people come and go and you stop at midnight, not one that needs a winner.

## The blinds

| Level | Small blind | Big blind |
|---|---|---|
| 1 | 5 | 10 |
| 2 | 10 | 20 |
| 3 | 15 | 30 |
| 4 | 20 | 40 |
| 5 | 25 | 50 |
| 6 | 30 | 60 |
| 7 | 40 | 80 |
| 8 | 50 | 100 |
| 9 | 75 | 150 |
| 10 | 100 | 200 |

Everyone starts with 50 big blinds, which leaves room to fold for a while and wait for cards. At level 8 the same 500 is 5 big blinds, and there is nothing left to do but go all-in or fold. That is what ends the evening. Our own table has one more step after the first, 8 and 15, because it doesn't need real chips to pay it. The simulation used that step, so a game on the schedule above ends a little sooner.

Count hands or set a timer, whichever your group won't forget. Hands are fairer, since a slow player can't talk through a level.

## The chips

Three values are enough. For 500 per player:

| Value | Chips per player | Worth | For 6 players | For 9 players |
|---|---|---|---|---|
| 5 | 10 | 50 | 60 | 90 |
| 25 | 10 | 250 | 60 | 90 |
| 100 | 2 | 200 | 12 | 18 |
| Total | 22 | 500 | 132 | 198 |

Count 22 chips a head for any other number: 44 for two players, 66 for three, 88 for four, 110 for five, 154 for seven and 176 for eight. A set of 300 chips covers nine players if it has 90 of each of the two small values. From level 8 on nothing needs fives any more, so swap them for bigger chips.

## Someone will be out early

With six players and blinds up every 10 hands, the first player was out by hand 16 in half of our games. Sixty hands were still to come. Three ways to deal with it:

- Allow buying back in for the first three levels, and close it when level 4 starts. The table above doesn't count this, so expect a longer night.
- Start with 1,000 instead of 500. The first exit moved from hand 16 to hand 23, and the whole game from 76 hands to 97.
- Have a second game ready for whoever is out. [Find the spy](/spy/) needs only three people.

## Before the first deal

Settle these before anyone has chips in the middle:

- How long a player may think. Our table gives 30 seconds.
- Whether people may buy back in, how often and until when.
- What happens to someone who leaves early. The simplest answer is that their chips go out of play.
- Which hand beats which. Print [the ten hands in order](/blog/poker-hand-rankings/) or keep them open on a phone.

If you play on Houseruled, the host sets the stack, the blinds and "Blinds up every … hands" in the lobby, and the table does the counting. The chips there are free and worth no money.

## How we counted

The bots estimate their chance to win, compare it with the price of a call, and with fewer than ten big blinds either go all-in or fold. We also ran looser bots that call too much. Their games were 13% to 29% shorter, and the first player was out around hand 5. If your friends like to see every flop, plan for the shorter end. The script is [open](https://github.com/bluepe4u/AnyTable/blob/main/tools/blog/poker-night.js).
