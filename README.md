# Houseruled

Free game nights in the browser: Mafia (Werewolf), Texas hold'em poker, Find the spy, Tycoon and
Kingdoms, each player on their own phone or computer, with voice chat built in. Live at
houseruled.com. The home page (`/`) shows the five games; each game has its own page
(`/mafia/`, `/poker/`, `/spy/`, `/tycoon/`, `/kingdoms/`), and they share one account, one top bar,
tables, the blog (`/blog/`) and the admin panel. Old addresses (`/?room=…` for Mafia, `/monopoly/`,
`/citadels/`, `/spyfall/`) redirect.

**Playing without an account:** an invite link (or "Play now") needs only a name. Guests get chips
and stats at once, but aren't on the leaderboard; after a finished game they're offered
to save an account, which keeps everything. Unsaved guests quiet for a month are removed.

**Playing with bots:** "Play with bots" on a game's page starts a game at once, and the host can add bots in
any lobby. A bot is marked by its name and robot picture. A game with bots counts for nothing: no statistics,
no site chips (Poker deals chips just for that game), no archive, and it doesn't hold back an update of the
site. Bots move only while a person is in the room. The code is in `src/bots/` and `public/bots.js`.

## Run

```sh
npm install
npm start        # builds the pages, then http://localhost:3000  (PORT / HOST env vars to change)
npm run dev      # the same, restarting when the server's code changes
npm run build:watch   # next to it: rebuilds the pages when something in site/ changes
npm test
npm run test:browser   # all games in Chromium, Firefox and WebKit (first: npx playwright install --with-deps chromium firefox webkit)
npm run test:browser -- --project=chromium   # in Chromium only
```

GitHub runs both kinds of tests on every pull request and on `main`. On Linux without a screen, start all three
browsers with `xvfb-run -a npm run test:browser`.

One player creates a room and shares the 4-letter code; others join with it. The creator is the host.

## Deploy on an Ubuntu VPS

On a fresh Ubuntu 22.04/24.04 server:

```sh
git clone https://github.com/bluepe4u/MafiaGame.git && cd MafiaGame
sudo ./deploy/install.sh mafia.example.com   # with your domain: HTTPS via Caddy (auto Let's Encrypt)
sudo ./deploy/install.sh example.com www.example.com   # several domains at once
# or
sudo ./deploy/install.sh                     # no domain: plain http://<server-ip>:3000
```

For the domain option, first point the domain's DNS A record at the server and make sure ports 80 and 443 are open.

The script installs Node.js 22 (if older than 22.23.4), builds the pages, copies the app to `/opt/mafia`, runs it as an unprivileged `mafia` user under systemd (auto-start on boot, restart on crash), and with a domain sets up Caddy as an HTTPS reverse proxy (WebSockets included) while the app itself only listens on localhost. It opens the ports in `ufw` if the firewall is active.

**Update:** `git pull && sudo ./deploy/install.sh <same args>`.

**Automatic updates:** run the installer once with `sudo AUTO_UPDATE=1 ./deploy/install.sh <same args>`.
Every five minutes the server then looks for a new commit on `main`, tests and builds it, waits for
games in progress (three hours at most), makes a backup and installs it. If a commit fails twice, the
site stays on its version and the admins with a confirmed email get a message. The server needs to be
able to read the repository: for a private one, add a read-only deploy key on GitHub.
Check now: `sudo systemctl start mafia-update` · log: `journalctl -u mafia-update` · pause:
`sudo systemctl disable --now mafia-update.timer` (`enable --now` to resume).

**Logs:** `journalctl -u mafia -f` · **Restart:** `sudo systemctl restart mafia`

Rooms are saved in the database (`/var/lib/mafia`, or `DATA_DIR`) about once a second and on shutdown, so a restart or update doesn't end games in progress: players' pages reconnect on their own and the game picks up where it was. Run a single instance — the app can't be load-balanced across processes.

**Backups:** the installer schedules a nightly backup (04:00) of `/var/lib/mafia` — accounts,
photos and saved rooms — as dated archives in `/var/backups/mafia`, kept 14 days. To also keep them
on Google Drive, run once from your own computer (needs `brew install rclone`; a browser opens for the
Google sign-in, and the server only gets access to the files it creates):

```sh
bash deploy/connect-gdrive.sh root@<server>
```

**Encryption** (optional, off until switched on): `deploy/encryption.sh` encrypts the backups, then the
stored data. Make a key pair once on your own computer with `age-keygen` (`brew install age`). The
public key, `age1...`, goes to the server. Keep the private one, `AGE-SECRET-KEY-1...`, in two places
that aren't the server: **without it nobody can open the backups**.

```sh
sudo /opt/mafia/deploy/encryption.sh backups age1...                 # every backup from now on is a .tar.gz.age
sudo /opt/mafia/deploy/restore.sh --check mafia-<date>.tar.gz.age    # asks for the private key: does it open?
sudo /opt/mafia/deploy/encryption.sh old-backups                     # the earlier ones too, here and on Google Drive
sudo /opt/mafia/deploy/encryption.sh data on                         # the database and the photos (a short restart)
```

The database's own key is made on the server (`/etc/mafia-data.key`; `DATA_KEY_FILE` in
`/etc/mafia.env`) and goes into every encrypted backup, so a new server needs only a backup file and
the private key. The running site has to read its own data, so that key stays on the server: it protects
copies of the database and the photos, not the data from someone who controls the server. `data off`
undoes the last step, `status` shows where things stand.

**Watchdog:** systemd restarts the app if it crashes; a timer also checks `/health` every two minutes
and restarts it if it hangs (`deploy/watchdog.sh`).

**Stats and errors:** the admin panel's Stats tab shows page views and distinct visitors per day,
where visitors came from, games started and script errors from the pages, all kept on the server
(`src/stats.js`): no cookies, no tracking script, no third parties; visitors are counted with a
daily-salted hash and IPs are never stored. It also shows the stars players give after a game
(`src/feedback.js`), saved without who gave them and deleted after 90 days.

Old game addresses (`/monopoly/`, `/citadels/`, `/spyfall/`) redirect to the new ones.

**Blog and search:** articles live at `/blog/` (admin panel → Blog: Markdown, a language, a translation
key that links the English and Russian versions, the game the article leads to, pictures). Pages are
plain server-rendered HTML with canonical and hreflang links, Open Graph and BlogPosting data, and an
RSS feed at `/blog/rss.xml`. `/sitemap.xml` and `/llms.txt` (a summary for AI assistants) are built from
the pages and the published articles. Articles in `content/blog/*.md` (front matter + Markdown) are
added once on start and then edited in the admin panel like any other. Set `INDEXNOW_KEY` (any 8–128
letters/digits) in `/etc/mafia.env` to have Bing, Yandex and others notified the moment an article is
published. To see search traffic, verify the domain in Google Search Console and Yandex Webmaster
(a DNS TXT record) and submit `https://houseruled.com/sitemap.xml` there.
`npm test` checks the articles in `content/blog` for filler text and compares their numbers with the
games' rules; `node tools/blog/check.js` lists the problems with their lines. The numbers themselves come
from the simulations next to it (`mafia-odds.js`, `house-rules.js`, `poker-night.js`).
`tools/blog/STYLE.md` says how the articles are written and in what order to work.

**Fonts** are served from the site itself (`public/fonts`, SIL Open Font License), each with Latin
and Cyrillic: Geist and Geist Mono for text, Oranienbaum for headings (Cormorant for their italics),
Rubik Wet Paint for the Halloween theme. Nothing loads from Google.

Back up now: `sudo /opt/mafia/deploy/backup.sh` · list / restore: `sudo /opt/mafia/deploy/restore.sh [latest | <file>]`
(the current data is moved aside, not deleted) · only see if a backup opens, on any computer with Node:
`deploy/restore.sh --check <file>`.

**Accounts:** username, email and password (or just a name, as a guest; see above). Anyone can sign up while "Open sign-up" is on in the
admin panel (Функции / Features); turned off, registration needs an invite again. Accounts made
before emails existed keep working without one and can add it in the profile. On a fresh install
(no accounts yet) the server writes a one-time admin invite code to `/var/lib/mafia/admin-invite.txt`;
register with it to become the admin (the email is optional for that one). Invites still work as
links that seat a newcomer at a table.

**Deleting an account:** at the bottom of the player's profile, also inside Discord, or in the admin panel
(Users) for someone who writes in. It asks for the password, or for the name where there is none, and
can't be undone. `src/forget.js` says what goes and what stays: finished games stay for the others with
"Deleted player" as the name. Backups made before still have the account for up to 14 days, so after
restoring one, delete the accounts again that were deleted since (`journalctl -u mafia | grep
'Account deleted'` lists their ids).

**Email** (confirming addresses, password reset links): add an SMTP account from any provider to
`/etc/mafia.env`, then `systemctl restart mafia`:

```sh
SMTP_URL=smtps://user:password@smtp.example.com:465
MAIL_FROM=Houseruled <hello@houseruled.com>
```

Without `SMTP_URL` the messages are printed to the log instead (`journalctl -u mafia`). Reset links
work once, for 30 minutes; `PUBLIC_URL` (set by the installer) is the address the links point to.
Signing up, logging in and reset requests are rate-limited per address. Old recovery codes keep working.

**Discord** (optional): the games also open inside Discord as an Activity. Players sign in with their
Discord account, and everyone in the same Activity shares a room. In Discord's developer portal the app
needs any OAuth2 redirect (`https://127.0.0.1` will do; it's never used), Activities switched on, and the
root URL mapping `/` pointing at `<your domain>/discord`. Then in `/etc/mafia.env`, followed by
`systemctl restart mafia`:

```
DISCORD_CLIENT_ID=...
DISCORD_CLIENT_SECRET=...
```

Without both, `/discord/` doesn't exist. How it works is at the top of `src/discord.js`. The log says how
long each start took, step by step and without names: `journalctl -u mafia | grep Discord`. Discord puts
its own security header in place of ours, so test any idea that needs one of our headers there.

A player's Discord profile shows which game is on. That needs five square pictures in the portal, under Rich
Presence, Art Assets, named `houseruled`, `mafia`, `spy`, `tycoon` and `kingdoms`, and the player's yes when
Discord asks. If Discord refuses our app the permission, players get in without it; the log says so
(`Discord status`).

Discord shows the games in a small wide box, so their pages look different there: `public/ds/discord.css`
holds what differs, and `public/discord.js` draws the choice of games. On a computer a page is
always laid out about 1320 by 740 and scaled to the box; a small box gets the layout of a phone held
sideways; a phone gets the page as it is. After a change to a game's page look at it in Discord's sizes
too: `node tools/rehearsal/run.js tycoon,laptop` plays a visit and takes pictures
(`tools/rehearsal/README.md`). A channel's house rules are kept for 180 days, under a key that can't be
read back.

**Storage:** everything lives in one SQLite database, `/var/lib/mafia/site.db` (Node's built-in
`node:sqlite`, `src/db.js`): each record is one row, and saving writes only what changed. On the
first start after the update the old JSON files are imported once and renamed to `*.json.migrated`.
**Redis** (installed by the script, localhost only, `REDIS_URL`) keeps rate limits and the one-time
email links, and backs the Socket.IO adapter; without it the app keeps them in memory. Games in
progress still live in the single app process.

**Tables:** a group's permanent place (one link that never changes). Private by default (only people
with the link); the owner can make a table public, and then it's listed for everyone to find and join. Whoever starts the next game
from the table — in any of the games — takes everyone at the table into the new room.

**Voice chat:** push-to-talk (or an open mic) straight between the browsers in a room (WebRTC);
without a microphone you can still listen. Everyone can mute any one person for themselves. One
device per player: joining on a second one moves the voice chat there. It is switched on for the
whole site in the admin panel (Функции / Features); each room's own setting is kept.
- Mafia: the Mafia hear each other at night, and players who are out talk only among themselves.
  During a speech only the speaker is heard (a lobby setting, on by default; `Room.floor()` in
  `src/game.js` decides who it is). An open mic is switched off after the Mafia's night talk, so
  nothing said there carries on into the morning.
- Find the spy: people watching a round talk only among themselves until it ends.
- Poker, Tycoon and Kingdoms: everyone hears everyone.

Each phone simply doesn't send audio to anyone not allowed to hear it. At public tables, and for
anyone in streamer mode, the sound goes through our relay only, so players don't learn each other's
IP address; without a relay the voice chat stays off there. The installer sets up that TURN relay (coturn, ports 3478 and 49160–50359/udp), which
also carries the sound for networks that block direct connections;
its secret lives in `/etc/mafia.env`.

**Security:** the app sends standard browser protections (Content-Security-Policy, no framing,
nosniff, a strict referrer policy, HSTS over HTTPS) and rate-limits socket events per connection.

**Docker alternative:** `docker compose up -d --build` serves on port 3000 (put your own HTTPS proxy in front).

**Streamer mode (every game, gear menu):** the game window shows only what someone watching may see.
Room codes are masked, have no QR picture and stay out of links and the address bar. What only you may
know is in a separate "secret window" that you keep out of the stream capture, and so are the moves
that would give it away:
- Mafia: role, teammates, night moves, results, secret chats, and where the Mafia's night voices play.
  The game window looks the same whatever your role, with the night blurred. Competitive Mafia too: the
  Don's list, the shot, and the checks with their answers.
- Find the spy: your card, the places you cross out, naming the place, and the final vote.
- Poker: your cards, the name of your hand and the choices you make before your turn.
- Kingdoms: your character, your hand, the cards you draw, and building from your hand.
- Tycoon has no secrets besides the room code, so it needs no second window.

The switch, the codes and the window are in `public/streamer.js`. A game page keeps what the server sent
in `full` and draws `state = seen(full)`, a copy without the player's secrets. The window finds the game
page again after a reload (`public/secret.js`).

**Stream picture (all five games, gear menu):** for streamers with OBS or a similar program. They play in the normal page, and the viewers get a page of their own, `/live/`, added once as a
browser source (1920 x 1080). The bottom right corner is free for a camera. The link is private to the account, follows
it from room to room and from game to game, and can be replaced in the same window.
- Mafia: the table, who speaks, the votes, what happened so far and, at the end, the roles. In a
  competitive game a vote is shown once its call is over, as at the table.
- Find the spy: who asks, accusations and votes, the places in play (the ones already played are crossed
  out), the score and, at the end of each round, the spy, the place and who voted for whom.
- Poker: the board, the bets, the pot, whose move it is and what they did, the last hands. Cards are
  open only when everyone at the table sees them; viewers never see the streamer's before that. The
  chances in an all-in are there if the table's house rules have them. The winner is named when the
  last card has turned over, as in the game.
- Kingdoms: a mat for everyone with their city, gold and points, the characters in the order they are
  called, who was killed, robbed or bewitched, what happened last and, at the end, the scores. A hand is
  only a number, and a character is face down until it is called. The points leave out what a hand
  would add, so they can't give a Hidden Door away.
- Tycoon: the whole board with the pieces, everyone's money and streets beside it, and in the middle what
  it's about right now: a street, an auction, a deal, a debt, a card. A piece walks its way first, and
  what came of the roll (money, the street on offer) shows only once it has arrived. At the end the net
  worth round by round. Nothing is secret at this table but the order of the decks, which isn't sent.
- `src/live.js` lists what a picture may hold, and the link takes no moves: no room code, chat, role,
  card or secret move ever reaches it. A new game needs a view of its own there, its rooms in
  `createLive()` (server.js), a file in `public/live/` and `picture: true` in its `Streamer.use()`.
- `public/live/` draws it: `live.js` what is the same for every game, `mafia.js`, `spy.js`, `poker.js`,
  `kingdoms.js` and `tycoon.js` the rest. OBS 30 has Chromium 103, so newer CSS and JavaScript don't work there, and OBS makes the page's `body`
  see-through.

## Магнат (Tycoon)

The site also hosts Tycoon, a property-trading board game, at `/tycoon/` (switch games from the menu on the logo). It shares
accounts and photos with Mafia, and keeps its own stats and leaderboard.

- For 2–8 players: a town of our own, 40 squares whose street names fit their colour, colours that run
  from cold (cheap) to hot (expensive), our own prices and rents, shown in $ in English and ₽ in Russian (`src/monopoly/board.js`), 15 Rumours and 15 Post cards, salary at Start,
  doubles and three-doubles-to-the-Queue, the Queue (a fee, a pass, or doubles within three turns),
  buying or auctioning, colour sets with double rent, even building with the bank's 32 houses and 12
  towers, mortgages (+10% to lift), trades (10% interest on mortgaged property), debts and bankruptcy.
- The code and saved games keep plain words for these: jail is the Queue, a hotel is a tower, a
  railway is a station, chance and chest are Rumours and Post. Saved games hold squares by number and
  cards by id; `upgradeCards` in `game.js` moves games saved with older decks to the current ones.
- Lobby settings: starting cash, turn timer (idle turns play themselves), double salary at Start,
  auctions, Town Fair jackpot, no rent in the Queue, turbo, a quick game of 20 rounds (or any other
  length), and two limits that are off by default: one building per colour set per turn, and mortgaged
  property going back to the bank after a number of its owner's turns.
- `src/monopoly/` holds the board, the rules engine (no I/O, tested in `test/monopoly.test.js`,
  including a random-play test) and its Socket.IO namespace; rooms are saved in the database.
- The page: `public/tycoon/mono.js` runs the game and draws the flat board, `mono.css` styles both boards,
  and `board3d.js` draws the 3D one. `art.js` has the drawings on the squares, also for the stream picture. The 3D board only shows what `mono.js` tells it; the page's own
  squares lie over it, so clicks and highlights work the same on both. Without 3D, or with the
  "3D board" switch off, the flat board is played. Add `?3d` to the address to see it on a computer
  without a graphics card. `zoom.js` brings either board closer during a move or while a building goes up.

## Шпион (Find the spy)

`/spy/` («Шпион») — 3–12 players. Everyone but the spy gets the same location and one of its
6 roles; the spy sees only the list. 95 locations of our own in 5 sets (Classic 30, Russia 20,
Adventure 15, City 15, Travel 15), in Russian and English; the host picks the sets and how many
locations are in play (10–60, drawn at random for the whole game). The app keeps whose turn
it is to ask (no asking straight back), the round clock, accusations (once per player per round;
unanimous or majority, set in the lobby), the spy's guess, the final vote when time runs out, and
points over several rounds (spy 2/4, town 1, the successful accuser 2). Your card stays hidden until
you hold it. Same accounts, tables, voice chat, stats (profile tab), archive and admin tools as the
other games; `src/spyfall/` holds the locations, the engine (no I/O, tested) and its namespace.
`public/spy/table3d.js` draws the running game's table: the magnifying glass points at whoever is
asking or accused, votes lie in front of the voters, and the spy steps out at the end of a round.
Without 3D a flat table on the page shows the same. Both read only what every player may know.

## Королевства (Kingdoms)

`/kingdoms/` — a city-building card game with secret characters, 3–8 players, with a beginner set of nine
characters: Potion-maker, Pickpocket, Conjurer, King, Pilgrim, Guildmaster, Master Builder, Envoy, Duchess.
The code and saved games use older ids (`witch`, `thief`, `d.smithy`…); players see the names in
`public/i18n.js` and `public/kingdoms/cit-i18n.js`.

- The draft goes round from the crown, with face-up discards by player count (5 → 2, 6 → 1,
  7–8 → 0, never the King); the last chooser also sees the face-down card. With 3 players everyone
  plays two characters a round; the Duchess needs 5+.
- A turn: gather first (2 gold, or draw 2 and keep 1), then the ability, income once (before or
  after building; added at the end of the turn if forgotten) and one build (Master Builder: three).
  The bewitched character only gathers, then the Potion-maker plays its turn with their own cards, gold and
  city; a bewitched or killed King still gets the crown. The game ends after the round in which a
  city reaches 7 districts; ties go to the higher character of the last round.
- 54 ordinary districts and 29 wonders (purple) with abilities, 14 of them shuffled
  into each game by default.
- Lobby settings (remembered by a table like the other games' house rules): the Shadow,
  Guardian and Commander instead of the Potion-maker, Pilgrim and Envoy, no 9th character, districts to end,
  starting gold and cards, gold and cards when gathering, the end-of-game bonuses, which
  wonders can come up and how many, the King among the face-up discards, turn and draft timers
  (idle turns take gold and end), voice chat. A player who leaves keeps their city and the game
  plays their turns.
- Same accounts, tables, voice chat, stats (profile tab), leaderboard, archive and admin tools as
  the other games; `src/citadels/` holds the cards, the engine (no I/O, tested in
  `test/citadels.test.js`, including random games played to the end) and its namespace; rooms are
  saved in the database.
- `public/kingdoms/`: `cit.js` lays the table out as page elements, the same with 3D and without it.
  Where there is a graphics card every city becomes a small walled town on the page's one 3D stage:
  `plan.js` gives each district a plot round a market square (only numbers, tested in
  `test/kingdoms-cards.test.js`), `town.js` draws the ground, streets, wall, water and the small
  houses, and `table3d.js` moves the cards to their plots and stands the buildings there. A new
  district needs a kind of edge in `plan.js`: it decides the plot and what stands between neighbours.
  The canvas lies inside `#cities`, so scrolling draws nothing. Add `?3d` to the address to see it
  on a computer without a graphics card.
- Each building is one file in `public/kingdoms/models/` (about 120 KB, loaded when somebody builds
  the first one), made by Meshy from the same drawing as the picture on the card in
  `public/kingdoms/cards/` (a tall one and a wide `-low` one). To replace a building save a `.glb`
  there: standing on y = 0, facing +z, about 1 unit wide, with its own picture. Without 3D the
  cities show the cards' pictures.

## Покер (Texas hold'em)

`/poker/` — no-limit hold'em for 2–9 players, for chips only (no money, no deposits).

- Everyone starts with 500 chips, blinds 5/10 (the lobby changes the stack, blinds, ante, blinds
  going up every N hands, the turn clock, rebuys, late seats, equity in all-ins, the rabbit hunt).
- Proper betting: the button and blinds (heads up the button is the small blind), the big blind's
  option, raises of at least the last raise, short all-ins that don't reopen the betting, uncalled
  bets returned, side pots, odd chips left of the button.
- The table highlights the combination itself (a pair is two cards, no kickers) and names it; the
  winner's at the showdown. No odds or hints during the hand — reading them is the game. A hand-ranks
  cheat sheet sits in the side panel (first tab for new players).
- The table is built once and changed in place, so cards are dealt one by one, flip in 3D, the
  flop spreads out, chips slide to the bets, the pot and the winner, and stacks count.
- `poker.js` runs the page and says where everything on the table goes; the flat table (`poker.css`) and
  the 3D one (`table3d.js`) share those places, and names, numbers and buttons are always the page's own.
  A card nobody has turned over has only a back in both. The Session tab switches the 3D off.
- All-in: the hands turn over and the board is dealt slowly (equity on the table only if the host
  turns it on); the river comes as a squeeze. Each hand's equity street by street is still worked
  out for the hand history and the story of the hand: the deciding card glows, suckout, saved by
  the river, runner-runner, bad beat, cooler, split pot. Hands that ended early can show what the
  board would have been; anyone may show their cards.
- Played for **site chips** only: every account has a wallet of them (500 to start, a daily bonus for
  coming by that grows with the streak, achievements in poker and the other games; see
  `src/achievements.js`). The buy-in comes from the wallet and the stack goes back to it. They have
  no money value.
- There were private USDT tables until December 2026. The debts noted after them, the addresses to pay
  to and the marks of who could join are deleted at the start (`forgetDebts` in `src/forget.js`). An old
  room or table setup goes on with site chips.
- GGPoker-style controls: presets (2.5/3/4 BB, ⅓ ½ ¾ pot, pot, max), a slider, pre-actions
  (check/fold, call, call any), F/C/R keys, amounts in chips or big blinds, a four-colour deck,
  drawn poker stickers instead of emoji, the hand history with each street's equity.
- The host pauses or ends the session; places go by chips won. Stats (VPIP, PFR, showdowns, biggest
  pot, best hand) in the profile, a leaderboard, the archive. `src/poker/hand.js` is the hand
  evaluator and equity calculator, shared with the browser; `src/poker/game.js` the engine (no I/O,
  tested in `test/poker.test.js`, including random sessions where the chips must add up).
- **Provably fair deck** (`src/poker/fair.js`): before every hand the table shows sha256 of a secret
  server seed (the first one already in the lobby). Each player's browser then sends a fresh random
  seed of its own, so the server can't have chosen the deck in advance. The deck is a Fisher-Yates
  shuffle fed by HMAC-SHA256(server seed, "client seeds:game:hand:counter"), with rejection sampling.
  When the session ends the server seeds are revealed: "Check the deal" recomputes every deck in the
  browser (`public/poker/fair.js`) and compares it with what that browser saw during the game
  (commitments, its own seed, its cards and the board); the log downloads as JSON and can be
  checked by anyone at `/poker/fair.html`. Seeds stay secret until the end, since they would
  reveal folded hands. Poker asks once per browser to confirm the player is 18+.

## Rules as implemented

**Roles:** Citizen, Mafia, Cop, Doctor, Singer (Cop/Doctor/Singer are on the town side; the Singer is `hooker` in the code).
Default counts by player count (host can override in the lobby):

| Players | Mafia | Cop | Doctor | Singer |
|---|---|---|---|---|
| 4 | 1 | 1 | – | – |
| 5–7 | 1 | 1 | 1 | – |
| 8 | 2 | 1 | 1 | – |
| 9–11 | 2 | 1 | 1 | 1 |
| 12 | 3 | 1 | 1 | 1 |

**Night** (game starts with Night 1; the host can turn off the Mafia kill on Night 1 so the Mafia only meet — other roles still act). All night roles pick a target at the same time; the night resolves once all have picked (or the host forces it):
1. **Singer** visits a player — that player's night action is cancelled. Visiting any Mafia member cancels the Mafia kill for that night, even when several Mafia are alive.
2. **Mafia** each pick a target or "nobody" (they see each other's picks). Most votes wins; a tie or a "nobody" majority means no kill.
3. **Doctor** protects a player or nobody: never the same player two nights in a row, and themself only once per game (a blocked attempt still counts).
4. **Cop** learns whether their target is Mafia (private note).

**Day:**
- **Speeches** go in seat order. Each day starts with the next living player after the previous day's opener (Day 1 opener is random). Each speaker gets a timer; the speaker or host can end early, host can skip straight to voting.
- **Vote** is open (everyone sees votes). The player with the most votes is eliminated if they have strictly more than anyone else and more than the "skip" votes; otherwise nobody leaves.

**Host:** plays like everyone else. Host-only actions (start, remove player, force end night, end someone else's speech, skip to vote, close voting, back to lobby) sit in a separate panel and each needs a confirmation dialog plus a 1.5 s press-and-hold. Cancel is focused by default, Esc cancels, and the dialog closes itself if the game moves on.

**Win:** Town wins when no Mafia remain; Mafia wins when they are at least as many as the town.

### Competitive Mafia

A second mode of the same room (Casual / Competitive in the lobby, or "Competitive table for ten" on
the Mafia page): the strict game clubs play, for exactly ten, by voice. The site is the judge and the
host has no say once it runs. Empty seats can be filled with bots.

- **Roles:** six citizens, the Sheriff, the Don and two Mafia. Seats and roles are drawn, and roles stay
  hidden until the end.
- **First night:** everyone looks at their role, then the Mafia talk for a minute, once, and the Don can
  leave them a list of up to five targets. Nobody is shot or checked.
- **Day:** a minute of speech each, one nomination per speech, then a vote in the order of nomination.
  A vote is final, and whoever doesn't vote votes for the last name. One nomination on day 1 means no
  vote. After a tie the tied speak for 30 seconds and there's a second vote; the same tie again
  asks whether all of them leave.
- **Night:** the Mafia pick blind and only the same pick by all of them kills; then the Don looks for
  the Sheriff and the Sheriff for the Mafia. Three nights in a row with nobody leaving is a draw.
  Teammates and past checks are only on the role card, while it's held. Outside a player's own night
  step, a glance at their page doesn't tell their side.
- **Order:** only the speaker is heard. Cutting in gives five seconds and a foul; the third foul costs the
  next speech and there is no fourth. More than half of the living can remove a player, which costs
  the table a vote. A lost connection ends a turn after 15 seconds and the game after two minutes.
- **Points:** 1 for a win, and the first one killed names three suspects for ¼ (two right) or ½ (three).
  A saved table adds up its games into standings. Games with bots don't count.

`src/mafia-club.js` holds the rules and every clock (`SECONDS`; no I/O, tested in
`test/mafia-club.test.js`), run by the room in `src/game.js`; `public/club.js` draws the judge's card and
the score sheet. Who may be heard goes through `Room.floor()` and is kept by the players' browsers.

## Structure

- `src/game.js` — game rules and state (no I/O), unit-tested in `test/`
- `server.js` — Express + Socket.IO; rooms are kept in memory
- `site/` — the home page and the games' pages as Astro templates, built into `dist/` as plain HTML:
  `layouts/Page.astro` is the shell (head, top bar, scripts), `layouts/GamePage.astro` the welcome
  screen all games share, `pages/` one file per page, `games.js` the list of games. The blog is
  rendered by the server (`src/blog.js`), and the terms, privacy and fair-deal pages are plain files
  in `public/`
- `public/ds/` — the design system, "Set the table": `ds.css` (colours, type, buttons, windows), the 3D
  table (`stage.js`, `games.js`) and one `.glb` file per piece in `pieces/`, so a piece is changed by
  replacing its file. A page joins with `class="ds"` on its body and `/ds/ds.css` after `style.css`;
  the home page has, and so have the games' welcome screens and lobbies (`layouts/GamePage.astro`,
  `components/Lobby.astro`, `table.js`): `Site.look()` takes the class off while a game runs, until
  that game has moved too (`ds-game` on its body, as Tycoon and Kingdoms have). A running game borrows the page's 3D
  through `duringGame()` in `table.js`, or in `switch3d.js` with a 3D switch in the settings menu. `/design/` shows every part. The pieces are made with
  the Blender scripts in `tools/pieces/`; where there is no 3D, `stills/` holds pictures instead
- On a computer every lobby and every running game is one screen, on a laptop's 1366 × 660 too: the lobby
  names the rules in short, and `#houseRules` in `components/Lobby.astro` is the window with all of them.
  A new setting goes into that window, a new panel into a tab; `e2e/one-screen.test.js` measures it.
  On a phone the parts of a running game's table are tabs, `public/ds/tabs.js` with `ds/phone.css`, on
  the website and in Discord: a new part of a table needs a place in one of them
- `public/` — the games' scripts, styles and pictures (vanilla JS, no build step); `public/common.js`
  holds what all the games share: login, avatars and cosmetics, turn alerts, the profile
  window (stats for every game, wardrobe, account), the admin panel (who's online, rooms, gifts, renames,
  password resets), gifts and the "back to my game" banner
- `public/sounds.js` — every sound of the games in one table: recordings from `public/sounds/` (cards,
  chips, dice and wood by Kenney, CC0, see `LICENSE.txt` there) and wooden notes made in code. A game
  calls `Sounds.play('poker.card')`, with `{ quiet: true }` for what another player did. Keep them few:
  no sound for each small step, nothing on top of something else. The volume holds for all games on a
  device, and the voice chat turns the sounds down while someone talks
- `src/forget.js` — deleting an account: every place that keeps something about a player, and what
  becomes of it there
- `src/assets.js` — how a page gets to the browser fast. While sending, it puts a version on the address
  of every file a page, a style or a script names (`/ds/ds.css?v=…`), so browsers keep the file for
  good and a changed one has a new address; it sends scripts, styles and models compressed; and it
  fills the pages' `data-i18n` texts in the visitor's language, so nothing is empty until the scripts
  have run. Two things to keep: a script that puts a file's name together writes it as one template
  string that starts with the folder (`` `/kingdoms/models/${name}.glb` ``), and a page's 3D goes into
  `modules` and `early` of `Page.astro`, which load after the first screen (`public/ds/late.js`)
- `public/results.js` with `components/Results.astro` — the window at the end of every game;
  `public/talk.js` — the button in the top bar with the voice chat (`voice.js`) and the reactions.
  Each game only says what goes into them (`Results.use()`, `Talk.use()`)
- `public/i18n.js` — English and Russian translations. The server never sends display text: log entries and errors are `{ key, params }`, rendered in each player's chosen language (auto-detected from the browser, switchable in the top bar). To add a language, add a dictionary to `DICT` and an entry to `LANGS`.

Players reconnect automatically after a refresh (session token in `localStorage`).
