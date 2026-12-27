# Rehearsing a visit inside Discord

Discord can't be opened from a test, so `e2e/discord-stand-in.js` plays its part: the same framing, the
same messages to our page, and the sizes of its real windows. `run.js` plays whole visits in it and takes
a picture at every new moment: the choice of games, the lobby, the game, the results, the next game.

    npm run build
    node tools/rehearsal/run.js tycoon,laptop spy,phone,ru,3

Each visit is `game,box[,language[,people]]`: `mafia`, `spy`, `tycoon` or `kingdoms`; a box from the list
in the stand-in (`laptop`, `monitor`, `small`, `floating`, `phone`, `small-phone`, `sideways`); `en` or
`ru`; how many people sit down, the rest are quick bots. The pictures land in `data/rehearsal/` with a list
of what doesn't fit (`check.js`): words cut short, buttons off the edge, a page that scrolls.

Set in the environment: `FLAT=1` leaves the 3D out (seconds instead of minutes without a graphics card),
`SCALE=2` for pictures someone will look at, `SHOTS` and `SECS` for how many pictures and how long to play,
`WORKERS` for visits at once (one with the 3D on), `OUT` for another folder.

`python3 tools/rehearsal/sheet.py out.jpg 3 640 data/rehearsal/*.jpg` puts them on one sheet, three in a
row, 640 pixels wide (needs Pillow).

It can't show what Discord itself does: its own buttons over the page, the invite window, the voice call,
a real phone. `e2e/discord-visit.test.js` checks the main points of a visit on every pull request.
