---
slug: house-rules-tested
lang: en
group: house-rules
game: tycoon
title: House rules that shorten a property trading game, tested
description: Bots played 48,000 games to see which house rules make a property board game shorter. More starting cash and an extra die help; the jackpot for taxes barely matters.
tags: house rules, board game house rules, shorter property game, property trading game rules, tycoon game
---
The rule that decides whether your evening ends is trading. When our bots weren't allowed to swap streets, **69% of their games were still going after 300 rounds**. With trades, half the games were over by round 53. We tried eleven changes to the standard rules in [Tycoon](/tycoon/), our own property game, with four bots at the table and 4,000 games for each change.

## The results

| Rule changed | Turns in a typical game | Against the standard game |
|---|---|---|
| Standard rules | 182 | |
| Extra die, streets one at a time, start with 2,500 | 90 | -51% |
| An extra die, and streets built up one at a time | 118 | -35% |
| Start with 2,500 instead of 1,500 | 144 | -21% |
| Taxes and fees go into a jackpot | 170 | -7% |
| Jackpot and double salary together | 170 | -7% |
| Double salary for landing exactly on Start | 175 | -4% |
| No auction when a player doesn't buy a street | 187 | +3% |
| Jackpot, double salary, no auctions, no rent from jail | 187 | +3% |
| No rent for an owner who is in jail (in Tycoon, the Queue at the town hall) | 196 | +8% |
| Start with 1,000 instead of 1,500 | 220 | +21% |
| No trades | over 1,200 | not finished |

"Typical" is the median: half the games were shorter and half were longer. A turn is one player's go. The standard 182 make 53 rounds, with fewer and fewer players left in them. Time a few of your own turns to get hours: at one minute a turn the standard game takes 3 hours and the one with the extra die takes 2.

## Free money didn't slow the game down

The usual complaint about house rules is that a jackpot for taxes keeps players alive who should be broke. We expected to see that and didn't. The jackpot made games 7% shorter, and starting with 2,500 cut them by a fifth.

Our bots spend what they get. Extra cash buys the last street of a colour or another house, rents go up, and somebody goes broke sooner. Starting with 1,000 did the opposite: the first full colour set turned up in round 11 instead of round 8, and everything after it came later too. If the people at your table hoard cash, the jackpot may well work the other way for them.

## Trade early

Without trades a player has to land on every street of a colour before anyone else does. With four players that mostly doesn't happen, so nobody builds, rents stay low, and the salary for passing Start covers them.

Two habits get deals moving:

- Offer the swap that finishes a colour for both of you. Both players gain on the other two, so it is easy to agree to.
- Name a price for the last street someone needs. Our bots paid double. When we banned that and left only swaps, almost one standard game in five ran past 300 rounds.

## What we would play

For one evening, use an extra die with streets that can be built up one at a time, and start with 2,500. Together they halve the game, from 182 turns to 90. In Tycoon the first is the "Turbo" switch in the lobby. Auctions can stay or go.

If you have to stop at a fixed time, set the number of rounds before you start and count the money at the end. The richest player wins. Agree on it before the first roll, because whoever is behind will never agree to it later.

Keep the jackpot if your friends like it. It costs nothing in time, and somebody gets to win the pot.

## How far to trust this

Bots don't get attached to a street, sulk or refuse a fair trade out of spite, so expect your games to run longer. The order of the rules should hold better than the exact numbers. We also ran tables of three and six, and bots that keep more cash in hand. The extra die came out shortest every time and the bigger start second. Differences of five turns or fewer are noise.

Prices and rents are those of our board, which differ from other games of this kind. The script is [here](https://github.com/bluepe4u/AnyTable/blob/main/tools/blog/house-rules.js).
