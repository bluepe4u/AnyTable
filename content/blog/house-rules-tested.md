---
slug: house-rules-tested
lang: en
group: house-rules
game: tycoon
title: Monopoly house rules that make the game faster, tested by bots
description: Bots played 52,000 games at Monopoly's prices to see which house rules shorten it. The Speed Die and more cash help; the Free Parking jackpot barely matters.
tags: monopoly house rules, how to make monopoly faster, monopoly free parking rules, how long does monopoly take, monopoly speed die
---
The rule that decides whether a Monopoly night ends is trading. When our bots weren't allowed to swap streets, **68% of their games were still going after 300 rounds**. With trades, half the games were over in 175 turns, and Monopoly's own Speed Die brought that down to 101. We put the classic board's prices and rents into [Tycoon](/tycoon/), our property game, sat four bots down and tried twelve changes to the rules, 4,000 games for each.

## The results

| Rule changed | Turns in a typical game | Against the standard game |
|---|---|---|
| Standard rules | 175 | |
| Speed Die from the first turn, uneven building, start with $2,500 | 88 | -50% |
| Speed Die by the official rules, start with $2,500 | 101 | -42% |
| Speed Die, start with the usual $1,500 | 127 | -27% |
| Start with $2,500 instead of $1,500 | 142 | -19% |
| Free Parking jackpot and double salary together | 164 | -6% |
| Double salary for landing exactly on GO | 168 | -4% |
| Taxes and fees go into a Free Parking jackpot | 169 | -3% |
| No auction when a player doesn't buy a street | 181 | +3% |
| Jackpot, double salary, no auctions, no rent from jail | 184 | +5% |
| No rent for an owner who is in jail | 191 | +9% |
| Start with $1,000 instead of $1,500 | 216 | +23% |
| No trades | over 1,200 | not finished |

"Typical" is the median: half the games were shorter and half were longer. A turn is one player's go. The standard 175 make 51 rounds, with fewer and fewer players left in them. Two runs of the same rule can differ by five turns, so the rows between 164 and 184 are small effects at best.

Time a few of your own turns to get hours. At one minute a turn the standard game takes 3 hours, the official Speed Die an hour and 40 minutes and the quickest row an hour and a half.

## What the official rules say

Four of the changes in the table are arguments people have at the board, so here is what Monopoly's own rules say about them:

- Free Parking pays nothing. Taxes and fees go to the bank.
- Landing on GO pays $200, the same as passing it.
- A street you land on and don't buy is auctioned, and you may bid too.
- You collect rent while you sit in jail.

The Speed Die is official as well. Everyone gets an extra $1,000 at the start and rolls the third die once they have passed GO for the first time. Don't skip the money: with the die alone a game took 127 turns, with the extra $1,000 it took 101.

## Free Parking money didn't slow the game down

The usual complaint about house rules is that a jackpot keeps players alive who should be broke. We expected to see that and didn't. The jackpot made games 3% shorter, and starting with $2,500 cut them by a fifth.

Our bots spend what they get. Extra cash buys the last street of a colour or another house, rents go up, and somebody goes broke sooner. Starting with $1,000 did the opposite: the first full colour set turned up in round 11 instead of round 8, and everything after it came later too. Then we made the bots hoard: they never let their cash drop below $1,000 to build. Games got much longer, and the jackpot still shortened them, from 303 turns to 262.

## Trade early

Without trades a player has to land on every street of a colour before anyone else does. With four players that mostly doesn't happen, so nobody builds, rents stay low, and the $200 for passing GO covers them.

Two habits get deals moving:

- Offer the swap that finishes a colour for both of you. Both players gain on the other two, so it is easy to agree to.
- Name a price for the last street someone needs. Our bots paid double. When we banned that and left only swaps, more than one standard game in six ran past 300 rounds.

## What we would play

For one evening, play the Speed Die by its official rules, extra $1,000 included. If you want it shorter still, roll the die from the first turn and let people build up one street of a colour before the others. That halves the game, from 175 turns to 88, and it is what the "Turbo" switch does in Tycoon's lobby. Auctions can stay or go.

If you have to stop at a fixed time, set the number of rounds before you start and count the money at the end. The richest player wins. Agree on it before the first roll, because whoever is behind will never agree to it later.

Keep the jackpot if your friends like it. It costs nothing in time, and somebody gets to win the pot.

## How far to trust this

Bots don't get attached to a street, sulk or refuse a fair trade out of spite, so expect your games to run longer. The order of the rules should hold better than the exact numbers. We also ran tables of three and six, and bots that keep $400 in hand. The quickest row came out quickest every time.

Prices, rents and house costs are the classic board's, but the cards are Tycoon's. On Tycoon's own prices the standard game took 182 turns and the quickest 90. The script is [here](https://github.com/bluepe4u/AnyTable/blob/main/tools/blog/house-rules.js).

Monopoly is a trademark of Hasbro, which had no part in this test or in Tycoon.
