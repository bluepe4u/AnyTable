# Test copy with bots

For trying the games alone, for example on a phone. `setup.sh` starts a second copy of the site on the
server, with its own accounts and games, on port 8443. Nothing played there touches the live site's
accounts, chips, ranking or statistics, and its games don't hold up the site's automatic updates.

    sudo ./deploy/test-copy/setup.sh houseruled.com   # start or update; prints the private link
    sudo ./deploy/test-copy/setup.sh stop             # off
    sudo ./deploy/test-copy/setup.sh remove           # off, and its data deleted

- **Getting in:** open the printed link once; the browser remembers it for 90 days. Without it the port
  answers 403.
- **Playing:** pick any game, type a name, create a room. Five bots join within a few seconds. Remove
  some for a smaller table, then start the game.
- **Stopping:** just leave. Ten minutes after the last person has gone, the bots go too and the room is
  closed. They play in five rooms at a time; for one more, the room left empty longest closes sooner.
- **Version:** it runs the live site's own files and restarts with it, so it is always the same version.
  The bots are a copy in `/opt/mafia-test-bots`; after changing them, run `setup.sh` again.
- **Differences from the live site:** no emails, no voice relay, no AI notes.

The bots (`bots.js`, their choices in `src/bots/moves.js`, shared with the live site's bots) can only sign in to a site without accounts, so they
can't be pointed at the live one. `e2e/bots.test.js` plays all five games with them.
